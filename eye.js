/* 瞳孔观察器。纯计算模块，在浏览器、Worker 和 Node 中共用。
 * 主路径从有限瞳孔取样，反求 LCD 的出光点，再沿原方向复核微百叶反射与偏振。
 * 其余光路直接对 3D 追迹结果做圆形瞳孔求交。坐标为 x、向下的 y、纵深 z。 */
(function (global, factory) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./optics.js'));
  else global.EyeOptics = factory(global.Optics);
})(typeof window !== 'undefined' ? window : globalThis, function (O) {
  'use strict';
  const { add, sub, mul, dot, norm, len, dist } = O.vec;
  const RAD = Math.PI / 180, EPS = 1e-8;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const valid = (x, d) => Number.isFinite(x) ? x : d;
  const at = (a, d, t) => ({ x: a.x + d.x * t, y: a.y + d.y * t, z: (a.z || 0) + (d.z || 0) * t });
  const flip = (d, b) => at(d, b, -2 * dot(d, b));
  const QUALITIES = {
    draft: [240, 150, 2], fast: [352, 220, 4], normal: [480, 300, 12], fine: [704, 440, 32],
  };
  const CLASS = { main: 0, ghost: 1, straight: 2, bypass: 3 };
  const FILMS = ['controlFilm', 'windowFilm'];
  const PLANES = new Set([...FILMS, 'polarizer', 'waveplate', 'circularPolarizer', 'blocker', 'aperture']);

  function subject(objects) {
    const lcd = objects.find(o => o.type === 'lcdSource');
    const board = objects.find(o => o.type === 'louver');
    const source = lcd || objects.find(o => o.isSource);
    if (!source) return { center: { x: 0, y: 0, z: 0 }, axis: { x: 0, y: -1, z: 0 } };
    const f = lcd ? O.panelFrame(lcd, true) : null;
    let center = f ? f.c : O.P3(source, source.type === 'singleRay' ? source.p1 : O.center2d(source));
    let axis = f ? mul(f.n, lcd.flip ? -1 : 1) : { x: 0, y: -1, z: 0 };
    if (!lcd && source.p1 && source.p2) {
      const t = norm(sub(source.p2, source.p1));
      axis = O.D3(source, source.type === 'beam' ? O.vec.perp(t) : t);
    } else if (!lcd && source.rot !== undefined) {
      const a = source.rot * RAD;
      axis = O.D3(source, { x: Math.sin(a), y: Math.cos(a) });
    }
    if (board) {
      const g = O.panelFrame(board, true);
      center = at(center, g.n, -2 * dot(sub(center, g.c), g.n));
      axis = mul(flip(axis, g.n), -1);
    }
    // 空中像宽度轴来自 LCD 在板面的镜像，含 LCD 和板的 3D 姿态。
    let right = f?.v;
    if (right && board) right = flip(right, O.panelFrame(board, true).n);
    const horizontal = { x: axis.z || 0, y: 0, z: -axis.x };
    if (!right) right = len(horizontal) > EPS ? norm(horizontal) : { x: 0, y: 0, z: 1 };
    if (dot(right, horizontal) < 0) right = mul(right,-1);
    return { center, axis: norm(axis), right };
  }

  // 绕像心的左右角按像面法线计，和相机世界偏航是两个不同的量。
  function orbitAngles(eye, target) {
    const d = sub(eye, target.center), r = len(d);
    const right = target.right || { x:0, y:0, z:1 }, up = O.cross3(right, target.axis);
    const x = dot(d, right), y = dot(d, up), z = dot(d, target.axis);
    return { side: Math.atan2(x,z)/RAD, elevation: Math.atan2(y,Math.hypot(x,z))/RAD, radius: r || 500 };
  }
  function orbit(eye, target, side, elevation = 0, radius = orbitAngles(eye,target).radius) {
    const right = target.right || { x:0, y:0, z:1 }, up = O.cross3(right,target.axis);
    const a = side * RAD, b = clamp(elevation,-89.95,89.95) * RAD;
    const lateral = add(mul(target.axis,Math.cos(a)), mul(right, Math.sin(a)));
    const position = at(at(target.center, lateral, radius*Math.cos(b)), up, radius*Math.sin(b));
    return aim({ ...eye, ...position, lock:true },target.center);
  }

  function aim(eye, center) {
    const d = sub(center, eye), m = len(d);
    if (m <= EPS) return eye;
    if (Math.hypot(d.x, d.z || 0) > EPS) eye.yaw = Math.atan2(d.z || 0, d.x) / RAD;
    eye.pitch = Math.asin(clamp(-d.y / m, -1, 1)) / RAD;
    eye.focus = m;
    return eye;
  }

  function defaults(objects = []) {
    const { center, axis } = subject(objects);
    return aim(Object.assign(at(center, axis, 500), {
      yaw: 0, pitch: 0, diameter: 4, focus: 500, fov: 64, lock: true,
      ev: objects.some(o => o.type === 'lcdSource') ? (objects.some(o => o.type === 'louver' && o.glassPath) ? 1 : 3.5) : 6,
      quality: 'normal', layer: 'all', compare: false, smooth: true,
    }), center);
  }

  function frame(eye) {
    const y = valid(eye.yaw, 0) * RAD, p = clamp(valid(eye.pitch, 0), -90, 90) * RAD;
    const forward = { x: Math.cos(y) * Math.cos(p), y: -Math.sin(p), z: Math.sin(y) * Math.cos(p) };
    const right = { x: -Math.sin(y), y: 0, z: Math.cos(y) };
    return {
      center: { x: valid(eye.x, 0), y: valid(eye.y, 0), z: valid(eye.z, 0) },
      forward, right, down: O.cross3(right, forward), // 与三维视图相同，画面下方是世界 +y
      radius: clamp(valid(eye.diameter, 4), 0.1, 30) / 2,
      tan: Math.tan(clamp(valid(eye.fov, 64), 5, 140) * RAD / 2),
      focus: clamp(valid(eye.focus, 500), 1, 100000),
    };
  }

  // 薄透镜相机。对焦平面上的同一点从圆形入瞳的任意位置反投影，均落在同一个视场坐标。
  function cameraRay(f, u, v, du, dv) {
    const origin = at(at(f.center, f.right, du), f.down, dv);
    const dir = norm(at(at(f.forward, f.right, u - du / f.focus), f.down, v - dv / f.focus));
    return { origin, dir };
  }

  function pupilHit(f, a, b) {
    const delta = sub(b, a), den = dot(delta, f.forward);
    if (!(den < -EPS)) return null;
    const t = dot(sub(f.center, a), f.forward) / den;
    if (!(t > 0 && t <= 1)) return null;
    const v = sub(at(a, delta, t), f.center);
    const x = dot(v, f.right), y = dot(v, f.down);
    if (x * x + y * y > f.radius ** 2 + 1e-10) return null;
    return { point: add(f.center, v), u: x / f.focus + dot(delta, f.right) / den, v: y / f.focus + dot(delta, f.down) / den };
  }

  // 反向线与有限平片相交。裁剪在平片自己的两个轴上，姿态和纵深与 3D 模型一致。
  function intersect(p, a, d, end = Infinity, contact = false) {
    const dn = dot(d, p.n);
    if (Math.abs(dn) < 1e-10) return Infinity;
    const x = p.c.x - a.x, y = p.c.y - a.y, z = (p.c.z || 0) - (a.z || 0);
    const t = (x * p.n.x + y * p.n.y + z * (p.n.z || 0)) / dn;
    if (t < (contact ? -EPS : EPS) || t > end + EPS) return Infinity;
    const dx = d.x * t - x, dy = d.y * t - y, dz = (d.z || 0) * t - z;
    if (Math.abs(dx * p.u.x + dy * p.u.y + dz * (p.u.z || 0)) > p.height / 2 + EPS ||
        Math.abs(dx * p.v.x + dy * p.v.y + dz * (p.v.z || 0)) > p.width / 2 + EPS) return Infinity;
    return t;
  }

  function panel(o) {
    return Object.assign(O.panelFrame(o, true), { o, proxy: O.proxy3(o) });
  }

  // 人眼模式按屏幕连续区域采样。使用上传的缩略像素，避免受 3D 线框发光点间距限制。
  function screen(o, settings) {
    const p = panel(o);
    p.front = mul(p.n, o.flip ? -1 : 1);
    p.axis = O.lcdPolarizationAxis(o, p);
    p.profile = O.lcdProfile(o);
    p.wave = O.defaultWavelengthOf(settings, o) ?? 550;
    p.su = Math.tan(clamp(o.spread, 0, 179.8) * RAD / 2);
    p.sv = Math.tan(clamp(o.spreadH, 0, 179.8) * RAD / 2);
    const im = o.image;
    if (o.pattern === 'image' && im && Array.isArray(im.rgb) && im.w > 0 && im.h > 0 && im.w <= 128 && im.h <= 72) {
      p.rows = im.h; p.cols = im.w; p.rgb = im.rgb;
    } else {
      const grid = O.lcdGrid(o, settings, true);
      p.rows = grid.rows; p.cols = grid.cols;
      p.rgb = new Uint32Array(p.cols * p.rows);
      for (const cell of grid.points) p.rgb[cell.index] = 0xffffff;
    }
    return p;
  }

  function screenColor(lcd, P) {
    const v = sub(P, lcd.c);
    const i = clamp(Math.floor((dot(v, lcd.u) / lcd.height + 0.5) * lcd.rows), 0, lcd.rows - 1);
    const j = clamp(Math.floor((dot(v, lcd.v) / lcd.width + 0.5) * lcd.cols), 0, lcd.cols - 1);
    return lcd.rgb[i * lcd.cols + j] & 0xffffff;
  }

  function capabilities(scene, f) {
    const settings = scene.settings || {}, objects = scene.objects || [];
    const active = objects.filter(o => !o.passive);
    const lcds = active.filter(o => o.type === 'lcdSource');
    const boards = active.filter(o => o.type === 'louver');
    const unsupported = active.filter(o => !o.isSource && !PLANES.has(o.type) && !['louver', 'detector'].includes(o.type));
    const planar = settings.emit3d !== false && boards.length <= 1 && !unsupported.length;
    const useLCD = !!(planar && lcds.length && lcds.every(o => o.spread > 0 && o.spreadH > 0));
    const cones = planar ? active.filter(o => ['angleSource','pointSource'].includes(o.type) &&
      o.spread > 0 && (o.spreadH ?? o.spread) > 0).map(o => ({ ...O.coneFrame3(o), o })) : [];
    const b = boards.length ? O.panelFrame(boards[0], true) : null;
    const points = cones.filter(p => {
      if (!b || !f) return true;
      const d = dot(sub(p.origin,b.c), b.n), h = dot(sub(f.center,b.c), b.n);
      // 与理想像平面重合时点光源的逆映射奇异，改用正向追迹，不对分母做任意钳位。
      return Math.abs(d) > EPS && (d * h >= 0 || Math.abs(d + h) > f.radius + EPS);
    });
    const sampled = new Set([...(useLCD ? lcds : []), ...points.map(p => p.o)]);
    const fallback = active.some(o => o.isSource && !sampled.has(o));
    return { settings, active, lcds, boards, points, sampled, useLCD, fallback };
  }

  function prepare(scene, f) {
    O.resolveExpressions(scene.objects, scene.scope); O.syncDerivedGeometry(scene.objects);
    const { settings, active, lcds, boards, points, sampled, useLCD, fallback } = capabilities(scene, f);
    const screens = useLCD ? lcds.map(o => screen(o, settings)).filter(s => s.height > EPS && s.o.brightness > 0) : [];
    const board = sampled.size && boards.length ? panel(boards[0]) : null;
    if (board) Object.assign(board, O.louverFrame(board.o, board.u, board.v));
    const planes = active.filter(o => PLANES.has(o.type)).map(panel);
    for (const p of points) {
      p.cosA = Math.cos(p.spread * RAD / 2);
      p.wave = O.defaultWavelengthOf(settings, p.o) ?? 550;
    }
    return { scene, settings, planes, board, screens, useLCD, points, sampled, fallback, hasBoard: boards.length > 0 };
  }

  // 一条传播线段按原始前进方向处理。两张膜只衰减强度，可在同一次计算中记录四种组合。
  // 共面启用时，LCD 表面的膜计入首段，百叶贴膜计入出光段。
  function through(env, ray, a, end, beforeBoard, weights, footprint = false) {
    const ordered = [];
    for (const p of env.planes) {
      const t = intersect(p, a, ray.dir, end, true);
      if (!Number.isFinite(t) || (beforeBoard && t >= end - EPS)) continue;
      const o = p.o;
      if (o.type === 'blocker') return null;
      if (o.type === 'controlFilm') {
        const k = O.controlResponse(p.proxy, ray.dir).transmission;
        weights[0] *= k;
        if (o.enabled) weights[2] *= k;
        // 膜片只衰减强度。复用同一条光路试算邻近参数，无需重复计算反射。
        if (p.variants) for (let i = 0; i < p.variants.length; i++) {
          weights[3+i] = (weights[3+i] ?? 1) * O.controlResponse(p.variants[i], ray.dir).transmission;
        }
      } else if (o.type === 'windowFilm' || o.type === 'aperture') {
        const delta = sub(at(a, ray.dir, t), p.c);
        const u = dot(delta, p.u);
        if (o.type === 'aperture') {
          if (Math.abs(u) > p.height * o.gap / 2) return null;
        } else {
          const v = dot(delta, p.v), w = O.windowWidthAt(o, u);
          if (!w || Math.abs(v - o.offsetV) > w / 2 + 1e-9) {
            weights[1] = 0;
            if (o.enabled) weights[2] = 0;
          }
          if (p.variants) for (let i = 0; i < p.variants.length; i++) {
            const opt = p.variants[i], size = O.windowWidthAt(opt, u);
            if (!size || Math.abs(v - opt.offsetV) > size / 2 + 1e-9) weights[5+i] = 0;
          }
        }
      } else if (!footprint) ordered.push({ p, t });
    }
    // 波片与检偏器必须沿光源到眼睛的顺序做 Stokes 变换。
    if (ordered.length > 1) ordered.sort((a, b) => a.t - b.t);
    for (const { p, t } of ordered) {
      ray = p.proxy.interact(ray, { point: at(a, ray.dir, t), normal: p.n }, env.scene)?.[0];
      if (!ray || !(ray.brightness > 0)) return null;
    }
    return ray;
  }

  // mask 最高位是第 1 层的奇偶性，低位是第 2 层。正向出射必须再次命中原瞳孔样本。
  function fromScreen(env, lcd, origin, reverse, end, mask, iris, toBoard, index, weight, addSample) {
    const incidence = -dot(reverse, lcd.front);
    if (incidence <= 0 || Math.abs(dot(reverse, lcd.u)) > lcd.su * incidence + EPS ||
        Math.abs(dot(reverse, lcd.v)) > lcd.sv * incidence + EPS) return;
    const t = intersect(lcd, origin, reverse, end);
    if (!Number.isFinite(t)) return;
    const P = at(origin, reverse, t), color = screenColor(lcd, P);
    if (!color) return;
    sourceToEye(env, lcd, P, mul(reverse, -1), origin, t, mask, iris, toBoard, index, weight, color, addSample);
  }

  function sourceToEye(env, src, P, d, origin, t, mask, iris, toBoard, index, weight, color, addSample) {
    const b = env.board;
    if (mask >= 0) {
      const dn = Math.abs(dot(d, b.n));
      if (dn < 1e-9) return;
      const { k1, k2 } = O.louverCounts(b.proxy, origin, d, dn, b.b1, b.b2, env.settings.polRealistic);
      if (((k1 % 2) * 2 + (k2 % 2)) !== mask) return;
    }
    const filters = [1, 1, 1];
    let ray = { origin: P, dir: d, brightness: 1, depth: 0, wavelength: src.wave,
      S: src.B ? O.sourceStokes(src.o, d, 1) : O.lcdStokes(src.o, src.axis, d, 1) };
    ray = through(env, ray, P, t, mask >= 0, filters);
    if (!ray) return;
    if (mask >= 0) {
      ray = b.proxy.interact(ray, { point: origin, normal: b.n }, env.scene)?.[0];
      if (!ray || !(ray.brightness > 0) || dist(at(origin, ray.dir, toBoard), iris) > EPS * Math.max(1, toBoard)) return;
      ray = through(env, ray, origin, toBoard, false, filters);
      if (!ray) return;
    }
    const kind = mask === 3 ? CLASS.main : mask === 1 || mask === 2 ? CLASS.ghost :
      mask === 0 || !env.hasBoard ? CLASS.straight : CLASS.bypass;
    if (src.profile) weight *= O.lcdGain(src.profile,dot(d,src.u),dot(d,src.v));
    addSample(index, kind, color, weight * ray.brightness * src.o.brightness, filters, P, origin, iris);
  }

  function backward(env, iris, q, index, weight, addSample) {
    const b = env.board;
    const t = b ? intersect(b, iris, q) : Infinity;
    // 从板外绕行，或屏本身就在观察者与板之间。
    for (const s of env.screens) fromScreen(env, s, iris, q, t, -1, iris, 0, index, weight, addSample);
    if (!Number.isFinite(t)) return;
    const P = at(iris, q, t);
    // 反求四个可能的切向符号。不能把薄板模型从背面再撞一次来推断入射侧的通道相位。
    const d1 = flip(q, b.b1), d2 = flip(q, b.b2), d12 = flip(d1, b.b2);
    for (const s of env.screens) {
      fromScreen(env, s, P, d12, Infinity, 3, iris, t, index, weight, addSample);
      fromScreen(env, s, P, d1, Infinity, 2, iris, t, index, weight, addSample);
      fromScreen(env, s, P, d2, Infinity, 1, iris, t, index, weight, addSample);
      fromScreen(env, s, P, q, Infinity, 0, iris, t, index, weight, addSample);
    }
  }

  // 点源只有一个发光点，按画素反求几乎不可能恰好命中。改用瞳孔面上的等面积样本。
  // 光源距板 h，眼距板 H，各轴的入射斜率 = 眼与光源的横向距离 / (h ± H)。
  // 斜率映射回立体角的雅可比同时包含入瞳投影及两层奇偶反射产生的放大率。
  function pointPaths(env, src, f, iris, width, height, unit, area, addSample) {
    const S = src.origin, b = env.board;
    function candidate(dir, out, bend, first, last, mask, solid) {
      const den = dot(out, f.forward);
      if (den >= -EPS || !(solid > 0)) return;
      // 反解 coneSource3 内的椭圆伸缩，并计入单位立体角内的光通量变化。
      const z = dot(dir, src.B.q), inv = Math.sqrt(Math.max(EPS, 1 - z*z + (z/src.k)**2));
      if (dot(dir, src.a) < src.cosA * inv - EPS) return;
      const rel = sub(iris, f.center);
      const u = dot(out,f.right)/den + dot(rel,f.right)/f.focus;
      const v = dot(out,f.down)/den + dot(rel,f.down)/f.focus;
      const x = Math.floor(width/2 + u/unit), y = Math.floor(height/2 + v/unit);
      if (x < 0 || x >= width || y < 0 || y >= height) return;
      const power = -den * solid * area / (2*Math.PI * (1-src.cosA) * src.k * inv**3 * unit**2);
      sourceToEye(env, src, S, dir, bend, first, mask, iris, last, y*width+x, power, 0xffffff, addSample);
    }
    connect(b, S, iris, candidate);
  }

  function connect(b, S, iris, candidate, mainOnly = false) {
    const delta = sub(iris, S);
    if (!mainOnly) {
      const L = len(delta);
      if (!(L > EPS)) return;
      const direct = mul(delta, 1/L);
      if (!b || !Number.isFinite(intersect(b, S, direct, L))) {
        candidate(direct, direct, iris, L, 0, -1, 1/(L*L));
      }
    }
    if (!b) return;
    const sd = dot(sub(b.c, S), b.n), ed = dot(sub(iris, b.c), b.n);
    if (!(sd * ed > 0)) return;
    const h = Math.abs(sd), H = Math.abs(ed), n = sd > 0 ? b.n : mul(b.n,-1);
    for (let mask = mainOnly ? 3 : 0; mask < 4; mask++) {
      const d1 = h + (mask & 2 ? -H : H), d2 = h + (mask & 1 ? -H : H);
      if (Math.abs(d1) < EPS || Math.abs(d2) < EPS) continue;
      const dir = norm(at(at(n,b.b1,dot(delta,b.b1)/d1),b.b2,dot(delta,b.b2)/d2));
      const first = intersect(b,S,dir);
      if (!Number.isFinite(first)) continue;
      const point = at(S,dir,first), out = sub(iris,point), last = len(out);
      if (!(last > EPS)) continue;
      candidate(dir, mul(out,1/last), point, first, last, mask, dot(dir,n)**2 / Math.abs(d1*d2));
    }
  }

  // 扫描改在 LCD 面上分层取样。每个样本都用和观察图相同的有限瞳孔、
  // 反射奇偶、正向偏振及膜片透射。屏幕面元换成立体角时需乘两端投影余弦。
  // 测整屏时额外投射网格顶点，只检查有限口径和视场，不给它们分配光能。
  function createLCDProbe(scene, alternatives) {
    const env = prepare(scene), lcd = env.screens[0], b = env.board;
    if (!lcd || !b) throw new Error('需要一块发光的 LCD 和一块正交百叶');
    if (alternatives) for (const p of env.planes) {
      if (p.o.type === 'controlFilm') p.variants = alternatives.control.map(v => ({ ...p.proxy, ...v }));
      if (p.o.type === 'windowFilm') p.variants = alternatives.window.map(v => ({ ...p.o, ...v }));
    }
    const probe = (f, u, v, du, dv, collect, footprint = false, mainOnly = false) => {
      const P = at(at(lcd.c, lcd.u, u * lcd.height), lcd.v, v * lcd.width);
      const iris = at(at(f.center, f.right, du), f.down, dv);
      const color = footprint ? 0 : screenColor(lcd, P);
      if (footprint && Math.abs(dot(sub(iris,b.c),b.n)) <= Math.abs(dot(sub(P,b.c),b.n))) return;
      connect(b, P, iris, (dir, out, bend, first, last, mask, solid) => {
        const den = dot(out, f.forward), incidence = dot(dir, lcd.front);
        if (den >= -EPS || incidence <= EPS || Math.abs(dot(dir,lcd.u)) > lcd.su*incidence + EPS ||
            Math.abs(dot(dir,lcd.v)) > lcd.sv*incidence + EPS) return;
        if (Math.abs(dot(out, f.right)/den + du/f.focus) > f.tan ||
            Math.abs(dot(out, f.down)/den + dv/f.focus) > f.tan/1.6) return;
        if (footprint) {
          // 验证理想主像是否被板、膜边、遮挡或视场裁掉。实际反射与能量由面元样本独立验证。
          const weights = [1, 1, 1];
          if (through(env, { dir }, P, first, true, weights, true) &&
              through(env, { dir: out }, bend, last, false, weights, true)) collect(weights);
          return;
        }
        sourceToEye(env, lcd, P, dir, bend, first, mask, iris, last, 0,
          -den * incidence * solid, color, collect);
      }, footprint || mainOnly);
    };
    return { probe, area: lcd.width*lcd.height };
  }

  function selection(objects) {
    let mask = 0;
    for (let i = 0; i < FILMS.length; i++) {
      const group = objects.filter(o => o.type === FILMS[i] && !o.passive);
      const count = group.filter(o => o.enabled).length;
      if (count && count < group.length) return 4;
      if (count) mask |= 1 << i;
    }
    return mask;
  }

  function rayClass(r, i, hasBoard) {
    let kind = hasBoard ? CLASS.bypass : CLASS.straight;
    for (let k = 0; k < i; k++) {
      const e = r.events?.[k];
      if (!e?.louver) continue;
      const layers = e.louver.layers;
      const odd = layers.filter(l => l.count % 2).length;
      kind = odd === 2 ? CLASS.main : odd === 1 ? CLASS.ghost : CLASS.straight;
    }
    return kind;
  }

  // 非 LCD 及含其他转向件的场景直接从已有的 3D 线段求入瞳，不能将附近未入瞳的光涂到图上。
  function collectTraced(env, result, f, width, height, accept) {
    const scale = width / (2 * f.tan), seen = new Set();
    for (const r of result.rays) {
      if (env.sampled.has(env.scene.objects[r.src])) continue;
      for (let i = 0; i + 1 < r.points.length; i++) {
        const a = O.segmentStart(r,i), b = r.points[i + 1];
        const hit = pupilHit(f, a, b);
        if (!hit) continue;
        const x = Math.floor(width / 2 + hit.u * scale), y = Math.floor(height / 2 + hit.v * scale);
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        // 分光前同一个线段出现在多条路径中，只计一次。
        const key = r.segS?.[i] || r;
        if (seen.has(key)) continue;
        seen.add(key);
        accept(y * width + x, rayClass(r, i, env.hasBoard), r.segS?.[i]?.[0] ?? r.brightness, r, i, hit.point);
      }
    }
  }

  // 采用圆盘等面积采样。每个画素旋转样本序列，避免采样网格与铝百叶周期锁定。
  function samples(n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = i * 2.39996322973, r = Math.sqrt((i + 0.5) / n);
      out.push({ x: Math.cos(a) * r, y: Math.sin(a) * r, dx: (i + 0.5) / n, dy: i * 0.61803398875 });
    }
    return out;
  }

  // 基准可选择一起移除平面偏振组。每个眼位重新追迹，铝壁随入射偏振改变而改变，
  // 不能拿当前出射亮度除以末端检偏片的平均透过率反推。
  function referenceScene(scene, removePolar) {
    const exclusions = removePolar ? [...FILMS,'polarizer','waveplate','circularPolarizer'] : FILMS;
    return { ...scene, objects: scene.objects.filter(o => !exclusions.includes(o.type)) };
  }

  function createJob(scene, eye, options = {}) {
    const f = frame(eye), env = prepare(scene, f), preset = QUALITIES[eye.quality] || QUALITIES.normal;
    const width = clamp(Math.round(options.width || preset[0]), 8, 1024);
    const height = clamp(Math.round(options.height || preset[1]), 8, 768);
    const n = clamp(Math.round(options.samples || preset[2]), 1, 128);
    const N = width * height, current = selection(scene.objects);
    const bare = options.bare && env.useLCD && !env.fallback ?
      createJob(referenceScene(scene,true),eye,{ ...options, bare:false, single:true }) : null;
    const sets = options.single && !current ? 1 : current === 4 ? 5 : 4;
    const buffers = Array.from({ length: sets }, () => new Float32Array(N * 12));
    const totals = Array.from({ length: sets }, () => [0, 0, 0, 0]);
    // 分类型保留少量实际入瞳路径，给布局视图绘制导引线。固定随机序列，不影响成像。
    const guides = totals.map(() => [[], [], [], []]);
    const counts = totals.map(() => [0, 0, 0, 0]);
    let seed = 74561;
    function guideSlot(k, type) {
      const count = ++counts[k][type];
      if (count <= 10) return count - 1;
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor(seed * count / 4294967296);
    }
    const frameResult = { width, height, n, buffers, totals, guides, current, fallback: env.fallback,
      bare:bare?.result,
      coneSamples: env.points.length ? 2*n*height : 0,
      lcd: env.useLCD, hasBoard: env.hasBoard, forwardHits: 0, hitCounts: [], truncated: 0 };
    const unit = f.tan * 2 / width, pupilArea = (f.radius / 2) ** 2;
    const seq = samples(n);
    let row = 0;
    function addSample(i, kind, color, strength, weights, P, bend, iris) {
      const r = (color >> 16 & 255) / 255, g = (color >> 8 & 255) / 255, b = (color & 255) / 255;
      const power = (0.2126 * r + 0.7152 * g + 0.0722 * b) * unit * unit;
      const off = (kind * N + i) * 3;
      for (let k = 0; k < sets; k++) {
        const a = strength * (k === 4 ? weights[2] : k === 3 ? weights[0] * weights[1] : k ? weights[k - 1] : 1);
        if (!(a > 0)) continue;
        buffers[k][off] += a * r; buffers[k][off + 1] += a * g; buffers[k][off + 2] += a * b;
        totals[k][kind] += a * power;
        const slot = guideSlot(k, kind);
        if (slot < 10) guides[k][kind][slot] = bend === iris ? [P, iris] : [P, bend, iris];
      }
    }
    function scan(line) {
      for (let x = 0; x < width; x++) {
        const i = line * width + x;
        const phase = ((i + 1) * 0.7548776662) % 1, bias = ((i + 1) * 0.569840291) % 1;
        const c = Math.cos(phase * Math.PI * 2) * f.radius, s = Math.sin(phase * Math.PI * 2) * f.radius;
        for (let j = 0; j < n; j++) {
          const t = seq[j];
          const u = (x + (t.dx + bias) % 1 - width / 2) * unit;
          const v = (line + (t.dy + phase) % 1 - height / 2) * unit;
          const { origin, dir } = cameraRay(f, u, v, t.x * c - t.y * s, t.x * s + t.y * c);
          // 朗伯屏的辐亮度在其出光角内固定。瞳孔通量随面积和视场投影的 cos⁴ 项变化。
          const w = pupilArea * dot(dir, f.forward) ** 4 / n;
          backward(env, origin, dir, i, w, addSample);
        }
      }
    }

    function scanPoints(line) {
      const count = frameResult.coneSamples;
      for (let j = 2*n*line; j < 2*n*(line+1); j++) {
        const a = 2.39996322973*j, r = f.radius*Math.sqrt((j+0.5)/count);
        const iris = at(at(f.center,f.right,r*Math.cos(a)),f.down,r*Math.sin(a));
        for (const src of env.points) {
          pointPaths(env, src, f, iris, width, height, unit, pupilArea/count, addSample);
        }
      }
    }

    function forward() {
      // 含折射、后续转向、零张角或其他光源时，按每组实际膜状态重新追踪。
      const cache = new Map();
      for (let k = 0; k < sets; k++) {
        const objects = scene.objects.map(o => {
          const bit = FILMS.indexOf(o.type);
          if (bit < 0 || k === 4) return o;
          return Object.assign({}, o, { enabled: !!(k & (1 << bit)) });
        });
        const key = objects.filter(o => FILMS.includes(o.type)).map(o => +o.enabled).join('');
        let hits = cache.get(key);
        if (!hits) {
          const tr = O.trace3({ objects, settings: scene.settings, scope: scene.scope });
          frameResult.truncated = Math.max(frameResult.truncated, tr.truncated || 0);
          hits = [];
          collectTraced(env, tr, f, width, height, (i, type, flux, ray, seg, iris) => {
            hits.push({ i, type, flux, path: [...ray.points.slice(0, seg + 1), iris] });
          });
          cache.set(key, hits);
        }
        frameResult.hitCounts[k] = hits.length;
        if (k === current) frameResult.forwardHits = hits.length;
        for (const { i, type, flux, path } of hits) {
          const slot = guideSlot(k, type);
          if (slot < 10) guides[k][type][slot] = path;
          const off = (type * N + i) * 3;
          totals[k][type] += flux;
          // 一对一命中的理想细光线在图中用有限像素显示。
          for (let h = 0; h < 3; h++) buffers[k][off + h] += flux / (unit * unit);
        }
      }
    }
    return {
      result: frameResult,
      get progress() { return row / height; },
      step(rows = 1) {
        if (row >= height) return true;
        if (bare) bare.step(rows);
        if (env.sampled.size) {
          const end = Math.min(height, row + rows);
          while (row < end) {
            if (env.useLCD) scan(row);
            if (env.points.length) scanPoints(row);
            row++;
          }
        } else row = height;
        if (row === height && env.fallback) forward();
        return row === height;
      },
    };
  }

  function render(scene, eye, options) {
    const job = createJob(scene, eye, options);
    job.step(job.result.height);
    return job.result;
  }

  // 只在显示时压缩动态范围。无膜与当前、主像与杂光都共用同一个曝光。
  function pixels(result, variant, layer, ev = 1, smooth = false) {
    const { width, height } = result, N = width * height;
    const data = result.buffers[variant] || result.buffers[result.current];
    const output = new Uint8ClampedArray(N * 4);
    const gain = 2 ** clamp(ev, -8, 12);
    const types = layer === 'main' ? [0] : layer === 'ghost' ? [1] : layer === 'straight' ? [2, 3] :
      layer === 'stray' ? [1, 2, 3] : [0, 1, 2, 3];
    // 屏幕预览可选的 3×3 二项式滤波。只作用于线性显示数据，不动分类缓冲和通量统计。
    const rgb = new Float32Array(3 * N);
    for (const k of types) {
      const off = k * 3 * N;
      for (let j = 0; j < rgb.length; j++) rgb[j] += data[off + j];
    }
    if (smooth) {
      const tmp = new Float32Array(3 * N), stride = 3 * width;
      for (let j = 0; j < rgb.length; j++) {
        const x = j % stride;
        tmp[j] = (rgb[x < 3 ? j : j - 3] + 2 * rgb[j] + rgb[x >= stride - 3 ? j : j + 3]) / 4;
      }
      for (let j = 0; j < rgb.length; j++) {
        rgb[j] = (tmp[j < stride ? j : j - stride] + 2 * tmp[j] + tmp[j >= rgb.length - stride ? j : j + stride]) / 4;
      }
    }
    for (let i = 0; i < N; i++) {
      for (let c = 0; c < 3; c++) {
        const v = rgb[3 * i + c];
        output[4 * i + c] = v > 0 ? 255 * (1 - Math.exp(-gain * v)) ** (1 / 2.2) : 0;
      }
      output[4 * i + 3] = 255;
    }
    return output;
  }

  return { frame, cameraRay, aim, defaults, subject, orbitAngles, orbit, referenceScene, capabilities, createJob, render, selection, pixels,
    pupilHit, collectTraced, intersect, createLCDProbe, CLASS, QUALITIES };
});
