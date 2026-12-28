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

  /* ============================== 向量工具 ==============================
     z 向上兼容：只有当操作数**带有非零 z** 时才产生 z 分量。
     这样 2D 场景里所有向量仍是 {x,y}（存档格式、deepEqual、绘制都不变），
     而 3D 场景里同一套运算自动升维 —— 反射/折射等物理函数因此可以一份代码两用。 */
  const sub = (a, b) => {
    const r = { x: a.x - b.x, y: a.y - b.y };
    if (a.z || b.z) r.z = (a.z || 0) - (b.z || 0);
    return r;
  };
  const add = (a, b) => {
    const r = { x: a.x + b.x, y: a.y + b.y };
    if (a.z || b.z) r.z = (a.z || 0) + (b.z || 0);
    return r;
  };
  const mul = (a, s) => {
    const r = { x: a.x * s, y: a.y * s };
    if (a.z) r.z = a.z * s;
    return r;
  };
  const dot = (a, b) => a.x * b.x + a.y * b.y + (a.z && b.z ? a.z * b.z : 0);
  const cross = (a, b) => a.x * b.y - a.y * b.x;   // 2D 标量叉积（方向判定用，勿改）
  const len = (a) => Math.hypot(a.x, a.y, a.z || 0);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
  const norm = (a) => {
    const l = Math.hypot(a.x, a.y, a.z || 0) || 1;
    const r = { x: a.x / l, y: a.y / l };
    if (a.z) r.z = a.z / l;
    return r;
  };
  /* --- 真三维算子（2D 代码不会调用，只在 3D 层使用） --- */
  const cross3 = (a, b) => ({
    x: (a.y * (b.z || 0)) - ((a.z || 0) * b.y),
    y: ((a.z || 0) * b.x) - (a.x * (b.z || 0)),
    z: a.x * b.y - a.y * b.x,
  });
  const V3 = (x, y, z) => ({ x, y, z });
  const perp = (a) => ({ x: -a.y, y: a.x }); // 逆时针 90°（屏幕坐标下视觉为顺时针）
  const mid = (a, b) => {
    const r = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (a.z || b.z) r.z = ((a.z || 0) + (b.z || 0)) / 2;
    return r;
  };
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

  function forwardNormal(t, u, e3) {
    // 3D（元件带平面法向）时，光轴取「元件平面内、垂直于口径方向」的向量
    const n = e3 ? norm(cross3(t, e3)) : perp(t);
    return dot(u, n) > 0 ? n : mul(n, -1);
  }

  /* ---------- 偏振：Stokes 四参量 ----------
     旧实现只有 bs/bp 两个标量（s、p 两个通道的功率），能表达「部分偏振的 s/p 配比」，
     但表达不了**相位** —— 于是波片、圆偏振、检偏扫描都做不了。这里换成 Stokes 四参量
        S = [S0, S1, S2, S3]（都是功率量纲）
        S0 = 总功率
        S1 = 面内(e1) − 面外(e2)
        S2 = +45° − −45°
        S3 = 右旋 − 左旋
        DoP = √(S1²+S2²+S3²) / S0
     自然光 = [P,0,0,0]，所以偏振片按 Malus 减半、圆偏振、部分偏振全都自洽。

     参考基由 polBasis(dir) **按方向唯一确定**，不是随手挑的：
        e1 = 世界竖直轴投影到光线垂面（光在竖直面内时它就是"面内"方向，传统 p）
        e2 = dir × e1（2D 里恰好是 +z，即纸面外方向，传统 s）
     方向一变（反射/折射），参考基跟着变，所以任何改变方向的元件都必须做基旋转
     （polDirRot / polApply），否则 S1、S2 会挂到错的参考系上。

     兼容性：bs/bp 仍然保留，但降级为派生量 —— bs=(S0−S1)/2、bp=(S0+S1)/2。
     一条 2D 光线的 S1 就对应"面内 vs 纸面外"，所以旧语义逐位不变。 */

  /* e1 = 光线垂面内、**最接近纸面**的方向（z=0 平面里的那一支）；
     e2 = d × e1，即「尽可能垂直纸面」的方向 —— 红蓝着色用的就是这一组。
     旧实现取「竖直轴 up 投影到垂面」，只要光线还在 z=0 里走，它与这里只差一个整体负号
     （e1、e2 同时反号 → Stokes 四个数逐位相同），所以平面内的一切光学逐位不变。
     但光线一旦离开纸面（3D 斜射、斜百叶把光弹出面外），up 投影会整个倒到纵深方向上去，
     这时再按 S1 分 P/S 就把两者对调了：本该是「垂直于纸面」的强偏振被标成红。
     换成 (−k_y, k_x, 0) 之后，e1 永远真的躺在纸面里，P/S 的含义对任何方向都成立。 */
  function polBasis(d) {
    const dd = norm(d);
    let e1 = { x: -dd.y, y: dd.x, z: 0 };            // 恒 ⊥ d，且恒在 z=0 平面内
    if (Math.hypot(e1.x, e1.y) < 1e-9) e1 = { x: 1, y: 0, z: 0 };   // 光线沿 z 走：退化，任取面内方向
    e1 = norm(e1);
    return { e1, e2: norm(cross3(dd, e1)) };
  }

  // 把 Stokes 表示到「e1 转过 psi 的新基」下（S1/S2 转 2psi，手性 S3 不变）
  function polRot(S, psi) {
    const c = Math.cos(2 * psi), s = Math.sin(2 * psi);
    return [S[0], S[1] * c + S[2] * s, S[2] * c - S[1] * s, S[3]];
  }

  // 方向从 d0 变到 d1 而**物理偏振态不变**时，S 在新参考基下的表示
  function polDirRot(S, d0, d1) {
    const dd1 = norm(d1);
    const B0 = polBasis(d0), B1 = polBasis(dd1);
    let p = sub(B1.e1, mul(dd1, dot(B1.e1, dd1)));
    if (len(p) < 1e-7) return S;
    p = norm(p);
    return polRot(S, Math.atan2(dot(p, B0.e2), dot(p, B0.e1)));
  }

  // Stokes → 总功率 / 偏振度 / 方位角(相对 e1) / 椭圆率
  function polInfo(S) {
    const s0 = Math.max(0, S[0]);
    const d = Math.hypot(S[1], S[2], S[3]);
    const dop = s0 > 1e-12 ? Math.min(1, d / s0) : 0;
    const az = 0.5 * Math.atan2(S[2], S[1]);
    /* 椭圆率按「迎着光看顺时针 = 正（右旋）」输出：内部 S3 的符号方向与标准光学约定相反
       （见 S3_OF_HAND 注释），所以这里取负号，保证 ell > 0 恒等于右旋。 */
    const ell = dop > 1e-9 ? -0.5 * Math.asin(Math.max(-1, Math.min(1, S[3] / (s0 * dop)))) : 0;
    return { s0, dop, az, ell, s1: S[1], s2: S[2], s3: S[3] };
  }

  /* 偏振着色：把 Stokes 折算成一个颜色，用来「看见」光里 p / s 各占多少。
     约定（用户指定）：P（面内）＝红、S（垂直纸面）＝蓝，中间按分光比做**红蓝线性混合**
     —— 所以 45° 是紫，不是走色相环绕到绿去。
       fS = sin²(方位角) ∈ [0,1]：0 = 全 P（红），0.5 = 红蓝各半（紫），1 = 全 S（蓝）
       rgb = fP·红 + fS·蓝，再按 DoP 往中性灰拉：dop=0 → 灰，dop=1 → 纯分光色。
     ±θ 同色是刻意的：+30° 与 −30° 的 p/s 分量大小完全一样（只差符号），
     对「光里有多少沿面内、多少垂直纸面」这件事是同一个状态，所以同一个颜色。
     圆/椭圆偏振按 |S3|/S0 的占比把色相连续拉向两个新色：
       S3 < 0（右旋）→ 青绿，S3 > 0（左旋）→ 琥珀金；
     线偏振的 p/s 分光比规则逐位不变，光线上的旋向箭头再强化左右旋区分。 */

  /* 旋向约定（重要，所有 hand ↔ S3 的换算都走这两个函数）：
     内部坐标是 x 右、y 下、z 朝观察者 —— 物理上是一个左手系，而 Stokes 的
     S3 = 2·Im(E1·E2*) 是按右手叉积的 e2 算的，结果 S3 > 0 对应「迎着光看逆时针」＝左旋。
     面向用户的「右旋 / 左旋」一律采用标准光学约定：**迎着光（逆着传播方向）看，
     电矢量顺时针旋转为右旋**。所以这里 S3 < 0 才是右旋、S3 > 0 是左旋。
     光源、圆偏振片、CLC、着色、箭头、面板文字都必须经这里换算，不能直接拿 S3 符号当旋向。 */
  const S3_OF_HAND = { right: -1, left: 1 };
  function s3OfHand(hand) { return hand === 'left' ? 1 : -1; }      // 默认右旋
  function handOfS3(s3) { return s3 < -1e-9 ? 'right' : s3 > 1e-9 ? 'left' : null; }
  function hslToRgb(h, s, l) {
    const hh = ((h % 360) + 360) % 360 / 360;
    if (s <= 0) { const v = Math.round(l * 255); return [v, v, v]; }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const f = (t) => {
      let x = ((t % 1) + 1) % 1;
      if (x < 1 / 6) return p + (q - p) * 6 * x;
      if (x < 1 / 2) return q;
      if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
      return p;
    };
    return [Math.round(f(hh + 1 / 3) * 255), Math.round(f(hh) * 255), Math.round(f(hh - 1 / 3) * 255)];
  }

  // 偏振着色的两个端点色：P（面内）= 纯红、S（垂直纸面）= 纯蓝
  const POL_RED = [255, 0, 0];
  const POL_BLUE = [0, 0, 255];
  // 圆偏振换两个与红/蓝明显区分的色相：右旋青绿、左旋琥珀金
  const POL_RIGHT = [0, 214, 170];
  const POL_LEFT = [255, 178, 34];
  const POL_GRAY = 168;                 // 非偏振时的中性灰

  function polColorOf(S) {
    const St = S || [0, 0, 0, 0];
    const info = polInfo(St);
    const dop = Math.min(1, Math.max(0, info.dop));
    const azd = info.az * 180 / Math.PI;              // (−90, 90]
    const ellD = info.ell * 180 / Math.PI;            // ±45 = 纯圆偏振
    const circular = Math.abs(ellD) >= 30 && dop > 0.3;
    const kind = circular ? 'circular' : dop < 0.02 ? 'unpolarized' : 'linear';

    /* s 的功率份额：fS = sin²(方位角)。0 = 全 P（红），1 = 全 S（蓝），0.5 = 红蓝各半（紫）。
       sin² 对 ±θ 相同，所以 +30° 与 −30° 必然同色。 */
    const fS = Math.pow(Math.sin(info.az), 2);
    const fP = 1 - fS;

    /* 分光色 = 红蓝**线性混合**（不是走色相环，所以中间是紫不是绿）。
       圆偏振占比 c = |S3|/S0：c 从 0 到 1 时色相连续过渡到左旋金黄 / 右旋青绿，
       椭圆偏振自然落在两者之间。最后按 DoP 往中性灰拉：非偏振 → 灰。 */
    const c = info.s0 > 1e-12 ? Math.min(1, Math.abs(St[3]) / info.s0) : 0;
    const circCol = St[3] <= 0 ? POL_RIGHT : POL_LEFT;
    let rgb = [0, 1, 2].map((i) => {
      const lin = fP * POL_RED[i] + fS * POL_BLUE[i];
      const mixed = lin * (1 - c) + circCol[i] * c;
      return dop * mixed + (1 - dop) * POL_GRAY;
    });
    rgb = rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))));

    return {
      rgb, fP, fS, dop, az: azd, ell: ellD, kind,
      hand: handOfS3(St[3]),
      circ: c,
    };
  }

  /* 在 (sHat, pHat) 基下施加一个 Jones 2×2 对应的 4×4 Mueller。
     sHat 必须与 d0、d1 都垂直（反射/折射时取入射面的 s 方向即可）：
     这样「p 基向量在反射后自然反号」这件事由两端的基旋转自动处理，
     Jones 矩阵里就按正常约定写 rs/rp、ts/tp，不必手工补符号。 */
  function polApply(S, d0, d1, sHat, mu) {
    const sh = norm(sHat);
    const T = polRot(S, polAngleOf(d0, sh));
    const out = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      let v = 0;
      for (let j = 0; j < 4; j++) v += mu[i * 4 + j] * T[j];
      out[i] = v;
    }
    return polRot(out, -polAngleOf(d1, sh));
  }

  // sHat 在 d 的参考基 (e1,e2) 下的有符号角
  function polAngleOf(d, a) {
    const B = polBasis(d);
    return Math.atan2(dot(a, B.e2), dot(a, B.e1));
  }

  // 对角 Jones diag(a,b)（a、b 实数）的 Mueller
  function muDiag(a, b) {
    const A = a * a, B = b * b, m = (A + B) / 2, d = (A - B) / 2, x = a * b;
    return [m, d, 0, 0, d, m, 0, 0, 0, 0, x, 0, 0, 0, 0, x];
  }

  /* 复数版：对角 Jones diag(a,b) 允许复振幅（金属镜的 rs、rp 带相位差）。
     a、b 用 { re, im } 表示；a·b* 的实部/虚部给出 S2/S3 的旋转：
       S2' = Re(a b*) S2 − Im(a b*) S3
       S3' = Im(a b*) S2 + Re(a b*) S3
     实数时退化成 muDiag，逐位一致。 */
  function muDiagC(a, b) {
    const A = a.re * a.re + a.im * a.im;
    const B = b.re * b.re + b.im * b.im;
    const m = (A + B) / 2, d = (A - B) / 2;
    const ar = a.re * b.re + a.im * b.im;      // Re(a b*)
    const ai = a.im * b.re - a.re * b.im;      // Im(a b*)
    return [m, d, 0, 0, d, m, 0, 0, 0, 0, ar, -ai, 0, 0, ai, ar];
  }

  // 复折射率金属表面的 Fresnel 反射系数（N = n + i k，k ≥ 0；外部入射，n1 = 1）
  // c1 = cosθ_i，s2 = sin²θ_i。返回复振幅 rs、rp（标准约定，法线入射时 rp = −rs）。
  function cMul(a, b) { return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re }; }
  function cDiv(a, b) {
    const d = b.re * b.re + b.im * b.im || 1e-30;
    return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
  }
  function cSqrt(a) {
    const r = Math.hypot(a.re, a.im);
    const re = Math.sqrt(Math.max(0, (r + a.re) / 2));
    let im = Math.sqrt(Math.max(0, (r - a.re) / 2));
    if (a.im < 0) im = -im;
    return { re, im };
  }
  function fresnelMetal(c1, s2, N) {
    const N2 = cMul(N, N);
    const root = cSqrt({ re: N2.re - s2, im: N2.im });   // N·cosθ_t = sqrt(N² − sin²θ_i)
    const rs = cDiv({ re: c1 - root.re, im: -root.im }, { re: c1 + root.re, im: root.im });
    const nc = { re: N2.re * c1, im: N2.im * c1 };       // N² cosθ_i
    const rp = cDiv({ re: nc.re - root.re, im: nc.im - root.im }, { re: nc.re + root.re, im: nc.im + root.im });
    return { rs, rp };
  }

  // 蒸镀铝的 n、k。Rakić (1995), DOI 10.1364/AO.34.004755。
  // refractiveindex.info 数据库（CC0）main/Al/nk/Rakic.yml 可见区节选，波长换算成 nm。
  const AL_NK = [
    [364.66, 0.39877, 4.3957], [413.28, 0.52135, 5.0008], [442.80, 0.60790, 5.3676],
    [476.87, 0.72780, 5.7781], [516.60, 0.87340, 6.2418], [563.57, 1.07280, 6.7839],
    [619.93, 1.36600, 7.4052], [652.25, 1.57240, 7.7354], [688.81, 1.83010, 8.0601],
    [729.32, 2.16060, 8.3565], [774.91, 2.61540, 8.4914], [794.78, 2.76750, 8.3866],
  ];
  function wavelengthNm(wl) {
    return Number.isFinite(wl) && wl > 0 ? wl : 550;
  }
  function aluminumIndex(wavelength) {
    const wl = wavelengthNm(wavelength);
    let i = 1;
    while (i < AL_NK.length - 1 && AL_NK[i][0] < wl) ++i;
    const a = AL_NK[i - 1], b = AL_NK[i];
    const t = Math.max(0, Math.min(1, (wl - a[0]) / (b[0] - a[0])));
    return { re: a[1] + t * (b[1] - a[1]), im: a[2] + t * (b[2] - a[2]) };
  }

  // 同一层是平行壁。反射改变 p 基底的方向，但入射面、入射角和 s 轴（至多差一个符号）不变。
  // 第 j 次反射后的 Jones 矩阵为 diag(rs^j, rp^j)。复数整数幂保留每次相位且避免大计数阻塞 UI。
  function complexPower(z, j) {
    let result = { re: 1, im: 0 };
    while (j > 0) {
      if (j % 2) result = cMul(result, z);
      j = Math.floor(j / 2);
      if (j) z = cMul(z, z);
    }
    return result;
  }
  function louverReflection(layer, bounce = layer.count) {
    const { dir, normal, S, rs, rp } = layer;
    const j = Math.max(0, Math.min(layer.count, Math.floor(bounce)));
    if (!j) return { dir, S };
    const out = j % 2 ? sub(dir, mul(normal, 2 * dot(dir, normal))) : dir;
    const mu = muDiagC(complexPower(rs, j), complexPower(rp, j));
    return { dir: out, S: polApply(S, dir, out, incidentS(dir, normal), mu) };
  }
  // 平行玻璃外表面，介质层之间假设光学接触。不追踪外表面反射的回光。
  // 透射 Jones 幅值用功率归一化，两个界面合用时不会残留 n² 辐亮度因子。
  function wallIndex(o) {
    return Number.isFinite(o.wallMedium) && o.wallMedium >= 1 ? o.wallMedium : 1.5;
  }
  function plateIndex(o, realistic) {
    return realistic && o.glassPath ? wallIndex(o) : 1;
  }
  function plateFace(d, n, n1, n2) {
    const v = dot(d, n), c = Math.min(1, Math.abs(v)), r = n1 / n2;
    const ct2 = 1 - r*r * (1 - c*c);
    if (ct2 <= 0) return null; // 无外逸支路
    const t = Math.sqrt(ct2);
    const out = norm(add(mul(d, r), mul(n, (v < 0 ? -1 : 1) * (t - r*c))));
    const power = 2 * Math.sqrt(n1*n2*c*t);
    return { dir: out, s: power / (n1*c + n2*t), p: power / (n2*c + n1*t) };
  }

  function aluminumLouver(ray, o, exit, walls, faceNormal) {
    const medium = wallIndex(o);
    const al = aluminumIndex(ray.wavelength);
    const N = { re: al.re / medium, im: al.im / medium };
    const layers = [];
    let dir = norm(ray.dir), S = ray.S;
    if (!S) {
      const sp = raySP(ray);
      S = [sp.p + sp.s, sp.p - sp.s, 0, 0];
    }
    const glass = o.glassPath && medium > 1;
    if (glass) {
      const f = plateFace(dir, faceNormal, 1, medium);
      S = polApply(S, dir, f.dir, incidentS(dir, faceNormal), muDiag(f.s, f.p));
      dir = f.dir;
    }
    for (const { index, normal, count } of walls) {
      if (!Number.isSafeInteger(count) || count < 0) return [];  // 畸形输入不可进入整数幂循环
      if (!count) { layers.push({ index, count }); continue; }
      const c = Math.min(1, Math.abs(dot(dir, normal)));
      const { rs, rp } = fresnelMetal(c, 1 - c * c, N);
      // 只存每层的入口与反射系数。选择一条光线时可按需取任意一次撞壁后的完整 Stokes。
      const layer = { index, count, normal, dir, S, rs, rp, angle: Math.acos(c) * 180 / Math.PI };
      layers.push(layer);
      ({ dir, S } = louverReflection(layer));
    }
    if (glass) {
      const f = plateFace(dir, faceNormal, medium, 1);
      if (!f) return [];
      S = polApply(S, dir, f.dir, incidentS(dir, faceNormal), muDiag(f.s, f.p));
      dir = f.dir;
    }
    const child = makeChild(exit, dir, ray, undefined, null, S);
    child.louver = { medium, layers };
    if (glass) child.louver.glassPath = true;
    return [child];
  }

  // 波片（快轴为第一基向量，相位差 delta）的 Mueller
  function muRetard(delta) {
    const c = Math.cos(delta), s = Math.sin(delta);
    return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, c, s, 0, 0, -s, c];
  }

  /* 圆偏振片（理想圆检偏器）：只让同旋向的分量通过，反向按漏光比漏一点。
     hand = 'right'（S3 < 0）/ 'left'（S3 > 0），h = s3OfHand(hand) 就是该旋向的 S3 符号；
     a = 同旋向透过率，b = a·extinction 为反旋向漏光。
       M = ½[[a+b, 0, 0, h(a−b)],
             [0,    0, 0, 0],
             [0,    0, 0, 0],
             [h(a−b), 0, 0, a+b]]
     只混 S0 与 S3，与局部基转角无关，所以斜入射 / 3D 下同样成立。 */
  function muCircPolarizer(hand, transmission, extinction) {
    const a = Math.max(0, Math.min(1, transmission ?? 1));
    const b = a * Math.max(0, Math.min(1, extinction ?? 0));
    const h = s3OfHand(hand);
    const m = (a + b) / 2, d = h * (a - b) / 2;
    return [m, 0, 0, d, 0, 0, 0, 0, 0, 0, 0, 0, d, 0, 0, m];
  }

  /* CLC（胆甾相液晶）反射式圆偏振片：反射带内反射与螺旋同旋向的圆偏振光，
     且**反射后旋向保持不变**（与普通金属镜相反）。带外基本全透。
     参数：p 螺距(nm)、nAvg 平均折射率、dn 双折射、turns 螺距数 N=d/p。
       λc = nAvg·p，Δλ = dn·p，反射带 [λc−Δλ/2, λc+Δλ/2]，
       R = tanh²(π·N·dn/nAvg)（耦合波理论，带中心反射率）。
     圆基 Jones 描述：同旋向振幅反射 √R、透射 √(1−R)，反旋向全部透射。
       同旋向功率 same=(S0+h·S3)/2，反旋向 opp=(S0−h·S3)/2，h = s3OfHand(hand)
       （右旋 S3<0 → h=−1，左旋 S3>0 → h=+1）：
       反射 S=[R·same, 0, 0, h·R·same]（纯同旋向圆，旋向不变）；
       透射 S=[(1−R)·same+opp, √(1−R)·S1, √(1−R)·S2, h·((1−R)·same−opp)]。 */
  function clcBand(o) {
    const p = Math.max(1, o.pitch ?? 350);
    const nAvg = Math.max(1, o.nAvg ?? 1.6);
    const dn = Math.max(0, o.dn ?? 0.2);
    const turns = Math.max(0.1, o.turns ?? 10);
    const lambdaC = nAvg * p;
    const band = dn * p;
    const R = Math.pow(Math.tanh(Math.PI * turns * dn / nAvg), 2);
    return { lambdaC, band, R, lo: lambdaC - band / 2, hi: lambdaC + band / 2 };
  }

  function clcStokes(S, hand, inBand, R) {
    const h = s3OfHand(hand);
    const s0 = Math.max(0, S[0] || 0);
    const s3 = Math.max(-s0, Math.min(s0, S[3] || 0));
    const same = (s0 + h * s3) / 2;
    const opp = (s0 - h * s3) / 2;
    const k = inBand ? Math.max(0, Math.min(1, R)) : 0;
    const refl = [k * same, 0, 0, h * k * same];
    const t = Math.sqrt(1 - k);
    const trans = [(1 - k) * same + opp, t * (S[1] || 0), t * (S[2] || 0), h * ((1 - k) * same - opp)];
    return { refl, trans };
  }

  // 入射面的 s 方向：d × n（退化成正入射时取参考基的 e2，也就是 2D 的 +z）
  function incidentS(d, n) {
    const s = cross3(norm(d), norm(n));
    if (len(s) < 1e-7) { const B = polBasis(d); return B.e2; }
    return norm(s);
  }

  function polWeights(mode) {
    if (mode === 's') return { s: 1, p: 0 };
    if (mode === 'p') return { s: 0, p: 1 };
    return { s: 0.5, p: 0.5 };          // 未偏振（默认）
  }

  // 光源的偏振态。polAngle 是相对 e1（2D 里就是面内方向）的线偏振方位角
  function sourceStokes(obj, dir, b) {
    const mode = (obj && obj.polarization) || 'unpolarized';
    if (mode === 'unpolarized') return [b, 0, 0, 0];
    if (mode === 'circular') return [b, 0, 0, s3OfHand(obj.polHand) * b];
    /* polAngle 现在对 s / p 也生效（叠加在基准方向上）：
         p = 0° 起、s = 90° 起，再各加 polAngle。
       这样"先选 s，再微调 10°"能表达任意线偏振方向，
       而不必为了一个角度去换算成"线偏振（按角度）"模式。默认 0 时行为与旧版一致。 */
    const off = ((obj && obj.polAngle) || 0) * Math.PI / 180;
    let th;
    if (mode === 's') th = Math.PI / 2 + off;
    else if (mode === 'p') th = off;
    else th = off;                                            // linear（按角度）
    return [b, b * Math.cos(2 * th), b * Math.sin(2 * th), 0];
  }

  function raySP(ray) {
    const b = ray.brightness ?? 0;
    return {
      s: ray.bs !== undefined ? ray.bs : b * 0.5,
      p: ray.bp !== undefined ? ray.bp : b * 0.5,
    };
  }

  // Stokes → 沿 e1 / e2 两个分量的功率（bs = e2 = 2D 的纸面外，bp = e1 = 面内）
  function spOfS(S) {
    const b = Math.max(0, S[0]);
    return { s: Math.max(0, (b - S[1]) / 2), p: Math.max(0, (b + S[1]) / 2) };
  }

  // 由元件的 polarization 字段得到 s/p 权重
  function sourceSP(obj, brightness) {
    const w = polWeights(obj.polarization);
    return { s: brightness * w.s, p: brightness * w.p };
  }

  // 给光源刚生成的射线补上 s/p 分量与 Stokes（就地写入）
  function applySourcePol(ray, obj) {
    const b = ray.brightness ?? 0;
    ray.S = sourceStokes(obj, ray.dir, b);
    const sp = spOfS(ray.S);
    ray.bs = sp.s;
    ray.bp = sp.p;
    return ray;
  }

  /* 派生一条子射线。S（Stokes）是偏振的唯一真相：
       · 传了 Snew → 直接采用（元件已经算好变换后的偏振）
       · 否则从 ray.S 继承，并按 d0→d1 做参考基旋转（物理偏振态不变）
       · 老调用点若只给了 {s,p}，合成一个无相位差的 Stokes
     brightness 恒等于 S0，bs/bp 由 S 派生，三者不会互相漂移。 */
  function makeChild(point, dir, ray, brightness, pol, Snew) {
    const d = norm(dir);
    let S;
    if (Snew) S = Snew;
    else if (pol) S = [pol.s + pol.p, pol.p - pol.s, 0, 0];
    else if (ray.S) {
      S = polDirRot(ray.S, ray.dir, d);
      const b0 = ray.brightness ?? 0;
      if (brightness !== undefined && b0 > 1e-12) {
        const k = brightness / b0;
        S = [S[0] * k, S[1] * k, S[2] * k, S[3] * k];
      }
    } else {
      const base = raySP(ray);
      const b0 = base.s + base.p;
      // 老调用点只给亮度（没有偏振态）时，按亮度比例缩放，别把功率重置回 1
      const k = brightness !== undefined
        ? (b0 > 1e-12 ? brightness / b0 : 0)
        : 1;
      S = [b0 * k, (base.p - base.s) * k, 0, 0];
      if (brightness !== undefined && b0 <= 1e-12) S[0] = brightness;
    }
    const S0 = Math.max(0, S[0]);
    return {
      origin: add(point, mul(d, 1e-6)),
      dir: d,
      wavelength: ray.wavelength,
      brightness: S0,
      bs: Math.max(0, (S0 - S[1]) / 2),
      bp: Math.max(0, (S0 + S[1]) / 2),
      S,
      depth: ray.depth + 1,
    };
  }

  // 关于表面的反射（通用：适用于线段/折线/圆弧表面）。
  // 物理上镜像反射等价于沿表面切线方向反射：r = u - 2(u·n)n（n 为表面法线）。
  /* 关于表面的反射。偏振要分开看：
       · 金属镜（refIndex = 0）：默认是理想导体，rs = 1、rp = −1，幅度不随入射角变，
         圆偏振反射后仍是纯圆、手性必翻（S3 反号）；
       · 现实增强（scene.settings.polRealistic）：金属镜改用复折射率 N = n + i k
         按菲涅耳公式算 rs、rp（都随入射角变化，且带相位差）——斜入射时 s/p 分量
         不再等幅，圆偏振反射后变成椭圆，手性翻转程度随角度和材料变化；
       · 介质镜（obj.refIndex > 1）：同样按菲涅耳算，布儒斯特角上 p 分量被真实灭掉。 */
  function reflectAbout(ray, hit, obj, scene) {
    const u = norm(ray.dir);
    const n = norm(hit.normal);
    const r = sub(u, mul(n, 2 * dot(u, n)));
    let S = null;
    if (ray.S) {
      const nRef = (obj && obj.refIndex) || 0;
      const realistic = !!(scene && scene.settings && scene.settings.polRealistic);
      let mu = muDiag(1, -1);
      if (nRef > 1) {
        const c1 = Math.abs(dot(u, n));
        const n1 = 1 / nRef;
        const sq = 1 - n1 * n1 * (1 - c1 * c1);
        let rs = 1, rp = -1;
        if (sq >= 0) {
          const c2 = Math.sqrt(sq);
          rs = (n1 * c1 - c2) / (n1 * c1 + c2);
          // 标准菲涅耳 r_p = (n_out c1 − n_in c2)/(n_out c1 + n_in c2)；
          // 符号必须与 rs 的约定配套，否则法线入射时圆偏振手性不翻、斜入射手性也反。
          rp = (c1 - n1 * c2) / (c1 + n1 * c2);
        }
        mu = muDiag(rs, rp);
      } else if (realistic) {
        const c1 = Math.abs(dot(u, n));
        const s2 = Math.max(0, 1 - c1 * c1);
        const N = { re: obj && obj.metalN != null ? obj.metalN : 0.96, im: Math.max(0, obj && obj.metalK != null ? obj.metalK : 6.69) };
        const f = fresnelMetal(c1, s2, N);
        mu = muDiagC(f.rs, f.rp);
      }
      S = polApply(ray.S, u, r, incidentS(u, n), mu);
    }
    return [makeChild(hit.point, r, ray, undefined, null, S)];
  }

  /* ---- 薄透镜 / 理想镜：向量形式 ----
     理想薄透镜的定义是「平行于光轴的光全部通过光轴上的焦点」，写成向量式是
         u_out ∝ u − r⊥ · (u·a) / f
     其中 a 是光轴单位向量，r⊥ 是命中点相对光轴的**垂轴**位移（含口径与环向两个方向）。
     2D 的标量式 slope_out = slope_in − h/f 是它在 u ∝ a 时的特例：
         u/(u·a) − t·(r·t)/f  ∝  u − r⊥·(u·a)/f
     两者只差一个正比例因子，归一化后完全相同 —— 所以换成向量式，2D 行为逐位不变，
     而斜射（光轴与入射方向不平行）与环向（元件平面法向）的偏折自动正确。 */
  function thinBend(u, a, rv, f) {
    const rPerp = sub(rv, mul(a, dot(rv, a)));   // 垂轴位移（去掉光轴方向的分量）
    return sub(u, mul(rPerp, dot(u, a) / f));
  }

  function idealLensInteract(ray, hit, obj) {
    const C = mid(obj.p1, obj.p2);
    const t = norm(sub(obj.p2, obj.p1));
    const u = norm(ray.dir);
    const a = forwardNormal(t, u, obj && obj.__e3);
    const d2 = thinBend(u, a, sub(hit.point, C), obj.focalLength);
    return [makeChild(hit.point, norm(d2), ray)];
  }

  function idealMirrorInteract(ray, hit, obj) {
    const C = mid(obj.p1, obj.p2);
    const t = norm(sub(obj.p2, obj.p1));
    const u = norm(ray.dir);
    const a = forwardNormal(t, u, obj && obj.__e3);
    let u2 = norm(thinBend(u, a, sub(hit.point, C), obj.focalLength));
    // 关于镜面反射：翻掉光轴分量。2D 下等价于原来的 2(u·t)t − u
    u2 = sub(u2, mul(a, 2 * dot(u2, a)));
    return [makeChild(hit.point, u2, ray)];
  }

  function mirrorInteract(ray, hit, obj, scene) {
    return reflectAbout(ray, hit, obj, scene);
  }

  function arcMirrorInteract(ray, hit, obj) {
    return reflectAbout(ray, hit);
  }

  // 抛物面镜：法线已由 intersectParabola 在世界坐标下给出，直接做镜面反射
  function parabolicMirrorInteract(ray, hit, obj) {
    return reflectAbout(ray, hit);
  }

  // 折射（Snell 向量式 + Fresnel 部分反射 + Cauchy 色散）
  // 偏振：在入射面 (s,p) 基下把 Jones diag(√(1−Rs), √(1−Rp)) 作用到 Stokes 上，
  // 于是「布儒斯特角透射光带偏振」这条真实性质自动成立，不必特殊处理。
  function refractInteract(ray, hit, nMaterial, inMaterial, partialReflect) {
    const u = norm(ray.dir);
    let N = hit.normal;
    if (dot(u, N) > 0) N = mul(N, -1);
    const cos1 = -dot(u, N);
    const nIn = inMaterial ? nMaterial : 1;
    const nOut = inMaterial ? 1 : nMaterial;
    const n1 = nIn / nOut;
    const sp = raySP(ray);
    const sHat = incidentS(u, N);
    const sq1 = 1 - n1 * n1 * (1 - cos1 * cos1);
    if (sq1 < 0) {
      // 全内反射：s、p 均 100% 反射
      const r = add(u, mul(N, 2 * cos1));
      const S = ray.S ? polApply(ray.S, u, norm(r), sHat, muDiag(1, -1)) : null;
      return [makeChild(hit.point, norm(r), ray, sp.s + sp.p, sp, S)];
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
    if (tS + tP > 0) {
      const S = ray.S
        ? polApply(ray.S, u, uT, sHat, muDiag(Math.sqrt(Math.max(0, 1 - Rs)), Math.sqrt(Math.max(0, 1 - Rp))))
        : null;
      children.push(makeChild(hit.point, uT, ray, tS + tP, { s: tS, p: tP }, S));
    }
    const rS = sp.s * Rs, rP = sp.p * Rp;
    if (rS + rP > 1e-9) {
      const r = add(u, mul(N, 2 * cos1));
      const S = ray.S
        ? polApply(ray.S, u, norm(r), sHat, muDiag(Math.sqrt(Rs), -Math.sqrt(Rp)))
        : null;
      children.push(makeChild(hit.point, norm(r), ray, rS + rP, { s: rS, p: rP }, S));
    }
    return children;
  }

  /* 百叶几何。每层只有一排平行镜面。展开反射后，光线在该层内走直线，
     反射数就是它穿过的内壁数。下一层与上一层垂直，上一层的反射不会
     改变沿下一层排条方向的分量，但会把入射点沿该方向推进整整一层。
     入射、出射端面与墙相交的棱线采用开区间：只数严格在板内的撞壁。
     整体平移不应改变光线在单胞内的位置。 */
  const LOUVER_RHO = 0.96;  // 理想模式的每次功率反射率
  const WALL_EPS = 64 * Number.EPSILON;
  const wallTolerance = (p, span, q = 0) =>
    Math.min(p * 1e-6, WALL_EPS * Math.max(p, Math.abs(span), Math.abs(q)));

  // 返回沿横向行进方向距下一壁的正距离。q 以板上固定基准为原点。
  function wallDistance(q, u, p) {
    const f = ((u < 0 ? -q : q) % p + p) % p;
    const eps = wallTolerance(p, q);
    return f <= eps || p - f <= eps ? p : p - f;
  }

  function louverBounceCount(drift, phase, p, q = 0) {
    if (!(drift > 0 && p > 0)) return 0;
    const eps = wallTolerance(p, drift, q);
    const s = phase > wallTolerance(p, q) ? phase : p;
    return drift <= s + eps ? 0 : Math.ceil((drift - s - eps) / p);
  }

  // 显示时从真实排条中等距抽取若干条。既不把条距重新均分，也不补画不存在的条。
  function wallSamples(lo, hi, anchor, pitch, limit) {
    if (!(pitch>0 && hi>lo && limit>0)) return [];
    const eps = wallTolerance(pitch,hi-lo,anchor) / pitch;
    const start = Math.floor((lo-anchor)/pitch+eps)+1;
    const stop = Math.ceil((hi-anchor)/pitch-eps)-1;
    const count = stop-start+1, take = Math.min(limit,count);
    if (!(take>0 && Number.isSafeInteger(count))) return [];
    return Array.from({length:take}, (_,i) =>
      anchor+(start+Math.floor((i+.5)*count/take))*pitch);
  }

  // 仅为光线探测器保留剖面。横轴为朝第一面墙的单胞坐标，纵轴为相对层深。
  // 首次撞壁后两种步长交替，任意反射数只需常量空间。
  function straightSection(p, t, s, drift, count) {
    const start = 1 - s / p, x = start + drift / p - count;
    const step = count ? p / drift : 0;
    return { p, t, start, end: Math.min(1, Math.max(0, count % 2 ? 1-x : x)),
      first: count ? s / drift : 0, oddStep: step, evenStep: step, back: false, drift };
  }

  /* 两层通道的走向 = 把 {v1, v2} 这一对正交方向绕板面法线转 ψ（参数 azimuth）。
       ψ=0    第 1 层管壁法线沿板长、第 2 层沿纵深；
       ψ=90°  两者互换（板上看还是同一个结构，只是转了 90°）；
       ψ=45°（默认）两层对称地斜跨板面 —— 通道的方口在侧视里是"菱形"，
               于是沿对角线能走过比 p 更宽的口子（√2 倍），代价是两层都参与弹跳。
     板面内任意方向的分解都只在 {b1, b2} 这组基里做，反射也只翻这两个分量，
     所以 u·n（轴向）依旧严格守恒 —— 转多少度都不会有光被原路弹回。 */
  function louverFrame(o, v1, v2) {
    const psi = ((o && o.azimuth != null ? o.azimuth : 45) * Math.PI) / 180;
    const c = Math.cos(psi), s = Math.sin(psi);
    return {
      b1: norm(add(mul(v1, c), mul(v2, s))),    // 第 1 层管壁法线（层内横向）
      b2: norm(add(mul(v2, c), mul(v1, -s))),   // 第 2 层管壁法线，与 b1 正交
      psi,
    };
  }

  // 0 次反射那一档的角度尺度：|tanθ| = 间距/厚度，再按方位角放大。
  // 侧视里两族条都以 p/|cosψ|、p/|sinψ| 的投影间距出现，取最密的那一族作限制
  // （ψ=45° 时 cos=sin=0.707，窗口放宽到 √2 倍 —— 走的是方口的对角线）。
  function louverTau(o) {
    const t = Math.max(1e-6, Math.abs(o.thickness ?? 3));
    const p = Math.max(1e-9, Math.abs(o.spacing ?? 0.3));
    const psi = ((o && o.azimuth != null ? o.azimuth : 45) * Math.PI) / 180;
    const m = Math.max(Math.abs(Math.cos(psi)), Math.abs(Math.sin(psi)), 1e-9);
    return p / (t * m);
  }
  function louverHalfAngle(o, realistic = false) {
    const a = Math.atan(louverTau(o)), n = plateIndex(o, realistic);
    return n > 1 ? Math.asin(Math.min(1, n * Math.sin(a))) : a;
  }

  // P 为等效入射位置。两层固定基准分别是 p1、板中心，偏移用格数表示。
  // 正反入射只改变层序；玻璃开关只改变板内斜率，不改变层间传递规则。
  function louverCounts(o, P, u0, dn, b1, b2, realistic = false, sections = null) {
    const n = plateIndex(o, realistic);
    if (n > 1) dn = Math.sqrt(n*n - 1 + dn*dn);
    const t = Math.max(1e-6, Math.abs(o.thickness ?? 3));
    const p = Math.max(1e-9, Math.abs(o.spacing ?? 0.3));
    const u1 = dot(u0, b1), u2 = dot(u0, b2);
    const reverse = dot(u0, cross3(b2, b1)) > 0;
    const d1 = u1*t/dn, d2 = u2*t/dn;
    const q1 = dot(sub(P, o.p1), b1) - p*(o.shift1 || 0) + (reverse ? d1 : 0);
    const q2 = dot(sub(P, mid(o.p1,o.p2)), b2) - p*(o.shift2 || 0) + (reverse ? 0 : d2);
    const s1 = wallDistance(q1, u1, p), s2 = wallDistance(q2, u2, p);
    const k1 = louverBounceCount(Math.abs(d1), s1, p, q1);
    const k2 = louverBounceCount(Math.abs(d2), s2, p, q2);
    if (sections) {
      sections[1] = straightSection(p, t, s1, Math.abs(d1), k1);
      sections[2] = straightSection(p, t, s2, Math.abs(d2), k2);
    }
    return { k1, k2 };
  }

  // 两种板共用相同的功率和偏振计算。理想壁面每两次反射恢复方向和偏振，
  // 但功率按实际总次数衰减，低亮度统一交给 trace 的相对截断处理。
  function louverOutput(ray, hit, o, exit, walls, n, realistic, sections) {
    if (walls.some(w => !Number.isSafeInteger(w.count) || w.count < 0)) return [];
    let out;
    if (realistic) {
      out = aluminumLouver(ray, o, exit, walls, n);
    } else {
      let u = norm(ray.dir), S = ray.S;
      if (!S) {
        const { p, s } = raySP(ray);
        S = [p+s, p-s, 0, 0];
      }
      let total = 0;
      const layers = [];
      for (const { index, count, normal } of walls) {
        total += count;
        layers.push({ index, count });
        if (count % 2) {
          const before = u;
          u = sub(u, mul(normal, 2 * dot(u, normal)));
          S = polApply(S, before, u, incidentS(before, normal), muDiag(1, -1));
        }
      }
      const gain = Math.pow(LOUVER_RHO, total);
      const child = makeChild(exit, u, ray, undefined, null, S.map(v => v * gain));
      child.louver = { layers };
      out = [child];
    }
    if (sections) {
      // 斜叶片遇全反射时没有外逸光，探测器仍应显示在首次到达端面前的反射。
      const event = out[0]?.louver || { layers: walls.map(({index,count}) => ({index,count})), trapped: true };
      const sin2 = Math.max(0,1-Math.min(1,dot(norm(ray.dir), n)**2));
      event.angle = Math.asin(Math.sqrt(sin2)) * 180 / Math.PI;
      event.inside = Math.asin(Math.sqrt(sin2)/plateIndex(o,realistic)) * 180 / Math.PI;
      for (const layer of event.layers) layer.section = sections[layer.index];
      if (!out.length) hit.louver = event;
    }
    return out;
  }

  function louverInteract(ray, hit, o, e3, scene) {
    const realistic = !!scene?.settings?.polRealistic;
    const u0 = norm(ray.dir), n = norm(hit.normal);
    const v1 = norm(sub(o.p2, o.p1)), v2 = e3 ? norm(e3) : V3(0,0,1);
    const dn = Math.abs(dot(u0, n));
    if (dn < 1e-12) return [];
    const { b1, b2 } = louverFrame(o, v1, v2);
    const sections = scene?.__hits ? [] : null;
    const { k1, k2 } = louverCounts(o, hit.point, u0, dn, b1, b2, realistic, sections);
    const walls = [{ index: 1, count: k1, normal: b1 }, { index: 2, count: k2, normal: b2 }];
    if (dot(u0, cross3(b2, b1)) > 0) walls.reverse();
    // 外部仍为等效薄板，和人眼的反向求解、贴膜及扫描使用同一个参考面。
    return louverOutput(ray, hit, o, hit.point, walls, n, realistic, sections);
  }

  /* 单层百叶。叶片沿固定的板厚方向 v1 × v2 偏转，不能随入射面翻转。 */
  /* 叶片的两个自由度（这才是百叶的完整参数化）：
       blade  叶片倾角：叶片法线从板面内方向抬起多少 —— 剖面里的倾斜，2D 直接看得见，
              它把透光窗整体偏到一边（±90° 退化）；
       azimuth 叶片方位：叶片法线在板面内转多少 —— 决定叶片是沿纵深排（0°）还是
              竖着排（90°），2D 正投影看不出来，只有 3D 能看到，管的是"水平方向"的透光窗。
     叶片展向 c = cosβ·n + sinβ·inPlane（板厚方向偏 β）；宽度方向 e = n × inPlane（在板面内）；
     管壁法线 w = c × e。β=0 时 w 就落在 inPlane 上，与"叶片垂直于板面"完全一致。 */
  function louver1Frame(o, nf, v1, v2) {
    const b = (o.blade ?? 0) * Math.PI / 180;
    const ps = (o.azimuth ?? 0) * Math.PI / 180;
    const inPlane = norm(add(mul(v1, Math.cos(ps)), mul(v2, Math.sin(ps))));
    const c = norm(add(mul(nf, Math.cos(b)), mul(inPlane, Math.sin(b))));   // 叶片展向
    const e = norm(cross3(nf, inPlane));                                    // 叶片宽度方向（板面内）
    const w = norm(cross3(c, e));                                           // 管壁法线
    return { c, e, w, inPlane };
  }

  function louver1Interact(ray, hit, o, e3, scene) {
    const realistic = !!scene?.settings?.polRealistic;
    const n = norm(hit.normal), incident = norm(ray.dir);
    if (Math.abs(dot(incident, n)) < 1e-12) return [];
    const v1 = norm(sub(o.p2, o.p1)), v2 = e3 ? norm(e3) : V3(0,0,1);
    const front = norm(cross3(v1, v2));
    const reverse = dot(incident, front) < 0, nf = reverse ? mul(front,-1) : front;
    const medium = plateIndex(o, realistic);
    const u = medium > 1 ? plateFace(incident, n, 1, medium).dir : incident;
    const t = Math.max(1e-6, Math.abs(o.thickness ?? 3));
    const p = Math.max(1e-9, Math.abs(o.spacing ?? 0.3));
    // w 指向排条正方向。spacing 是相邻反光面之间的垂直距离。
    const { w: wall, inPlane } = louver1Frame(o, front, v1, v2);
    const w = o.blade ? mul(wall, -1) : inPlane;
    // 正向入射面以 p1 为基准；从背面进光时仍然是同一排有斜率的叶片。
    const q = dot(sub(hit.point, o.p1), w) + (reverse ? t * dot(front,w) : 0) - p*(o.shift1 || 0);
    const du = dot(u, w), speed = Math.abs(du), dn = dot(u, nf);
    const s = wallDistance(q, du, p), drift = speed * t / dn;
    const sections = scene?.__hits ? [] : null;
    let count = 0, exit;
    if (!o.blade || drift <= s + wallTolerance(p, drift, q)) {
      count = louverBounceCount(drift, s, p, q);
      // 平行直壁：把展开的终点折回原单胞，保留沿叶片展宽方向的位移。
      const travel = mul(u, t / dn);
      if (count) {
        const last = drift - s - (count - 1) * p;
        const folded = count % 2 ? s - last : s - p + last;
        exit = add(hit.point, add(travel, mul(w, Math.sign(du) * (folded - drift))));
      } else exit = add(hit.point, travel);
      if (sections) sections[1] = straightSection(p, t, s, drift, count);
    } else {
      // 斜壁：反射后轴向分量也会改变，不能套用 t*tan(θ)/p。
      // 第一壁距入口 first，随后相邻两壁的路程恒为 step，推进深度交替为 a 和 b。
      // 到达第 2j+1 壁的深度为 z+j(a+b)，第 2j+2 壁再加 a。
      const v = sub(u, mul(w, 2*du)), dv = dot(v, nf);
      const first = s/speed, step = p/speed, z = first*dn, a = dv*step, b = dn*step;
      const eps = WALL_EPS * Math.max(t, Math.abs(z), Math.abs(a));
      let back = z+a <= eps, depth = z;
      count = 1;
      if (!back && z+a < t-eps) {
        // z<=b 且 z+a>0，所以一个完整往返严格朝出口前进。
        const delta = a+b;
        const pairs = Math.max(0, Math.ceil((t-z-eps)/delta) - 1);
        count += 2*pairs;
        if (!Number.isSafeInteger(count)) return [];
        depth += pairs*delta;
        if (depth+a < t-eps) { depth += a; count++; }
      }
      const odd = count % 2, last = ((back ? 0 : t) - depth) / (odd ? dv : dn);
      const evenTravel = first + Math.floor((count-1)/2)*step + (odd ? 0 : last);
      const oddTravel = Math.floor(count/2)*step + (odd ? last : 0);
      exit = add(hit.point, add(mul(u, evenTravel), mul(v, oddTravel)));
      if (sections) sections[1] = { p, t, start: 1-s/p, end: Math.min(1,Math.max(0,odd ? 1-last/step : last/step)),
        first: z/t, oddStep: a/t, evenStep: b/t, back, drift };
    }
    const out = louverOutput(ray, hit, o, exit, [{ index: 1, count, normal: w }], n, realistic, sections);
    if (sections && out[0]) out[0].louver.exit = exit;
    return out;
  }

  function beamSplitterInteract(ray, hit, obj) {
    const t = norm(sub(obj.p2, obj.p1));
    const u = norm(ray.dir);
    const T = obj.transRatio;
    const R = 1 - T;
    const refl = sub(mul(t, 2 * dot(u, t)), u);
    // 反射支路和金属镜一样做一次几何反射（rs = +√R、rp = −√R）：p 分量反号 → 圆偏振翻手性。
    // 以前反射支直接 makeChild 继承 S，手性不翻；透射支保持原偏振、只按 T 衰减。
    const nrm = hit.normal || perp(t);
    const Sref = ray.S
      ? polApply(ray.S, u, refl, incidentS(u, nrm), muDiag(Math.sqrt(Math.max(0, R)), -Math.sqrt(Math.max(0, R))))
      : null;
    return [
      makeChild(hit.point, refl, ray, ray.brightness * R, null, Sref),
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
    if (settings.polRealistic) {
      const source = settings.simulateColors || settings.sourceWavelengths;
      return wavelengthNm(source ? obj.wavelength : (settings.defaultWavelength ?? obj.wavelength));
    }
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
      polAngle: p.polAngle ?? 0,        // 线偏振方位角（相对面内方向）
      polHand: p.polHand ?? 'right',     // 圆偏振旋向
      emit(S) {
        const dir = norm(sub(this.p2, this.p1));
        return [applySourcePol({ origin: this.p1, dir, wavelength: defaultWavelengthOf(S, this), brightness: this.brightness }, this)];
      },
      intersect() { return null; }, interact() { return []; },
    }),
  });

  /* 平片的统一坐标。U 沿 p1→p2，V 沿元件局部纵深，N = U×V。
     世界姿态只在进入 3D 时应用一次，代理对象已经带有世界端点。 */
  function panelFrame(o, world = false) {
    const a = world ? P3(o, o.p1) : o.p1, b = world ? P3(o, o.p2) : o.p2;
    const u = norm(sub(b, a)), v = world ? frame3(o).e3 : o.__e3 || V3(0, 0, 1);
    return { c: mid(a, b), u, v, n: norm(cross3(u, v)), height: dist(a, b), width: 2 * sweepHalf(o) };
  }

  function panelPoint(f, u, v) {
    return add(f.c, add(mul(f.u, u), mul(f.v, v)));
  }

  const intRange = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(n) || lo));

  // 将缩略图按发光格覆盖面积平均，避免只取中心像素时细线或整格消失。
  function lcdPixel(image, i, j, rows, cols, full) {
    const u0 = i * image.h / rows, u1 = (i + 1) * image.h / rows;
    const v0 = full ? j * image.w / cols : Math.floor(image.w / 2);
    const v1 = full ? (j + 1) * image.w / cols : v0 + 1;
    const rgb = [0, 0, 0];
    for (let u = Math.floor(u0); u < u1; u++) for (let v = Math.floor(v0); v < v1; v++) {
      const k = (Math.min(u1, u + 1) - Math.max(u0, u)) * (Math.min(v1, v + 1) - Math.max(v0, v));
      const c = image.rgb[u * image.w + v] >>> 0;
      rgb[0] += k * (c >> 16 & 255); rgb[1] += k * (c >> 8 & 255); rgb[2] += k * (c & 255);
    }
    return rgb.map(c => Math.round(c / ((u1 - u0) * (v1 - v0))));
  }

  // 发光点来自整张屏。2D 和关闭立体发光的 3D 只取屏幕中剖面。
  function lcdGrid(o, settings, world) {
    const full = world && settings.emit3d !== false;
    const rows = intRange(o.rows, 1, 36), cols = full ? intRange(o.cols, 1, 64) : 1;
    const points = [];
    const push = (i, j, color) => points.push({
      u: (i + 0.5) / rows - 0.5, v: (j + 0.5) / cols - 0.5, index: i * cols + j, color,
    });
    const image = o.pattern === 'image' && o.image && o.image.w > 0 && o.image.h > 0 &&
      o.image.w <= 128 && o.image.h <= 72 && Array.isArray(o.image.rgb);
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const col = full ? j : Math.floor(intRange(o.cols, 1, 64) / 2);
      if (o.pattern === 'checker' && ((i + col) & 1)) continue;
      if (o.pattern === 'frame' && full && i && i < rows - 1 && j && j < cols - 1 &&
          i !== Math.floor(rows / 2) && j !== Math.floor(cols / 2)) continue;
      if (image) {
        const rgb = lcdPixel(o.image, i, j, rows, cols, full);
        if (rgb[0] || rgb[1] || rgb[2]) push(i, j, rgb);
      } else push(i, j, [255, 255, 255]);
    }
    // 各点共用同一方向预算，避免从屏幕一角开始截断。路径分叉仍受全局上限控制。
    const max = Math.max(1, Math.floor(Math.min(16384, (settings.maxRays ?? 20000) / 5) / (rows * cols)));
    const requested = (o.spread > 0 || (full && o.spreadH > 0)) ? intRange(o.samples, 1, 512) : 1;
    return { points, rows, cols, full, requested, count: Math.min(requested, max) };
  }

  function lcdPolarizationAxis(o, f) {
    if (!['p', 's', 'linear'].includes(o.polarization)) return null;
    const angle = ((o.polarization === 's' ? 90 : 0) + o.polAngle) * Math.PI / 180;
    return add(mul(f.u, Math.cos(angle)), mul(f.v, Math.sin(angle)));
  }

  // 线偏振轴固定在屏幕上，对斜向光线按横截面投影。
  function lcdStokes(o, axis, dir, brightness) {
    return axis ? polRot([brightness, brightness, 0, 0], -polAngleOf(dir, axis))
      : sourceStokes(o, dir, brightness);
  }

  // 采用低差异角采样，换算 dΩ 后按朗伯余弦加权。白屏总功率与行、列、每点采样数无关。
  // 屏幕自身的相对辐亮度，与发光面投影余弦分开。PLOS ONE 16:e0248180
  // 图 3 给出两个 IPS 样屏的水平、垂直 von Mises 拟合系数，测量范围 ±60°。
  // 沿屏高为 U，沿屏宽为 V。一般方位在两轴的系数间用方向余弦平方插值。
  function lcdProfile(o) {
    if (o.angleModel==='cg247x') return { u:2.62, v:3.37 };
    if (o.angleModel==='u2415b') return { u:2.90, v:2.85 };
    if (o.angleModel!=='custom') return null;
    const fit = v => Math.log(Math.min(100,Math.max(.01,Number.isFinite(v)?v:100))/100) / (Math.SQRT1_2-1);
    return { u:fit(o.at45U), v:fit(o.at45V) };
  }
  function lcdGain(profile,du,dv) {
    if (!profile) return 1;
    // exp(κ(cosθ-1))，归一到法向亮度。等式 1-cosθ=sin²θ/(1+cosθ) 避免正入射除零。
    const cos=Math.sqrt(Math.max(0,1-du*du-dv*dv));
    return Math.exp(-(profile.u*du*du + profile.v*dv*dv)/(1+cos));
  }

  function lcdEmit(o, settings = {}, world = false) {
    const f = panelFrame(o, world), grid = lcdGrid(o, settings, world);
    if (f.height < EPS || !(o.brightness > 0)) return [];
    const front = o.flip ? mul(f.n, -1) : f.n;
    const deg = Math.PI / 180;
    const a = Math.min(179.8, Math.max(0, o.spread)) * deg;
    const b = grid.full ? Math.min(179.8, Math.max(0, o.spreadH)) * deg : 0;
    const wl = defaultWavelengthOf(settings, o) ?? 550;
    const seeds = [];
    const axis = lcdPolarizationAxis(o, f), profile = lcdProfile(o);
    const { count, rows, cols } = grid;
    for (const cell of grid.points) {
      const rgb = cell.color;
      cell.size = Math.min(f.width / cols, f.height / rows);
      const origin = panelPoint(f, cell.u * f.height, cell.v * f.width);
      const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
      const total = o.brightness * lum / (rows * cols);
      const dirs = [];
      let sum = 0;
      for (let j = 0; j < count; j++) {
        // 一条光线时取正中。不同像素使用确定的相位错开，避免全屏同步撞壁。
        const x = (j + 0.5) / count - 0.5;
        const y = !a || count === 1 ? x : ((j * 0.61803398875 + cell.index * 0.41421356237 + 0.5) % 1) - 0.5;
        const su = Math.tan(a * x), sv = Math.tan(b * y);
        const dir = norm(add(front, add(mul(f.u, su), mul(f.v, sv))));
        const w = a && b ? (1 + su * su) * (1 + sv * sv) / (1 + su * su + sv * sv) ** 2
          : 1 / Math.sqrt(1 + su * su + sv * sv);
        dirs.push({ dir, w });
        sum += w;
      }
      for (const { dir, w } of dirs) {
        const brightness = total * w / sum * (profile ? lcdGain(profile,dot(dir,f.u),dot(dir,f.v)) : 1);
        const seed = { origin, dir, brightness, wavelength: wl, lcd: cell };
        seed.S = lcdStokes(o, axis, dir, brightness);
        const sp = spOfS(seed.S);
        seed.bs = sp.s; seed.bp = sp.p;
        seeds.push(seed);
      }
    }
    return seeds;
  }

  reg('lcdSource', {
    cat: 'lightSource', placement: 'line', icon: '▣', label: 'LCD 面光源',
    create: (p = {}) => ({
      type: 'lcdSource', isSource: true,
      p1: p.p1 || { x: -45, y: 150 }, p2: p.p2 || { x: 45, y: 150 },
      panelWidth: p.panelWidth ?? 160, flip: p.flip ?? false,
      brightness: p.brightness ?? 1, wavelength: p.wavelength ?? 550,
      polarization: p.polarization ?? 's', polAngle: p.polAngle ?? 0, polHand: p.polHand ?? 'right',
      spread: p.spread ?? 120, spreadH: p.spreadH ?? 120,
      cols: p.cols ?? 16, rows: p.rows ?? 9, samples: p.samples ?? 24,
      angleModel: p.angleModel ?? 'uniform', at45U:p.at45U ?? 100, at45V:p.at45V ?? 100,
      pattern: p.pattern ?? 'white', image: p.image || null,
      emit(settings) { return lcdEmit(this, settings, false); },
    }),
  });

  // 平行光的等距采样若恰好每步跨若干整格，所有光都会打在同一单胞位置。
  // 每个等宽采样区间仍然只取一点，用中心对称的无理数序列错开位置。
  // 单光线和角度光源的几何不变；每次重绘及 2D / 3D 中剖面可复现。
  function beamPosition(i, n, mix, depth=false) {
    if (!mix || n<=1) return i+.5;
    const offset=.5+(i-(n-1)/2)*(depth ? Math.SQRT2-1 : (Math.sqrt(5)-1)/2);
    return i+(offset-Math.floor(offset));
  }

  reg('beam', {
    cat: 'lightSource', placement: 'line', icon: '≡', label: '光束',
    create: (p = {}) => ({
      type: 'beam', isSource: true, mixCells: p.mixCells ?? true,
      p1: p.p1 || { x: -300, y: -50 }, p2: p.p2 || { x: -300, y: 50 },
      brightness: p.brightness ?? 1, wavelength: p.wavelength ?? 550,
      polarization: p.polarization ?? 'unpolarized',
      polAngle: p.polAngle ?? 0,        // 线偏振方位角（相对面内方向）
      polHand: p.polHand ?? 'right',     // 圆偏振旋向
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
          const pos = add(A, mul(t, (beamPosition(i,Npos,S.mixBeam && this.mixCells) / Npos) * L));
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
      polAngle: p.polAngle ?? 0,        // 线偏振方位角（相对面内方向）
      polHand: p.polHand ?? 'right',     // 圆偏振旋向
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
    // placement 'aim'：第一下定点（光源位置），第二下定朝向 —— 与原版一致
    cat: 'lightSource', more: true, placement: 'aim', icon: '◔', label: '角度光源',
    create: (p = {}) => {
      /* rot  中心朝向(°)；spread 上下张角(°)=元件平面内、2D 里看到的那张扇面；
         spreadH 左右张角(°)=垂直于元件平面的纵深张角，只在 3D 的椭圆锥上体现。
         旧数据没有 spreadH 时让它等于 spread ⇒ 退化成原来的圆锥，画面不变。 */
      let rot = p.rot, spread = p.spread;
      if (rot === undefined && p.a1 !== undefined) {
        rot = ((p.a1 ?? -60) + (p.a2 ?? 60)) / 2;
        spread = Math.abs((p.a2 ?? 60) - (p.a1 ?? -60));
      }
      const sp = spread ?? 60;
      return {
        type: 'angleSource', isSource: true,
        x: p.x ?? -300, y: p.y ?? 0, brightness: p.brightness ?? 1, wavelength: p.wavelength ?? 550,
        polarization: p.polarization ?? 'unpolarized',
        polAngle: p.polAngle ?? 0,        // 线偏振方位角（相对面内方向）
        polHand: p.polHand ?? 'right',     // 圆偏振旋向
        rot: rot ?? 0, spread: sp, spreadH: p.spreadH ?? sp,
        aimAngle() { return (this.rot || 0) * Math.PI / 180; },
        emit(S) {
          const N = Math.max(1, Math.round(S.rayDensity * 500));
          const wl = defaultWavelengthOf(S, this);
          const rot = (this.rot || 0) * Math.PI / 180;
          const half = Math.max(1, Math.min(360, this.spread ?? 60)) * Math.PI / 360;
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
      // refIndex = 0 是金属镜（默认理想导体 rs=1、rp=−1；开启「现实增强」后按复折射率 n+ik 算菲涅耳）；
      // >1 视为裸介质表面，反射按菲涅耳 Rs/Rp 分开算 —— 布儒斯特角上 p 分量会被灭掉
      refIndex: p.refIndex ?? 0,
      // 现实增强用的金属复折射率（默认铝在 550 nm 附近：n≈0.96、k≈6.69）
      metalN: p.metalN ?? 0.96,
      metalK: p.metalK ?? 6.69,
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      interact(ray, hit, scene) { return mirrorInteract(ray, hit, this, scene); },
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

  /* ---------------- 正交百叶板 ----------------
     两片玻璃平板正交贴合，每片板里密排着**垂直于板面**的镜面条（百叶），
     两片的条方向互相垂直 —— 于是透光锥是「两个方向的倾角都得小」的方锥。
     参数：单层厚度 t、条间距 p、方位角 ψ（两层一起绕板面法线转，默认 45°）、
     板尺寸（由 p1/p2 给出）。 */
  reg('louver', {
    cat: 'glass', placement: 'line', icon: '☰', label: '正交百叶',
    create: (p = {}) => ({
      type: 'louver',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 },
      thickness: p.thickness ?? 3,       // 单层板厚（= 反光条的"通道长度"，两层贴合 → 总厚 2t）
      spacing: p.spacing ?? 0.3,         // 相邻反光条的间距
      shift1: p.shift1 ?? 0, shift2: p.shift2 ?? 0,  // 两层的排条偏移，以格为单位
      azimuth: p.azimuth ?? 45,          // 两层的方位：绕板面法线转，默认 45°（方口斜着摆）
      // 透光半角 = atan(间距/板厚)，再按方位角放大（见 louverTau）。
      // 间距必须明显小于板厚才是百叶：0.3/0.8 这种「间距比板厚还大」的组合算出 ±69°，等于玻璃窗。
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      wallMedium: p.wallMedium ?? 1.5, glassPath: !!p.glassPath,
      interact(ray, hit, scene) { return louverInteract(ray, hit, this, null, scene); },
    }),
  });

  reg('louver1', {
    cat: 'glass', placement: 'line', icon: '≡', label: '单层百叶',
    create: (p = {}) => ({
      type: 'louver1',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 },
      thickness: p.thickness ?? 3,       // 板厚（= 通道深度）
      spacing: p.spacing ?? 0.3,         // 相邻叶片的法向间距
      shift1: p.shift1 ?? 0,
      blade: p.blade ?? 0,               // 叶片倾角：剖面内的倾斜，2D 可见
      azimuth: p.azimuth ?? 0,           // 叶片方位：板面内转向，2D 不可见、3D 可见
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      wallMedium: p.wallMedium ?? 1.5, glassPath: !!p.glassPath,
      interact(ray, hit, scene) { return louver1Interact(ray, hit, this, null, scene); },
    }),
  });

  /* ---------------- 阻挡 ---------------- */
  // 两种膜片均为有限的无厚度平面。穿过外边界之外的光线绕过膜片。
  const isFilm = o => o.type === 'controlFilm' || o.type === 'windowFilm';
  const isBladePanel = o => o.type === 'louver' || o.type === 'louver1';

  // 普通求交会跳过 t=0，直接贴在 LCD 或百叶上的膜需要在当前点处理。
  // 同一点连续贴多层时，每张只处理一次。离开后折返仍可再次穿膜。
  function contactFilm(r, films) {
    const last = r.events[r.events.length - 1]?.obj;
    if (last && !isFilm(last) && !isBladePanel(last)) return null;
    const p = r.path[r.path.length - 1];
    for (const { o, f } of films) {
      const v = sub(p, f.c);
      if (Math.abs(dot(v, f.n)) > EPS || Math.abs(dot(r.dir, f.n)) < EPS ||
          Math.abs(dot(v, f.u)) > f.height / 2 + EPS || Math.abs(dot(v, f.v)) > f.width / 2 + EPS) continue;
      let seen = false;
      for (let i = r.events.length - 1; i >= 0 && dist(r.events[i].point, p) <= EPS; i--) {
        if (r.events[i].obj === o) { seen = true; break; }
      }
      if (!seen) return { t: 0, point: p, normal: f.n, obj: o };
    }
    return null;
  }

  // 单层板从入射参考面推进到真实出口。放在参考面与出口之间的平行薄片
  // 视为出口贴片，按标注位置排序，取整段板内传播后的横向坐标检验口径。
  // 这也让紧贴出口的第二块板能在 t=0 处接力，不会被防自交的微小偏移跳过。
  function surfaceHit(r, plates, is3) {
    const slab=r.slab;
    if (!slab || dot(r.dir,slab.n)<=EPS) return null;
    let best=null;
    for (const {o,f} of plates) {
      if (o===slab.board || slab.seen.includes(o)) continue;
      if (Math.abs(Math.abs(dot(slab.n,f.n))-1)>1e-10) continue;
      const h=dot(sub(f.c,slab.start),slab.n);
      if (h < -EPS || h>slab.depth+EPS || (isBladePanel(o) && h<=EPS)) continue;
      if (best && (h>best.h+EPS || (Math.abs(h-best.h)<=EPS &&
          (!isBladePanel(best.obj) || isBladePanel(o))))) continue;
      const shift=mul(slab.n,slab.depth-h);
      const q=sub(slab.end,shift), origin=sub(q,r.dir);
      const hit=is3 ? intersect3(o,origin,r.dir) : o.intersect(origin,r.dir);
      if (!hit || Math.abs(hit.t-1)>1e-6) continue;
      best={...hit,t:0,h,point:q,obj:o,surface:slab.end,shift};
    }
    return best;
  }

  function filmIntersect(o, d) {
    if (!this.enabled) return null;
    const h = intersectSegment(o, d, this.p1, this.p2);
    return h && Math.abs(h.point.z || 0) <= sweepHalf(this) + EPS ? h : null;
  }

  // 3M US11947135B2 表 5A / 5B，市售比较样片 CE2。数值相对于同角度无膜。
  // 只有 0、±30° 是单点。35–80° 的均值按 cos 尾部积分反求幅度，
  // 其余为插值或外推，不能作为指定成品的逐角实测数据。
  const filmRad = Math.PI / 180, filmPeak = 0.643;
  function filmSide(at30, mean) {
    const tail = mean * 45 * filmRad / (Math.sin(80 * filmRad) - Math.sin(35 * filmRad));
    const at35 = tail * Math.cos(35 * filmRad);
    const edge = 30 + 5 * (at30 - 0.05 * filmPeak) / (at30 - at35);
    return { at30, at35, tail, edge };
  }
  const filmLeft = filmSide(0.048, 0.0106), filmRight = filmSide(0.136, 0.0156);
  const filmFullAngle = filmLeft.edge + filmRight.edge;

  // 将斜截面的膜内横向斜率换回等效主截面角；栅线方向不额外限角。
  // 两侧分别缩放至其 5% 边界，边界外平滑地拉伸角坐标到掠射，窄视角仍有尾光。
  function filmFit(slope, n, dn, bias, full) {
    const alpha = Math.asin(Math.max(-1, Math.min(1, n * slope / Math.hypot(1, slope)))) / filmRad;
    const a = Math.abs(alpha - bias), plus = alpha >= bias;
    const { at30, at35, edge, tail } = plus ? filmRight : filmLeft;
    const limit = 90 + (plus ? -bias : bias);
    const scale = Math.max(0.1, Math.min(180, full)) / filmFullAngle;
    const until = Math.min(edge * scale, limit * 0.999999);
    const x = a <= until ? a * edge / until :
      edge + (a - until) * (90 - edge) / (limit - until);
    const t = x <= 30 ? filmPeak + (at30 - filmPeak) * x / 30 :
      x <= 35 ? at30 + (at35 - at30) * (x - 30) / 5 : tail * Math.cos(x * filmRad);
    // 主截面曲线已经包含界面损耗。只对偏离该截面的分量补偿双表面菲涅耳透射。
    const skew = filmFaces(Math.abs(dn), n) / Math.max(1e-12, filmFaces(Math.cos(alpha * filmRad), n));
    return Math.max(0, t) * Math.min(1, skew);
  }
  function filmFaces(c, n) {
    if (n <= 1) return 1;
    const d = Math.sqrt(n * n - 1 + c * c);
    const s = 4 * c * d / (c + d) ** 2, p = 4 * n * n * c * d / (n * n * c + d) ** 2;
    return (s * s + p * p) / 2;
  }

  /* 吸收式微百叶。视角是空气中主截面两侧的截止角之差，偏角为峰值方向。
     按切向波矢守恒求膜内横向走离，再做分段线性开口重叠近似。斜偏时两侧各自
     标定到指定截止角，超出半球的部分裁至掠入射。反向传播沿同一条光路透过率相同。 */
  function controlResponse(o, dir) {
    const f = panelFrame(o), d = norm(dir), rad = Math.PI / 180;
    const dn = dot(d, f.n), axis = plateAxis(o, o.axis);
    const dt = dot(d, axis) * (dn < 0 ? -1 : 1);
    const n = Math.max(1, o.filmIndex);
    const slope = dt / Math.sqrt(Math.max(1e-16, n * n - 1 + dn * dn));
    const q = angle => {
      const s = Math.sin(Math.min(89.9999, Math.max(-89.9999, angle)) * rad);
      return s / Math.sqrt(Math.max(1e-16, n * n - s * s));
    };
    const bias = Math.min(89, Math.max(-89, o.bias));
    if (o.realTransmission) {
      const transmission = Math.min(1, Math.max(0, o.peak)) * filmFit(slope, n, dn, bias, o.viewAngle);
      return { transmission, angle: Math.atan2(dt, Math.abs(dn)) / rad, slope };
    }
    const half = Math.min(90, Math.max(0, o.viewAngle / 2));
    const center = q(bias), edge = q(bias + (slope < center ? -half : half));
    const dist = Math.abs(slope - center);
    const overlap = dist < 1e-12 ? 1 : Math.max(0, 1 - dist / Math.max(1e-12, Math.abs(edge - center)));
    const transmission = overlap < 1e-12 ? 0 : overlap * Math.min(1, Math.max(0, o.peak));
    return { transmission, angle: Math.atan2(dt, Math.abs(dn)) / rad, slope };
  }

  function filmPass(ray, hit, response) {
    hit.film = response;
    const t = response.transmission;
    if (!(t > 0)) return [];
    return [makeChild(hit.point, ray.dir, ray, ray.brightness * t, null, ray.S && ray.S.map(x => x * t))];
  }

  reg('controlFilm', {
    cat: 'blocker', placement: 'line', icon: '▥', label: '微百叶控光膜',
    create: (p = {}) => ({
      type: 'controlFilm',
      p1: p.p1 || { x: -55, y: 140 }, p2: p.p2 || { x: 55, y: 140 },
      enabled: p.enabled ?? true, panelWidth: p.panelWidth ?? 180,
      viewAngle: p.viewAngle ?? 48, bias: p.bias ?? 0, axis: p.axis ?? 90,
      filmIndex: p.filmIndex ?? 1.5, peak: p.peak ?? 1, realTransmission: !!p.realTransmission,
      intersect: filmIntersect,
      interact(ray, hit) { return filmPass(ray, hit, controlResponse(this, ray.dir)); },
    }),
  });

  // 窗口以膜中心为基准。梯形两端分别靠近 p1、p2，矩形共用一个宽度。
  function windowWidthAt(o, u) {
    const h = Math.max(0, o.windowHeight);
    if (!h || Math.abs(u - o.offsetU) > h / 2 + EPS) return 0;
    const t = Math.min(1, Math.max(0, 0.5 + (u - o.offsetU) / h));
    const w1 = Math.max(0, o.windowWidth), w2 = o.shape === 'trapezoid' ? Math.max(0, o.endWidth) : w1;
    return w1 * (1 - t) + w2 * t;
  }

  // 裁切到实际膜片边缘，供 3D 与 2D 剖面绘图。窗口移出整张膜时返回空数组。
  function windowOutline(o) {
    if (!(o.windowHeight > 0)) return [];
    const hu = dist(o.p1, o.p2) / 2, hv = sweepHalf(o);
    const l = o.offsetU - o.windowHeight / 2, r = o.offsetU + o.windowHeight / 2;
    const a = windowWidthAt(o, l) / 2, b = windowWidthAt(o, r) / 2;
    if (!(a || b)) return [];
    let poly = [[l, o.offsetV - a], [r, o.offsetV - b], [r, o.offsetV + b], [l, o.offsetV + a]];
    for (const [k, sign, lim] of [[0, -1, hu], [0, 1, hu], [1, -1, hv], [1, 1, hv]]) {
      const clipped = [];
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i], q = poly[(i + 1) % poly.length];
        const dp = sign * p[k] - lim, dq = sign * q[k] - lim;
        if (dp <= 0) clipped.push(p);
        if ((dp > 0) !== (dq > 0)) {
          const t = dp / (dp - dq);
          clipped.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
        }
      }
      poly = clipped;
    }
    return poly;
  }

  reg('windowFilm', {
    cat: 'blocker', placement: 'line', icon: '▢', label: '开窗遮光膜',
    create: (p = {}) => ({
      type: 'windowFilm',
      p1: p.p1 || { x: -150, y: 0 }, p2: p.p2 || { x: 150, y: 0 },
      enabled: p.enabled ?? true, panelWidth: p.panelWidth ?? 320,
      shape: p.shape ?? 'rect', windowHeight: p.windowHeight ?? 90,
      windowWidth: p.windowWidth ?? 160, endWidth: p.endWidth ?? 200,
      offsetU: p.offsetU ?? 0, offsetV: p.offsetV ?? 0,
      intersect: filmIntersect,
      interact(ray, hit) {
        const f = panelFrame(this), diff = sub(hit.point, f.c);
        const u = dot(diff, f.u), v = dot(diff, f.v), w = windowWidthAt(this, u);
        const open = w > 0 && Math.abs(v - this.offsetV) <= w / 2 + EPS;
        return filmPass(ray, hit, { u, v, transmission: open ? 1 : 0 });
      },
    }),
  });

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
        step: p.step ?? 1, showNumbers: p.showNumbers ?? true,
      });
    },
  });

  /* ---------- 偏振片 / 波片：薄平面，可绕自身法线转 ----------
     角度以「板长方向 t」为 0°、「面外方向 e3」为 90°：
       2D 侧视里 0° 的轴在纸面内（走 p 偏振）、90° 的轴在纸面外（走 s 偏振），
       于是单看侧视就知道它现在放的是哪个方向。
     斜入射时把轴投影到光线垂面再归一 —— 这才是它实际"看到"的偏振方向。 */
  function plateAxis(o, deg) {
    const t = norm(sub(o.p2, o.p1));
    const e3 = o.__e3 ? norm(o.__e3) : { x: 0, y: 0, z: 1 };
    const a = (deg * Math.PI) / 180;
    return norm(add(mul(t, Math.cos(a)), mul(e3, Math.sin(a))));
  }

  // 元件轴 → 光线垂面内的方向（斜入射时是它在横向的投影）
  function axisOnWave(o, deg, d) {
    const ax = plateAxis(o, deg);
    const sh = sub(ax, mul(d, dot(ax, d)));
    return len(sh) > 1e-7 ? norm(sh) : null;
  }

  reg('polarizer', {
    cat: 'polar', placement: 'line', icon: '⇥', label: '偏振片',
    create: (p = {}) => ({
      type: 'polarizer',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 },
      axis: p.axis ?? 0,                     // 透光轴，°（0 = 沿板长，90 = 沿纵深）
      extinction: p.extinction ?? 1e-4,      // 正交分量的漏光比（0 = 理想偏振片）
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      interact(ray, hit) {
        const d = norm(ray.dir);
        const sh = axisOnWave(this, this.axis || 0, d);
        if (!sh || !ray.S) return [makeChild(hit.point, d, ray)];
        const e = Math.max(0, Math.min(1, this.extinction ?? 1e-4));
        // 理想偏振片是 Jones diag(1,0)：投影到透光轴，另一分量按 √e 漏一点
        return [makeChild(hit.point, d, ray, undefined, null,
          polApply(ray.S, d, d, sh, muDiag(1, Math.sqrt(e))))];
      },
    }),
  });

  /* 圆偏振片：与线偏振片不同的独立元件，不需要透光轴方向 ——
     它的作用只取决于入射 Stokes 的 S3（右旋 − 左旋）。 */
  reg('circularPolarizer', {
    cat: 'polar', placement: 'line', icon: '◎', label: '圆偏振片',
    create: (p = {}) => ({
      type: 'circularPolarizer',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 },
      hand: p.hand ?? 'right',             // 透过旋向：right / left
      transmission: p.transmission ?? 1,   // 同旋向透过率
      extinction: p.extinction ?? 0,       // 反旋向漏光比（相对透过率）
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      interact(ray, hit) {
        const d = norm(ray.dir);
        const sp = raySP(ray);
        const S = ray.S || [sp.s + sp.p, sp.p - sp.s, 0, 0];
        const mu = muCircPolarizer(this.hand, this.transmission, this.extinction);
        const out = [0, 0, 0, 0];
        for (let i = 0; i < 4; i++) {
          let v = 0;
          for (let j = 0; j < 4; j++) v += mu[i * 4 + j] * S[j];
          out[i] = v;
        }
        return [makeChild(hit.point, d, ray, undefined, null, out)];
      },
    }),
  });

  reg('clcPolarizer', {
    cat: 'polar', placement: 'line', icon: '◉', label: 'CLC 圆偏振片',
    create: (p = {}) => ({
      type: 'clcPolarizer',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 },
      hand: p.hand ?? 'right',             // 螺旋旋向：right / left
      pitch: p.pitch ?? 350,               // 螺距 p (nm)
      nAvg: p.nAvg ?? 1.6,                 // 平均折射率 n̄
      dn: p.dn ?? 0.2,                     // 双折射 Δn = ne − no
      turns: p.turns ?? 10,                // 螺距数 N = d/p，决定反射率
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      interact(ray, hit) {
        const d = norm(ray.dir);
        const sp = raySP(ray);
        const S = ray.S || [sp.s + sp.p, sp.p - sp.s, 0, 0];
        const b = clcBand(this);
        const wl = ray.wavelength ?? 550;
        const inBand = wl >= b.lo && wl <= b.hi;
        const { refl, trans } = clcStokes(S, this.hand, inBand, b.R);
        const kids = [];
        const n = norm(hit.normal);
        const c = dot(d, n);
        if (inBand && refl[0] > 1e-12 && Math.abs(c) > 1e-6) {
          const rd = sub(d, mul(n, 2 * c));
          kids.push(makeChild(hit.point, rd, ray, undefined, null, refl));
        }
        // 透射与反射可以同时存在。记录透射支的 S0，不能把反射支并入透射功率。
        hit.transmittedPower = Math.max(0, trans[0]);
        if (trans[0] > 1e-12) kids.push(makeChild(hit.point, d, ray, undefined, null, trans));
        return kids;
      },
    }),
  });

  // 透明零级单轴波片，光轴在片内，外界为空气。忽略材料色散与多次内反射。
  // 令 a 为入射单位向量沿晶体光轴的分量，s² 为其片内分量的模方。
  // 对普通/非普通波法向波数之差按 Δn 一阶展开：
  //   (q_e - q_o)/Δn ≈ (1 - a²/n²) / sqrt(1 - s²/n²)。
  // 保留原来的波前快轴投影，不改变出射方向。retard 是设计波长下的法向延迟。
  function waveplateResponse(o, dir, wavelength) {
    const d = norm(dir);
    const wl = wavelengthNm(wavelength), design = wavelengthNm(o.designWavelength);
    const n = Number.isFinite(o.plateIndex) && o.plateIndex > 1 ? o.plateIndex : 1.5;
    const fast = o.fastAxis || 0;
    const u = dot(d, plateAxis(o, fast)), v = dot(d, plateAxis(o, fast + 90));
    const sin2 = Math.min(1, u * u + v * v);
    const a = o.opticAxis === 'fast' ? u : v;
    const factor = (1 - a * a / (n * n)) / Math.sqrt(1 - sin2 / (n * n));
    return {
      angle: Math.asin(Math.sqrt(sin2)) * 180 / Math.PI,
      retard: (o.retard || 0) * (design / wl) * factor,
    };
  }

  reg('waveplate', {
    cat: 'polar', placement: 'line', icon: '⇄', label: '波片',
    create: (p = {}) => ({
      type: 'waveplate',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 },
      retard: p.retard ?? 180,               // 相位差：180 = 半波片，90 = ¼ 波片
      fastAxis: p.fastAxis ?? 0,             // 快轴方向，°
      designWavelength: p.designWavelength ?? 550,   // 额定相位对应的波长，nm
      plateIndex: p.plateIndex ?? 1.5,              // 波片的等效折射率
      opticAxis: p.opticAxis === 'fast' ? 'fast' : 'slow',
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      interact(ray, hit, scene) {
        const d = norm(ray.dir);
        const sh = axisOnWave(this, this.fastAxis || 0, d);
        if (!sh || !ray.S) return [makeChild(hit.point, d, ray)];
        const response = scene?.settings?.polRealistic ? waveplateResponse(this, d, ray.wavelength) : null;
        const retard = response ? response.retard : (this.retard || 0);
        const child = makeChild(hit.point, d, ray, undefined, null,
          polApply(ray.S, d, d, sh, muRetard((retard * Math.PI) / 180)));
        if (response) child.waveplate = response;
        return [child];
      },
    }),
  });

  reg('detector', {
    cat: 'other', placement: 'line', icon: '⊟', label: '探测器',
    create: (p = {}) => ({
      type: 'detector',
      p1: p.p1 || { x: 0, y: -100 }, p2: p.p2 || { x: 0, y: 100 },
      // 检偏器：装上之后只能看到透光轴方向的分量（Malus），扫角度就能读出偏振态
      analyzerOn: p.analyzerOn ?? false,
      analyzerAxis: p.analyzerAxis ?? 0,
      // 探测器不阻挡光：命中后原样透过，只记录到达该点的功率
      intersect(o, d) { return intersectSegment(o, d, this.p1, this.p2); },
      interact(ray, hit, scene) {
        const sp = raySP(ray);
        const S = ray.S || [sp.s + sp.p, sp.p - sp.s, 0, 0];
        const pi = polInfo(S);
        // 检偏器：把 Stokes 投影到透光轴，得到「透过检偏器后的功率」
        let pass = pi.s0;
        if (this.analyzerOn) {
          const t = norm(sub(this.p2, this.p1));
          const e3 = this.__e3 ? norm(this.__e3) : { x: 0, y: 0, z: 1 };
          const a = ((this.analyzerAxis || 0) * Math.PI) / 180;
          const axis = norm(add(mul(t, Math.cos(a)), mul(e3, Math.sin(a))));
          const d = norm(ray.dir);
          let sh = sub(axis, mul(d, dot(axis, d)));
          if (len(sh) > 1e-7) {
            sh = norm(sh);
            // 把 S 转到「透光轴 = 第一基向量」的坐标系，取 (S0+S1)/2 就是通过功率
            const B = polBasis(d);
            const psi = Math.atan2(dot(sh, B.e2), dot(sh, B.e1));
            const Sv = polRot(S, psi);
            pass = Math.max(0, (Sv[0] + Sv[1]) / 2);
          } else pass = 0;
        }
        if (scene && Array.isArray(scene.__hits)) {
          scene.__hits.push({
            obj: this, point: { x: hit.point.x, y: hit.point.y },
            s: sp.s, p: sp.p, brightness: pi.s0, wavelength: ray.wavelength,
            S: S.slice(), dop: pi.dop, az: pi.az, ell: pi.ell, pass,
            ax: this.analyzerOn ? this.analyzerAxis : null,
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

  /* ============================== 3D 扩展层 ==============================
     模型：2D 场景就是 3D 空间里的 z=0 平面。
       · 元件增加 z（沿平面法向的纵深）与 tiltX / tiltY（绕自身锚点的倾角）；
       · 立体形状 = 该元件的 2D 轮廓（母线）绕「元件平面内的回转轴」旋转生成的回转面。
     为什么 2D 逻辑只有一份：射线与回转面必定共面于「过旋转轴且含该射线」的平面，
     把这个平面当成新的 2D 平面，回转面在其中的截面正好就是那条母线 ——
     于是 3D 求交可以原样调用元件已有的 2D intersect，只在前后做一次坐标变换。
     改母线定义，2D 截面与 3D 立体同时改变，不存在第二份几何。
     z=0 且无倾斜时，回转面在 xy 平面的截面逐点等于原 2D 轮廓。 */

  const FRAME_WM = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  const LOCAL_WM = typeof WeakMap !== 'undefined' ? new WeakMap() : null;

  // 元件的 2D 锚点：倾斜与纵深都绕它进行
  function center2d(o) {
    if (o.p1 && o.p2 && isFinite(o.p1.x) && isFinite(o.p2.x)) return { x: (o.p1.x + o.p2.x) / 2, y: (o.p1.y + o.p2.y) / 2 };
    if (o.center && isFinite(o.center.x)) return { x: o.center.x, y: o.center.y };
    if (Array.isArray(o.verts) && o.verts.length) {
      let sx = 0, sy = 0;
      for (const v of o.verts) { sx += v.x; sy += v.y; }
      return { x: sx / o.verts.length, y: sy / o.verts.length };
    }
    if (o.origin && isFinite(o.origin.x)) return { x: o.origin.x, y: o.origin.y };
    if (isFinite(o.x) && isFinite(o.y)) return { x: o.x, y: o.y };
    if (o.p1 && isFinite(o.p1.x)) return { x: o.p1.x, y: o.p1.y };
    return { x: 0, y: 0 };
  }

  /* 元件局部坐标系：e1/e2 张成元件所在平面，e3 为其法向。无倾斜时 e1=(1,0,0)、e2=(0,1,0)。
     三个姿态角的作用：
       tiltX / tiltY —— 把整块元件（连同它的口径）转出 2D 平面；
       spin          —— 绕元件**自身法向**自转，只改口径朝向，元件所在平面不变。 */
  function frame3(o) {
    const z = o.z || 0, tx = o.tiltX || 0, ty = o.tiltY || 0, sn = o.spin || 0;
    const A = center2d(o);
    if (FRAME_WM) {
      const c = FRAME_WM.get(o);
      // 锚点也必须进缓存键：拖动元件后 A 变了，用旧帧会把刚体变换算错
      if (c && c.z === z && c.tx === tx && c.ty === ty && c.sn === sn && c.A.x === A.x && c.A.y === A.y) return c;
    }
    const th = tx * Math.PI / 180, ph = ty * Math.PI / 180;
    const ct = Math.cos(th), st = Math.sin(th), cp = Math.cos(ph), sp = Math.sin(ph);
    // R = Ry(ph)·Rx(th)；各基向量即 R 的三列
    let e1 = V3(cp, 0, -sp);
    let e2 = V3(st * sp, ct, st * cp);
    if (sn) {
      const a = sn * Math.PI / 180, cs = Math.cos(a), ss = Math.sin(a);
      const f1 = V3(e1.x * cs + e2.x * ss, e1.y * cs + e2.y * ss, e1.z * cs + e2.z * ss);
      const f2 = V3(e2.x * cs - e1.x * ss, e2.y * cs - e1.y * ss, e2.z * cs - e1.z * ss);
      e1 = f1; e2 = f2;
    }
    const f = { A, z, tx, ty, sn, e1, e2, e3: cross3(e1, e2) };
    if (FRAME_WM) FRAME_WM.set(o, f);
    return f;
  }

  // 2D 点 → 3D（保持元件平面内的相对位置）
  function P3(o, p) {
    if (!p) return p;
    const f = frame3(o);
    const u = p.x - f.A.x, v = p.y - f.A.y;
    return V3(f.A.x + u * f.e1.x + v * f.e2.x,
      f.A.y + u * f.e1.y + v * f.e2.y,
      f.z + u * f.e1.z + v * f.e2.z);
  }

  /* 元件局部坐标 → 3D。P3 收的是**世界 2D 点**（内部要先减去锚点），
     L3 收的是**已经以锚点为原点**的局部点（比如元件 2D interact 返回的子光线原点）。
     两者混用会把锚点偏移整份丢掉或加两遍 —— 透镜出射光线的 3D 原点因此落在 x≈0。 */
  function L3(o, p) {
    if (!p) return p;
    const f = frame3(o);
    return V3(f.A.x + p.x * f.e1.x + p.y * f.e2.x,
      f.A.y + p.x * f.e1.y + p.y * f.e2.y,
      f.z + p.x * f.e1.z + p.y * f.e2.z);
  }

  // 2D 方向 → 3D 方向（不含平移）
  function D3(o, d) {
    const f = frame3(o);
    return norm(add(mul(f.e1, d.x), mul(f.e2, d.y)));
  }

  /* ---- 两种立体生成方式 ----
     rev   回转体：曲面类元件绕自身平面内的对称轴旋转，球面透镜绕光轴旋转。
           截面是曲线本身 → 抛物面镜是真旋转抛物面（焦点是一个点）、圆弧镜是真球面、圆形玻璃是真球、
           球面透镜是真正的双球面片（两个方向同时聚焦，有球差）。
     extrude 拉伸：**平面类**元件（平面镜、理想透镜、分束镜、界面、光栅、阻挡、探测器…）
           与**闭合区域**（玻璃块、自定义玻璃、参数玻璃）沿面外方向拉伸。
           平面镜得到一个立在元件平面里的矩形镜面，玻璃块得到一根真实的条形玻璃。
     为什么平面类不能也做回转：镜面绕「面内的垂线」旋转会转出一张与该垂线垂直的圆盘，
     那张盘的法线就落在元件平面内 —— 倾斜它等于绕自身法线自转，倾斜完全失效。
     拉伸则天然得到「立在元件平面内、法线也在平面内」的镜面，倾斜立刻有意义。
     两者在 z=0 且无倾斜时，3D 求交结果与 2D 求交逐位一致（见测试 3D=2D 一组）。 */
  const REV_TYPES = {
    parabolicMirror: 1, arcMirror: 1, curveMirror: 1, customMirror: 1, paramMirror: 1,
    customSurface: 1, circleGlass: 1, circleBlocker: 1,
    /* 球面透镜：轮廓是「两段球面弧 + 两条口径边」围成的闭合区域，绕光轴旋转得到
       真实的轴对称球面透镜。2D 截面完全不变，但 3D 里它两个方向都聚焦 ——
       挤出成柱面时只有一个方向有光焦度，另一个方向完全不聚焦。 */
    sphericalLens: 1,
  };
  // 回转体里需要按介质折射的那一类（其余回转体都是反射/阻挡，交互逻辑与 2D 相同）
  const REV_REFRACT = { sphericalLens: 1 };
  function isPrism(o) { return !(o && REV_TYPES[o.type]); }

  /* 扫掠面的半宽：取元件自身的尺寸。视图按这个值画出前后面，
     求交也按这个值裁掉面外过远的光线 —— 于是「画出来的面」就是「参与计算的面」。
     z=0 平面内的光线在该方向上的偏移恒为 0（元件平面与 z=0 的交线过锚点），
     所以 2D 基线行为不受影响。 */
  function sweepHalf(o) {
    if (!o) return 60;
    if (Number.isFinite(o.panelWidth)) return Math.max(0.001, o.panelWidth) / 2;
    if (o.p1 && o.p2 && isFinite(o.p1.x) && isFinite(o.p2.x)) {
      return Math.max(20, Math.hypot(o.p2.x - o.p1.x, o.p2.y - o.p1.y) / 2);
    }
    if (Array.isArray(o.verts) && o.verts.length) {
      const A = center2d(o);
      let m = 20;
      for (const v of o.verts) m = Math.max(m, Math.hypot(v.x - A.x, v.y - A.y));
      return m;
    }
    if (o.radius) return o.radius;
    return 60;
  }

  // 把元件平移到锚点为原点。同一轮追迹复用局部副本，下一轮会清除。
  // 独立调用 intersect3 时，同样检查薄膜的启用状态和一端相对中心的位置。
  function local2d(o) {
    const A = center2d(o);
    if (LOCAL_WM) {
      const c = LOCAL_WM.get(o);
      if (c && c.ax === A.x && c.ay === A.y && c.obj.enabled === o.enabled &&
          (!o.p1 || (c.obj.p1 && c.obj.p1.x === o.p1.x - A.x && c.obj.p1.y === o.p1.y - A.y))) return c.obj;
    }
    // 平移时不能只留 x/y：顶点上还挂着 arc 标记（圆弧段靠它认），丢了就会把弧当成弦
    const sh = (p) => (p && isFinite(p.x)) ? Object.assign({}, p, { x: p.x - A.x, y: p.y - A.y }) : p;
    const c2 = Object.assign({}, o, { p1: sh(o.p1), p2: sh(o.p2), p3: sh(o.p3) });
    if (o.center) c2.center = sh(o.center);
    if (o.origin) c2.origin = sh(o.origin);
    if (Array.isArray(o.verts)) c2.verts = o.verts.map(sh);
    if (LOCAL_WM) LOCAL_WM.set(o, { ax: A.x, ay: A.y, obj: c2 });
    return c2;
  }

  /* 回转轴（元件平面内的一条直线）：2D 轮廓绕它旋转成 3D 实体。
       球面透镜                    → 光轴（前后顶点连线）→ 真球面片，两个方向都聚焦；
       抛物面镜/曲线镜             → 抛物线自身的对称轴 → 生成旋转抛物面（焦点为一点）；
       圆弧镜                     → 圆心指向弧顶 → 生成球面；
       圆形玻璃/圆形阻挡           → 过圆心 → 生成球。 */
  function revAxis2d(o) {
    const t = o.type;
    /* 球面透镜必须绕**光轴**转。若按通用规则绕「垂直于 p1→p2 的线」转，
       两条球面弧会被扫成一圈圆环，完全不是透镜。
       轴方向只取 xy 分量：纵深由 frame3 统一处理，混进来会把方向算歪。 */
    if (t === 'sphericalLens' && o.p1 && o.p2) {
      const ax2 = o.p2.x - o.p1.x, ay2 = o.p2.y - o.p1.y;
      const al = Math.hypot(ax2, ay2) || 1;
      return { A: center2d(o), dir: { x: ax2 / al, y: ay2 / al } };
    }
    if (t === 'parabolicMirror' || t === 'curveMirror' || t === 'customMirror' ||
      t === 'paramMirror' || t === 'customSurface' || t === 'customGlass' || t === 'paramGlass') {
      const fr = parabolaFrame(o);
      return { A: fr.V, dir: fr.axis };
    }
    if (t === 'arcMirror') {
      const fr = arcFrame(o);
      if (!fr.flat) return { A: fr.P, dir: norm(sub(fr.P, fr.C)) };
    }
    if (t === 'circleGlass' || t === 'circleBlocker') {
      // 圆心类元件的几何存在 center 上（不是 x/y），锚点必须取 center，否则轴会落在原点
      const c = (o.center && isFinite(o.center.x)) ? o.center : { x: o.x || 0, y: o.y || 0 };
      return { A: { x: c.x, y: c.y }, dir: { x: 1, y: 0 } };
    }
    if (o.p1 && o.p2) return { A: mid(o.p1, o.p2), dir: perp(norm(sub(o.p2, o.p1))) };
    return { A: center2d(o), dir: { x: 1, y: 0 } };
  }

  /* 把元件几何映射到「轴坐标」：x=沿轴距离 s，y=到轴的垂距 r（刚体变换，形状不变）。
     闭合轮廓（球面透镜的 verts）也要一起变换 —— 否则求交会拿世界坐标的顶点去和
     轴坐标的射线比，交点位置整个错位。缓存键取锚点 / 轴方向 / 顶点首尾，
     几何没变时不再重建（透镜有几十个顶点，每次都重建会把追踪拖垮）。 */
  const AX_WM = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  function axisCoords(o) {
    const ra = revAxis2d(o);
    const A = ra.A, u2 = norm(ra.dir), n2 = perp(u2);
    const v0 = (Array.isArray(o.verts) && o.verts.length) ? o.verts[0] : null;
    const sig = A.x + '|' + A.y + '|' + u2.x + '|' + u2.y + '|' +
      (Array.isArray(o.verts) ? o.verts.length : -1) + '|' +
      (v0 ? (v0.x + ',' + v0.y) : '') + '|' +
      (o.p1 ? (o.p1.x + ',' + o.p1.y) : '') + '|' + (o.p2 ? (o.p2.x + ',' + o.p2.y) : '');
    if (AX_WM) {
      const hit = AX_WM.get(o);
      if (hit && hit.sig === sig) return hit.v;
    }
    const T = (p) => (p && isFinite(p.x)) ? { x: dot(sub(p, A), u2), y: dot(sub(p, A), n2) } : p;
    // 顶点上挂着 arc 标记（圆弧段靠它认），变换时必须保留
    const Tp = (p) => (p && isFinite(p.x)) ? Object.assign({}, p, T(p)) : p;
    const c = Object.assign({}, o, { p1: Tp(o.p1), p2: Tp(o.p2), p3: Tp(o.p3) });
    if (o.center) c.center = Tp(o.center);
    if (o.origin) c.origin = Tp(o.origin);
    if (Array.isArray(o.verts)) c.verts = o.verts.map(Tp);
    if (isFinite(o.x) && isFinite(o.y) && !(o.p1 && o.p2)) {
      const cc = T({ x: o.x, y: o.y });
      c.x = cc.x; c.y = cc.y;
    }
    const out = { A, u2, n2, obj: c };
    if (AX_WM) AX_WM.set(o, { sig, v: out });
    return out;
  }

  /* 3D 射线 × 回转面。返回 {t, point, normal} 与 2D 求交同构。
     做法：把射线转到「轴坐标」里——x 是沿轴距离 s，y 是到轴的垂距 r——
     回转面在该坐标下就是那条 2D 母线，于是可以直接调元件已有的 2D 求交。

     容易踩的坑：**斜交光线不在任何一个子午面内**。它在垂直于轴的平面里的垂距
     ρ(t) = |perp₀ + dPerp·t| 随 t 变化，不是线性的；只有 perp₀ ∥ dPerp（光线落在子午面内）
     时才能一次求出来。早期版本直接把 ρ 投影到一个固定方向，等于把斜交光线的离轴量
     整个丢掉，法线因此丢了径向分量（倾斜抛物面反射到错的一侧）。
     这里改成不动点迭代：用当前径向方向求一次 2D 交点 → 由交点算出真实径向 → 再求，
     通常 2~3 次就收敛。光线恰在子午面内时第一次即精确，与旧的单次解完全一致。 */
  function intersect3Rev(o, orig, d) {
    const f = frame3(o);
    const ra = revAxis2d(o);
    const A3 = P3(o, ra.A);
    const u3 = D3(o, ra.dir);                 // 旋转轴（3D 单位向量）
    const ds = dot(d, u3);
    const P0 = sub(orig, A3);
    const s0 = dot(P0, u3);
    const perp0 = sub(P0, mul(u3, s0));
    const dPerp = sub(d, mul(u3, ds));
    const dl = len(dPerp);
    const ax = axisCoords(o);

    // 初始径向：光线在子午面内时它就是最终的径向，一次即准
    let radHat;
    const pl = len(perp0);
    if (pl > 1e-12) radHat = mul(perp0, 1 / pl);
    else if (dl > 1e-12) radHat = mul(dPerp, 1 / dl);
    else radHat = D3(o, perp(norm(ra.dir)));

    let h2 = null, t = 0;
    /* 迭代到不动点：radHat 收敛到命中点的真实径向。
       收敛判据用「径向方向的改变量」，斜交光线一般 4~6 次就落到机器精度。
       光线恰在子午面内时第一次就精确（moved=0，直接跳出）。 */
    for (let it = 0; it < 32; it++) {
      const rho0 = dot(perp0, radHat);
      const drho = dot(dPerp, radHat);
      const dd = Math.hypot(ds, drho);
      if (!(dd > 1e-12)) return null;
      // 2D 方向单位化；注意 2D 参数是「沿单位方向走的距离」，需再除以 dd 才是 3D 参数
      const hh = ax.obj.intersect({ x: s0, y: rho0 }, { x: ds / dd, y: drho / dd });
      if (!hh) return null;
      h2 = hh; t = hh.t / dd;

      const q = sub(add(orig, mul(d, t)), A3);
      const pv = sub(q, mul(u3, dot(q, u3)));
      const rr = len(pv);
      if (!(rr > 1e-12)) break;
      const next = mul(pv, 1 / rr);
      const moved = len(sub(next, radHat));
      radHat = next;
      if (dl < 1e-12) break;                  // 平行于轴：径向恒定，无需再迭代
      if (moved < 1e-15) break;
    }

    const point = add(orig, mul(d, t));
    // 法线的径向基取「命中点处的真实径向」：轴坐标是刚体变换，法线的 r 分量自带正负
    let n = norm(add(mul(u3, h2.normal.x), mul(radHat, h2.normal.y)));
    if (dot(d, n) > 0) n = mul(n, -1);
    return { t, point, normal: n, frame: f };
  }

  /* 3D 射线 × 棱柱（闭合区域沿 e3 挤出）。
     平移对称意味着面外分量守恒：把射线投影到元件平面里求 2D 交点，
     再按「平面内行进速度 = |d 的平面内分量|」把 2D 参数换算成 3D 参数。
     z=0 且无倾斜时平面内分量恰为 1，于是 t 与 2D 求交完全相同。 */
  function intersect3Prism(o, orig, d) {
    const f = frame3(o);
    const A3 = P3(o, center2d(o));
    const e1 = f.e1, e2 = f.e2;
    const p = sub(orig, A3);
    const g1 = dot(d, e1), g2 = dot(d, e2);
    const g = Math.hypot(g1, g2);
    if (g < 1e-12) return null;              // 正对端面：薄壁近似下不计命中
    const h2 = local2d(o).intersect({ x: dot(p, e1), y: dot(p, e2) }, { x: g1 / g, y: g2 / g });
    if (!h2) return null;
    const t = h2.t / g;
    if (!(t > 0)) return null;
    const point = add(orig, mul(d, t));
    // 口径：面外偏移超过元件自身尺寸就不属于这张面（与视图画出的前后面同尺寸）
    const off = dot(sub(point, A3), f.e3);
    if (Math.abs(off) > sweepHalf(o) + 1e-9) return null;
    let n = norm(add(mul(e1, h2.normal.x), mul(e2, h2.normal.y)));
    if (dot(d, n) > 0) n = mul(n, -1);
    return { t, point, normal: n, frame: f };
  }

  function intersect3(o, orig, d) {
    return isPrism(o) ? intersect3Prism(o, orig, d) : intersect3Rev(o, orig, d);
  }

  /* 棱柱的物理交互：把射线与命中原样搬进元件的 2D 平面里算，再把结果搬回 3D。
     这样玻璃块/球面透镜的折射逻辑与 2D 是同一份代码，不存在第二份 Snell 实现。 */
  function prismInteract3(o, ray, hit, scene) {
    const f = frame3(o);
    const A3 = P3(o, center2d(o));
    const e1 = f.e1, e2 = f.e2, e3 = f.e3;
    const toL = (p) => { const v = sub(p, A3); return { x: dot(v, e1), y: dot(v, e2) }; };
    const dL = (v) => ({ x: dot(v, e1), y: dot(v, e2) });
    const lo = local2d(o);
    const lp = toL(ray.origin), ld = dL(ray.dir);
    const g = Math.hypot(ld.x, ld.y) || 1;
    // 偏振：局部 2D 法线丢掉面外分量，直接在里面算 s/p 会把参考系弄错，
    // 所以这里把 S 摘掉（S0 仍按 2D 的亮度逻辑走），出来后用 polDirRot 整体搬回去。
    const localRay = Object.assign({}, ray, { origin: lp, dir: { x: ld.x / g, y: ld.y / g }, S: null });
    const localHit = Object.assign({}, hit, { point: toL(hit.point), normal: dL(hit.normal) });
    const kids = lo.interact(localRay, localHit, scene) || [];
    const zComp = dot(ray.dir, e3);          // 面外分量沿挤出方向守恒
    const out = [];
    for (const k of kids) {
      const kd = { x: k.dir.x * g, y: k.dir.y * g };
      const dir3 = norm(add(add(mul(e1, kd.x), mul(e2, kd.y)), mul(e3, zComp)));
      const S = ray.S ? polDirRot(ray.S, ray.dir, dir3) : null;
      out.push(Object.assign({}, k, { origin: L3(o, k.origin), dir: dir3, S }));
    }
    return out;
  }

  /* 薄壁 + 有光焦度的元件（理想透镜 / 理想镜）
     几何上仍是「沿面外法向延伸的平面」（与棱柱同一套求交），
     但物理交互必须在 3D 里直接算：棱柱的「面外分量守恒」只对镜面成立，
     对透镜会丢掉环向（沿 __e3）的光焦度，导致离面平行光聚成一条焦线而不是一个点。 */
  const THIN_TYPES = { idealLens: 1, idealMirror: 1 };
  function isThin3d(o) { return !!(o && THIN_TYPES[o.type]); }
  /* 正交百叶板的几何是「平面沿面外方向扫掠」（与棱柱同一套求交），
     但物理交互必须拿到**面外分量**才能判断第二层是否挡光 —— 棱柱那套
     "面外分量守恒"等于把第二层当透明。所以单独给它一条 3D 交互路径。 */
  const LOUVER3_TYPES = { louver: 1, louver1: 1 };

  /* 偏振元件（偏振片 / 波片 / 带检偏器的探测器）在 3D 里必须绕开棱柱那条路径：
     棱柱为了避开"局部 2D 法线丢面外分量"的问题，会把 S 摘掉再整体搬回去，
     这样做相当于把这些元件当透明 —— 偏振片的 Mueller 就白算了。
     它们的轴本来就是板面内的方向 cos(a)·t + sin(a)·e3，3D 里同样定义良好。 */
  const POL3_TYPES = { polarizer: 1, circularPolarizer: 1, clcPolarizer: 1, waveplate: 1, detector: 1 };

  /* 反射镜在 3D 里同样必须自己算：棱柱路径会把 S 摘掉再整体搬回去，等于反射不改偏振
     （圆偏振手性不翻、现实增强的金属菲涅耳也失效）。反射定律本身是纯向量的，
     intersect3 已经给出 3D 法线，直接复用 2D 的 interact 即可。 */
  const REFLECT3_TYPES = { mirror: 1, arcMirror: 1, parabolicMirror: 1, customMirror: 1, paramMirror: 1, curveMirror: 1 };

  /* 回转折射体（球面透镜）的 3D 交互。
     折射公式本身是纯向量的（Snell 向量式 + Fresnel），只要给它 3D 法线就能直接算，
     不需要另写一套。唯一要判断的是「入射点落在介质的哪一侧」——
     把命中点沿入射方向退回一点、投影到轴坐标，再调同一份 2D 内外判定。 */
  function revInteract3(o, ray, hit, scene) {
    const ra = revAxis2d(o);
    const A3 = P3(o, ra.A);
    const u3 = D3(o, ra.dir);

    const qb = sub(sub(hit.point, mul(norm(ray.dir), 1e-4)), A3);
    const sb = dot(qb, u3);
    const pb = sub(qb, mul(u3, sb));

    // 命中点处的真实径向，与 intersect3Rev 用同一套约定
    const q = sub(hit.point, A3);
    const rh = sub(q, mul(u3, dot(q, u3)));
    const rl = len(rh);
    let radHat;
    if (rl > 1e-12) radHat = mul(rh, 1 / rl);
    else {
      const pl = len(pb);
      radHat = pl > 1e-12 ? mul(pb, 1 / pl) : D3(o, perp(norm(ra.dir)));
    }

    const ax = axisCoords(o);
    const inMaterial = pointInPath({ x: sb, y: dot(pb, radHat) }, ax.obj.verts, ax.obj);
    const simC = !!((scene && scene.settings) ? scene.settings.simulateColors : false);
    const nMat = simC
      ? o.refIndex + (o.cauchyB || 0) / (ray.wavelength * ray.wavelength * 1e-6)
      : o.refIndex;
    return refractInteract(ray, { point: hit.point, normal: hit.normal }, nMat, inMaterial, o.partialReflect);
  }

  /* 3D 交互代理：把元件的 2D 端点换成 3D 端点，物理函数（反射/折射/透镜）原样复用。
     三类元件挂三种交互：
       · 棱柱（玻璃块/自定义玻璃…）→ 平面内算、面外分量守恒；
       · 薄壁有光焦度（理想透镜/镜）→ 3D 里直接算；
       · 回转折射体（球面透镜）   → 3D 法线 + Snell，介质侧用轴坐标判。 */
  function proxy3(o) {
    const f = frame3(o);
    const c = Object.assign({}, o, {
      p1: P3(o, o.p1), p2: P3(o, o.p2), p3: P3(o, o.p3),
      __e3: f.e3, __frame: f,
      /* 指回场景里的原始对象。代理只是个临时壳，但 interact 里 push 到 __hits 的
         `this` 是它 —— 上层（探测器读数）按 `h.obj === 元件` 过滤时会对不上，
         3D 下读数会永远为 0。任何"从 hit.obj 反查元件"的地方都要先脱壳。 */
      __src: o,
    });
    if (o.center) c.center = P3(o, o.center);
    if (o.origin) c.origin = P3(o, o.origin);
    // 回转体的轮廓不能按平面映射（它不在这张平面上），交互走 revInteract3 自己取轴坐标
    if (Array.isArray(o.verts) && isPrism(o)) c.verts = o.verts.map((v) => P3(o, v));
    if (isFinite(o.x) && isFinite(o.y) && !(o.p1 && o.p2)) {
      const c3 = P3(o, { x: o.x, y: o.y });
      c.x = c3.x; c.y = c3.y;
    }
    if (LOUVER3_TYPES[o.type]) {
      c.interact = (ray, hit, scene) => (o.type === 'louver1'
        ? louver1Interact(ray, hit, c, f.e3, scene)
        : louverInteract(ray, hit, c, f.e3, scene));
    } else if (POL3_TYPES[o.type] || REFLECT3_TYPES[o.type] || isFilm(o)) {
      /* 偏振元件在 3D 里必须自己算：棱柱那条路径会把 S 摘掉（局部 2D 法线丢了面外分量），
         偏振片的 Mueller 就白算了。它们的「轴」是板面内的方向  cos(a)·t + sin(a)·e3，
         3D 里同样定义良好，所以直接复用 2D 的 interact —— this 指向代理，
         p1/p2 已是 3D 端点、__e3 也已就位。
         反射镜同理：3D 法线直接进 reflectAbout，圆偏振手性与金属菲涅耳才不会被摘掉。 */
      c.interact = o.interact;
    } else if (isPrism(o)) {
      if (!isThin3d(o)) c.interact = (ray, hit, scene) => prismInteract3(o, ray, hit, scene);
    } else if (REV_REFRACT[o.type]) {
      c.interact = (ray, hit, scene) => revInteract3(o, ray, hit, scene);
    }
    return c;
  }

  /* ------------------------------ 3D 发射 ------------------------------
     默认发真正的三维光场（settings.emit3d !== false）：
       pointSource / angleSource → 绕自身朝向的**光锥**，spread=360 时退化成**整球**。
         两种都按**立体角均匀**采样（球：cosθ 均匀 = Fibonacci 球；锥：cosθ 在 [cosα,1] 均匀），
         所以放大张角不会在轴附近堆积光线。
       beam → 口径沿面外方向并排若干排，形成方柱状平行光束（单排就是一张"光片"，不是光束）。
     其余类型，以及 settings.emit3d = false 时，退回「2D 扇 × 坐标映射」——
     那种情况下 3D 追踪与 2D 逐点相等，回归测试靠它做对照。

     注意：锥/球一旦打开，2D 截面里画的那把光扇**不再是 3D 光线的子集**。
     "2D 是 3D 的侧视"说的是几何（元件都在同一张竖直平面上、位置逐点重合），
     不是光线一一对应；要逐点对应就把 emit3d 关掉。 */
  const GOLDEN_ANG = Math.PI * (3 - Math.sqrt(5));

  /* 以 a 为轴、hint 为参考建正交基。q 尽量贴近 hint，
     于是锥的 φ=0 子午线落在元件平面内 —— 侧视时能看到光锥的轮廓。 */
  function perpBasis3(a, hint) {
    let q = sub(hint, mul(a, dot(hint, a)));
    let l = len(q);
    if (!(l > 1e-6)) {
      const alt = Math.abs(a.z || 0) < 0.9 ? V3(0, 0, 1) : V3(1, 0, 0);
      q = sub(alt, mul(a, dot(alt, a)));
      l = len(q) || 1;
    }
    q = mul(q, 1 / l);
    return { p: norm(cross3(q, a)), q };
  }

  // 点光源 / 角度光源：光锥（或整球）。角度光源的锥是**椭圆锥**：
  // 面内（上下，元件平面里的 p 方向）半张角 = spread/2，
  // 纵深（左右，垂直于平面的 q 方向）半张角 = spreadH/2。
  function coneFrame3(o) {
    const spread = Math.max(0, Math.min(360, o.spread ?? 360));
    const spreadH = Math.max(0, Math.min(360, o.spreadH ?? spread));
    const rot = (o.rot || 0) * Math.PI / 180;
    const a = norm(D3(o, { x: Math.sin(rot), y: Math.cos(rot) }));
    const B = perpBasis3(a, frame3(o).e3);
    const origin = P3(o, { x: o.x ?? 0, y: o.y ?? 0 });
    /* 把纵深分量乘一个 k，使 φ=90° 处的出射角恰好是 spreadH/2：
       tan(αh) = k·tan(αv) ⇒ k = tan(αh)/tan(αv)。k=1 时公式与圆锥逐位相同（不改变旧行为）。
       张角 >90° 时 tan 变号，形状因子改用 89.5° 封顶 —— 那种超宽光锥本来就没法用椭圆描述。 */
    const vv = Math.min(89.5, spread / 2) * Math.PI / 180;
    const hh = Math.min(89.5, spreadH / 2) * Math.PI / 180;
    const tv = Math.tan(vv);
    const k = Math.max(0, Math.min(1e6, tv > 1e-9 ? Math.tan(hh) / tv : 1));
    return { origin, a, B, k, spread };
  }

  function coneSource3(o, S) {
    const factor = [4,9,16].includes(S.coneFactor) ? S.coneFactor : 1;
    const N = Math.max(1, Math.round((S.rayDensity ?? 0.1) * 500)) * factor;
    const { origin, a, B, k, spread } = coneFrame3(o);
    const wl = defaultWavelengthOf(S, o);
    const br = Math.min((o.brightness ?? 1) / N, 1);
    const rays = [];
    const push = (dir) => rays.push(applySourcePol({ origin, dir, wavelength: wl, brightness: br }, o));
    if (spread >= 360 - 1e-9) {
      for (let i = 0; i < N; i++) {
        const u = 1 - (2 * (i + 0.5)) / N;          // cosθ 均匀 → 球面上均匀
        const r = Math.sqrt(Math.max(0, 1 - u * u));
        const ph = i * GOLDEN_ANG;
        push(norm(add(add(mul(a, u), mul(B.p, r * Math.cos(ph))), mul(B.q, r * Math.sin(ph) * k))));
      }
    } else {
      const cosA = Math.cos(spread * Math.PI / 360);          // half = spread/2
      for (let i = 0; i < N; i++) {
        const ct = N === 1 ? 1 : 1 - ((i + 0.5) / N) * (1 - cosA);
        const st = Math.sqrt(Math.max(0, 1 - ct * ct));
        const ph = i * GOLDEN_ANG;
        push(norm(add(add(mul(a, ct), mul(B.p, st * Math.cos(ph))), mul(B.q, st * Math.sin(ph) * k))));
      }
    }
    return rays;
  }

  // 光束：口径从"一条线"扩成"一个方孔"，沿纵深方向补排
  function columnBeam3(o, S) {
    const A = P3(o, o.p1), B = P3(o, o.p2);
    const span = sub(B, A);
    const L = len(span);
    const axis = L > 1e-9 ? mul(span, 1 / L) : V3(1, 0, 0);
    const across = frame3(o).e3;                       // 面外方向（单位向量）
    const dir0 = D3(o, perp(norm(sub(o.p2, o.p1))));   // 与 2D 同向
    const wl = defaultWavelengthOf(S, o);
    // 方孔：两个方向用同样的线密度，光线数按面积增长；亮度按面积摊薄。
    // 每边封顶 80（6400 条），否则高密度时光束一个元件就能吃掉整个 maxRays 预算。
    const N = Math.min(80, Math.max(1, Math.round(L * (S.rayDensity ?? 0.1))));
    const M = N;
    const br = (o.brightness ?? 1) / (N * M);
    const rays = [];
    for (let i = 0; i < N; i++) {
      const mix=S.mixBeam && o.mixCells;
      const s = (beamPosition(i,N,mix) / N) * L;
      for (let j = 0; j < M; j++) {
        const off = (beamPosition(j,M,mix,true) / M - 0.5) * L;
        const org = add(add(A, mul(axis, s)), mul(across, off));
        rays.push(applySourcePol({ origin: org, dir: dir0, wavelength: wl, brightness: br }, o));
      }
    }
    return rays;
  }

  function emit3(o, S) {
    const use3 = !S || S.emit3d !== false;
    const t = o.type;
    if (t === 'lcdSource') return lcdEmit(o, S, true);
    // 横向张角为零时，直接用原光扇。把圆锥压扁会产生重叠、丢边和错误的角密度。
    if (use3 && (t === 'pointSource' || t === 'angleSource') && o.spreadH !== 0) return coneSource3(o, S || {});
    if (use3 && t === 'beam' && !(o.emisAngle > 0)) return columnBeam3(o, S);
    const seeds = (typeof o.emit === 'function' ? o.emit(S) : null) || [];
    const out = [];
    for (const s of seeds) {
      out.push(Object.assign({}, s, { origin: P3(o, s.origin), dir: D3(o, s.dir) }));
    }
    return out;
  }

  /* LCD 的空中像是无拦截的诊断层。只统计实际逃逸且在正交百叶两层各撞壁
     奇数次的光，并校验出射半直线确实经过该发光点关于板面的对称点。
     这允许光路中有膜片和偏振器，额外转向、绕板、截断均不能凭空产生亮点。 */
  function lcdAnalysis(sources, rays, maxDepth) {
    const points = [], groups = new Map(), boards = new Map();
    const stats = { sources: sources.size, cells: 0, lit: 0, emitted: 0, focused: 0,
      stray: 0, missed: 0, blocked: 0, focusedPower: 0, strayPower: 0, points };
    for (const seeds of sources.values()) {
      stats.emitted += seeds.length;
      stats.cells += new Set(seeds.map(s => s.origin)).size;
    }
    const lit = new Set();
    for (const r of rays) {
      const seed = sources.get(r.src)?.[r.idx];
      if (!seed) continue;
      if (!r.escaped || r.depth >= maxDepth) { r.lcdPath = 'blocked'; stats.blocked++; continue; }
      const hits = r.events.filter(ev => ev.obj.type === 'louver');
      const ev = hits[0];
      if (!ev) stats.missed++;
      if (hits.length === 1 && ev.louver?.layers.length === 2 &&
          ev.louver.layers.every(layer => layer.count % 2 === 1)) {
        if (!boards.has(ev.obj)) boards.set(ev.obj, panelFrame(ev.obj, true));
        const f = boards.get(ev.obj);
        const image = sub(seed.origin, mul(f.n, 2 * dot(sub(seed.origin, f.c), f.n)));
        const a = segmentStart(r,r.points.length - 2), d = norm(sub(r.points[r.points.length - 1], a));
        const t = dot(sub(image, a), d);
        const p = add(a, mul(d, t));
        if (t > EPS && dist(image, p) <= 1e-7 * Math.max(1, t)) {
          r.lcdPath = 'focus'; stats.focused++; stats.focusedPower += r.brightness;
          lit.add(seed.origin);
          if (!groups.has(ev.obj)) groups.set(ev.obj, new Map());
          const cells = groups.get(ev.obj);
          if (!cells.has(seed.origin)) {
            const { color, size, u, v } = seed.lcd;
            const cell = { p, color, size, u, v, src: r.src, power: 0, count: 0 };
            cells.set(seed.origin, cell);
            points.push(cell);
          }
          const cell = cells.get(seed.origin);
          cell.power += r.brightness; cell.count++;
          continue;
        }
      }
      r.lcdPath = 'stray'; stats.stray++; stats.strayPower += r.brightness;
    }
    stats.lit = lit.size;
    // 视图抽样只影响画出的折线，像点和统计始终使用全量路径。
    let j = 0;
    const step = Math.max(1, Math.ceil(stats.focused / 36));
    for (const r of rays) if (r.lcdPath === 'focus' && j++ % step === 0) r.lcdGuide = true;
    return stats;
  }

  function lcdRayVisible(ray, mode) {
    if (!ray.lcdPath || !mode || mode === 'all') return true;
    if (mode === 'guide') return !!ray.lcdGuide;
    return ray.lcdPath === mode;
  }

  /* ===================== 追踪主循环 ===================== */
  // 成像方向由每层的奇偶性决定，不能只看总次数。单层最多翻转一个方向。
  function louverDirection(lv) {
    if (!lv || lv.trapped || !lv.layers.length || lv.layers.some(l => l.section?.back)) return 'other';
    const odd = lv.layers.reduce((n, l) => n + l.count % 2, 0);
    return ['straight', 'ghost', 'main'][odd];
  }

  // 反射次数沿整条光路累计。方向相对最后一块百叶，和从板面出射的方向分组一致。
  function louverPath(ray) {
    const events = ray.events || [];
    let last = -1, count = 0;
    for (let i = 0; i < events.length; i++) {
      const lv = events[i].louver;
      if (!lv) continue;
      last = i;
      for (const l of lv.layers) count += l.count;
    }
    const bounce = last < 0 ? 'bypass' : count >= 2 ? 'many' : count === 1 ? 'one' : 'zero';
    return { bounce, direction: louverDirection(events[last]?.louver), last };
  }

  function isAnalyzer(obj) {
    return obj && (obj.type === 'polarizer' || obj.type === 'circularPolarizer' || obj.type === 'clcPolarizer');
  }

  function powerSum() { return { hits: 0, before: 0, after: 0 }; }

  function powerGroup() {
    return { ...powerSum(), main: powerSum(), ghost: powerSum(), straight: powerSum(), pairs: new Map() };
  }

  function addPower(sum, ev) {
    sum.hits++;
    sum.before += ev.brightness;
    sum.after += ev.afterPower;
  }

  // 不按末端亮度或着色像素计能量。分束后数条路径可能共享同一个检偏片命中事件。
  // 在最后一块百叶之后按物理片分开累计，未到片、绕过百叶或只经过上游起偏片均不计。
  function analyzeLouverPaths(rays) {
    const planes = new Map(), upstream = new Set(), counted = new Set(), lastRay = new Map();
    const rows = rays.map((ray, index) => {
      const row = louverPath(ray);
      if (row.direction === 'other') return row;
      const events = ray.events;
      let next = null;
      for (let i = events.length - 1; i > row.last; i--) {
        const ev = events[i], obj = ev.obj;
        if (!isAnalyzer(obj) || !Number.isFinite(ev.afterPower)) continue;
        // 顺序以真实命中为准，与元件创建顺序无关。反向重过同一片只取末次。
        if (lastRay.get(obj) === index) continue;
        lastRay.set(obj, index);
        if (next) upstream.add(obj);
        next = obj;
        if (counted.has(ev)) continue;
        counted.add(ev);
        if (!planes.has(obj)) {
          planes.set(obj, { all: powerGroup(), zero: powerGroup(), one: powerGroup(), many: powerGroup() });
        }
        const plane = planes.get(obj);
        const layers = events[row.last].louver.layers;
        // 从背面入射仍以“第 1 层 + 第 2 层”列出。
        const pair = layers.length === 1 ? String(layers[0].count)
          : layers[0].index === 2 ? layers[1].count + '+' + layers[0].count
          : layers[0].count + '+' + layers[1].count;
        for (const group of [plane.all, plane[row.bounce]]) {
          addPower(group, ev);
          addPower(group[row.direction], ev);
          if (!group.pairs.has(pair)) {
            group.pairs.set(pair, { ...powerSum(), pair, direction: row.direction, index,
              count: layers.reduce((n, layer) => n + layer.count, 0) });
          }
          addPower(group.pairs.get(pair), ev);
        }
      }
      return row;
    });
    // 若不同分支上有独立的末片，不能把各自的能量相加当作同一测量面。
    const ends = [...planes.keys()].filter(obj => !upstream.has(obj));
    return { rows, planes, analyzer: ends.length === 1 ? ends[0] : null };
  }

  // 按百叶上的实际入射事件统计，避免下游分束重复计算共同的上游光路。
  function recordLouver(stats, board, event) {
    let s = stats.get(board);
    if (!s) {
      s = { total: 0, zero: 0, one: 0, many: 0, max: 0, main: 0, ghost: 0, even: 0,
        returned: 0, trapped: 0, histogram: new Map(), sample: {} };
      stats.set(board, s);
    }
    const layers = event.layers, total = layers.reduce((sum,l) => sum + l.count, 0);
    function increment(key) {
      s[key]++;
      if (!s.sample[key]) s.sample[key] = event;
    }
    s.total++;
    s.max = Math.max(s.max, total);
    s.histogram.set(total, (s.histogram.get(total) || 0) + 1);
    increment(total === 0 ? 'zero' : total === 1 ? 'one' : 'many');
    if (event.trapped) increment('trapped');
    else if (layers[0].section?.back) increment('returned');
    else if (layers.length === 2) {
      const kind = louverDirection(event);
      increment(kind === 'straight' ? 'even' : kind);
    }
  }

  function trace(scene) {
    const S = scene.settings || {};
    // 公式属性在追踪前统一求解（几何、绘制、命中都会读到最新的数值）
    resolveExpressions(scene.objects || [], scene.scope);
    syncDerivedGeometry(scene.objects || []);
    /* cutoff 是**相对阈值**：与「这条光线出射时的亮度 b0」相比，不是与绝对功率相比。
       原因：光源的总亮度是按条数均分的（单条起点 = 1/N，N 随射线密度变），
       拿绝对功率当阈值会让同一个滑块位置在不同密度下含义不同，
       而且无损场景（所有光线亮度恒等于起点）会被整片误杀 —— 滑块就成了开关。
       归一化到 b0 之后，滑块的含义固定为「衰减到原始强度的百分之几就不再追」。 */
    const cutoff = S.cutoff ?? 1e-4;
    const b0Of = (r) => (r.b0 > 0 ? r.b0 : 1);
    const maxDepth = S.maxDepth ?? 40;
    const maxRays = S.maxRays ?? 20000;
    const FAR = S.far ?? 6000;
    const out = [];
    const queue = [];
    const hitLog = [];
    const ctx = Object.assign({}, scene, { __hits: hitLog });
    const louverStats = new Map();
    const hasLouvers = scene.objects.some(o => isBladePanel(o) && !o.passive);

    /* 3D 分支：同一套主循环，只把「发射 / 求交 / 交互」三处换成升维版本。
       2D 分支走的仍是原来的对象与方法，行为逐位不变。 */
    const is3 = !!scene.dim3;
    // 原地旋转、等中心缩放、启停膜片和更改参数都不一定移动锚点。
    if (is3 && LOCAL_WM) for (const o of scene.objects) LOCAL_WM.delete(o);
    const lcdSources = new Map();
    const films = scene.objects.filter(o => isFilm(o) && o.enabled && !o.passive).map(o => ({ o, f: panelFrame(o, is3) }));
    const plates = scene.objects.some(o => o.type === 'louver1' && !o.passive)
      ? scene.objects.filter(o => !o.passive && o.p1 && o.p2 &&
        (isBladePanel(o) || POL3_TYPES[o.type] || (isFilm(o) && o.enabled)))
        .map(o => ({o, f:panelFrame(o,is3)})) : [];
    const _p3 = is3 ? new Map() : null;
    const asObj3 = (o) => {
      if (!is3) return o;
      let p = _p3.get(o);
      if (!p) { p = proxy3(o); _p3.set(o, p); }
      return p;
    };

    // src / idx 标记「第几个光源的第几条发射光线」：成像与观察者模式靠它认领相邻光线
    for (let si = 0; si < scene.objects.length; si++) {
      const o = scene.objects[si];
      if (o.isSource && typeof o.emit === 'function') {
        const settings = hasLouvers && o.type==='beam' && o.mixCells && !(o.emisAngle>0)
          ? { ...S, mixBeam:true } : S;
        const seeds = (is3 ? emit3(o, settings) : o.emit(settings)) || [];
        if (is3 && o.type === 'lcdSource') lcdSources.set(si, seeds);
        for (let j = 0; j < seeds.length; j++) {
          const s = seeds[j];
          const sp = { s: s.bs !== undefined ? s.bs : s.brightness * 0.5, p: s.bp !== undefined ? s.bp : s.brightness * 0.5 };
          const S0 = s.S || [s.brightness, sp.p - sp.s, 0, 0];
          queue.push({
            path: [s.origin], origin: s.origin, dir: s.dir,
            wavelength: s.wavelength, brightness: s.brightness, bs: sp.s, bp: sp.p, depth: 0,
            S: S0,
            /* segS：**每一段**的 Stokes（第 i 段 ↔ points[i]→points[i+1]）。
               终端 ray 的 S 只是末态，画"逐段偏振色"必须靠这份数组。
               长度恒等于「段数」= points.length - 1。 */
            segS: [S0],
            src: si, idx: j,
            b0: s.brightness,      // 出射亮度：截断阈值与相对亮度都以它为基准
            events: [],            // 逐次命中记录：{ obj, point, depth, brightness, S, branch }
          });
        }
      }
    }

    let n = 0;
    let pruned = 0;      // 被截断丢掉的分支数：界面上要能看出滑块到底起了多大作用
    /* FIFO 用读游标而不是 Array.shift()：shift 每次都要把剩余元素整体前移，
       队列越长越贵（10 万条光线的场景实测慢 12 倍）。head 只递增，顺序完全相同。
       数组在一次 trace 内常驻到函数结束，本来 shift 版也不提前回收，内存不额外增加。 */
    let head = 0;
    while (head < queue.length && n < maxRays) {
      const r = queue[head++];
      n++;
      if (r.brightness < cutoff * b0Of(r)) { pruned++; continue; }
      if (r.depth >= maxDepth) {
        out.push({ points: [...r.path, add(r.origin, mul(r.dir, FAR))], segS: r.segS, wavelength: r.wavelength, brightness: r.brightness, b0: r.b0, bs: r.bs, bp: r.bp, S: r.S, src: r.src, idx: r.idx, escaped: true, depth: r.depth, events: r.events });
        continue;
      }
      let best = r.slab ? surfaceHit(r, plates, is3) : (films.length ? contactFilm(r, films) : null);
      for (const o of scene.objects) {
        if (best?.t === 0) break;
        if (o.passive) continue;
        if (o.isSource) continue;
        if (typeof o.intersect !== 'function') continue;
        const h = is3 ? intersect3(o, r.origin, r.dir) : o.intersect(r.origin, r.dir);
        if (!h || !(h.t > 1e-6)) continue;
        // 共面贴膜约定在百叶出光侧，元件的创建顺序不影响结果。
        if (best && Math.abs(h.t - best.t) <= EPS) {
          if (isBladePanel(best.obj) && (isFilm(o) || (best.obj.type==='louver1' && POL3_TYPES[o.type]))) continue;
          if (isBladePanel(o) && (isFilm(best.obj) || (o.type==='louver1' && POL3_TYPES[best.obj.type]))) best = null;
        }
        if (!best || h.t < best.t) best = { ...h, obj: o };
      }
      if (!best) {
        out.push({ points: [...r.path, add(r.origin, mul(r.dir, FAR))], segS: r.segS, wavelength: r.wavelength, brightness: r.brightness, b0: r.b0, bs: r.bs, bp: r.bp, S: r.S, src: r.src, idx: r.idx, escaped: true, depth: r.depth, events: r.events });
        continue;
      }
      const point = best.surface || best.point;
      const iobj = asObj3(best.obj);
      const children = iobj.interact(
        { origin: r.origin, dir: r.dir, wavelength: r.wavelength, brightness: r.brightness, bs: r.bs, bp: r.bp, S: r.S, depth: r.depth },
        best, ctx
      );
      if (best.shift) for (const c of children || []) {
        c.origin = add(c.origin,best.shift);
        if (c.louver?.exit) c.louver.exit = add(c.louver.exit,best.shift);
      }
      const louver = children?.[0]?.louver || best.louver;
      let slab = null;
      if (louver?.exit && !louver.layers[0].section.back) {
        const v = sub(louver.exit,point), n0 = norm(best.normal);
        const n = dot(v,n0)<0 ? mul(n0,-1) : n0;
        // 两块板贴合时，中间共用的膜已在上一板出射时处理。
        slab = {start:point,end:louver.exit,n,depth:dot(v,n),board:best.obj,
          seen:best.surface ? r.slab.seen : []};
      } else if (best.surface && !isBladePanel(best.obj)) {
        slab = {...r.slab, seen:r.slab.seen.concat(best.obj)};
      }
      if (louver) recordLouver(louverStats, best.obj, louver);
      const evs = r.events.concat([{
        obj: best.obj, point: { x: point.x, y: point.y, ...((is3 || point.z !== undefined) ? { z: point.z || 0 } : {}) },
        depth: r.depth, brightness: r.brightness, S: r.S ? r.S.slice() : null,
        branch: children ? children.length : 0,
        // 即使出射弱到被下一步截断，也能区分入射功率和元件后的实际功率。
        ...(best.obj.type === 'clcPolarizer' ? { afterPower: best.transmittedPower }
          : children?.length === 1 && (louver || isAnalyzer(best.obj)) ? { afterPower: children[0].brightness } : {}),
        ...(louver ? { louver } : {}),
        ...(best.film ? { film: best.film } : {}),
        ...(children?.[0]?.waveplate ? { waveplate: children[0].waveplate } : {}),
      }]);
      if (!children || children.length === 0) {
        out.push({ points: [...r.path, point], segS: r.segS, wavelength: r.wavelength, brightness: r.brightness, b0: r.b0, bs: r.bs, bp: r.bp, S: r.S, src: r.src, idx: r.idx, escaped: false, depth: r.depth, events: evs });
        continue;
      }
      let emitted = false;
      for (const c of children) {
        if (!c) continue;
        /* 子光线已经弱到截断线以下时，别把**整条路径**丢掉 —— 否则"衰减发生在下一步"
           会被画成"这一步之前就没有光"（偏振片正交消光时最明显：第一片到第二片之间
           明明有光，却被整条抹掉）。改成把路径画到命中点为止的终止光线。 */
        if (!(c.brightness >= cutoff * b0Of(r))) {
          pruned++;
          if (!emitted) {
            out.push({ points: [...r.path, point], segS: r.segS, wavelength: r.wavelength, brightness: r.brightness, b0: r.b0, bs: r.bs, bp: r.bp, S: r.S, src: r.src, idx: r.idx, escaped: false, depth: r.depth, events: evs });
            emitted = true;
          }
          continue;
        }
        emitted = true;
        queue.push({
          path: [...r.path, point], origin: c.origin, dir: c.dir, slab,
          wavelength: c.wavelength, brightness: c.brightness, bs: c.bs, bp: c.bp, S: c.S, depth: r.depth + 1,
          segS: [...r.segS, c.S],
          src: r.src, idx: r.idx,
          b0: r.b0,
          events: evs,
        });
      }
    }
    /* 预算打满时队列里剩下的分支被静默丢掉，画面会"随机缺一角"。
       truncated = 未被追踪的排队分支数（head 之后的全部，包括还没判断是否低于截断线的），
       budget 一并返回，界面提示才不会读到另一份默认值。 */
    const truncated = queue.length - head;
    const result = { rays: out, rayCount: n, hits: hitLog, pruned, truncated, budget: maxRays };
    if (louverStats.size) result.louverStats = louverStats;
    if (lcdSources.size) result.lcd = lcdAnalysis(lcdSources, out, maxDepth);
    return result;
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

  // 命中事件的位置是入口。板内传播与板外出射段分开，保持事件、偏振和路径索引一一对应。
  function segmentStart(ray, i) {
    return ray.events?.[i-1]?.louver?.exit || ray.points[i];
  }

  // 光线折线 → 可绘制的段（带单位方向）
  function raySegments(ray) {
    const pts = (ray && ray.points) || [];
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p1 = segmentStart(ray,i), p2 = pts[i + 1];
      const L = dist(p1, p2);
      if (!(L > 1e-9)) continue;
      out.push({
        p1: { x: p1.x, y: p1.y }, p2: { x: p2.x, y: p2.y },
        dir: { x: (p2.x - p1.x) / L, y: (p2.y - p1.y) / L }, len: L,
        first: i === 0, last: i === pts.length - 2,
        S: (ray.segS && ray.segS[i]) || ray.S,   // 这一段自己的偏振态（没有 segS 的老数据退回末态）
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
    const p1 = segmentStart(ray,n - 2), p2 = ray.points[n - 1];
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
    segmentStart, raySegments, terminalRays, computeImagePoints, computeObserved, classifyImage, lineIntersectionX, nearCircleHit,
    toneMapColor, toneMapInto, gammaFast, intensityRamp, rayLinearColor,
    // 3D 扩展层
    frame3, P3, L3, D3, center2d, revAxis2d, axisCoords, intersect3, intersect3Rev, intersect3Prism,
    isPrism, sweepHalf, local2d, prismInteract3, proxy3, emit3, cross3,
    lcdPolarizationAxis, lcdStokes, lcdProfile, lcdGain, defaultWavelengthOf, louverCounts, coneFrame3,
    panelFrame, panelPoint, lcdGrid, lcdRayVisible, controlResponse, filmFullAngle, windowWidthAt, windowOutline,
    REV_TYPES, REV_REFRACT, revInteract3, pathPolyline,
    louverInteract, louverTau, louverHalfAngle, louverBounceCount, louverFrame, wallSamples, LOUVER_RHO,
    louverDirection, louverPath, isAnalyzer, analyzeLouverPaths,
    louver1Interact, louver1Frame, aluminumIndex, louverReflection, waveplateResponse,
    /* 3D 下 interact 的 `this` 是临时代理壳，hit.obj 因此不等于场景里的元件。
       凡是要按元件反查命中记录的地方，先过一遍这个函数。 */
    unwrap3: (o) => (o && o.__src) || o,
    // 偏振层
    polBasis, polRot, polDirRot, polInfo, polApply, polAngleOf, muDiag, muRetard, muCircPolarizer,
    clcBand, clcStokes,
    POL_RED, POL_BLUE, POL_RIGHT, POL_LEFT,
    incidentS, sourceStokes, spOfS, plateAxis, axisOnWave,
    S3_OF_HAND, s3OfHand, handOfS3,
    polColorOf, hslToRgb,
    trace3: (scene) => trace(Object.assign({}, scene, { dim3: true })),
    /* 相对亮度 = 当前亮度 / 出射亮度（0..1）。「亮度截断」就是拿它跟阈值比，
       所以绘制层也必须用同一个量，不能再用绝对功率。 */
    relBrightness: (ray) => (ray && ray.brightness > 0 ? ray.brightness / (ray.b0 > 0 ? ray.b0 : 1) : 0),
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Optics;
  } else {
    global.Optics = Optics;
  }
})(typeof window !== 'undefined' ? window : this);
