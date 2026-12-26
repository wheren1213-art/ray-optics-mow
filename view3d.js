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

  /* 旋转中心（内部坐标 {x,y,z}）。null 表示「绕目标点转」，也就是默认的转盘行为。
     选中元件后由 app 设为该元件的中心：之后旋转就绕它转，它在屏幕上的位置不动，
     其余东西绕着它摆 —— 想看清某个透镜的两面时不用先把它挪到画面正中。
     注意 pivot 与目标点（cam.tx/ty/tz）是**两件事**：相机始终看向目标点，
     而旋转围绕 pivot。两者不重合时，orbitStep 会把目标点一起带着转。 */
  let pivot = null;
  function setPivot(p) { pivot = p ? { x: p.x, y: p.y || 0, z: p.z || 0 } : null; }
  function getPivot() {
    return pivot ? { x: pivot.x, y: pivot.y, z: pivot.z }
      : { x: cam.tx, y: cam.ty, z: cam.tz };
  }

  /* 上一帧的元件线框与视口尺寸：拾取（点选 / 框选）直接复用渲染时算好的投影，
     不重复采样母线，也不必要求「拾取时的相机」与「画面上的相机」一致。 */
  let lastItems = [], lastW = 1, lastH = 1;
  /* 上一帧光线绘制用的截断距离（射向远处的段在距起点 lim 处截断）。
     光线探测器在 3D 里做屏幕命中与高亮时复用同一数值，保证「看到哪段就能点到哪段」。 */
  let lastRayLim = 260;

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
    pivot = null;
  }

  /* 视角预设。side 是「与 2D 完全重合」的那个角度：
     yaw=0、pitch=0 时屏幕横轴 = 元件 x、竖轴 = -y，2D 画布可直接叠上去对。 */
  const PRESETS = { side: [0, 0], iso: [0.55, 0.42], top: [0, 1.42], lcd: [1.15, 0.24] };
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
      // LCD 自动取景也要给可能出现的空中像留出空间。实际显示依赖追迹结果。
      if (o.type === 'lcdSource') {
        for (const board of objects.filter(b => b.type === 'louver')) {
          const f = O.panelFrame(board, true);
          all.push(w.rim.map(p => O.vec.sub(p, O.vec.mul(f.n, 2 * O.vec.dot(O.vec.sub(p, f.c), f.n)))));
        }
      }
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
    // 取景会重设目标点，旋转中心跟着回到目标点；若有选区，调用方随后会重新设 pivot
    pivot = null;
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
  // 鼠标拾取 z=0 的侧视母版，允许在 3D 中用两次点击放置 LCD 与膜片。
  function onBasePlane(sp, W, H) {
    const { add, mul } = O.vec, b = camBasis();
    const dir = toInnerDir(add(b.fwd, add(mul(b.right, (sp.x - W / 2) / cam.fov),
      mul(b.up, (H / 2 - sp.y) / cam.fov))));
    const eye = add({ x: cam.tx, y: cam.ty, z: cam.tz }, mul(toInnerDir(b.dir), cam.dist));
    if (Math.abs(dir.z || 0) < 1e-5) return null;
    const t = -eye.z / dir.z;
    if (t < 30 || t > cam.maxDist * 5) return null;
    return { x: eye.x + t * dir.x, y: eye.y + t * dir.y };
  }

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
    if (['lcdSource', 'controlFilm', 'windowFilm'].includes(o.type)) return wirePanel(o);
    // 光源没有轮廓：画一个立在空间里的标记点（否则 3D 里看不到光是从哪儿出来的）
    if (o.isSource) {
      const A3 = O.P3(o, { x: o.x || 0, y: o.y || 0 });
      return { kind: 'point', A3, lines: [[A3]] };
    }
    if (O.isPrism && O.isPrism(o)) {
      if (o.type === 'louver') return wireLouver(o);
      if (o.type === 'louver1') return wireLouver1(o);
      return wireSweep(o);
    }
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

  function wirePanel(o) {
    const w = wireSweep(o), f = O.panelFrame(o, true), { add, mul, norm } = O.vec;
    const pos = (u, v) => O.panelPoint(f, u, v);
    w.kind = 'panel'; w.panel = f;
    w.rim = w.front.concat(w.back.slice().reverse());
    if (o.type === 'windowFilm') {
      w.window = O.windowOutline(o).map(([u, v]) => pos(u, v));
      if (w.window.length) w.lines.push(w.window.concat(w.window[0]));
      return w;
    }
    let d = o.flip ? mul(f.n, -1) : f.n;
    if (o.type === 'controlFilm') {
      // 每根黑栅都垂直于限角方向。裁剪平行线到矩形，转动方向时可见。
      const a = o.axis * Math.PI / 180, b = o.bias * Math.PI / 180;
      const x = Math.cos(a), y = Math.sin(a);
      const axis = add(mul(f.u, x), mul(f.v, y));
      d = norm(add(mul(f.n, Math.cos(b)), mul(axis, Math.sin(b))));
      const h = f.height / 2, v = f.width / 2, radius = h * Math.abs(x) + v * Math.abs(y);
      w.stripes = [];
      for (let i = -8; i <= 8; i++) {
        const r = i * radius / 9;
        const ends = [];
        for (const sign of [-1, 1]) {
          if (Math.abs(y) > 1e-8 && Math.abs((r - sign * h * x) / y) <= v + 1e-8)
            ends.push(pos(sign * h, (r - sign * h * x) / y));
          if (Math.abs(x) > 1e-8 && Math.abs((r - sign * v * y) / x) <= h + 1e-8)
            ends.push(pos((r - sign * v * y) / x, sign * v));
        }
        if (ends.length >= 2) w.stripes.push([ends[0], ends[1]]);
      }
    }
    w.arrow = [f.c, add(f.c, mul(d, Math.max(10, Math.min(f.width, f.height) * 0.32)))];
    return w;
  }

  function drawPanel(ctx, W, H, o, w, base, selected, settings) {
    const f = w.panel;
    ctx.save();
    const k = o.enabled === false ? 0.3 : 1;
    ctx.globalAlpha = (selected ? 0.34 : o.type === 'windowFilm' ? 0.23 : 0.14) * k;
    ctx.beginPath(); poly(ctx, w.rim, W, H, true);
    if (w.window) poly(ctx, w.window, W, H, true);
    ctx.fillStyle = o.type === 'windowFilm' ? '#34264f' : base;
    ctx.fill('evenodd');
    ctx.globalAlpha = 0.9 * k;
    ctx.strokeStyle = base; ctx.lineWidth = selected ? 2.5 : 1.3;
    if (o.enabled === false) ctx.setLineDash([6, 5]);
    ctx.stroke();
    if (w.window && w.window.length) {
      ctx.lineWidth = selected ? 3 : 2;
      ctx.beginPath(); poly(ctx, w.window, W, H, true); ctx.stroke();
    }
    if (w.stripes) {
      ctx.lineWidth = 1; ctx.globalAlpha = 0.42 * k;
      ctx.beginPath();
      for (const s of w.stripes) strokeSeg(ctx, s[0], s[1], W, H);
      ctx.stroke();
    }
    if (o.type === 'lcdSource') {
      const grid = O.lcdGrid(o, settings, true);
      const size = Math.min(f.width / grid.cols, f.height / grid.rows);
      for (const cell of grid.points) {
        const q = project(O.panelPoint(f, cell.u * f.height, cell.v * f.width), W, H);
        if (!q) continue;
        const r = Math.max(1, Math.min(6, size * q.s * 0.24));
        ctx.fillStyle = 'rgb(' + cell.color.join(',') + ')';
        ctx.fillRect(q.x - r, q.y - r, 2 * r, 2 * r);
      }
    }
    if (w.arrow && (selected || o.type === 'lcdSource')) {
      const a = project(w.arrow[0], W, H), b = project(w.arrow[1], W, H);
      if (a && b) {
        ctx.globalAlpha = k; ctx.lineWidth = 2;
        const t = Math.atan2(b.y - a.y, b.x - a.x);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
        for (const side of [-1, 1]) {
          ctx.moveTo(b.x, b.y);
          ctx.lineTo(b.x - 7 * Math.cos(t + side * 0.5), b.y - 7 * Math.sin(t + side * 0.5));
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 直接投影追迹确认的像点，不插入会改变光路的接收屏。
  function drawAerial(ctx, W, H, stats) {
    let max = 0;
    for (const p of stats.points) max = Math.max(max, p.power);
    if (!max) return;
    ctx.save();
    for (const cell of stats.points) {
      const q = project(cell.p, W, H);
      if (!q) continue;
      const r = Math.max(1.25, Math.min(7, q.s * cell.size * 0.3));
      const color = cell.color;
      const lum = Math.max(1, ...color);
      ctx.fillStyle = 'rgb(' + color.map(c => Math.round(c * 255 / lum)).join(',') + ')';
      ctx.globalAlpha = 0.25 + 0.75 * Math.sqrt(cell.power / max);
      ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  /* 正交百叶板。扫掠体本身是一张零厚度的板面（张在 u=板长 与 e=纵深 上），
     百叶的条要"垂直板面"，所以厚度方向 n = e × u 由这里自己补出来。

     两层贴合：第 1 层占 n∈[0,tv]，第 2 层占 n∈[-tv,0]（总厚 2t）。
       · 第 1 层：条身沿 n 垂直板面，沿板长 u 等距排列，纵深方向 e 贯通；
       · 第 2 层：条身沿 n 垂直板面，沿纵深 e 等距排列，板长方向 u 贯通 —— 与第 1 层正交。
     真实条数 = 板长/间距，动辄上百根，全画就是一片糊。所以条数是**视觉密度**：
     按真实间距估一个条数再夹到 [4, 12]（间距越小画得越密，用户调参数时画面会跟着变密/变疏）。
     「示意」只体现在数量上，条的位置/方向仍是真实的。两组条分别返回，渲染时用两种颜色，
     否则叠在一起只是一张网格，读不出"两层正交"。 */
  function wireLouver(o) {
    const w = wireSweep(o);
    if (!w) return null;
    const f = O.frame3(o);
    const A3 = O.P3(o, O.center2d(o));
    const u3 = O.D3(o, O.vec.norm(O.vec.sub(o.p2, o.p1)));
    const n3 = O.cross3(f.e3, u3);                 // 板面法向（板面由 u3 与 e3 张成）
    const HL = O.vec.dist(o.p1, o.p2) / 2;         // 板长半宽
    const HD = w.half;                             // 纵深半宽
    const t = Math.abs(o.thickness ?? 3);
    const sp = Math.max(1e-9, Math.abs(o.spacing ?? 0.3));
    const psi = (o.azimuth ?? 45) * Math.PI / 180;
    const tv = Math.max(t, Math.min(HL, HD) * 0.09);  // 亚像素厚度按视觉放大
    // 分量一律带 (||0)：向量工具是惰性 z，2D 平面内的方向没有 z 键，直接乘会得到 NaN
    const at = (s, d, n) => ({
      x: A3.x + (u3.x || 0) * s + (f.e3.x || 0) * d + (n3.x || 0) * n,
      y: A3.y + (u3.y || 0) * s + (f.e3.y || 0) * d + (n3.y || 0) * n,
      z: (A3.z || 0) + (u3.z || 0) * s + (f.e3.z || 0) * d + (n3.z || 0) * n,
    });
    /* 两族的排布方向 b1/b2（与 optics.js 的 louverFrame 同一套）：ψ=0 时一层沿板长、
       一层沿纵深；ψ=45° 时两层对称斜跨板面。条本身仍是"垂直于板面的薄片"，
       所以每一条 = 板面矩形被 {x·b = q} 切出的一条弦，再沿法向 n3 拉出厚度。 */
    const cp = Math.cos(psi), sp2 = Math.sin(psi);
    const b1 = { u: cp, d: sp2 }, b2 = { u: -sp2, d: cp };
    // 板面矩形在某个方向上的支撑半长（决定要排多少条、排到哪）
    const reach = (b) => HL * Math.abs(b.u) + HD * Math.abs(b.d);
    // 把直线 p(t) = q·b + t·ext 裁到矩形 [-HL,HL]×[-HD,HD] 里，返回两个端点
    const chord = (q, b, ext) => {
      let lo = -Infinity, hi = Infinity;
      for (const [a0, e0, lim] of [[b.u, ext.u, HL], [b.d, ext.d, HD]]) {
        const c0 = q * a0;
        if (Math.abs(e0) < 1e-9) { if (Math.abs(c0) > lim) return null; continue; }
        const t1 = (-lim - c0) / e0, t2 = (lim - c0) / e0;
        lo = Math.max(lo, Math.min(t1, t2));
        hi = Math.min(hi, Math.max(t1, t2));
      }
      if (!(hi - lo > 1e-9)) return null;
      return [
        { u: q * b.u + lo * ext.u, d: q * b.d + lo * ext.d },
        { u: q * b.u + hi * ext.u, d: q * b.d + hi * ext.d },
      ];
    };
    const layer1 = [], layer2 = [];
    // 视觉条数：真实条数（该方向上的支撑长度/间距）夹到 [4,12]
    const m1 = Math.max(4, Math.min(12, Math.round((2 * reach(b1)) / sp)));
    const m2 = Math.max(4, Math.min(12, Math.round((2 * reach(b2)) / sp)));
    for (let j = 0; j < m1; j++) {
      const q = -reach(b1) + 2 * reach(b1) * ((j + 0.5) / m1);
      const c = chord(q, b1, b2);
      if (!c) continue;
      const [s0, s1] = c;
      layer1.push([at(s0.u, s0.d, 0), at(s0.u, s0.d, tv)], [at(s0.u, s0.d, tv), at(s1.u, s1.d, tv)],
        [at(s1.u, s1.d, tv), at(s1.u, s1.d, 0)], [at(s1.u, s1.d, 0), at(s0.u, s0.d, 0)]);
    }
    for (let j = 0; j < m2; j++) {
      const q = -reach(b2) + 2 * reach(b2) * ((j + 0.5) / m2);
      const c = chord(q, b2, b1);
      if (!c) continue;
      const [s0, s1] = c;
      layer2.push([at(s0.u, s0.d, 0), at(s0.u, s0.d, -tv)], [at(s0.u, s0.d, -tv), at(s1.u, s1.d, -tv)],
        [at(s1.u, s1.d, -tv), at(s1.u, s1.d, 0)], [at(s1.u, s1.d, 0), at(s0.u, s0.d, 0)]);
    }
    return Object.assign(w, {
      kind: 'louver', slats: layer1, slats2: layer2, tv,
      finCount: m1, finCount2: m2, psi,
      lines: w.lines.concat(layer1, layer2),
    });
  }

  /* 单层百叶板。与正交百叶同一套板体，只画一层叶片，但叶片按 blade/azimuth 真的倾斜，
     不能退化成普通扫掠面 —— 否则两个角度在 3D 里完全看不出来。
     叶片坐标系与 optics.js 的 louver1Frame 一一对应：
       inPlane = cosψ·u + sinψ·e   （叶片**排列**方向，ψ=方位角）
       c       = cosβ·n + sinβ·inPlane （叶片展向，β=倾角，n 为板面法向）
       wide    = n × inPlane        （叶片在板面内的展宽方向）
     板体在板面内的两个约束（板长 HL、纵深 HD）要在 inPlane / wide 两个方向上分配：
     ψ=0 时排布沿板长、展宽吃满纵深；ψ=90° 时正好反过来 —— 与正交百叶的两层一致。 */
  function wireLouver1(o) {
    const w = wireSweep(o);
    if (!w) return null;
    const f = O.frame3(o);
    const A3 = O.P3(o, O.center2d(o));
    const u3 = O.D3(o, O.vec.norm(O.vec.sub(o.p2, o.p1)));
    const e3 = f.e3;
    const n3 = O.vec.norm(O.cross3(e3, u3));       // 板面法向
    const HL = O.vec.dist(o.p1, o.p2) / 2;
    const HD = w.half;
    const t = Math.abs(o.thickness ?? 3);
    const sp = Math.max(1e-9, Math.abs(o.spacing ?? 0.3));
    const beta = (o.blade ?? 0) * Math.PI / 180;
    const psi = (o.azimuth ?? 0) * Math.PI / 180;
    const cb = Math.cos(beta), sb = Math.sin(beta);
    const cp = Math.cos(psi), sp2 = Math.sin(psi);
    const tv = Math.max(t, Math.min(HL, HD) * 0.09);   // 亚像素厚度按视觉放大（同正交百叶）
    const at = (s, d, n) => ({
      x: A3.x + (u3.x || 0) * s + (e3.x || 0) * d + (n3.x || 0) * n,
      y: A3.y + (u3.y || 0) * s + (e3.y || 0) * d + (n3.y || 0) * n,
      z: (A3.z || 0) + (u3.z || 0) * s + (e3.z || 0) * d + (n3.z || 0) * n,
    });
    const inU = cp, inD = sp2;                     // inPlane 在 (u, e) 里的分量
    const wiU = sp2, wiD = -cp;                    // wide = n × inPlane
    const EPS = 1e-6;
    // 沿 inPlane 能走多远、沿 wide 能展多宽：受板长 / 纵深两个约束同时限制
    const halfAlong = Math.min(HL / Math.max(EPS, Math.abs(inU)), HD / Math.max(EPS, Math.abs(inD)));
    const halfWide = Math.min(HL / Math.max(EPS, Math.abs(wiU)), HD / Math.max(EPS, Math.abs(wiD)));
    // 叶片高度按 c 量：沿法向的投影要保持 t，所以 β 越大叶片本身越长
    const tt = tv / Math.max(0.25, Math.abs(cb));
    // 视觉条数：跟真实间距走，夹到 [4,12]（同正交百叶）
    const m = Math.max(4, Math.min(12, Math.round((2 * halfAlong) / sp)));
    const slats = [];
    for (let j = 0; j < m; j++) {
      const s = -halfAlong + 2 * halfAlong * ((j + 0.5) / m);
      // 一片叶 = 沿 c 撑满板厚、沿 wide 展宽的一张薄片；四个角成矩形
      const quad = [
        { s: -halfWide, n: -tt * cb, along: -tt * sb },
        { s: -halfWide, n: +tt * cb, along: +tt * sb },
        { s: +halfWide, n: +tt * cb, along: +tt * sb },
        { s: +halfWide, n: -tt * cb, along: -tt * sb },
      ].map((q) => {
        const dd = s * inD + q.s * wiD + q.along * inD;
        const uu = s * inU + q.s * wiU + q.along * inU;
        return at(uu, dd, q.n);
      });
      for (let i = 0; i < 4; i++) slats.push([quad[i], quad[(i + 1) % 4]]);
    }
    return Object.assign(w, { kind: 'louver', slats, slats2: [], tv, finCount: m, lines: w.lines.concat(slats) });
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
    if (o.type === 'controlFilm') return '#18bca4';
    if (o.type === 'windowFilm') return '#bb88f3';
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
  function drawGizmo(ctx, W, H, dock) {
    const b = camBasis();
    const ox = dock ? 62 : W - 64, oy = H - 72, R = 24;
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

  // 眼位示意。虚线是当前视场，实线是对应膜组合中真正进入瞳孔的少量光线。
  function drawEye(ctx, W, H, eye, guides, theme) {
    const { add, mul } = O.vec, f = global.EyeOptics.frame(eye);
    const center = add(f.center, mul(f.forward, f.focus)), w = f.tan * f.focus;
    const corners = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,y]) =>
      add(add(center, mul(f.right, w * x)), mul(f.down, w * y / 1.6)));
    const cyan = '#36cabb', colors = ['#36cabb','#ef8656','#aa8dff','#aa8dff'];
    ctx.save();
    ctx.strokeStyle = theme.textSoft || '#8fa6c5';
    ctx.setLineDash([4, 5]); ctx.globalAlpha = 0.52; ctx.lineWidth = 1;
    ctx.beginPath();
    corners.forEach((p, i) => {
      strokeSeg(ctx, p, corners[(i + 1) % 4], W, H);
      strokeSeg(ctx, f.center, p, W, H);
    });
    ctx.stroke();
    ctx.globalAlpha = 0.9; ctx.lineWidth = 1.5; ctx.strokeStyle = cyan;
    ctx.beginPath(); strokeSeg(ctx, f.center, center, W, H); ctx.stroke();
    ctx.setLineDash([]);
    const layers = eye.layer === 'main' ? [0] : eye.layer === 'ghost' ? [1] :
      eye.layer === 'straight' ? [2,3] : eye.layer === 'stray' ? [1,2,3] : [0,1,2,3];
    ctx.lineWidth = 1;
    for (const k of layers) {
      ctx.strokeStyle = colors[k]; ctx.globalAlpha = 0.5;
      for (const path of guides?.[k] || []) {
        ctx.beginPath();
        for (let i = 1; i < path.length; i++) strokeSeg(ctx, path[i-1], path[i], W, H);
        ctx.stroke();
      }
    }
    const q = project(f.center, W, H), p = project(center, W, H);
    ctx.globalAlpha = 1; ctx.lineWidth = 1.6; ctx.strokeStyle = cyan;
    if (p) {
      ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, 2 * Math.PI); ctx.stroke();
    }
    if (q) {
      // 白色外环是可见标注，中央圆点为按投影比例绘制的入瞳。
      ctx.fillStyle = '#071722';
      ctx.beginPath(); ctx.arc(q.x, q.y, Math.max(9, f.radius * q.s + 3), 0, 2*Math.PI);
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = cyan;
      ctx.beginPath(); ctx.arc(q.x, q.y, Math.max(0.5, f.radius * q.s), 0, 2*Math.PI); ctx.fill();
      ctx.font = 'bold 13px system-ui, sans-serif'; ctx.textAlign = 'left';
      ctx.fillText('瞳孔 Ø ' + Number(eye.diameter.toFixed(2)) + ' mm', q.x + 14, q.y + 4);
    }
    ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'left';
    ['主像','鬼像','直通 / 绕板'].forEach((label,i) => {
      ctx.fillStyle = colors[i];
      ctx.fillText('━ ' + label, 14 + i * 72, H - 36);
    });
    ctx.restore();
  }

  function render(opts) {
    const { ctx, W, H, objects, theme, result, selected, hover, box } = opts;
    /* 逐条光线上色（偏振着色时由 app 传进来）。返回 [r,g,b]（0..255）或 null=用默认光线色。
       放成回调而不是把整份调色逻辑搬进 view3d：颜色语义只属于 app/引擎，这里只管画。 */
    const rayTint = typeof opts.colorOf === 'function' ? opts.colorOf : null;
    const selSet = selected || [];
    lastW = W; lastH = H;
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
    lastItems = items;          // 拾取复用这份投影，不重算线框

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

      if (w.kind === 'panel') {
        drawPanel(ctx, W, H, o, w, base, isSel, opts.settings || {});
        continue;
      }

      if (w.kind === 'sweep' || w.kind === 'louver') {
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
        // 百叶：两组互相垂直的条，两种颜色，才读得出"板里是正交的两层"
        if (w.kind === 'louver') {
          const slat = (arr, col, a) => {
            if (!arr || !arr.length) return;
            ctx.globalAlpha = far * a;
            ctx.strokeStyle = col;
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            for (const e of arr) poly(ctx, e, W, H, false);
            ctx.stroke();
          };
          slat(w.slats, isSel ? base : (theme.mirror || base), 0.6);
          slat(w.slats2, isSel ? base : (theme.teal || base), 0.45);
        }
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

    if (opts.preview) {
      const w = wirePanel(opts.preview);
      drawPanel(ctx, W, H, opts.preview, w, theme.select, true, opts.settings || {});
    }

    // 光线：在元件之上叠加，远处淡
    if (!opts.eye && result && result.rays) {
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
      lastRayLim = lim;
      ctx.lineWidth = 1.1;
      const mode = opts.settings?.lcdView;
      let maxB = 0;
      for (const ray of result.rays) {
        if (!O.lcdRayVisible(ray, mode)) continue;
        const b = ray.brightness || 0;
        if (b > maxB) maxB = b;
      }
      for (const ray of result.rays) {
        if (!O.lcdRayVisible(ray, mode)) continue;
        const pts = ray.points || [];
        if (pts.length < 2) continue;
        const br = Math.max(0, ray.brightness || 0);
        /* 透视会把"射向无穷远"的杂散光拉得很长，弱光必须真的淡下去 ——
           2D 里 4% 的界面反射只是局部一小段，3D 里却会横穿整块画布。
           亮度先按「本次追踪里最亮的那条」归一化，再取 1.6 次幂压缩：
           主光路满亮，4% 的部分反射降到 1% 量级，几乎看不见。 */
        const rel = maxB > 0 ? br / maxB : 0;
        const a = ray.lcdPath && mode === 'guide' ? 0.14 + 0.42 * Math.sqrt(rel)
          : Math.min(1, Math.max(0.035, Math.pow(rel, 1.6)));
        /* 逐段上色：偏振色要能看出"哪一段被元件改成了什么"，
           所以开着偏振着色时按段描边（ctx.beginPath/stroke 放进循环），
           关着时整条折线一次描完（快得多）。 */
        if (rayTint) {
          for (let i = 0; i + 1 < pts.length; i++) {
            let p0 = pts[i], p1 = pts[i + 1];
            const l = Math.hypot(p1.x - p0.x, p1.y - p0.y, (p1.z || 0) - (p0.z || 0));
            if (l > lim) p1 = lerp3(p0, p1, lim / l);
            const tint = rayTint(ray, i);
            // 契约：回调给 0..255 的 RGB（与引擎 polColorOf 一致），css() 要 0..1
            ctx.strokeStyle = tint ? css([tint[0] / 255, tint[1] / 255, tint[2] / 255], a) : css(rc, a);
            ctx.beginPath();
            strokeSeg(ctx, p0, p1, W, H);
            ctx.stroke();
          }
        } else {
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
    }

    if (opts.eye && global.EyeOptics) drawEye(ctx, W, H, opts.eye, opts.eyeGuides, theme);
    else if (result?.lcd && !['stray', 'blocked'].includes(opts.settings?.lcdView)) drawAerial(ctx, W, H, result.lcd);

    // 相机提示
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = theme.textSoft || '#a9b6c7';
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`3D · 方位 ${(cam.yaw * 180 / Math.PI).toFixed(0)}° · 俯仰 ${(cam.pitch * 180 / Math.PI).toFixed(0)}° · 竖直轴固定在 Z`, 14, H - 14);
    ctx.globalAlpha = 1;
    drawGizmo(ctx, W, H, !!result?.lcd);

    // 旋转中心：选中元件后它就是轨道中心，画个小十字明示"绕这里转"
    if (pivot) {
      const q = project(pivot, W, H);
      if (q) {
        /* 十字往往正好压在选中元件的描边上，纯线条会糊成一片。
           这里先垫一个半透明深色圆底，再画十字 —— 深浅主题下都读得出来。 */
        const R = 9;
        ctx.save();
        ctx.beginPath();
        ctx.arc(q.x, q.y, R * 0.92, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(6,10,16,0.55)';
        ctx.fill();
        ctx.shadowColor = theme.select || '#ff4d6d';
        ctx.shadowBlur = 6;
        ctx.globalAlpha = 0.95;
        ctx.strokeStyle = theme.select || '#ff4d6d';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(q.x - R, q.y); ctx.lineTo(q.x + R, q.y);
        ctx.moveTo(q.x, q.y - R); ctx.lineTo(q.x, q.y + R);
        ctx.stroke();
        ctx.restore();
        ctx.globalAlpha = 1;
      }
    }

    // 框选矩形（屏幕坐标，与 2D 的虚线框同款）
    if (box) {
      const x = Math.min(box.a.x, box.b.x), y = Math.min(box.a.y, box.b.y);
      const w = Math.abs(box.b.x - box.a.x), h = Math.abs(box.b.y - box.a.y);
      ctx.save();
      ctx.fillStyle = theme.boxFill || 'rgba(77,157,255,0.10)';
      ctx.fillRect(x, y, w, h);
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = theme.select || '#ff4d6d';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
      ctx.restore();
    }
  }

  /* ------------------------------ 交互 ------------------------------
     按键约定（与 2D 画布一致，只是 2D 里"右键 = 平移"在这里换成"右键 = 旋转"）：
       左键   点选 / 框选 —— 交给 app.js，本文件只提供投影层的拾取
       中键   平移视图（只挪目标点，不改相机朝向）
       右键   绕旋转中心转动（转盘式，不产生 roll）
       空格+左键 平移（没有中键的鼠标用这条）
     左键不在这里接管：它要落到"选中哪个元件"上，而选区属于 app 的 state。 */

  /* 绕 pivot 转一步。做法：把「目标点 − pivot」这个向量按相机基分解成三个分量，
     转完 yaw/pitch 后再用**新基**的同一组分量拼回去 —— 老分量在新基上表达，
     等价于把这个向量整体旋转了同样的角度。于是画面绕 pivot 转，
     而 pivot 自己在屏幕上的位置纹丝不动（CAD 里 orbit about selection 就是这个行为）。
     目标点跟着走，相机才始终看向它；pitch 被夹住时也自洽，因为用的是最终基。 */
  function orbitStep(dyaw, dpitch) {
    const P = pivot;
    let a = 0, b = 0, c = 0;
    if (P) {
      const old = camBasis();
      const d = toDisp({ x: cam.tx - P.x, y: cam.ty - P.y, z: cam.tz - P.z });
      a = d.x * old.right.x + d.y * old.right.y + d.z * old.right.z;
      b = d.x * old.up.x + d.y * old.up.y + d.z * old.up.z;
      c = d.x * old.fwd.x + d.y * old.fwd.y + d.z * old.fwd.z;
    }
    cam.yaw += dyaw;
    cam.pitch = Math.max(-cam.maxPitch, Math.min(cam.maxPitch, cam.pitch + dpitch));
    if (!P) return;
    const nb = camBasis();
    const nd = {
      x: nb.right.x * a + nb.up.x * b + nb.fwd.x * c,
      y: nb.right.y * a + nb.up.y * b + nb.fwd.y * c,
      z: nb.right.z * a + nb.up.z * b + nb.fwd.z * c,
    };
    // 显示坐标 (X,Y,Z) → 内部坐标 (x, −Z, Y)
    cam.tx = P.x + nd.x;
    cam.ty = P.y - nd.z;
    cam.tz = P.z + nd.y;
  }

  /* 平移：沿屏幕的右 / 上两个方向挪目标点，**不动相机朝向**。
     pivot 也不在这里挪：它有选区时由 app 按元件中心每帧重算（锚在元件上），
     没有选区时 pivot 为 null、旋转自然落在目标点上。 */
  function panStep(dx, dy) {
    const b = camBasis();
    const rightIn = toInnerDir(b.right);
    const upIn = toInnerDir(b.up);
    const k = cam.dist / cam.fov;
    cam.tx += (-rightIn.x * dx + upIn.x * dy) * k;
    cam.ty += (-rightIn.y * dx + upIn.y * dy) * k;
    cam.tz += (-rightIn.z * dx + upIn.z * dy) * k;
  }

  function onDown(e, sp, mods) {
    if (!enabled) return false;
    const btn = e.button | 0;
    const space = !!(mods && mods.space);
    // 中键 / 空格+左键 / Alt+左键 = 平移；右键 = 旋转。左键本身交回给 app 做选择。
    const pan = btn === 1 || (btn === 0 && (space || e.altKey));
    const orbit = btn === 2;
    if (!pan && !orbit) return false;
    drag = { mode: pan ? 'pan' : 'orbit', x: sp.x, y: sp.y };
    return true;
  }
  function onMove(e, sp) {
    if (!enabled || !drag) return false;
    const dx = sp.x - drag.x, dy = sp.y - drag.y;
    drag.x = sp.x; drag.y = sp.y;
    if (drag.mode === 'orbit') {
      /* 转盘式：左右拖 = 绕竖直轴自转，上下拖 = 抬降仰角。
         两者都不引入 roll，竖直轴因此始终竖直。 */
      orbitStep(-dx * 0.008, dy * 0.008);
    } else {
      panStep(dx, dy);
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
  function dragging() { return !!drag; }
  function dragMode() { return drag ? drag.mode : null; }

  /* ------------------------------ 拾取 ------------------------------
     用上一帧的线框投影做命中：点选取屏幕距离最近的一条线（同距取更近的那个），
     框选要求元件的投影落在框内或与框相交。全部在屏幕坐标里判，与透视一致。 */
  function segDist(p, a, b) {
    const vx = b.x - a.x, vy = b.y - a.y;
    const L2 = vx * vx + vy * vy;
    let t = L2 > 1e-12 ? ((p.x - a.x) * vx + (p.y - a.y) * vy) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t));
  }
  function segHitsRect(a, b, x0, y0, x1, y1) {
    const inside = (q) => q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1;
    if (inside(a) || inside(b)) return true;
    // 两端同侧 → 不相交（快速排除，省掉四次求交）
    if ((a.x < x0 && b.x < x0) || (a.x > x1 && b.x > x1) ||
      (a.y < y0 && b.y < y0) || (a.y > y1 && b.y > y1)) return false;
    const cross = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const seg = (p, q, r, s) => {
      const d1 = cross(p, q, r), d2 = cross(p, q, s), d3 = cross(r, s, p), d4 = cross(r, s, q);
      return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
    };
    const A = { x: x0, y: y0 }, B = { x: x1, y: y0 }, C = { x: x1, y: y1 }, D = { x: x0, y: y1 };
    return seg(a, b, A, B) || seg(a, b, B, C) || seg(a, b, C, D) || seg(a, b, D, A);
  }

  /* 元件的"可见轮廓"：把扫掠体的前后两张面拼成一个多边形（回转体取两条相隔 180° 的
     子午线）。点选时除了贴近线框，落在轮廓**里面**也算命中 ——
     用户点的是"这块玻璃""这面镜子"，不是它线框上的某一根线。 */
  function silhouetteOf(w) {
    if (!w) return null;
    if (w.kind === 'panel') return w.rim;
    if (w.kind === 'sweep' && w.front && w.back && w.front.length === w.back.length) {
      return w.front.concat(w.back.slice().reverse());
    }
    if (w.kind === 'rev') {
      if (w.flat && w.rim) return w.rim;
      const a = w.meridians && w.meridians[0], b = w.meridians && w.meridians[3];
      if (a && b && a.length === b.length && a.length > 2) return a.concat(b.slice().reverse());
    }
    return null;
  }
  function pointInPoly(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if (((a.y > p.y) !== (b.y > p.y)) &&
        (p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x)) inside = !inside;
    }
    return inside;
  }

  function pickAt(sp, tol) {
    if (!enabled || !lastItems.length) return null;
    const T = tol || 9;
    let best = null, bestD = T, bestDepth = Infinity;
    for (const it of lastItems) {
      const w = it.w;
      let d = Infinity;
      if (w.kind === 'point') {
        const q = project(w.A3, lastW, lastH);
        if (q) {
          const r = Math.max(6, Math.min(12, 90 / q.depth * 2.2));
          d = Math.max(0, Math.hypot(q.x - sp.x, q.y - sp.y) - r);
        }
      } else {
        for (const line of (w.lines || [])) {
          for (let i = 0; i + 1 < line.length; i++) {
            const a = project(line[i], lastW, lastH), b = project(line[i + 1], lastW, lastH);
            if (!a || !b) continue;
            const dd = segDist(sp, a, b);
            if (dd < d) d = dd;
          }
        }
        // 落在轮廓内部：直接算命中（屏幕距离 0），比"贴着线"更符合直觉
        if (d > 0) {
          const sil = silhouetteOf(w);
          if (sil) {
            const pg = [];
            let ok = true;
            for (const p of sil) {
              const q = project(p, lastW, lastH);
              if (!q) { ok = false; break; }
              pg.push(q);
            }
            if (ok && pg.length > 2 && pointInPoly(sp, pg)) d = 0;
          }
        }
      }
      if (d > bestD + 0.5) continue;                 // 明显更远或超出容差
      // 距离相当（差 0.5px 内）时取更靠前的那个，避免选中被挡在后面的同类元件
      if (!best || d < bestD - 0.5 || it.depth < bestDepth) {
        best = it.o;
        if (d < bestD) bestD = d;
        bestDepth = it.depth;
      }
    }
    return best;
  }

  function boxPick(rect) {
    const out = [];
    if (!enabled || !rect) return out;
    const x0 = Math.min(rect.a.x, rect.b.x), x1 = Math.max(rect.a.x, rect.b.x);
    const y0 = Math.min(rect.a.y, rect.b.y), y1 = Math.max(rect.a.y, rect.b.y);
    for (const it of lastItems) {
      let hit = false;
      for (const line of (it.w.lines || [])) {
        for (let i = 0; i < line.length && !hit; i++) {
          const q = project(line[i], lastW, lastH);
          if (!q) continue;
          if (q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1) hit = true;
          else if (i + 1 < line.length) {
            const q2 = project(line[i + 1], lastW, lastH);
            if (q2 && segHitsRect(q, q2, x0, y0, x1, y1)) hit = true;
          }
        }
        if (hit) break;
      }
      if (hit) out.push(it.o);
    }
    return out;
  }

  const View3D = {
    get enabled() { return enabled; },
    set enabled(v) { enabled = !!v; },
    cam, resetCam, fit, project, toCam, camBasis, toDisp, toInnerDir, setPreset, PRESETS,
    render, wireOf, profileOf, segEnds, strokeSeg, onBasePlane,
    onDown, onMove, onUp, onWheel, dragging, dragMode,
    orbitStep, panStep, setPivot, getPivot, pickAt, boxPick,
    get items() { return lastItems; },
    get viewport() { return { W: lastW, H: lastH }; },
    get rayLim() { return lastRayLim; },
  };
  global.View3D = View3D;
  if (typeof module !== 'undefined' && module.exports) module.exports = View3D;
})(typeof window !== 'undefined' ? window : this);
