/*
 * view3d.js — 3D 视图层（只读观察）
 *
 * 分工：几何与物理全部在 optics.js（唯一真相），本文件只做三件事：
 *   1. 轨道相机 + 透视投影（世界 → 屏幕）
 *   2. 把元件画成回转体线框：φ=0 的那条子午线恒等于 2D 轮廓
 *   3. 把 3D 光线画成折线
 * 因此 2D 视图与 3D 视图不存在两套几何，改 2D 母线两边同时变。
 *
 * 坐标约定：
 *   内部沿用 2D —— x 向右，y 向下，z 为纵深（+z 朝观察者）。
 *   显示换成屏幕友好的右手系 —— X 向右、Y 纵深、**Z 竖直向上**。
 *   于是 2D 平面（z=0）就是显示空间的 XZ 平面：从 +Y 正着看过去，
 *   屏幕横轴是 x、竖轴是 -y，与 2D 画布逐像素重合 —— 即 2D 是 3D 的**侧视**。
 */
(function (global) {
  'use strict';
  const O = global.Optics;

  /* 内部坐标 → 显示坐标。只做一次分量换位，不改任何几何：
       X = x（右）   Y = z（纵深）   Z = -y（竖直向上，因为内部 y 向下） */
  function toDisp(p) {
    return { x: p.x, y: p.z || 0, z: -(p.y || 0) };
  }
  // 显示方向 → 内部方向（平移用）：内部 (x,y,z) = (X, -Z, Y)
  function toInnerDir(v) {
    return { x: v.x, y: -v.z, z: v.y };
  }

  /* 相机是「转盘式」（turntable）：世界竖直轴恒为显示 Z 轴，
     拖动只改方位角 yaw 与仰角 pitch，**不产生 roll**，
     所以竖直的东西在屏幕上也永远是竖直的。 */
  const cam = {
    yaw: 0.55, pitch: 0.20, dist: 820, fov: 760,
    tx: 0, ty: 0, tz: 0,
    minDist: 160, maxDist: 6000,
    maxPitch: 1.45,          // ±83°，留一点余量避免基向量在极点附近抖动
  };
  let enabled = false;
  let drag = null;

  let _basis = null, _basisKey = '';
  function camBasis() {
    const key = cam.yaw.toFixed(9) + '|' + cam.pitch.toFixed(9);
    if (_basis && _basisKey === key) return _basis;
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
    // 目标点 → 相机的方向。yaw=pitch=0 时相机在 +Y 侧（纵深朝观察者），正对 XZ 平面
    const dir = { x: cp * sy, y: cp * cy, z: sp };
    const fwd = { x: -dir.x, y: -dir.y, z: -dir.z };
    let right = O.cross3({ x: 0, y: 0, z: 1 }, fwd);
    const rl = Math.hypot(right.x, right.y, right.z) || 1;
    right = { x: right.x / rl, y: right.y / rl, z: right.z / rl };
    _basis = { dir, fwd, right, up: O.cross3(fwd, right) };
    _basisKey = key;
    return _basis;
  }

  function resetCam() {
    cam.yaw = 0.55; cam.pitch = 0.20; cam.dist = 820;
    cam.tx = 0; cam.ty = 0; cam.tz = 0;
  }

  /* 视角预设。side 是「与 2D 完全重合」的那个角度：
     yaw=0、pitch=0 时屏幕横轴 = 元件 x、竖轴 = -y，2D 画布可直接叠上去对。 */
  const PRESETS = { side: [0, 0], iso: [0.55, 0.42], top: [0, 1.42] };
  function setPreset(name) {
    if (name === 'reset') { resetCam(); return true; }
    const p = PRESETS[name];
    if (!p) return false;
    cam.yaw = p[0]; cam.pitch = p[1];
    return true;
  }

  // 自动取景：把场景（含纵深）装进视口。切到 3D 时调用，避免场景跑到画框外
  function fit(objects) {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (const o of (objects || [])) {
      const w = wireOf(o);
      if (!w) continue;
      const all = w.lines || w.meridians;
      for (const line of all) for (const p of line) {
        const z = p.z || 0;
        if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
        if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
    }
    if (!isFinite(x0)) { resetCam(); return; }
    cam.tx = (x0 + x1) / 2; cam.ty = (y0 + y1) / 2; cam.tz = (z0 + z1) / 2;
    const r = Math.max(x1 - x0, y1 - y0, z1 - z0) / 2 + 60;
    cam.dist = Math.max(280, Math.min(cam.maxDist, r * 2.5));
  }

  /* ------------------------------ 相机 ------------------------------ */
  /* 世界 → 相机坐标。相机绕「世界竖直轴（显示 Z）」转 yaw、再抬 pitch，
     屏幕 y 轴已经取负（画布向下为正），因此调用方直接 H/2 + y*s 即可。 */
  function toCam(p) {
    const d = toDisp({ x: p.x - cam.tx, y: p.y - cam.ty, z: (p.z || 0) - cam.tz });
    const b = camBasis();
    const along = d.x * b.fwd.x + d.y * b.fwd.y + d.z * b.fwd.z;
    return {
      x: d.x * b.right.x + d.y * b.right.y + d.z * b.right.z,
      y: -(d.x * b.up.x + d.y * b.up.y + d.z * b.up.z),
      z: along,
      depth: cam.dist + along,
    };
  }
  function project(p, W, H) {
    const c = toCam(p);
    if (c.depth < 30) return null;
    const s = cam.fov / c.depth;
    return { x: W / 2 + c.x * s, y: H / 2 + c.y * s, depth: c.depth, s };
  }

  /* 光线常常一直射到 far（几千像素）之外，端点会落到近平面之后。
     以前「端点不可投影就整段跳过」，结果出射段凭空消失、只在透镜处断掉。
     现在把不可见的一端裁到近平面：线段方向不变，画面读起来仍是「射向无穷远」。 */
  const NEAR = 30;
  function lerp3(a, b, t) {
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: (a.z || 0) + ((b.z || 0) - (a.z || 0)) * t };
  }
  function segEnds(a, b) {
    let A = a, B = b;
    const da = toCam(a).depth, db = toCam(b).depth;
    if (da < NEAR && db < NEAR) return null;
    if (da < NEAR) A = lerp3(a, b, (NEAR - da) / (db - da));
    else if (db < NEAR) B = lerp3(b, a, (NEAR - db) / (da - db));
    return [A, B];
  }
  function strokeSeg(ctx, a, b, W, H) {
    const e = segEnds(a, b);
    if (!e) return;
    const qa = project(e[0], W, H), qb = project(e[1], W, H);
    if (!qa || !qb) return;
    ctx.moveTo(qa.x, qa.y);
    ctx.lineTo(qb.x, qb.y);
  }

  /* --------------------------- 回转体线框 ---------------------------
     母线（2D 轮廓）先换到轴坐标 (s, r)，再绕轴扫出 φ 角度的子午线：
       P(φ) = A3 + s·u3 + r·(cosφ·n3 + sinφ·b3)
     φ=0 时恰为元件原 2D 轮廓，所以线框与 2D 视图严格一致。 */
  function profileOf(o) {
    const t = o.type;
    if (t === 'parabolicMirror' || t === 'curveMirror' || t === 'customMirror' ||
      t === 'customSurface' || t === 'customGlass' || t === 'paramGlass' || t === 'paramMirror') {
      return O.parabolaPoints(o, 28);
    }
    if (t === 'arcMirror') return O.arcPoints(o, 28);
    if (t === 'circleGlass' || t === 'circleBlocker') {
      const pts = [];
      for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * Math.PI * 2;
        pts.push({ x: o.x + (o.radius || 0) * Math.cos(a), y: o.y + (o.radius || 0) * Math.sin(a) });
      }
      return pts;
    }
    /* 闭合区域（球面透镜 / 玻璃块 / 自定义玻璃）的轮廓存在 verts 里，但圆弧段
       只记了端点与弧中点三个样本，直接拿来画会变成折线梭形。走一遍路径采样，
       弧才画成弧 —— 与 2D 画布上的轮廓是同一份采样。 */
    if (o.verts && o.verts.length) {
      return O.pathPolyline ? O.pathPolyline(o.verts) : o.verts.concat([o.verts[0]]);
    }
    if (o.p1 && o.p2) return [o.p1, o.p2];
    return [];
  }

  function wireOf(o) {
    // 光源没有轮廓：画一个立在空间里的标记点（否则 3D 里看不到光是从哪儿出来的）
    if (o.isSource) {
      const A3 = O.P3(o, { x: o.x || 0, y: o.y || 0 });
      return { kind: 'point', A3, lines: [[A3]] };
    }
    if (O.isPrism && O.isPrism(o)) return wireSweep(o);
    return wireRev(o);
  }

  /* 平面类 / 闭合区域类：物理模型是「2D 轮廓沿面外法向平移扫掠」得到的面或棱柱
     （见 optics.js 的 REV_TYPES 注释）。视图必须跟着画成同一张面 ——
     早期这里也用了回转，结果把一块竖直镜面画成了躺在 z=0 里的圆盘：
     圆盘的法线是 z，而镜面真正的法线在元件平面内，两者根本不是一张面。
     画出的深度取元件自身尺寸（±half）；物理上按无限延伸计算，
     这样 z=0 平面内的行为与 2D 完全一致（光线恰好在 z 方向不越界）。 */
  function wireSweep(o) {
    const A3 = O.P3(o, O.center2d(o));
    const A2 = O.center2d(o);
    const e3 = O.frame3(o).e3;
    const prof = profileOf(o);
    if (!prof.length) return null;
    const H = O.sweepHalf(o);
    const closed = !!(o.verts && o.verts.length);
    const put = (p, off) => {
      const w = O.P3(o, p);
      return { x: w.x + e3.x * off, y: w.y + e3.y * off, z: (w.z || 0) + e3.z * off };
    };
    const front = prof.map((p) => put(p, +H));
    const back = prof.map((p) => put(p, -H));

    // 侧棱只画在少数几个点上，画满会糊成一片
    const step = Math.max(1, Math.round((prof.length - 1) / 4));
    const edges = [];
    for (let i = 0; i < prof.length; i += step) edges.push([front[i], back[i]]);
    const last = prof.length - 1;
    if (last > 0 && (last % step !== 0)) edges.push([front[last], back[last]]);

    const lines = [front, back].concat(edges);
    return { kind: 'sweep', A3, e3, half: H, front, back, edges, closed, lines, depth: H };
  }

  function wireRev(o) {
    const ra = O.revAxis2d(o);
    const A3 = O.P3(o, ra.A);
    const u3 = O.D3(o, ra.dir);
    const u2 = { x: ra.dir.x, y: ra.dir.y };
    const nl = Math.hypot(u2.x, u2.y) || 1;
    u2.x /= nl; u2.y /= nl;
    const n2 = { x: -u2.y, y: u2.x };
    const n3 = O.D3(o, n2);
    const b3 = O.cross3(u3, n3);

    // 母线 → 轴坐标 (s, r)
    const prof = profileOf(o);
    const sr = [];
    for (const p of prof) {
      const dx = p.x - ra.A.x, dy = p.y - ra.A.y;
      sr.push({ s: dx * u2.x + dy * u2.y, r: dx * n2.x + dy * n2.y });
    }
    if (!sr.length) return null;

    /* 闭合轮廓（球面透镜、圆形玻璃的整圆）绕轴旋转时，r<0 的那一半与 r>0 扫出的是
       **同一张面**，直接画会得到两套重叠的子午线，读起来像一堆交叉的锥。
       只保留 r≥0 的那一段 —— 它本身就是完整母线（两端恰好落在轴上）。 */
    let srUse = sr;
    if (sr.some((q) => q.r < -1e-9) && sr.some((q) => q.r > 1e-9)) {
      const arcs = [];
      let cur = null;
      for (const q of sr) {
        if (q.r >= -1e-9) { if (!cur) { cur = []; arcs.push(cur); } cur.push(q); }
        else cur = null;
      }
      // 轮廓是首尾相接的，r≥0 那段常常跨过起点，得把首尾两段接起来
      if (arcs.length > 1 && sr[0].r >= -1e-9 && sr[sr.length - 1].r >= -1e-9) {
        const merged = arcs[arcs.length - 1].concat(arcs[0]);
        arcs.pop(); arcs.shift(); arcs.push(merged);
      }
      let best = null;
      for (const a of arcs) if (!best || a.length > best.length) best = a;
      if (best && best.length > 1) srUse = best;
    }

    const at = (s, r, phi) => ({
      x: A3.x + s * u3.x + r * (Math.cos(phi) * n3.x + Math.sin(phi) * b3.x),
      y: A3.y + s * u3.y + r * (Math.cos(phi) * n3.y + Math.sin(phi) * b3.y),
      z: (A3.z || 0) + s * u3.z + r * (Math.cos(phi) * n3.z + Math.sin(phi) * b3.z),
    });

    const meridians = [];
    for (const phi of [0, Math.PI / 3, 2 * Math.PI / 3, Math.PI, 4 * Math.PI / 3, 5 * Math.PI / 3]) {
      meridians.push(srUse.map((q) => at(q.s, q.r, phi)));
    }

    // 纬线：取母线上几个位置绕轴一圈；母线沿轴是平的（圆盘/平面）时不画
    const sMin = Math.min(...srUse.map((q) => q.s)), sMax = Math.max(...srUse.map((q) => q.s));
    const rMax = Math.max(...srUse.map((q) => Math.abs(q.r)));
    const latitudes = [];
    if (sMax - sMin > 1e-6) {
      for (const f of [0, 0.25, 0.5, 0.75, 1]) {
        const idx = Math.round(f * (srUse.length - 1));
        const q = srUse[idx];
        if (Math.abs(q.r) < 1e-6) continue;
        const ring = [];
        for (let i = 0; i <= 40; i++) ring.push(at(q.s, Math.abs(q.r), (i / 40) * Math.PI * 2));
        latitudes.push(ring);
      }
    }
    // 平面型（沿轴不动）：画外缘圆，并可填充成圆盘
    let rim = null;
    if (sMax - sMin <= 1e-6 && rMax > 1e-6) {
      rim = [];
      for (let i = 0; i <= 48; i++) rim.push(at(srUse[0].s, Math.max(rMax, 1e-6), (i / 48) * Math.PI * 2));
    }
    return {
      kind: 'rev', meridians, latitudes, rim, flat: sMax - sMin <= 1e-6, A3, u3,
      lines: meridians.concat(latitudes, rim ? [rim] : []),
    };
  }

  /* ------------------------------ 绘制 ------------------------------ */
  function css(c, a) {
    if (typeof c === 'string') return c;
    if (!c) return 'rgba(200,210,223,1)';
    const A = a === undefined ? 1 : a;
    return `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${A})`;
  }

  function objColor(o, theme) {
    if (o.isSource) return theme.source;
    if (o.cat === 'mirror') return theme.mirror;
    if (o.cat === 'glass') return theme.glass;
    if (o.cat === 'blocker') return theme.blocker;
    return theme.dim || theme.mirror;
  }

  function poly(ctx, pts, W, H, close) {
    let started = false;
    const out = [];
    for (const p of pts) {
      const q = project(p, W, H);
      if (!q) { started = false; continue; }
      if (!started) { ctx.moveTo(q.x, q.y); started = true; } else ctx.lineTo(q.x, q.y);
      out.push(q);
    }
    if (close && out.length > 2) ctx.closePath();
    return out;
  }

  /* 参考面画成**水平面**（内部 y = 0，张在 x 与纵深 z 上），像一张地面。
     2D 视图那张平面是**竖直**的：y 是屏幕竖直方向、z 是纵深。
     早期把 z=0 那张竖直面当网格画，看起来像"元件都贴在一堵墙/一块地板上"，
     竖直方向也读不出来。现在地面是水平的，竖直方向只剩中间那根贯穿的竖轴。
     地面网格本身不参与任何计算，只用于读数。 */
  function drawRefPlane(ctx, W, H, theme) {
    const R = 700, step = 100;
    ctx.lineWidth = 1;
    ctx.strokeStyle = theme.grid || 'rgba(120,150,190,0.10)';
    ctx.beginPath();
    for (let v = -R; v <= R; v += step) {
      // 沿纵深方向的一组线 + 沿横向的一组线，落在 y=0 的水平面上
      poly(ctx, [{ x: v, y: 0, z: -R }, { x: v, y: 0, z: R }], W, H);
      poly(ctx, [{ x: -R, y: 0, z: v }, { x: R, y: 0, z: v }], W, H);
    }
    ctx.stroke();

    // 地面上的两条主轴：横轴（内部 x）与纵深轴
    ctx.strokeStyle = theme.gridAxis || 'rgba(130,170,220,0.30)';
    ctx.beginPath();
    poly(ctx, [{ x: -R, y: 0, z: 0 }, { x: R, y: 0, z: 0 }], W, H);
    poly(ctx, [{ x: 0, y: 0, z: -R }, { x: 0, y: 0, z: R }], W, H);
    ctx.stroke();

    // 竖直轴：从地面中心向上向下各伸一段，这是"竖直"唯一的方向参照
    ctx.strokeStyle = theme.sourceFaint || 'rgba(255,209,102,0.35)';
    ctx.beginPath();
    poly(ctx, [{ x: 0, y: -R, z: 0 }, { x: 0, y: R, z: 0 }], W, H);
    ctx.stroke();
  }

  /* 右下角的轴向指示器：位置固定在屏幕上，只反映方向。
     竖直那根永远竖直 —— 这是「拖动不会让世界翻倒」的直观证据。 */
  function drawGizmo(ctx, W, H) {
    const b = camBasis();
    const ox = W - 64, oy = H - 62, R = 24;
    const axes = [
      { v: { x: 1, y: 0, z: 0 }, c: 'rgba(255,107,107,0.95)', t: 'x' },
      { v: { x: 0, y: 1, z: 0 }, c: 'rgba(74,222,128,0.90)', t: '纵深' },
      { v: { x: 0, y: 0, z: 1 }, c: 'rgba(77,157,255,0.95)', t: '竖直' },
    ];
    ctx.lineWidth = 1.6;
    ctx.font = '10px system-ui, sans-serif';
    for (const a of axes) {
      const sx = a.v.x * b.right.x + a.v.y * b.right.y + a.v.z * b.right.z;
      const sy = -(a.v.x * b.up.x + a.v.y * b.up.y + a.v.z * b.up.z);
      ctx.strokeStyle = a.c;
      ctx.fillStyle = a.c;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(ox + sx * R, oy + sy * R);
      ctx.stroke();
      ctx.fillText(a.t, ox + sx * (R + 6) - 5, oy + sy * (R + 6) + 4);
    }
  }

  function render(opts) {
    const { ctx, W, H, objects, theme, result, selected, hover } = opts;
    const selSet = selected || [];
    ctx.fillStyle = theme.canvasBg;
    ctx.fillRect(0, 0, W, H);
    drawRefPlane(ctx, W, H, theme);

    // 元件：远的先画
    const items = [];
    for (const o of objects) {
      if (!o.p1 && !(o.x !== undefined) && !(o.verts && o.verts.length)) continue;
      if (o.passive) continue;
      const w = wireOf(o);
      if (!w) continue;
      const c = toCam(w.A3);
      items.push({ o, w, depth: c.depth });
    }
    items.sort((a, b) => b.depth - a.depth);

    for (const it of items) {
      const o = it.o, w = it.w;
      const isSel = selSet.indexOf(o) >= 0 || o === hover;
      const base = isSel ? (theme.select || '#ff4d6d') : objColor(o, theme);
      const far = Math.min(1, Math.max(0.25, 1.15 - it.depth / 2400));

      // 平移扫掠面：前后面 + 侧棱
      if (w.kind === 'point') {
        const q = project(w.A3, W, H);
        if (q) {
          const r = Math.max(3.5, Math.min(9, 90 / q.depth * 2.2));
          ctx.globalAlpha = 0.95;
          ctx.fillStyle = base;
          ctx.fillRect(q.x - r, q.y - r, r * 2, r * 2);
          ctx.globalAlpha = 0.35;
          ctx.strokeStyle = base;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(q.x, q.y, r * 1.9, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        continue;
      }

      if (w.kind === 'sweep') {
        if (w.closed) {
          ctx.beginPath();
          const f = poly(ctx, w.front, W, H, true);
          if (f.length > 3) {
            ctx.globalAlpha = (isSel ? 0.26 : 0.16) * far;
            ctx.fillStyle = base; ctx.fill();
          }
        }
        ctx.globalAlpha = far * (isSel ? 1 : 0.92);
        ctx.strokeStyle = base;
        ctx.lineWidth = isSel ? 2.2 : 1.7;
        ctx.beginPath(); poly(ctx, w.front, W, H, w.closed); ctx.stroke();

        ctx.globalAlpha = far * 0.45;
        ctx.lineWidth = 1.1;
        ctx.beginPath(); poly(ctx, w.back, W, H, w.closed); ctx.stroke();

        ctx.globalAlpha = far * 0.35;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const e of w.edges) poly(ctx, e, W, H, false);
        ctx.stroke();
        ctx.globalAlpha = 1;
        continue;
      }

      // 平面型（圆盘/薄透镜/平面镜）：填充成半透明圆盘
      if (w.flat && w.rim) {
        ctx.beginPath();
        const ring = poly(ctx, w.rim, W, H, true);
        if (ring.length > 3) {
          ctx.globalAlpha = (isSel ? 0.26 : 0.17) * far;
          ctx.fillStyle = base;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      }

      // 曲面：相邻两条子午线之间铺一层极淡的面，读起来是"曲面"而不是"笼子"
      if (!w.flat && w.meridians.length > 1) {
        ctx.globalAlpha = (isSel ? 0.10 : 0.055) * far;
        ctx.fillStyle = base;
        for (let i = 0; i + 1 < w.meridians.length; i++) {
          const a = w.meridians[i], b = w.meridians[i + 1];
          const pts = a.concat(b.slice().reverse());
          let ok = true;
          ctx.beginPath();
          for (let k = 0; k < pts.length; k++) {
            const q = project(pts[k], W, H);
            if (!q) { ok = false; break; }
            if (k === 0) ctx.moveTo(q.x, q.y); else ctx.lineTo(q.x, q.y);
          }
          if (ok) { ctx.closePath(); ctx.fill(); }
        }
        ctx.globalAlpha = 1;
      }

      // φ=0 子午线就是元件在 2D 里的轮廓，画亮一档，让两个视图在几何上对得上
      ctx.globalAlpha = far * (isSel ? 1 : 0.95);
      ctx.strokeStyle = base;
      ctx.lineWidth = isSel ? 2.2 : 1.7;
      ctx.beginPath();
      poly(ctx, w.meridians[0], W, H);
      ctx.stroke();

      ctx.globalAlpha = far * (isSel ? 0.9 : 0.5);
      ctx.lineWidth = isSel ? 1.6 : 1.1;
      ctx.beginPath();
      for (let i = 1; i < w.meridians.length; i++) poly(ctx, w.meridians[i], W, H);
      ctx.stroke();

      if (w.latitudes.length) {
        ctx.globalAlpha = far * 0.32;
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (const l of w.latitudes) poly(ctx, l, W, H);
        ctx.stroke();
      }
      if (w.rim && !w.flat) {
        ctx.globalAlpha = far * 0.7;
        ctx.lineWidth = 1.2;
        ctx.beginPath(); poly(ctx, w.rim, W, H, true); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // 光线：在元件之上叠加，远处淡
    if (result && result.rays) {
      const rc = theme.ray || [1, 0.82, 0.31];
      /* 射向 far 的光线在透视下会一路汇聚到消失点。
         截断距离必须**大于相机到画面边缘的距离**，否则光线会在画面中间凭空断掉
         （之前按场景半径 2.6 倍截断，场景很小的时候就能看到断口）。
         取 cam.dist*3.2 足够让光线在透视下走出画面，又不至于把整块画布刷成一片。 */
      const lim = (function () {
        let R = 260;
        for (const it of items) {
          for (const line of (it.w.lines || [])) {
            for (const p of line) {
              R = Math.max(R, Math.abs(p.x - cam.tx), Math.abs(p.y - cam.ty), Math.abs((p.z || 0) - cam.tz));
            }
          }
        }
        return Math.max(R * 2.6, cam.dist * 3.2);
      })();
      ctx.lineWidth = 1.1;
      let maxB = 0;
      for (const ray of result.rays) {
        const b = ray.brightness || 0;
        if (b > maxB) maxB = b;
      }
      for (const ray of result.rays) {
        const pts = ray.points || [];
        if (pts.length < 2) continue;
        const br = Math.max(0, ray.brightness || 0);
        /* 透视会把"射向无穷远"的杂散光拉得很长，弱光必须真的淡下去 ——
           2D 里 4% 的界面反射只是局部一小段，3D 里却会横穿整块画布。
           亮度先按「本次追踪里最亮的那条」归一化，再取 1.6 次幂压缩：
           主光路满亮，4% 的部分反射降到 1% 量级，几乎看不见。 */
        const rel = maxB > 0 ? br / maxB : 0;
        const a = Math.min(1, Math.max(0.035, Math.pow(rel, 1.6)));
        ctx.strokeStyle = css(rc, a);
        ctx.beginPath();
        for (let i = 0; i + 1 < pts.length; i++) {
          let p0 = pts[i], p1 = pts[i + 1];
          const l = Math.hypot(p1.x - p0.x, p1.y - p0.y, (p1.z || 0) - (p0.z || 0));
          if (l > lim) p1 = lerp3(p0, p1, lim / l);
          strokeSeg(ctx, p0, p1, W, H);
        }
        ctx.stroke();
      }
    }

    // 相机提示
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = theme.textSoft || '#a9b6c7';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`3D · 方位 ${(cam.yaw * 180 / Math.PI).toFixed(0)}° · 俯仰 ${(cam.pitch * 180 / Math.PI).toFixed(0)}° · 竖直轴固定在 Z`, 14, H - 14);
    ctx.globalAlpha = 1;
    drawGizmo(ctx, W, H);
  }

  /* ------------------------------ 交互 ------------------------------ */
  function onDown(e, sp) {
    if (!enabled) return false;
    if (e.button === 1 || e.button === 2 || e.shiftKey || e.ctrlKey) {
      drag = { mode: 'pan', x: sp.x, y: sp.y };
    } else {
      drag = { mode: 'orbit', x: sp.x, y: sp.y };
    }
    return true;
  }
  function onMove(e, sp) {
    if (!enabled || !drag) return false;
    const dx = sp.x - drag.x, dy = sp.y - drag.y;
    drag.x = sp.x; drag.y = sp.y;
    if (drag.mode === 'orbit') {
      /* 转盘式：左右拖 = 绕竖直轴自转，上下拖 = 抬降仰角。
         两者都不引入 roll，竖直轴因此始终竖直。 */
      cam.yaw -= dx * 0.008;
      cam.pitch = Math.max(-cam.maxPitch, Math.min(cam.maxPitch, cam.pitch + dy * 0.008));
    } else {
      // 平移：沿屏幕的右 / 上两个方向移动目标点（屏幕方向先换回内部坐标）
      const b = camBasis();
      const rightIn = toInnerDir(b.right);
      const upIn = toInnerDir(b.up);
      const k = cam.dist / cam.fov;
      cam.tx += (-rightIn.x * dx + upIn.x * dy) * k;
      cam.ty += (-rightIn.y * dx + upIn.y * dy) * k;
      cam.tz += (-rightIn.z * dx + upIn.z * dy) * k;
    }
    return true;
  }
  function onUp() { drag = null; return enabled; }
  function onWheel(e) {
    if (!enabled) return false;
    const f = e.deltaY < 0 ? 1 / 1.12 : 1.12;   // 向上滚 = 拉近
    cam.dist = Math.max(cam.minDist, Math.min(cam.maxDist, cam.dist * f));
    return true;
  }

  const View3D = {
    get enabled() { return enabled; },
    set enabled(v) { enabled = !!v; },
    cam, resetCam, fit, project, toCam, camBasis, toDisp, setPreset, PRESETS,
    render, wireOf, profileOf, segEnds, strokeSeg,
    onDown, onMove, onUp, onWheel,
  };
  global.View3D = View3D;
  if (typeof module !== 'undefined' && module.exports) module.exports = View3D;
})(typeof window !== 'undefined' ? window : this);
