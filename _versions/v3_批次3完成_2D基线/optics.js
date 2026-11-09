/*
 * optics.js — 2D 几何光学光线追踪核心引擎
 * 复刻 ricktu288/ray-optics 中模拟的光学部分（薄透镜/镜、反射、折射、分束、光栅）。
 * 纯逻辑、无 DOM 依赖，可在浏览器(全局 Optics)与 Node(module.exports) 下使用。
 *
 * 坐标约定：与 ray-optics 一致，y 轴向下（屏幕坐标）。光线方向为单位向量 {x,y}。
 *
 * 每个元件类型除 create() 外附带 UI 元数据：
 *   cat       — 所属分类 lightSource|mirror|glass|blocker|other
 *   more      — 是否收进"更多"折叠区
 *   passive   — 非光学元件（标注/测量），不参与光线追踪
 *   placement — 在画布上的放置方式 line|point|centerR|box|axis
 *   icon      — 工具栏小图标（几何符号，非 emoji）
 *   label     — 中文名
 */
(function (global) {
  'use strict';

  /* ============================== 向量工具 ============================== */
  const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
  const mul = (a, s) => ({ x: a.x * s, y: a.y * s });
  const dot = (a, b) => a.x * b.x + a.y * b.y;
  const cross = (a, b) => a.x * b.y - a.y * b.x;
  const len = (a) => Math.hypot(a.x, a.y);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const norm = (a) => {
    const l = Math.hypot(a.x, a.y) || 1;
    return { x: a.x / l, y: a.y / l };
  };
  const perp = (a) => ({ x: -a.y, y: a.x }); // 逆时针 90°（屏幕坐标下视觉为顺时针）
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const rotate = (v, ang) => ({
    x: v.x * Math.cos(ang) - v.y * Math.sin(ang),
    y: v.x * Math.sin(ang) + v.y * Math.cos(ang),
  });
  const EPS = 1e-9;

  /* ===================== 波长 → RGB（移植自 ray-optics） ===================== */
  function wavelengthToColor(wavelength, brightness, transform) {
    let r, g, b, spectralIntensity;
    const VIOLET = 420, BLUE = 460, CYAN = 500, GREEN = 540, YELLOW = 580, RED = 620;
    if (wavelength >= VIOLET && wavelength < BLUE) {
      r = -0.5 * (wavelength - BLUE) / (BLUE - VIOLET); g = 0; b = 1;
    } else if (wavelength >= BLUE && wavelength < CYAN) {
      r = 0; g = (wavelength - BLUE) / (CYAN - BLUE); b = 1;
    } else if (wavelength >= CYAN && wavelength < GREEN) {
      r = 0; g = 1; b = -(wavelength - GREEN) / (GREEN - CYAN);
    } else if (wavelength >= GREEN && wavelength < YELLOW) {
      r = (wavelength - GREEN) / (YELLOW - GREEN); g = 1; b = 0;
    } else if (wavelength >= YELLOW && wavelength < RED) {
      r = 1; g = -(wavelength - RED) / (RED - YELLOW); b = 0;
    } else {
      r = 1; g = 0; b = 0;
    }
    if (wavelength > RED) {
      spectralIntensity = (700 - wavelength) / (700 - RED);
    } else if (wavelength < VIOLET) {
      spectralIntensity = (wavelength - 380) / (VIOLET - 380);
    } else {
      spectralIntensity = 1;
    }
    r *= spectralIntensity * brightness;
    g *= spectralIntensity * brightness;
    b *= spectralIntensity * brightness;
    if (transform) { r = 1 - Math.exp(-r); g = 1 - Math.exp(-g); b = 1 - Math.exp(-b); }
    return [r, g, b];
  }

  /* ===================== 几何求交 ===================== */

  function intersectSegment(origin, dir, A, B) {
    const e = sub(B, A);
    const denom = dir.x * e.y - dir.y * e.x;
    if (Math.abs(denom) < EPS) return null;
    const diff = sub(A, origin);
    const t = (diff.x * e.y - diff.y * e.x) / denom;
    const u = (diff.x * dir.y - diff.y * dir.x) / denom;
    if (t <= EPS || u < -EPS || u > 1 + EPS) return null;
    const point = add(origin, mul(dir, t));
    const normal = norm(perp(e));
    return { t, u, point, normal };
  }

  function intersectLine(origin, dir, A, B) {
    const e = sub(B, A);
    const denom = dir.x * e.y - dir.y * e.x;
    if (Math.abs(denom) < EPS) return null;
    const diff = sub(A, origin);
    const t = (diff.x * e.y - diff.y * e.x) / denom;
    if (t <= EPS) return null;
    const point = add(origin, mul(dir, t));
    const normal = norm(perp(e));
    return { t, point, normal };
  }

  function intersectPolyline(origin, dir, pts) {
    let best = null;
    for (let i = 0; i < pts.length - 1; i++) {
      const h = intersectSegment(origin, dir, pts[i], pts[i + 1]);
      if (h && (!best || h.t < best.t)) best = h;
    }
    return best;
  }

  function intersectPolygon(origin, dir, verts) {
    return intersectPolyline(origin, dir, verts.concat([verts[0]]));
  }

  function pointInPolygon(p, verts) {
    let inside = false;
    for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
      const a = verts[i], b = verts[j];
      if (((a.y > p.y) !== (b.y > p.y)) &&
        (p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x)) inside = !inside;
    }
    return inside;
  }

  function intersectArc(origin, dir, c, R, a1, a2, ccw) {
    const f = sub(origin, c);
    const b = 2 * dot(f, dir);
    const cc = dot(f, f) - R * R;
    const disc = b * b - 4 * cc;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    const t1 = (-b - sq) / 2, t2 = (-b + sq) / 2;
    const cand = [t1, t2].filter((t) => t > EPS).sort((x, y) => x - y);
    const full = (a2 - a1) >= 2 * Math.PI - 1e-6; // 整圆：跳过角度范围判定
    for (const t of cand) {
      const point = add(origin, mul(dir, t));
      const normal = norm(sub(point, c));
      if (full) return { t, point, normal };
      let ang = Math.atan2(point.y - c.y, point.x - c.x);
      if (angleInArc(ang, a1, a2, ccw)) {
        return { t, point, normal };
      }
    }
    return null;
  }

  /* ---------- 抛物面镜：几何定义（求交与绘制共用，保证完全一致） ---------- */
  // 顶点 p1、焦点 p2，轴 t = norm(p2-p1)，焦距 f = |p2-p1|，
  // 局部系：X 沿轴（顶点为 0），Y 沿横向；镜面 y² = 4fX，|Y| ≤ aperture。
  /* ---- 抛物面：由「两端点 + 拱高」定义（与 phydemo 的曲线定义一致） ----
     给定两端点 A=p1、B=p2 与弦中点处的有符号拱高 bulge=h，抛物面被唯一确定：
       · 顶点 V = 弦中点 M + nC·h      （nC 为弦法向）
       · 开口方向 axis = -sign(h)·nC   （从顶点指向弦）
       · 弦所在处 x = |h|，横向半宽 = L/2，由 y²=4fx ⇒ f = L² / (16|h|)
     于是「口径由两端点决定、弯曲程度由 h 决定」，且仍是严格抛物线（完美聚焦）。 */
  // 曲线类元件的「第三点」：p3 为唯一真相（自由点），bulge 只是派生量。
  // 有 p3 就用 p3 到弦的有符号垂距当拱高，否则退回 bulge（旧场景兼容）。
  function curveApexOf(obj) {
    if (obj.p3 && isFinite(obj.p3.x) && isFinite(obj.p3.y) && obj.p1 && obj.p2) {
      const L = Math.max(1e-6, dist(obj.p1, obj.p2));
      const nC = perp(mul(sub(obj.p2, obj.p1), 1 / L));
      return { p3: obj.p3, h: dot(sub(obj.p3, mid(obj.p1, obj.p2)), nC), hasP3: true };
    }
    return { p3: null, h: obj.bulge ?? 60, hasP3: false };
  }

  function parabolaFrame(obj) {
    const A = obj.p1, B = obj.p2;
    const L = Math.max(1e-6, dist(A, B));
    const dirC = norm(sub(B, A));          // 弦方向
    const nC = perp(dirC);                 // 弦法向
    const M = mid(A, B);
    const h = curveApexOf(obj).h;
    const g = Math.max(1e-6, Math.abs(h));
    const V = add(M, mul(nC, h));          // 顶点
    const axis = mul(nC, h >= 0 ? -1 : 1); // 开口方向
    const lateral = perp(axis);
    const f = (L * L) / (16 * g);          // 焦距（推导见上）
    return { A, B, L, M, dirC, nC, h, g, V, axis, lateral, f };
  }

  // 局部坐标：x 沿开口方向（0=顶点，g=弦），y 沿横向（±L/2 = 两端点）
  function parabolaPoint(obj, Y) {
    const { V, axis, lateral, f } = parabolaFrame(obj);
    const X = (Y * Y) / (4 * f);
    return add(V, add(mul(axis, X), mul(lateral, Y)));
  }

  // 采样点：一端 → 顶点 → 另一端，与求交、命中共用同一套几何
  function parabolaPoints(obj, n) {
    const { L } = parabolaFrame(obj);
    const N = n || 48;
    const pts = [];
    for (let i = 0; i <= N; i++) pts.push(parabolaPoint(obj, -L / 2 + (L * i) / N));
    return pts;
  }

  function intersectParabola(obj, o, d) {
    const { V, axis, lateral, f, L } = parabolaFrame(obj);
    const O = sub(o, V);
    const Px = dot(O, axis), Py = dot(O, lateral);
    const Dx = dot(d, axis), Dy = dot(d, lateral);
    const A = Dy * Dy, B = 2 * (Py * Dy - 2 * f * Dx), C = Py * Py - 4 * f * Px;
    let cand = [];
    if (Math.abs(A) < EPS) {
      if (Math.abs(B) < EPS) return null;
      const tt = -C / B;
      if (tt > EPS) cand = [tt];
    } else {
      const disc = B * B - 4 * A * C;
      if (disc >= 0) {
        const sq = Math.sqrt(disc);
        cand = [(-B - sq) / (2 * A), (-B + sq) / (2 * A)].filter((x) => x > EPS);
      }
    }
    cand.sort((a, b) => a - b);
    const halfAp = L / 2 + 1e-9;
    for (const tt of cand) {
      const point = add(o, mul(d, tt));
      const local = sub(point, V);
      const X = dot(local, axis), Y = dot(local, lateral);
      if (X < -1e-9) continue;                  // 抛物面只在顶点前方存在
      if (Math.abs(Y) > halfAp) continue;       // 超出两端点：镜面到此为止
      // 法线 ∝ (-2f, Y)，必须用局部基 axis/lateral 组合回世界坐标
      let n = norm(add(mul(axis, -2 * f), mul(lateral, Y)));
      if (dot(d, n) > 0) n = mul(n, -1);
      return { t: tt, point, normal: n };
    }
    return null;
  }

  /* ---- 圆弧镜：由「两端点 + 拱高」定义（与抛物面镜完全同一套操作逻辑） ----
     两端点 A=p1、B=p2，弦长 L，弦中点处的有符号拱高 h=bulge。
     过 A、B 且拱高为 h 的圆唯一确定：
       半径  R = L²/(8|h|) + |h|/2
       圆心  C = M + nC·(h − sign(h)·R)   （恒在弦的中垂线上）
     弧从 A 经 P = M + nC·h 到 B，|h| ≤ L/2 时不超过半圆。
     求交、绘制、命中都用这一份几何，不会再出现"画的和算的不一致"。 */
  /* ---- 圆弧：支持两种定义 ----
     A) 三点 p1 / p3 / p2（p3 是弧上一点，方向自由 —— 与原版 ArcMirror 一致）
     B) 两端点 p1/p2 + 拱高 bulge（旧数据 / 快速拖动用，等价于 p3 落在弦法向上）
     两者都归一到同一套圆心 C / 半径 R / 角度区间，绘制、求交、命中共用。 */
  function arcFrame(obj) {
    const A = obj.p1, B = obj.p2;
    const L = Math.max(1e-6, dist(A, B));
    const dirC = norm(sub(B, A));
    const nC = perp(dirC);
    const M = mid(A, B);

    let C, R, P, flat = false, h = 0;
    if (obj.p3 && isFinite(obj.p3.x) && isFinite(obj.p3.y)) {
      P = obj.p3;
      const circ = threePointCircle(A, P, B);
      if (circ) { C = circ.c; R = circ.R; }
      else { flat = true; C = M; R = Infinity; }      // 三点共线 → 退化为直线
      h = dot(sub(P, M), nC);
    } else {
      h = obj.bulge ?? 60;
      const g = Math.max(0.5, Math.abs(h));
      R = (L * L) / (8 * g) + g / 2;
      const sg = h >= 0 ? 1 : -1;
      C = add(M, mul(nC, h - sg * R));
      P = add(M, mul(nC, h));                          // 弧顶
    }

    let a1 = 0, a2 = 0, am = 0, inc = true, sweep = 0;
    if (!flat) {
      a1 = Math.atan2(A.y - C.y, A.x - C.x);
      a2 = Math.atan2(B.y - C.y, B.x - C.x);
      am = Math.atan2(P.y - C.y, P.x - C.x);
      const TAU = Math.PI * 2;
      const nmod = (x) => { let v = x % TAU; if (v < 0) v += TAU; return v; };
      const sPlus = nmod(a2 - a1);            // 角度递增（atan2 方向）从 A 到 B 的跨度
      inc = nmod(am - a1) < sPlus;            // 递增方向经过弧顶
      sweep = inc ? sPlus : -(nmod(a1 - a2));
    }
    const g = Math.max(0, Math.abs(h));
    return { A, B, L, dirC, nC, M, h, g, R, C, P, a1, a2, am, inc, sweep, flat };
  }

  function arcPoint(obj, u) {
    const fr = arcFrame(obj);
    if (fr.flat) return add(fr.A, mul(sub(fr.B, fr.A), u));   // 共线：直线
    const ang = fr.a1 + fr.sweep * u;
    return add(fr.C, { x: fr.R * Math.cos(ang), y: fr.R * Math.sin(ang) });
  }

  // 采样点：A → 弧顶 → B（命中判定、包围盒与绘制同源）
  function arcPoints(obj, n) {
    const N = n || 48;
    const pts = [];
    for (let i = 0; i <= N; i++) pts.push(arcPoint(obj, i / N));
    return pts;
  }

  function intersectArcMirror(obj, o, d) {
    const fr = arcFrame(obj);
    if (fr.flat) return intersectSegment(o, d, fr.A, fr.B);   // 三点共线 → 直线镜
    const f = sub(o, fr.C);
    const b = 2 * dot(f, d);
    const cc = dot(f, f) - fr.R * fr.R;
    const disc = b * b - 4 * cc;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    const cand = [(-b - sq) / 2, (-b + sq) / 2].filter((t) => t > EPS).sort((x, y) => x - y);
    for (const tt of cand) {
      const point = add(o, mul(d, tt));
      const ang = Math.atan2(point.y - fr.C.y, point.x - fr.C.x);
      if (!angleInArc(ang, fr.a1, fr.a2, fr.inc)) continue;  // 弧段之外：不属于镜面
      let n = norm(sub(point, fr.C));
      if (dot(d, n) > 0) n = mul(n, -1);
      return { t: tt, point, normal: n };
    }
    return null;
  }

  function angleInArc(ang, a1, a2, ccw) {
    const TAU = Math.PI * 2;
    let s = ((a1 % TAU) + TAU) % TAU;
    let e = ((a2 % TAU) + TAU) % TAU;
    let x = ((ang % TAU) + TAU) % TAU;
    if (ccw) {
      if (e < s) e += TAU;
      if (x < s) x += TAU;
      return x >= s && x <= e;
    } else {
      if (e > s) e -= TAU;
      if (x > s) x -= TAU;
      return x <= s && x >= e;
    }
  }

  /* ===================== 通用路径：线段 + 圆弧 =====================
     顶点数组 verts = [{x, y, arc?}]，按顺序闭合。
     语义与原版一致：verts[i].arc === true 表示「verts[i-1] → verts[i] → verts[i+1]
     是一段经过 verts[i] 的圆弧」，此时 verts[i] 是弧中点而不是拐角。
     于是「多边形玻璃块（某些边做成圆弧）」与「球面透镜（两条球面）」共用同一套
     求交 / 内外判定 / 绘制，避免各写一份。 */
  const _segCache = new WeakMap();   // obj -> {sig, segs}

  // 三点定圆；共线时返回 null
  function threePointCircle(A, B, C) {
    const d = 2 * (A.x * (B.y - C.y) + B.x * (C.y - A.y) + C.x * (A.y - B.y));
    if (Math.abs(d) < 1e-9) return null;
    const a2 = A.x * A.x + A.y * A.y, b2 = B.x * B.x + B.y * B.y, c2 = C.x * C.x + C.y * C.y;
    const cx = (a2 * (B.y - C.y) + b2 * (C.y - A.y) + c2 * (A.y - B.y)) / d;
    const cy = (a2 * (C.x - B.x) + b2 * (A.x - C.x) + c2 * (B.x - A.x)) / d;
    const ctr = { x: cx, y: cy };
    return { c: ctr, R: dist(ctr, A) };
  }

  // 由「起点 / 弧中点 / 终点」得到 intersectArc 需要的角度区间
  function arcRange3(c, A, M, B) {
    const TAU = Math.PI * 2;
    const nm = (x) => { let v = x % TAU; if (v < 0) v += TAU; return v; };
    const a1 = Math.atan2(A.y - c.y, A.x - c.x);
    const a2 = Math.atan2(B.y - c.y, B.x - c.x);
    const am = Math.atan2(M.y - c.y, M.x - c.x);
    const inc = nm(am - a1) < nm(a2 - a1);
    return { a1, a2, ccw: inc };
  }

  /* 对每个 i，若 verts[i].arc 为真，说明 i 是弧中点：边是从 i-1 到 i+1 的圆弧；
     其余相邻点之间是直线段。两者合起来构成完整闭合路径。 */
  function buildPathSegments(verts) {
    const n = verts.length;
    const segs = [];
    if (n < 2) return segs;
    if (n === 2) {
      segs.push({ kind: 'line', a: pt(verts[0]), b: pt(verts[1]) });
      return segs;
    }
    const arcSet = new Set();
    for (let i = 0; i < n; i++) if (verts[i].arc) arcSet.add(i);
    const pushArc = (i0, iMid, i1) => {
      const pA = verts[(i0 + n) % n], M = verts[iMid], pB = verts[(i1 + n) % n];
      const circ = threePointCircle(pA, M, pB);
      if (!circ) { segs.push({ kind: 'line', a: pt(pA), b: pt(pB) }); return; }
      const rg = arcRange3(circ.c, pA, M, pB);
      segs.push({ kind: 'arc', a: pt(pA), b: pt(pB), center: circ.c, R: circ.R, a1: rg.a1, a2: rg.a2, ccw: rg.ccw, mid: pt(M) });
    };
    // 按顶点顺序遍历，保证段与段首尾相接（填充/描边都依赖这个顺序）
    for (let i = 0; i < n; i++) {
      if (arcSet.has(i)) continue;                 // 弧中点没有自己的出边
      const j = (i + 1) % n;
      if (arcSet.has(j)) {
        if (arcSet.has((j + 1) % n)) {             // 两个相邻弧中点：退化，按直线处理
          segs.push({ kind: 'line', a: pt(verts[i]), b: pt(verts[j]) });
        } else {
          pushArc(i, j, (j + 1) % n);
        }
      } else {
        segs.push({ kind: 'line', a: pt(verts[i]), b: pt(verts[j]) });
      }
    }
    return segs;
  }
  function pt(p) { return { x: p.x, y: p.y }; }

  function vertsSignature(verts) {
    let s = '';
    for (const v of verts) s += (Math.round(v.x * 1000) / 1000) + ',' + (Math.round(v.y * 1000) / 1000) + ',' + (v.arc ? 1 : 0) + ';';
    return s;
  }

  // 带缓存取段（同一帧内被每条射线反复调用，避免每束光线都重算圆）
  function getPathSegments(obj) {
    const key = obj.verts || obj.path;
    if (!key || !key.length) return [];
    return cachedSegments(obj, key);
  }

  function cachedSegments(obj, verts) {
    const sig = vertsSignature(verts);
    const hit = _segCache.get(obj);
    if (hit && hit.sig === sig) return hit.segs;
    const segs = buildPathSegments(verts);
    _segCache.set(obj, { sig, segs });
    return segs;
  }

  function intersectPath(obj, origin, dir, verts) {
    const segs = verts ? cachedSegments(obj, verts) : getPathSegments(obj);
    let best = null;
    for (const s of segs) {
      let h;
      if (s.kind === 'line') h = intersectSegment(origin, dir, s.a, s.b);
      else h = intersectArc(origin, dir, s.center, s.R, s.a1, s.a2, s.ccw);
      if (h && (!best || h.t < best.t)) best = { t: h.t, u: h.u, point: h.point, normal: h.normal, seg: s };
    }
    return best;
  }

  // 圆弧采样（绘制 / 内外判定用），每段按角度均分
  function arcSamplePoints(seg, n) {
    const pts = [];
    const TAU = Math.PI * 2;
    let span = seg.a2 - seg.a1;
    if (seg.ccw) { while (span < 0) span += TAU; }
    else { while (span > 0) span -= TAU; }
    for (let i = 0; i <= n; i++) {
      const a = seg.a1 + span * (i / n);
      pts.push({ x: seg.center.x + seg.R * Math.cos(a), y: seg.center.y + seg.R * Math.sin(a) });
    }
    return pts;
  }

  const ARC_DRAW_STEPS = 28;
  function pathPolyline(verts) {
    const segs = buildPathSegments(verts);
    const out = [];
    for (const s of segs) {
      const ps = s.kind === 'line' ? [s.a, s.b] : arcSamplePoints(s, ARC_DRAW_STEPS);
      for (let i = (out.length ? 1 : 0); i < ps.length; i++) out.push(ps[i]);
    }
    return out;
  }

  // 内外判定必须用「精确的段」而不是折线近似：
  // 折线把圆弧弦化后，弦与真圆弧之间有 ~R(1-cos(θ/2)) 的缝隙（默认参数下约 0.01），
  // 而入射判定用的探测点只回溯 1e-4，落在缝隙里就会把「玻璃内」误判成「玻璃外」，
  // 折射率比取反，出射光反而发散。这里直接对线段/圆弧做射线计数。
  function pointInPath(p, verts, obj) {
    if (!verts || verts.length < 3) return false;
    const segs = obj ? cachedSegments(obj, verts) : buildPathSegments(verts);
    return pointInSegments(p, segs);
  }

  // 射线计数：方向取一个非轴对齐的斜率，避免恰好穿过顶点造成重复计数
  const PIN_DIR = { x: 1, y: 0.41421356237309503 };
  function pointInSegments(p, segs) {
    let inside = false;
    for (const s of segs) {
      const h = s.kind === 'line'
        ? intersectSegment(p, PIN_DIR, s.a, s.b)
        : intersectArc(p, PIN_DIR, s.center, s.R, s.a1, s.a2, s.ccw);
      if (h) inside = !inside;
    }
    return inside;
  }

  /* ===================== 曲线采样（自定义/球面镜、透镜轮廓） ===================== */
  function quadBezier(p0, p1, p2, n) {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, a = 1 - t;
      pts.push({
        x: a * a * p0.x + 2 * a * t * p1.x + t * t * p2.x,
        y: a * a * p0.y + 2 * a * t * p1.y + t * t * p2.y,
      });
    }
    return pts;
  }

  // 自定义镜/玻璃：由 p1→p2 与垂直凸起 bulge 构造的二次贝塞尔折线（旧模型，保留兼容）
  function buildCurvePts(o, n) {
    n = n || 14;
    const t = norm(sub(o.p2, o.p1));
    const nrm = perp(t);
    const ctrl = add(mid(o.p1, o.p2), mul(nrm, 2 * (o.bulge ?? 40)));
    return quadBezier(o.p1, ctrl, o.p2, n);
  }

  /* ---- 自定义镜/玻璃：y = f(x) ----
     x 沿 p1→p2 归一化到 [-1, 1]，y 以半弦长 L/2 为单位，即
       世界点 = p1 + dir1·(ix) + dir2·(f(scaled_x)·L/2)
     与原版 CustomMirror / CustomGlass 的坐标约定完全一致，同一个 f(x) 两边通用。 */
  const _fnCache = new WeakMap();    // obj -> {sig, pts}

  function fnCurvePoints(o) {
    const sig = [o.p1.x, o.p1.y, o.p2.x, o.p2.y, o.eqn || '', o.sampleStep ?? 3].join('|');
    const hit = _fnCache.get(o);
    if (hit && hit.sig === sig) return hit.pts;
    const pts = [];
    const L = Math.max(1e-6, dist(o.p1, o.p2));
    const dir1 = norm(sub(o.p2, o.p1));
    const dir2 = perp(dir1);
    const x0 = L / 2;
    const step = Math.max(0.5, o.sampleStep ?? 3);       // 世界单位/段
    const N = Math.max(8, Math.min(1600, Math.round(L / step)));
    let fn;
    try { fn = compileExpr(o.eqn || '0'); }
    catch (e) { o._curveError = 'f(x)：' + e.message; _fnCache.set(o, { sig, pts }); return pts; }
    let bad = null;
    for (let i = 0; i <= N; i++) {
      const ix = (i / N) * L;
      const sx = (2 * (ix - x0)) / L;
      let sy;
      try { sy = fn({ x: sx }); } catch (e) { bad = e.message; continue; }
      if (!isFinite(sy)) { bad = '结果不是有限数值'; continue; }
      const y = sy * L / 2;
      pts.push({ x: o.p1.x + dir1.x * ix + dir2.x * y, y: o.p1.y + dir1.y * ix + dir2.y * y });
    }
    o._curveError = (!pts.length && bad) ? ('f(x)：' + bad) : null;
    _fnCache.set(o, { sig, pts });
    return pts;
  }

  // 曲线 + 弦 → 闭合多边形（自定义玻璃用）
  function fnCurveVerts(o) {
    const pts = fnCurvePoints(o);
    return pts.concat([{ x: o.p1.x, y: o.p1.y }]);
  }

  /* ---- 参数曲线：pieces = [{eqnX, eqnY, tMin, tMax, tStep}] ---- */
  const _paramCache = new WeakMap();

  function paramCurvePoints(o) {
    const sig = JSON.stringify(o.pieces || []) + '|' + JSON.stringify(o.origin || {});
    const hit = _paramCache.get(o);
    if (hit && hit.sig === sig) return hit.pts;
    const origin = o.origin || { x: 0, y: 0 };
    const pts = [];
    let err = null;
    for (const pc of (o.pieces || [])) {
      const tMin = pc.tMin ?? 0, tMax = pc.tMax ?? (2 * Math.PI);
      const step = pc.tStep > 1e-9 ? pc.tStep : 0.01;
      const N = Math.max(2, Math.min(3000, Math.ceil(Math.abs(tMax - tMin) / step)));
      let fx, fy;
      try {
        fx = compileExpr(pc.eqnX || '0');
        fy = compileExpr(pc.eqnY || '0');
      } catch (e) { err = e.message; continue; }
      for (let i = 0; i <= N; i++) {
        const t = tMin + (tMax - tMin) * (i / N);
        try {
          const x = fx({ t }), y = fy({ t });
          if (!isFinite(x) || !isFinite(y)) { err = '结果不是有限数值'; continue; }
          pts.push({ x: origin.x + x, y: origin.y + y });
        } catch (e) { err = e.message; }
      }
    }
    o._curveError = (!pts.length && err) ? ('参数方程：' + err) : null;
    _paramCache.set(o, { sig, pts });
    return pts;
  }

  function paramCurveVerts(o) {
    const pts = paramCurvePoints(o);
    if (pts.length > 2) {
      const a = pts[0], b = pts[pts.length - 1];
      if (dist(a, b) > 1e-6) return pts;             // 未闭合也按闭合处理，交给 warning
    }
    return pts;
  }

  // 球面透镜轮廓：p1→p2 为光轴，两端各一条凸起弧（贝塞尔）围成闭合多边形（旧模型，保留兼容）
  function buildLensVerts(o) {
    if (o.verts && o.verts.length > 2) return o.verts;
    const t = norm(sub(o.p2, o.p1));
    const n = perp(t);
    const L = dist(o.p1, o.p2);
    const c = mid(o.p1, o.p2);
    const hF = o.heightF ?? 0.35 * L;
    const hB = o.heightB ?? 0.35 * L;
    const cF = add(c, mul(n, 2 * hF));
    const cB = add(c, mul(n, -2 * hB));
    const top = quadBezier(o.p1, cF, o.p2, 18);
    const bot = quadBezier(o.p2, cB, o.p1, 18);
    return top.concat(bot.slice(1));
  }

  /* ===================== 元件交互（光学作用） ===================== */

  function forwardNormal(t, u) {
    const n = perp(t);
    return dot(u, n) > 0 ? n : mul(n, -1);
  }

  /* ---------- 偏振：s/p 双通道功率 ----------
     与上游一致：每条射线带 brightness_s / brightness_p 两个标量功率（这里命名 bs/bp），
     反射与折射按菲涅耳 R_s / R_p 分别衰减；不做 Stokes 基旋转（上游同样如此）。
     brightness = bs + bp 始终成立，绘制、截断判据仍用总亮度。 */
  function polWeights(mode) {
    if (mode === 's') return { s: 1, p: 0 };
    if (mode === 'p') return { s: 0, p: 1 };
    return { s: 0.5, p: 0.5 };          // 未偏振（默认）
  }

  function raySP(ray) {
    const b = ray.brightness ?? 0;
    return {
      s: ray.bs !== undefined ? ray.bs : b * 0.5,
      p: ray.bp !== undefined ? ray.bp : b * 0.5,
    };
  }

  // 由元件的 polarization 字段得到 s/p 权重
  function sourceSP(obj, brightness) {
    const w = polWeights(obj.polarization);
    return { s: brightness * w.s, p: brightness * w.p };
  }

  // 给光源刚生成的射线补上 s/p 分量（就地写入）
  function applySourcePol(ray, obj) {
    const w = polWeights(obj.polarization);
    const b = ray.brightness ?? 0;
    ray.bs = b * w.s;
    ray.bp = b * w.p;
    return ray;
  }

  function makeChild(point, dir, ray, brightness, pol) {
    const d = norm(dir);
    const base = raySP(ray);
    let bs, bp;
    if (pol) { bs = pol.s; bp = pol.p; }
    else if (brightness === undefined) { bs = base.s; bp = base.p; }
    else {
      const k = (ray.brightness ?? 0) > 1e-12 ? brightness / ray.brightness : 0;
      bs = base.s * k; bp = base.p * k;
    }
    return {
      origin: add(point, mul(d, 1e-6)),
      dir: d,
      wavelength: ray.wavelength,
      brightness: brightness !== undefined ? brightness : bs + bp,
      bs, bp,
      depth: ray.depth + 1,
    };
  }

  // 关于表面的反射（通用：适用于线段/折线/圆弧表面）。
  // 物理上镜像反射等价于沿表面切线方向反射：r = u - 2(u·n)n（n 为表面法线）。
  function reflectAbout(ray, hit) {
    const u = norm(ray.dir);
    const r = sub(u, mul(hit.normal, 2 * dot(u, hit.normal)));
    return [makeChild(hit.point, r, ray)];
  }

  function idealLensInteract(ray, hit, obj) {
    const C = mid(obj.p1, obj.p2);
    const t = norm(sub(obj.p2, obj.p1));
    const u = norm(ray.dir);
    const a = forwardNormal(t, u);
    const h = dot(sub(hit.point, C), t);
    const slopeIn = dot(u, t) / (dot(u, a) || EPS);
    const slopeOut = slopeIn - h / obj.focalLength;
    const u2 = norm(add(mul(t, slopeOut), a));
    return [makeChild(hit.point, u2, ray)];
  }

  function idealMirrorInteract(ray, hit, obj) {
    const C = mid(obj.p1, obj.p2);
    const t = norm(sub(obj.p2, obj.p1));
    const u = norm(ray.dir);
    const a = forwardNormal(t, u);
    const h = dot(sub(hit.point, C), t);
    const slopeIn = dot(u, t) / (dot(u, a) || EPS);
    const slopeOut = slopeIn - h / obj.focalLength;
    let u2 = norm(add(mul(t, slopeOut), a));
    u2 = sub(mul(u2, 2 * dot(u2, t)), u2);
    return [makeChild(hit.point, u2, ray)];
  }

  function mirrorInteract(ray, hit, obj) {
    return reflectAbout(ray, hit);
  }

  function arcMirrorInteract(ray, hit, obj) {
    return reflectAbout(ray, hit);
  }

  // 抛物面镜：法线已由 intersectParabola 在世界坐标下给出，直接做镜面反射
  function parabolicMirrorInteract(ray, hit, obj) {
    return reflectAbout(ray, hit);
  }

  // 折射（Snell 向量式 + Fresnel 部分反射 + Cauchy 色散）
  function refractInteract(ray, hit, nMaterial, inMaterial, partialReflect) {
    const u = norm(ray.dir);
    let N = hit.normal;
    if (dot(u, N) > 0) N = mul(N, -1);
    const cos1 = -dot(u, N);
    const nIn = inMaterial ? nMaterial : 1;
    const nOut = inMaterial ? 1 : nMaterial;
    const n1 = nIn / nOut;
    const sp = raySP(ray);
    const sq1 = 1 - n1 * n1 * (1 - cos1 * cos1);
    if (sq1 < 0) {
      // 全内反射：s、p 均 100% 反射
      const r = add(u, mul(N, 2 * cos1));
      return [makeChild(hit.point, norm(r), ray, sp.s + sp.p, sp)];
    }
    const cos2 = Math.sqrt(sq1);
    const uT = norm(add(mul(u, n1), mul(N, n1 * cos1 - cos2)));
    let Rs = 0, Rp = 0;
    if (partialReflect) {
      Rs = Math.pow((n1 * cos1 - cos2) / (n1 * cos1 + cos2), 2);
      Rp = Math.pow((n1 * cos2 - cos1) / (n1 * cos2 + cos1), 2);
    }
    const children = [];
    const tS = sp.s * (1 - Rs), tP = sp.p * (1 - Rp);
    if (tS + tP > 0) children.push(makeChild(hit.point, uT, ray, tS + tP, { s: tS, p: tP }));
    const rS = sp.s * Rs, rP = sp.p * Rp;
    if (rS + rP > 1e-9) {
      const r = add(u, mul(N, 2 * cos1));
      children.push(makeChild(hit.point, norm(r), ray, rS + rP, { s: rS, p: rP }));
    }
    return children;
  }

  function beamSplitterInteract(ray, hit, obj) {
    const t = norm(sub(obj.p2, obj.p1));
    const u = norm(ray.dir);
    const T = obj.transRatio;
    const refl = sub(mul(t, 2 * dot(u, t)), u);
    return [
      makeChild(hit.point, refl, ray, ray.brightness * (1 - T)),
      makeChild(hit.point, u, ray, ray.brightness * T),
    ];
  }

  function gratingInteract(ray, hit, obj) {
    const u = norm(ray.dir);
    const t = norm(sub(obj.p2, obj.p1));
    let n_t = perp(t);
    if (dot(u, n_t) < 0) n_t = mul(n_t, -1);
    const s_i = dot(u, t);
    const d = 1e6 / obj.lineDensity;
    const lambda = ray.wavelength;
    const mMin = Math.ceil((-1 - s_i) * d / lambda);
    const mMax = Math.floor((1 - s_i) * d / lambda);
    const children = [];
    for (let m = mMin; m <= mMax; m++) {
      const s_m = s_i + m * lambda / d;
      if (Math.abs(s_m) > 1) continue;
      const root = Math.sqrt(1 - s_m * s_m);
      const dir = norm(add(mul(t, s_m), mul(n_t, root)));
      let intensity;
      if (obj.customBrightness) {
        const idx = m <= 0 ? -2 * m : 2 * m - 1;
        intensity = (obj.brightnesses && obj.brightnesses[idx]) || 0;
      } else {
        const slitWidth = obj.slitRatio * d;
        const phase = 2 * Math.PI * (slitWidth / lambda) * (s_i - s_m);
        const sinc = phase === 0 ? 1 : Math.sin(phase / 2) / (phase / 2);
        intensity = Math.pow(slitWidth / d, 2) * sinc * sinc;
      }
      if (intensity <= 0) continue;
      children.push(makeChild(hit.point, dir, ray, ray.brightness * intensity));
    }
    return children;
  }

  // 凹面光栅：在圆弧镜面上做反射式衍射
  function concaveGratingInteract(ray, hit, obj) {
    const u = norm(ray.dir);
    const t = norm(perp(hit.normal));     // 光栅切线
    let n_inc = hit.normal;
    if (dot(u, n_inc) > 0) n_inc = mul(n_inc, -1);
    const s_i = dot(u, t);
    const d = 1e6 / obj.lineDensity;
    const lambda = ray.wavelength;
    const mMin = Math.ceil((-1 - s_i) * d / lambda);
    const mMax = Math.floor((1 - s_i) * d / lambda);
    const children = [];
    for (let m = mMin; m <= mMax; m++) {
      const s_m = s_i + m * lambda / d;
      if (Math.abs(s_m) > 1) continue;
      const out = norm(add(mul(t, s_m), mul(n_inc, -Math.sqrt(1 - s_m * s_m))));
      let intensity;
      if (obj.customBrightness) {
        const idx = m <= 0 ? -2 * m : 2 * m - 1;
        intensity = (obj.brightnesses && obj.brightnesses[idx]) || 0;
      } else {
        const slitWidth = obj.slitRatio * d;
        const phase = 2 * Math.PI * (slitWidth / lambda) * (s_i - s_m);
        const sinc = phase === 0 ? 1 : Math.sin(phase / 2) / (phase / 2);
        intensity = Math.pow(slitWidth / d, 2) * sinc * sinc;
      }
      if (intensity <= 0) continue;
      children.push(makeChild(hit.point, out, ray, ray.brightness * intensity));
    }
    return children;
  }

  function defaultWavelengthOf(settings, obj) {
    return settings.simulateColors ? obj.wavelength : settings.defaultWavelength;
  }

  /* ===================== 表达式求值（math.js 子集） =====================
     目的：任意数值属性都能写公式，例如 focalLength = "R*2"、x = "100*cos(deg(30))"。
     只实现几何光学真正用得上的部分：+ - * / % ^、括号、常量、常用函数、隐式乘法（2pi）。
     变量从 scope 里取（普通对象），批次 5 的模块参数/变量将来直接注入这里。 */

  const EXPR_CACHE = new Map();

  const EXPR_CONSTS = { pi: Math.PI, e: Math.E, tau: Math.PI * 2, PI: Math.PI, E: Math.E };

  const EXPR_FUNCS = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan,
    asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
    sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
    sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, sign: Math.sign,
    exp: Math.exp, ln: Math.log, log: Math.log10, log10: Math.log10, log2: Math.log2,
    pow: Math.pow, min: Math.min, max: Math.max, hypot: Math.hypot,
    floor: Math.floor, ceil: Math.ceil, round: Math.round, trunc: Math.trunc,
    deg: (x) => x * Math.PI / 180,     // 角度 → 弧度
    todeg: (x) => x * 180 / Math.PI,   // 弧度 → 角度
  };

  function tokenizeExpr(src) {
    const out = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
      if ((c >= '0' && c <= '9') || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
        let j = i;
        while (j < src.length && /[0-9.]/.test(src[j])) j++;
        if (src[j] === 'e' || src[j] === 'E') {
          let k = j + 1;
          if (src[k] === '+' || src[k] === '-') k++;
          if (/[0-9]/.test(src[k] || '')) { j = k; while (j < src.length && /[0-9]/.test(src[j])) j++; }
        }
        const v = parseFloat(src.slice(i, j));
        if (!isFinite(v)) throw new Error('数字无效: ' + src.slice(i, j));
        out.push({ t: 'num', v });
        i = j; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let j = i;
        while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
        out.push({ t: 'name', v: src.slice(i, j) });
        i = j; continue;
      }
      if ('+-*/^%(),'.indexOf(c) >= 0) { out.push({ t: 'op', v: c }); i++; continue; }
      throw new Error('非法字符 "' + c + '"');
    }
    return out;
  }

  // 把表达式编译成 (scope) => number，同串缓存，重复渲染不重复解析
  function compileExpr(src) {
    const text = String(src);
    if (EXPR_CACHE.has(text)) return EXPR_CACHE.get(text);
    const toks = tokenizeExpr(text);
    let i = 0;
    const peek = () => toks[i];
    const isOp = (t, v) => !!t && t.t === 'op' && t.v === v;
    const startsPrimary = (t) => !!t && (t.t === 'num' || t.t === 'name' || isOp(t, '('));

    function parseExpr() {
      let left = parseTerm();
      for (;;) {
        const t = peek();
        if (!isOp(t, '+') && !isOp(t, '-')) break;
        i++;
        const L = left, R = parseTerm();
        left = t.v === '+' ? (s) => L(s) + R(s) : (s) => L(s) - R(s);
      }
      return left;
    }

    function parseTerm() {
      let left = parseUnary();
      for (;;) {
        const t = peek();
        if (isOp(t, '*') || isOp(t, '/') || isOp(t, '%')) {
          i++;
          const L = left, R = parseUnary(), op = t.v;
          left = op === '*' ? (s) => L(s) * R(s)
            : op === '/' ? (s) => L(s) / R(s)
              : (s) => L(s) % R(s);
        } else if (startsPrimary(t)) {
          // 隐式乘法：2pi、3(x+1)、2sin(x)
          const L = left, R = parseUnary();
          left = (s) => L(s) * R(s);
        } else break;
      }
      return left;
    }

    function parseUnary() {
      const t = peek();
      if (isOp(t, '-') || isOp(t, '+')) {
        i++;
        const v = parseUnary();
        return t.v === '-' ? (s) => -v(s) : v;
      }
      return parsePower();
    }

    function parsePower() {
      const base = parsePrimary();
      if (isOp(peek(), '^')) {
        i++;
        const e = parseUnary();          // 右结合，且允许 2^-1
        return (s) => Math.pow(base(s), e(s));
      }
      return base;
    }

    function parsePrimary() {
      const t = peek();
      if (!t) throw new Error('表达式意外结束');
      if (t.t === 'num') { i++; const v = t.v; return () => v; }
      if (t.t === 'name') {
        i++;
        const name = t.v;
        if (isOp(peek(), '(')) {
          i++;
          const args = [];
          if (!isOp(peek(), ')')) {
            for (;;) {
              args.push(parseExpr());
              if (isOp(peek(), ',')) { i++; continue; }
              break;
            }
          }
          if (!isOp(peek(), ')')) throw new Error('缺少右括号');
          i++;
          const fn = EXPR_FUNCS[name];
          if (!fn) throw new Error('未知函数 ' + name);
          return (s) => fn.apply(null, args.map(a => a(s)));
        }
        return (s) => {
          if (s && typeof s[name] === 'number') return s[name];
          if (name in EXPR_CONSTS) return EXPR_CONSTS[name];
          throw new Error('未知变量 ' + name);
        };
      }
      if (isOp(t, '(')) {
        i++;
        const v = parseExpr();
        if (!isOp(peek(), ')')) throw new Error('缺少右括号');
        i++;
        return v;
      }
      throw new Error('无法识别 "' + t.v + '"');
    }

    const fn = parseExpr();
    if (i < toks.length) throw new Error('多余的 "' + toks[i].v + '"');

    const compiled = (scope) => {
      const v = fn(scope || {});
      if (typeof v !== 'number' || !isFinite(v)) throw new Error('结果不是有限数值');
      return v;
    };
    EXPR_CACHE.set(text, compiled);
    return compiled;
  }

  /* ---------- 对象数值属性的表达式绑定 ----------
     obj._expr = { '焦距': 'R*2' } 或 { 'rot': { src: 'a+30', mul: Math.PI/180 } }
     mul 用于「界面单位≠内部单位」的字段（如度→弧度）。 */
  function pathGet(o, key) {
    let t = o;
    for (const k of key.split('.')) { if (t == null) return undefined; t = t[k]; }
    return t;
  }
  function pathSet(o, key, v) {
    const ks = key.split('.');
    let t = o;
    for (let i = 0; i < ks.length - 1; i++) { if (t[ks[i]] == null) return false; t = t[ks[i]]; }
    t[ks[ks.length - 1]] = v;
    return true;
  }

  // 把公式重新算一遍写回数值属性；失败的保留上一次的值并写进 obj.error
  function resolveExpressions(objects, scope) {
    for (const o of objects) {
      if (!o) continue;
      if (!o._expr || !Object.keys(o._expr).length) {
        // 没有公式的对象不该残留上一次的公式错误（目前 o.error 只有公式会产生）
        if (o.error) o.error = null;
        continue;
      }
      const keys = Object.keys(o._expr);
      const errs = [];
      for (const k of keys) {
        const e = o._expr[k];
        const src = (e && typeof e === 'object') ? e.src : e;
        const mul = (e && typeof e === 'object' && typeof e.mul === 'number') ? e.mul : 1;
        if (src === '' || src == null) continue;
        try {
          pathSet(o, k, compileExpr(src)(scope) * mul);
        } catch (err) {
          errs.push(k + ': ' + err.message);
        }
      }
      o.error = errs.length ? errs.join('；') : null;
    }
    return objects;
  }

  /* ===================== 派生几何同步 =====================
     有些元件的形状由少量参数（厚度、口径、曲率半径）推出，不适合让用户手改顶点。
     这些顶点在每次追踪 / 绘制前统一算一次写回对象，后面的求交、命中、绘制都读同一份。 */
  // 球面透镜：p1/p2 为光轴上两个顶点（中心厚度 = |p2-p1|），口径沿法向 ±height。
  // 曲率半径带符号：r1>0 表示左表面球心在 +axis 侧（凸向左），r2<0 表示右表面凸向右。
  const LENS_SAG_EPS = 1e-9;

  function lensSagitta(r, H) {
    if (!isFinite(r) || Math.abs(r) < 1e-9) return 0;         // 平面
    if (Math.abs(r) < H) return null;                          // 半径小于口径：无解
    return r - Math.sign(r) * Math.sqrt(Math.max(0, r * r - H * H));
  }

  function sphericalLensVerts(o) {
    const axis = norm(sub(o.p2, o.p1));
    const n = perp(axis);
    const H = Math.max(1, o.height ?? 40);
    const r1 = o.r1 ?? Infinity, r2 = o.r2 ?? Infinity;
    const s1 = lensSagitta(r1, H), s2 = lensSagitta(r2, H);
    if (s1 === null || s2 === null) return null;
    const P1 = o.p1, P2 = o.p2;
    const e1 = add(P1, mul(axis, s1));      // 左表面边缘所在的平面
    const e2 = add(P2, mul(axis, s2));      // 右表面边缘所在的平面
    return [
      { ...add(e1, mul(n, H)) },            // 0 左上
      { ...add(e2, mul(n, H)) },            // 1 右上
      { x: P2.x, y: P2.y, arc: true },      // 2 右顶点（弧中点）
      { ...add(e2, mul(n, -H)) },           // 3 右下
      { ...add(e1, mul(n, -H)) },           // 4 左下
      { x: P1.x, y: P1.y, arc: true },      // 5 左顶点（弧中点）
    ];
  }

  // 由焦距反推对称双凸面形（薄透镜近似，边缘厚度仍按真实矢高算）
  function lensRadiiFromFocal(f, n) {
    const R = 2 * (n - 1) * Math.abs(f);
    const sgn = f >= 0 ? 1 : -1;
    return { r1: sgn * R, r2: -sgn * R };
  }

  function syncDerivedGeometry(objects) {
    for (const o of objects) {
      if (!o) continue;
      switch (o.type) {
        case 'parabolicMirror':
        case 'arcMirror': {
          // 拱高是派生量：跟着 p1/p2/p3 走
          const ap = curveApexOf(o);
          if (ap.hasP3) o.bulge = ap.h;
          break;
        }
        case 'sphericalLens': {
          if (o.defBy === 'F' && isFinite(o.focalLength)) {
            const rr = lensRadiiFromFocal(o.focalLength, o.refIndex ?? 1.5);
            o.r1 = rr.r1; o.r2 = rr.r2;
          }
          const v = sphericalLensVerts(o);
          if (v) { o.verts = v; o.vertsValid = true; }
          else { o.verts = null; o.vertsValid = false; }
          break;
        }
        default: break;
      }
    }
    return objects;
  }

  /* ===================== 元件工厂 ===================== */
  const TYPES = {};

  function reg(key, def) { TYPES[key] = def; }

  /* ---------------- 光源 ---------------- */
  reg('singleRay', {
    cat: 'lightSource', placement: 'line', icon: '→', label: '单光线',
    create: (p = {}) => ({
      type: 'singleRay', isSource: true,
      p1: p.p1 || { x: -300, y: 0 }, p2: p.p2 || { x: -200, y: 0 },
      brightness: p.brightness ?? 1, wavelength: p.wavelength ?? 550,
      polarization: p.polarization ?? 'unpolarized',
      emit(S) {
        const dir = norm(sub(this.p2, this.p1));
        return [applySourcePol({ origin: this.p1, dir, wavelength: defaultWavelengthOf(S, this), brightness: this.brightness }, this)];
      },
      intersect() { return null; }, interact() { return []; },
    }),
  });

  reg('beam', {
    cat: 'lightSource', placement: 'line', icon: '≡', label: '光束',
    create: (p = {}) => ({
      type: 'beam', isSource: true,
      p1: p.p1 || { x: -300, y: -50 }, p2: p.p2 || { x: -300, y: 50 },
      brightness: p.brightness ?? 1, wavelength: p.wavelength ?? 550,
      polarization: p.polarization ?? 'unpolarized',
      emisAngle: p.emisAngle ?? 0, lambert: p.lambert ?? false,
      emit(S) {
        const A = this.p1, B = this.p2, L = dist(A, B), t = norm(sub(B, A));
        let dir0 = perp(t);
        const Npos = Math.max(1, Math.round(L * S.rayDensity));
        const half = (this.emisAngle * Math.PI) / 180 * 0.5;
        const angStep = (2 * Math.PI) / Math.round(S.rayDensity * 500);
        const wl = defaultWavelengthOf(S, this);
        const rays = [];
        const push = (pos, dir, br) => rays.push(applySourcePol({ origin: pos, dir, wavelength: wl, brightness: br }, this));
        for (let i = 0; i < Npos; i++) {
          const pos = add(A, mul(t, ((i + 0.5) / Npos) * L));
          if (half <= 0) {
            push(pos, dir0, this.brightness / Npos);
          } else {
            const maxK = Math.floor(half / angStep);
            const denom = Npos * (1 + 2 * maxK);
            for (let ang = -half; ang <= half + 1e-9; ang += angStep) {
              const d = rotate(dir0, ang);
              const lam = this.lambert ? Math.max(0, Math.cos(ang)) : 1;
              push(pos, d, (this.brightness / denom) * lam);
            }
          }
        }
        return rays;
      },
      intersect() { return null; }, interact() { return []; },
    }),
  });

  reg('pointSource', {
    cat: 'lightSource', placement: 'point', icon: '●', label: '点光源',
    create: (p = {}) => ({
      type: 'pointSource', isSource: true,
      x: p.x ?? -300, y: p.y ?? 0, brightness: p.brightness ?? 1, wavelength: p.wavelength ?? 550,
      polarization: p.polarization ?? 'unpolarized',
      // rot: 朝向角(°)；spread: 发散角(°)。默认 360° 全向，行为与旧版一致。
      rot: p.rot ?? 0, spread: p.spread ?? 360,
      aimAngle() { return (this.rot || 0) * Math.PI / 180; },
      emit(S) {
        const N = Math.max(1, Math.round(S.rayDensity * 500));
        const wl = defaultWavelengthOf(S, this);
        const spread = Math.max(0, Math.min(360, this.spread ?? 360));
        const rot = (this.rot || 0) * Math.PI / 180;
        const rays = [];
        const push = (dir, br) => rays.push(applySourcePol({ origin: { x: this.x, y: this.y }, dir, wavelength: wl, brightness: br }, this));
        if (spread >= 360 - 1e-9) {
          for (let i = 0; i < N; i++) {
            const ang = (i * 2 * Math.PI) / N;
            push({ x: Math.sin(ang), y: Math.cos(ang) }, Math.min(this.brightness / N, 1));
          }
        } else {
          const half = (spread * Math.PI / 180) / 2;
          const a1 = rot - half, a2 = rot + half;
          for (let i = 0; i < N; i++) {
            const ang = a1 + (a2 - a1) * (i / (N - 1 || 1));
            push({ x: Math.sin(ang), y: Math.cos(ang) }, Math.min(this.brightness / N, 1));
          }
        }
        return rays;
      },
      intersect() { return null; }, interact() { return []; },
    }),
  });

  reg('angleSource', {
    cat: 'lightSource', more: true, placement: 'point', icon: '◔', label: '角度光源',
    create: (p = {}) => {
      // rot：中心朝向角(°)；spread：总张角(°)。兼容旧数据里的 a1/a2。
      let rot = p.rot, spread = p.spread;
      if (rot === undefined && p.a1 !== undefined) {
        rot = ((p.a1 ?? -60) + (p.a2 ?? 60)) / 2;
        spread = Math.abs((p.a2 ?? 60) - (p.a1 ?? -60));
      }
      return {
        type: 'angleSource', isSource: true,
        x: p.x ?? -300, y: p.y ?? 0, brightness: p.brightness ?? 1, wavelength: p.wavelength ?? 550,
        polarization: p.polarization ?? 'unpolarized',
        rot: rot ?? 0, spread: spread ?? 120,
        aimAngle() { return (this.rot || 0) * Math.PI / 180; },
        emit(S) {
          const N = Math.max(1, Math.round(S.rayDensity * 500));
          const wl = defaultWavelengthOf(S, this);
          const rot = (this.rot || 0) * Math.PI / 180;
          const half = Math.max(1, Math.min(360, this.spread ?? 120)) * Math.PI / 360;
          const a1 = rot - half, a2 = rot + half;
          const rays = [];
          for (let i = 0; i < N; i++) {
            const ang = N === 1 ? rot : a1 + (a2 - a1) * (i / (N - 1));
            const dir = { x: Math.sin(ang), y: Math.cos(ang) };
            rays.push(applySourcePol({ origin: { x: this.x, y: this.y }, dir, wavelength: wl, brightness: Math.min(this.brightness / N, 1) }, this));
          }
          return rays;
        },
        intersect() { return null; }, interact() { return []; },
      };
    },
  });

  /* ---------------- 镜 ---------------- */
  reg('mirror', {
    cat: 'mirror', placement: 'line', icon: '│', label: '平面镜',
    create: (p = {}) => ({
      type: 'mirror',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 },
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      interact(ray, hit) { return mirrorInteract(ray, hit, this); },
    }),
  });

  reg('arcMirror', {
    cat: 'mirror', placement: 'curve', icon: '⌒', label: '圆弧镜',
    create: (p = {}) => {
      const o = {
        type: 'arcMirror',
        // p1/p2 = 镜面两端；p3 = 弧上一点（决定圆心，可偏离弦法向 → 斜置圆弧）
        p1: p.p1 || { x: -100, y: 0 }, p2: p.p2 || { x: 100, y: 0 },
        p3: p.p3 || null,
        bulge: p.bulge ?? 60,
        intersect(oo, d) { return intersectArcMirror(this, oo, d); },
        interact(ray, hit) { return arcMirrorInteract(ray, hit, this); },
      };
      // 兼容旧场景（center + radius + a1/a2）：换算成两端点 + 拱高
      if (!p.p1 && p.center && p.radius) {
        const R = p.radius, C = p.center;
        const a1 = p.a1 ?? -Math.PI / 3, a2 = p.a2 ?? Math.PI / 3;
        const A = { x: C.x + R * Math.cos(a1), y: C.y + R * Math.sin(a1) };
        const B = { x: C.x + R * Math.cos(a2), y: C.y + R * Math.sin(a2) };
        const dirC = norm(sub(B, A)), nC = perp(dirC), M = mid(A, B);
        const am = a1 + (a2 - a1) / 2;
        const P = { x: C.x + R * Math.cos(am), y: C.y + R * Math.sin(am) };
        o.p1 = A; o.p2 = B; o.bulge = dot(sub(P, M), nC) || 60;
      }
      // 旧数据只有 bulge：把 p3 补齐到弦法向上，之后一律走三点
      if (!o.p3) {
        const M = mid(o.p1, o.p2), nC = perp(norm(sub(o.p2, o.p1)));
        o.p3 = add(M, mul(nC, o.bulge ?? 60));
      }
      return o;
    },
  });

  reg('parabolicMirror', {
    cat: 'mirror', placement: 'curve', icon: '⌣', label: '抛物面镜',
    create: (p = {}) => {
      const A = p.p1 || { x: -100, y: 0 }, B = p.p2 || { x: 100, y: 0 };
      // p1/p2 = 镜面两端；p3 = 顶点（自由第三点，但抛物面必须关于轴对称，
      // 所以初始化时把 p3 放到弦法向上；拖动时取鼠标到弦的垂距）
      let P3 = p.p3;
      if (!P3 || !isFinite(P3.x)) {
        const L = Math.max(1e-6, dist(A, B));
        const nC = perp(mul(sub(B, A), 1 / L));
        P3 = add(mid(A, B), mul(nC, p.bulge ?? 60));
      }
      return {
        type: 'parabolicMirror',
        p1: { x: A.x, y: A.y }, p2: { x: B.x, y: B.y }, p3: { x: P3.x, y: P3.y },
        bulge: p.bulge ?? 60,
        intersect(o, d) { return intersectParabola(this, o, d); },
        interact(ray, hit) { return parabolicMirrorInteract(ray, hit, this); },
      };
    },
  });

  reg('idealMirror', {
    cat: 'mirror', more: false, placement: 'line', icon: '×', label: '理想镜',
    create: (p = {}) => ({
      type: 'idealMirror',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 }, focalLength: p.focalLength ?? 100,
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      interact(ray, hit) { return idealMirrorInteract(ray, hit, this); },
    }),
  });

  reg('beamSplitter', {
    cat: 'mirror', placement: 'line', icon: '▦', label: '分束镜',
    create: (p = {}) => ({
      type: 'beamSplitter',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 }, transRatio: p.transRatio ?? 0.5,
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      interact(ray, hit) { return beamSplitterInteract(ray, hit, this); },
    }),
  });

  reg('customMirror', {
    cat: 'mirror', more: true, placement: 'line', icon: '∿', label: '自定义镜 y=f(x)',
    create: (p = {}) => ({
      type: 'customMirror',
      p1: p.p1 || { x: -80, y: 0 }, p2: p.p2 || { x: 80, y: 0 },
      // x 沿 p1→p2 归一化到 [-1,1]，y 以半弦长为单位（与原版坐标约定一致）
      eqn: p.eqn ?? '0.5*sqrt(1-x^2)',
      sampleStep: p.sampleStep ?? 3,
      intersect(o, d) { return intersectPolyline(o, d, fnCurvePoints(this)); },
      interact(ray, hit) { return reflectAbout(ray, hit); },
    }),
  });

  reg('paramMirror', {
    cat: 'mirror', more: true, placement: 'point', icon: '⟳', label: '参数镜',
    create: (p = {}) => ({
      type: 'paramMirror',
      origin: p.origin || { x: 0, y: 0 },
      pieces: p.pieces || [{ eqnX: '50*cos(t)', eqnY: '50*sin(t)', tMin: 0, tMax: 2 * Math.PI, tStep: 0.02 }],
      intersect(o, d) { return intersectPolyline(o, d, paramCurvePoints(this)); },
      interact(ray, hit) { return reflectAbout(ray, hit); },
    }),
  });

  reg('curveMirror', {
    cat: 'mirror', more: true, placement: 'curve', icon: '∿', label: '曲线镜',
    create: (p = {}) => ({
      type: 'curveMirror',
      p1: p.p1 || { x: -80, y: 0 }, p2: p.p2 || { x: 80, y: 40 }, bulge: p.bulge ?? 60,
      intersect(o, d) { return intersectPolyline(o, d, buildCurvePts(this)); },
      interact(ray, hit) { return reflectAbout(ray, hit); },
    }),
  });

  reg('concaveDiffractionGrating', {
    cat: 'mirror', more: true, placement: 'centerR', icon: '⌇', label: '凹面光栅',
    create: (p = {}) => ({
      type: 'concaveDiffractionGrating',
      center: p.center || { x: 0, y: 0 }, radius: p.radius ?? 100,
      a1: p.a1 ?? -Math.PI / 3, a2: p.a2 ?? Math.PI / 3, ccw: p.ccw ?? true,
      lineDensity: p.lineDensity ?? 1000, slitRatio: p.slitRatio ?? 0.5,
      customBrightness: p.customBrightness ?? false, brightnesses: p.brightnesses ?? [1, 0.5, 0.5],
      intersect(o, d) { return intersectArc(o, d, this.center, this.radius, this.a1, this.a2, this.ccw); },
      interact(ray, hit) { return concaveGratingInteract(ray, hit, this); },
    }),
  });

  /* ---------------- 玻璃 ---------------- */
  reg('planeInterface', {
    cat: 'glass', placement: 'line', icon: '▭', label: '平面玻璃',
    create: (p = {}) => ({
      type: 'planeInterface',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 },
      refIndex: p.refIndex ?? 1.5, cauchyB: p.cauchyB ?? 0.004, partialReflect: p.partialReflect ?? true,
      intersect(o, d) { return intersectLine(o, d, this.p1, this.p2); },
      interact(ray, hit, scene) {
        const t = norm(sub(this.p2, this.p1));
        const nL = perp(t);
        const prev = sub(hit.point, mul(norm(ray.dir), 1e-4));
        const inMaterial = dot(sub(prev, this.p1), nL) > 0;
        const nMat = ((scene && scene.settings) ? scene.settings.simulateColors : false)
          ? this.refIndex + this.cauchyB / (ray.wavelength * ray.wavelength * 1e-6)
          : this.refIndex;
        return refractInteract(ray, hit, nMat, inMaterial, this.partialReflect);
      },
    }),
  });

  reg('circleGlass', {
    cat: 'glass', placement: 'centerR', icon: '◯', label: '圆形玻璃',
    create: (p = {}) => ({
      type: 'circleGlass',
      center: p.center || { x: 0, y: 0 }, radius: p.radius ?? 60,
      refIndex: p.refIndex ?? 1.5, cauchyB: p.cauchyB ?? 0.004, partialReflect: p.partialReflect ?? true,
      intersect(o, d) { return intersectArc(o, d, this.center, this.radius, 0, Math.PI * 2, true); },
      interact(ray, hit, scene) {
        const prev = sub(hit.point, mul(norm(ray.dir), 1e-4));
        const inMaterial = dist(prev, this.center) < this.radius;
        const nMat = ((scene && scene.settings) ? scene.settings.simulateColors : false)
          ? this.refIndex + this.cauchyB / (ray.wavelength * ray.wavelength * 1e-6)
          : this.refIndex;
        return refractInteract(ray, hit, nMat, inMaterial, this.partialReflect);
      },
    }),
  });

  reg('glassBlock', {
    cat: 'glass', placement: 'box', icon: '▩', label: '玻璃块',
    // verts[i].arc === true 表示该顶点是圆弧中点（verts[i-1]→verts[i]→verts[i+1] 走圆弧），
    // 于是「多边形」与「带圆弧边的多边形」共用同一套几何。
    create: (p = {}) => ({
      type: 'glassBlock',
      verts: p.verts || [{ x: 0, y: -60 }, { x: 120, y: -60 }, { x: 120, y: 60 }, { x: 0, y: 60 }],
      refIndex: p.refIndex ?? 1.5, cauchyB: p.cauchyB ?? 0.004, partialReflect: p.partialReflect ?? true,
      intersect(o, d) { return intersectPath(this, o, d); },
      interact(ray, hit, scene) {
        const prev = sub(hit.point, mul(norm(ray.dir), 1e-4));
        const inMaterial = pointInPath(prev, this.verts, this);
        const nMat = ((scene && scene.settings) ? scene.settings.simulateColors : false)
          ? this.refIndex + this.cauchyB / (ray.wavelength * ray.wavelength * 1e-6)
          : this.refIndex;
        return refractInteract(ray, hit, nMat, inMaterial, this.partialReflect);
      },
    }),
  });

  reg('idealLens', {
    cat: 'glass', more: false, placement: 'line', icon: '⌐', label: '理想透镜',
    create: (p = {}) => ({
      type: 'idealLens',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 }, focalLength: p.focalLength ?? 100,
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      interact(ray, hit) { return idealLensInteract(ray, hit, this); },
    }),
  });

  reg('sphericalLens', {
    cat: 'glass', more: true, placement: 'axis', icon: '◑', label: '球面透镜',
    // 真球面：两个球面 + 两条边缘。p1/p2 是光轴上的前后顶点（中心厚度 = |p2-p1|），
    // 口径 = ±height，面形由 r1/r2 决定（或由焦距 f 反推），折射走真实球面 → 有球差。
    create: (p = {}) => ({
      type: 'sphericalLens',
      p1: p.p1 || { x: -30, y: 0 }, p2: p.p2 || { x: 30, y: 0 },
      height: p.height ?? 40,
      defBy: p.defBy ?? 'RR',
      r1: p.r1 ?? 100, r2: p.r2 ?? -100,
      focalLength: p.focalLength ?? 100,
      refIndex: p.refIndex ?? 1.5, cauchyB: p.cauchyB ?? 0.004, partialReflect: p.partialReflect ?? true,
      verts: p.verts || null,
      intersect(o, d) { return this.verts ? intersectPath(this, o, d) : null; },
      interact(ray, hit, scene) {
        if (!this.verts) return [];
        const prev = sub(hit.point, mul(norm(ray.dir), 1e-4));
        const inMaterial = pointInPath(prev, this.verts, this);
        const nMat = ((scene && scene.settings) ? scene.settings.simulateColors : false)
          ? this.refIndex + this.cauchyB / (ray.wavelength * ray.wavelength * 1e-6)
          : this.refIndex;
        return refractInteract(ray, hit, nMat, inMaterial, this.partialReflect);
      },
    }),
  });

  reg('customGlass', {
    cat: 'glass', more: true, placement: 'line', icon: '∿', label: '自定义玻璃 y=f(x)',
    create: (p = {}) => ({
      type: 'customGlass',
      p1: p.p1 || { x: -80, y: 0 }, p2: p.p2 || { x: 80, y: 0 },
      eqn: p.eqn ?? '0.5*sqrt(1-x^2)',
      sampleStep: p.sampleStep ?? 3,
      refIndex: p.refIndex ?? 1.5, cauchyB: p.cauchyB ?? 0.004, partialReflect: p.partialReflect ?? true,
      // 曲线 + 弦围成闭合区域，折射逻辑与玻璃块完全一致
      intersect(o, d) { return intersectPath(this, o, d, fnCurveVerts(this)); },
      interact(ray, hit, scene) {
        const prev = sub(hit.point, mul(norm(ray.dir), 1e-4));
        const inMaterial = pointInPath(prev, fnCurveVerts(this), this);
        const nMat = ((scene && scene.settings) ? scene.settings.simulateColors : false)
          ? this.refIndex + this.cauchyB / (ray.wavelength * ray.wavelength * 1e-6)
          : this.refIndex;
        return refractInteract(ray, hit, nMat, inMaterial, this.partialReflect);
      },
    }),
  });

  reg('paramGlass', {
    cat: 'glass', more: true, placement: 'point', icon: '⟳', label: '参数玻璃',
    create: (p = {}) => ({
      type: 'paramGlass',
      origin: p.origin || { x: 0, y: 0 },
      pieces: p.pieces || [{ eqnX: '50*cos(t)', eqnY: '50*sin(t)', tMin: 0, tMax: 2 * Math.PI, tStep: 0.02 }],
      refIndex: p.refIndex ?? 1.5, cauchyB: p.cauchyB ?? 0.004, partialReflect: p.partialReflect ?? true,
      intersect(o, d) { return intersectPath(this, o, d, paramCurveVerts(this)); },
      interact(ray, hit, scene) {
        const prev = sub(hit.point, mul(norm(ray.dir), 1e-4));
        const inMaterial = pointInPath(prev, paramCurveVerts(this), this);
        const nMat = ((scene && scene.settings) ? scene.settings.simulateColors : false)
          ? this.refIndex + this.cauchyB / (ray.wavelength * ray.wavelength * 1e-6)
          : this.refIndex;
        return refractInteract(ray, hit, nMat, inMaterial, this.partialReflect);
      },
    }),
  });

  /* ---------------- 阻挡 ---------------- */
  reg('blocker', {
    cat: 'blocker', placement: 'line', icon: '▮', label: '遮挡块',
    create: (p = {}) => ({
      type: 'blocker',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 },
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      interact() { return []; },
    }),
  });

  reg('circleBlocker', {
    cat: 'blocker', placement: 'centerR', icon: '●', label: '圆形遮挡',
    create: (p = {}) => ({
      type: 'circleBlocker',
      center: p.center || { x: 0, y: 0 }, radius: p.radius ?? 60,
      intersect(o, d) { return intersectArc(o, d, this.center, this.radius, 0, Math.PI * 2, true); },
      interact() { return []; },
    }),
  });

  reg('aperture', {
    cat: 'blocker', placement: 'line', icon: '⊓', label: '光阑',
    create: (p = {}) => ({
      type: 'aperture',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 }, gap: p.gap ?? 0.4,
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      interact(ray, hit) {
        const total = dist(this.p1, this.p2);
        if (Math.abs(hit.u - 0.5) * total <= (this.gap * total) / 2) {
          return [makeChild(hit.point, ray.dir, ray)]; // 缝隙内：通过
        }
        return []; // 遮挡
      },
    }),
  });

  reg('grating', {
    cat: 'blocker', more: false, placement: 'line', icon: '⫴', label: '衍射光栅',
    create: (p = {}) => ({
      type: 'grating',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 },
      lineDensity: p.lineDensity ?? 1000, slitRatio: p.slitRatio ?? 0.5,
      customBrightness: p.customBrightness ?? false, brightnesses: p.brightnesses ?? [1, 0.5, 0.5],
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      interact(ray, hit) { return gratingInteract(ray, hit, this); },
    }),
  });

  /* ---------------- 其他（非光学：标注/测量） ---------------- */
  function passiveDef(extra) {
    return Object.assign({
      passive: true,
      intersect() { return null; }, interact() { return []; },
    }, extra);
  }

  reg('ruler', {
    cat: 'other', placement: 'line', icon: '| |', label: '标尺',
    // p1 是零点，p2 定方向和长度；scaleInterval = 相邻细刻度间距（场景单位）
    create: (p = {}) => passiveDef({
      type: 'ruler', p1: p.p1 || { x: -100, y: 0 }, p2: p.p2 || { x: 100, y: 0 },
      scaleInterval: p.scaleInterval ?? 10,
      showNumbers: p.showNumbers ?? true,
    }),
  });

  reg('protractor', {
    cat: 'other', placement: 'centerR', icon: '◜', label: '量角器',
    // p1 = 圆心，p2 = 零点（0° 方向）；半径 = |p2-p1|。刻度沿逆时针为正（数学正向）
    create: (p = {}) => {
      let p1 = p.p1, p2 = p.p2;
      if (!p1) p1 = p.center ? { x: p.center.x, y: p.center.y } : { x: 0, y: 0 };
      if (!p2) {
        const R = p.radius ?? 90;
        const a = ((p.a1 ?? 0) * Math.PI) / 180;
        p2 = { x: p1.x + R * Math.cos(a), y: p1.y + R * Math.sin(a) };
      }
      return passiveDef({
        type: 'protractor', p1: { x: p1.x, y: p1.y }, p2: { x: p2.x, y: p2.y },
        step: p.step ?? 5, showNumbers: p.showNumbers ?? true,
      });
    },
  });

  reg('detector', {
    cat: 'other', placement: 'line', icon: '⊟', label: '探测器',
    create: (p = {}) => ({
      type: 'detector',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 },
      // 探测器不阻挡光：命中后原样透过，只记录到达该点的功率（s/p 分别记录）
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      interact(ray, hit, scene) {
        const sp = raySP(ray);
        if (scene && Array.isArray(scene.__hits)) {
          scene.__hits.push({
            obj: this, point: { x: hit.point.x, y: hit.point.y },
            s: sp.s, p: sp.p, brightness: sp.s + sp.p, wavelength: ray.wavelength,
          });
        }
        return [makeChild(hit.point, ray.dir, ray)];
      },
    }),
  });

  reg('textLabel', {
    cat: 'other', more: true, placement: 'point', icon: 'A', label: '文本',
    create: (p = {}) => passiveDef({
      type: 'textLabel', x: p.x ?? 0, y: p.y ?? 0,
      text: p.text ?? '文本',
      // size 是旧字段，保留兼容
      fontSize: p.fontSize ?? p.size ?? 24,
      font: p.font ?? 'sans-serif',
      fontStyle: p.fontStyle ?? 'Normal',
      alignment: p.alignment ?? 'left',
      smallCaps: p.smallCaps ?? false,
      angle: p.angle ?? 0,
      color: p.color ?? '#e6edf3',
    }),
  });

  reg('lineArrow', {
    cat: 'other', more: true, placement: 'line', icon: '→', label: '箭头',
    create: (p = {}) => passiveDef({
      type: 'lineArrow', p1: p.p1 || { x: -100, y: 0 }, p2: p.p2 || { x: 100, y: 0 },
      arrow: p.arrow ?? true, backArrow: p.backArrow ?? false,
      headSize: p.headSize ?? 12,
    }),
  });

  reg('drawing', {
    cat: 'other', more: true, placement: 'free', icon: '✎', label: '画笔',
    // strokes = [[{x,y}, ...], ...]：一次按下-拖动-抬起形成一条笔迹，可多笔
    create: (p = {}) => passiveDef({
      type: 'drawing',
      strokes: Array.isArray(p.strokes) && p.strokes.length ? p.strokes : [p.p1 && p.p2 ? [p.p1, p.p2] : []],
      width: p.width ?? 3,
      color: p.color ?? '#a9b6c7',
    }),
  });

  reg('customSurface', {
    cat: 'other', more: true, placement: 'curve', icon: '∿', label: '自定义曲面',
    create: (p = {}) => passiveDef({
      type: 'customSurface', p1: p.p1 || { x: -80, y: 0 }, p2: p.p2 || { x: 80, y: 0 }, bulge: p.bulge ?? 40,
    }),
  });

  /* ===================== 追踪主循环 ===================== */
  function trace(scene) {
    const S = scene.settings || {};
    // 公式属性在追踪前统一求解（几何、绘制、命中都会读到最新的数值）
    resolveExpressions(scene.objects || [], scene.scope);
    syncDerivedGeometry(scene.objects || []);
    const cutoff = S.cutoff ?? 0.01;
    const maxDepth = S.maxDepth ?? 40;
    const maxRays = S.maxRays ?? 20000;
    const FAR = S.far ?? 6000;
    const out = [];
    const queue = [];
    const hitLog = [];
    const ctx = Object.assign({}, scene, { __hits: hitLog });

    // src / idx 标记「第几个光源的第几条发射光线」：成像与观察者模式靠它认领相邻光线
    for (let si = 0; si < scene.objects.length; si++) {
      const o = scene.objects[si];
      if (o.isSource && typeof o.emit === 'function') {
        const seeds = o.emit(S) || [];
        for (let j = 0; j < seeds.length; j++) {
          const s = seeds[j];
          const sp = { s: s.bs !== undefined ? s.bs : s.brightness * 0.5, p: s.bp !== undefined ? s.bp : s.brightness * 0.5 };
          queue.push({
            path: [s.origin], origin: s.origin, dir: s.dir,
            wavelength: s.wavelength, brightness: s.brightness, bs: sp.s, bp: sp.p, depth: 0,
            src: si, idx: j,
          });
        }
      }
    }

    let n = 0;
    while (queue.length && n < maxRays) {
      const r = queue.shift();
      n++;
      if (r.brightness < cutoff) continue;
      if (r.depth >= maxDepth) {
        out.push({ points: [...r.path, add(r.origin, mul(r.dir, FAR))], wavelength: r.wavelength, brightness: r.brightness, bs: r.bs, bp: r.bp, src: r.src, idx: r.idx, escaped: true, depth: r.depth });
        continue;
      }
      let best = null;
      for (const o of scene.objects) {
        if (o.passive) continue;
        if (o.isSource) continue;
        if (typeof o.intersect !== 'function') continue;
        const h = o.intersect(r.origin, r.dir);
        if (h && h.t > 1e-6 && (!best || h.t < best.t)) best = { ...h, obj: o };
      }
      if (!best) {
        out.push({ points: [...r.path, add(r.origin, mul(r.dir, FAR))], wavelength: r.wavelength, brightness: r.brightness, bs: r.bs, bp: r.bp, src: r.src, idx: r.idx, escaped: true, depth: r.depth });
        continue;
      }
      const point = best.point;
      const children = best.obj.interact(
        { origin: r.origin, dir: r.dir, wavelength: r.wavelength, brightness: r.brightness, bs: r.bs, bp: r.bp, depth: r.depth },
        best, ctx
      );
      if (!children || children.length === 0) {
        out.push({ points: [...r.path, point], wavelength: r.wavelength, brightness: r.brightness, bs: r.bs, bp: r.bp, src: r.src, idx: r.idx, escaped: false, depth: r.depth });
        continue;
      }
      for (const c of children) {
        if (!c) continue;
        queue.push({
          path: [...r.path, point], origin: c.origin, dir: c.dir,
          wavelength: c.wavelength, brightness: c.brightness, bs: c.bs, bp: c.bp, depth: r.depth + 1,
          src: r.src, idx: r.idx,
        });
      }
    }
    return { rays: out, rayCount: n, hits: hitLog };
  }

  /* ===================== 视图模式：延长线 / 像点 / 观察者 =====================
     三种模式都建立在「把光线拆成段」上：
       · extended —— 每段向前后各自无限延长（虚线），露出虚像/本该去的方向；
       · images   —— 把同一光源的相邻两条光线的「末段」求交，交点即像点；
       · observer —— 只画穿过观察者瞳孔的光线，另加一条指向像点的蓝色视线。
     相邻关系用 trace() 记下的 src(光源序号) + idx(发射序号) 认领。 */

  function lineIntersectionX(a1, d1, a2, d2) {
    const den = cross(d1, d2);
    if (!isFinite(den) || Math.abs(den) < 1e-12) return null;
    const t = cross(sub(a2, a1), d2) / den;
    if (!isFinite(t)) return null;
    return add(a1, mul(d1, t));
  }

  // 光线折线 → 可绘制的段（带单位方向）
  function raySegments(ray) {
    const pts = (ray && ray.points) || [];
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p1 = pts[i], p2 = pts[i + 1];
      const L = dist(p1, p2);
      if (!(L > 1e-9)) continue;
      out.push({
        p1: { x: p1.x, y: p1.y }, p2: { x: p2.x, y: p2.y },
        dir: { x: (p2.x - p1.x) / L, y: (p2.y - p1.y) / L }, len: L,
        first: i === 0, last: i === pts.length - 2,
      });
    }
    return out;
  }

  /* 同一「光源 + 发射序号」可能因分束/部分反射产生多条终端光线，
     只取最亮的一条作为该方向上的代表，避免相邻配对时重复计数。 */
  function terminalRays(traced) {
    const map = new Map();
    for (const r of ((traced && traced.rays) || [])) {
      if (!r.points || r.points.length < 2) continue;
      const key = (r.src ?? 0) + ':' + (r.idx ?? 0);
      const cur = map.get(key);
      if (!cur || (r.brightness || 0) > (cur.brightness || 0)) map.set(key, r);
    }
    const arr = [...map.values()];
    arr.sort((a, b) => ((a.src ?? 0) - (b.src ?? 0)) || ((a.idx ?? 0) - (b.idx ?? 0)));
    return arr;
  }

  function terminalSegmentOf(ray) {
    const n = ray.points.length;
    const p1 = ray.points[n - 2], p2 = ray.points[n - 1];
    const L = dist(p1, p2);
    const dir = L > 1e-9 ? { x: (p2.x - p1.x) / L, y: (p2.y - p1.y) / L } : { x: 1, y: 0 };
    const escaped = !!ray.escaped;
    const endVec = escaped ? { x: dir.x, y: dir.y } : sub(p2, p1);
    return {
      src: ray.src ?? 0, idx: ray.idx ?? 0, p1, p2, dir, escaped,
      lenSq: escaped ? Infinity : dot(endVec, endVec),
      endVec, brightness: ray.brightness || 0, wavelength: ray.wavelength,
    };
  }

  /* 像点分类（与原版一致）：
       交点落在段起点后方   → 虚像（光线反向延长才相交）
       落在段内            → 实像（光线真正在此相交）
       落在段终点之外      → 虚物（交点被物体挡住了） */
  function classifyImage(seg, X) {
    const iv = sub(X, seg.p1);
    const d = dot(iv, seg.endVec);
    if (d < 0) return 'virtualImage';
    if (d < seg.lenSq) return 'realImage';
    return 'virtualObject';
  }

  /* 像点：opts.pixelTol = 相邻两次交点允许的跳变（世界单位，约 5 屏幕像素） */
  function computeImagePoints(traced, opts = {}) {
    const tol = opts.pixelTol ?? 5;
    const includeVirtualObject = opts.includeVirtualObject !== false;
    const segs = terminalRays(traced).map(terminalSegmentOf);
    const pts = [];
    let prev = null, prevX = null;
    for (const s of segs) {
      const adjacent = prev && prev.src === s.src && prev.idx + 1 === s.idx;
      if (!adjacent) { prev = s; prevX = null; continue; }
      const X = lineIntersectionX(prev.p1, prev.dir, s.p1, s.dir);
      if (X) {
        if (prevX && dist(X, prevX) < tol) {
          const type = classifyImage(s, X);
          if (type !== 'virtualObject' || includeVirtualObject) {
            pts.push({
              x: X.x, y: X.y, type,
              alpha: Math.min(1, 0.5 * ((s.brightness || 0) + (prev.brightness || 0))),
            });
          }
        }
        prevX = X;
      }
      prev = s;
    }
    return pts;
  }

  // 直线与圆的两个交点中，沿光线方向「先碰到」的那个（观察者瞳孔近侧）
  function nearCircleHit(seg, cx, cy, r) {
    const f = { x: seg.p1.x - cx, y: seg.p1.y - cy };
    const b = 2 * (f.x * seg.dir.x + f.y * seg.dir.y);
    const c = f.x * f.x + f.y * f.y - r * r;
    const disc = b * b - 4 * c;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    const t1 = (-b - sq) / 2, t2 = (-b + sq) / 2;
    const ts = [t1, t2].filter((t) => t >= -1e-9).sort((x, y) => x - y);
    if (!ts.length) return null;
    const t = ts[0];
    if (t > seg.len + 1e-9) return null;          // 瞳孔在光线够不到的地方
    return { x: seg.p1.x + seg.dir.x * t, y: seg.p1.y + seg.dir.y * t, t };
  }

  /* 观察者模式：返回 { seen: 瞳孔内的视线, images: 像点 }
     seen[i] = { from, to, dir, infinite } —— infinite 表示「朝 -dir 无限远」的虚线 */
  function computeObserved(traced, observer, opts = {}) {
    const tol = opts.pixelTol ?? 5;
    if (!observer) return { seen: [], images: [] };
    const cx = observer.x ?? observer.c?.x ?? 0;
    const cy = observer.y ?? observer.c?.y ?? 0;
    const r = observer.r ?? observer.radius ?? 30;
    const segs = terminalRays(traced).map(terminalSegmentOf);
    const seen = [], images = [];
    let prev = null, prevX = null;
    for (const s of segs) {
      const adj = prev && prev.src === s.src && prev.idx + 1 === s.idx;
      const X = adj ? lineIntersectionX(prev.p1, prev.dir, s.p1, s.dir) : null;
      const near = X && prevX && dist(X, prevX) < tol;
      const op = nearCircleHit(s, cx, cy, r);
      if (op) {
        const toOrigin = { x: s.p1.x - op.x, y: s.p1.y - op.y };
        const dOrig = Math.hypot(toOrigin.x, toOrigin.y);
        const dirToOrigin = dOrig > 1e-9 ? { x: toOrigin.x / dOrig, y: toOrigin.y / dOrig } : null;
        // 像点在「从瞳孔朝光源」这条射线上 = 光确实是从那个方向来的
        const towardImage = X && dirToOrigin &&
          dot(sub(X, op), dirToOrigin) > 0 &&
          Math.abs(cross(sub(X, op), dirToOrigin)) < Math.max(1e-6, 0.02 * dist(X, op));
        if (near && towardImage && dOrig > tol * 1e-2) {
          const type = classifyImage(s, X);
          if (type !== 'virtualObject') {
            images.push({ x: X.x, y: X.y, type, alpha: Math.min(1, s.brightness || 0) });
          }
          seen.push({ from: op, to: X, dir: null, infinite: false, brightness: s.brightness || 0 });
        } else if (dirToOrigin) {
          seen.push({ from: op, to: null, dir: dirToOrigin, infinite: true, brightness: s.brightness || 0 });
        }
      }
      prev = s;
      if (X) prevX = X;
    }
    return { seen, images };
  }

  /* ===================== 正确亮度：色调映射 =====================
     光层里累加出来的是「线性光」RGB，可以远大于 1。这里把它压回 0..1 的显示色。
     四种模式与原版（FloatColorRenderer 的片元着色器）一致：
       linear              超出 1 时按最大分量整体归一化 —— 保色相，高光趋白
       linearRGB           不归一化，逐通道截断 —— 容易过曝成白块
       reinhard            L' = L/(1+L) 做色调压缩 —— 高光柔和，适合亮度跨度大的场景
       colorizedIntensity  亮度 → 对数彩虹色阶 —— 用来看功率分布而不是"看到光"
     返回 [r, g, b, a]，均为 0..1（sRGB）。 */

  // 亮度 → 色阶（对数标尺，1 为基准）。低亮度端逐渐透明/变暗。
  function intensityRamp(v) {
    const stops = [
      [1e-7, 0.00, 0.00, 0.00],
      [1e-4, 0.30, 0.00, 0.30],   // 紫
      [1e-3, 0.00, 0.00, 1.00],   // 蓝
      [1e-2, 0.00, 1.00, 1.00],   // 青
      [1e-1, 0.00, 1.00, 0.00],   // 绿
      [1, 1.00, 1.00, 0.00],      // 黄
      [10, 1.00, 0.50, 0.00],     // 橙
      [100, 1.00, 0.00, 0.00],    // 红
    ];
    if (v <= stops[0][0]) return [0, 0, 0, 0];
    if (v >= stops[stops.length - 1][0]) return [1, 0, 0, 1];
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i], b = stops[i + 1];
      if (v <= b[0]) {
        const t = (Math.log(v) - Math.log(a[0])) / (Math.log(b[0]) - Math.log(a[0]));
        return [
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t,
          a[3] + (b[3] - a[3]) * t,
          1,
        ];
      }
    }
    return [1, 0, 0, 1];
  }

  /* gamma 1/2.2 查表：每帧要过百万像素，Math.pow 是这里的大头。
     0..4 的输入量化到 4096 级，肉眼看不出差别；超过 4 的（极少）退回真 pow。 */
  const GAMMA_MAX = 4;
  const GAMMA_LUT_N = 4096;
  const GAMMA_LUT = (() => {
    const a = new Float32Array(GAMMA_LUT_N + 1);
    for (let i = 0; i <= GAMMA_LUT_N; i++) a[i] = Math.pow((i / GAMMA_LUT_N) * GAMMA_MAX, 1 / 2.2);
    return a;
  })();
  function gammaFast(v) {
    if (!(v > 0)) return 0;
    if (v >= GAMMA_MAX) return Math.pow(v, 1 / 2.2);
    return GAMMA_LUT[(v * (GAMMA_LUT_N / GAMMA_MAX)) | 0];
  }

  /* 免分配的色调映射：结果写进 out（长度 ≥ 4）。
     颜色模式语义与 toneMapColor 完全一致，只是给渲染主循环用。 */
  function toneMapInto(out, mode, r, g, b) {
    const m = r > g ? (r > b ? r : b) : (g > b ? g : b);
    if (!(m > 0)) { out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 0; return out; }
    const mc = m > 1 ? 1 : m;
    switch (mode) {
      case 'linearRGB':
        out[0] = gammaFast(r); out[1] = gammaFast(g); out[2] = gammaFast(b);
        out[3] = gammaFast(mc);
        return out;
      case 'reinhard': {
        const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const k = 1 / (1 + L);
        out[0] = gammaFast(r * k); out[1] = gammaFast(g * k); out[2] = gammaFast(b * k);
        out[3] = gammaFast(mc);
        return out;
      }
      case 'colorizedIntensity': {
        const c = intensityRamp(m);
        out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; out[3] = 1;
        return out;
      }
      case 'linear':
      default: {
        const k = m > 1 ? 1 / m : 1;
        out[0] = gammaFast(r * k); out[1] = gammaFast(g * k); out[2] = gammaFast(b * k);
        out[3] = gammaFast(mc);
        return out;
      }
    }
  }

  function toneMapColor(mode, r, g, b) {
    const m = Math.max(r, g, b);
    if (!(m > 0)) return [0, 0, 0, 0];
    const g22 = (v) => Math.pow(Math.max(0, v), 1 / 2.2);
    switch (mode) {
      case 'linearRGB':
        return [g22(r), g22(g), g22(b), g22(Math.min(m, 1))];
      case 'reinhard': {
        const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const k = 1 / (1 + L);
        return [g22(r * k), g22(g * k), g22(b * k), g22(Math.min(m, 1))];
      }
      case 'colorizedIntensity': {
        const c = intensityRamp(m);
        return [c[0], c[1], c[2], c[3]];
      }
      case 'linear':
      default: {
        const k = m > 1 ? 1 / m : 1;
        return [g22(r * k), g22(g * k), g22(b * k), g22(Math.min(m, 1))];
      }
    }
  }

  /* 一条光线在光层里要累加的颜色（线性空间，未截断）。
     brightnessRel 是相对「单条满亮光线」的比例。
     对应原版 preprocessColor：色相分量先 gamma 到线性，再把最大分量提到强度值，
     于是亮度是线性叠加的，而色相在低亮度下也不会偏。 */
  function rayLinearColor(base, brightnessRel) {
    const rel = brightnessRel;
    if (!(rel > 0) || !base) return null;
    const m = Math.max(base[0] * rel, base[1] * rel, base[2] * rel);
    if (!(m > 0)) return null;
    const rr = Math.pow(base[0] * rel, 2.2);
    const gg = Math.pow(base[1] * rel, 2.2);
    const bb = Math.pow(base[2] * rel, 2.2);
    const maxLin = Math.max(rr, gg, bb);
    const ratio = maxLin > 0 ? m / maxLin : 0;
    return [rr * ratio, gg * ratio, bb * ratio];
  }

  /* ===================== 导出 ===================== */
  const Optics = {
    TYPES, trace, wavelengthToColor,
    compileExpr, resolveExpressions, pathGet, pathSet, EXPR_FUNCS, EXPR_CONSTS,
    syncDerivedGeometry, sphericalLensVerts, lensRadiiFromFocal, lensSagitta, curveApexOf,
    vec: { sub, add, mul, dot, cross, len, dist, norm, perp, mid, rotate },
    intersectSegment, intersectLine, intersectPolyline, intersectPolygon, intersectArc, pointInPolygon,
    buildCurvePts, buildLensVerts, quadBezier,
    threePointCircle, arcRange3, buildPathSegments, getPathSegments, intersectPath,
    pathPolyline, pointInPath, arcSamplePoints,
    fnCurvePoints, fnCurveVerts, paramCurvePoints, paramCurveVerts,
    parabolaFrame, parabolaPoint, parabolaPoints, intersectParabola,
    arcFrame, arcPoint, arcPoints, intersectArcMirror,
    idealLensInteract, mirrorInteract, refractInteract, gratingInteract, beamSplitterInteract,
    raySegments, terminalRays, computeImagePoints, computeObserved, classifyImage, lineIntersectionX, nearCircleHit,
    toneMapColor, toneMapInto, gammaFast, intensityRamp, rayLinearColor,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Optics;
  } else {
    global.Optics = Optics;
  }
})(typeof window !== 'undefined' ? window : this);
