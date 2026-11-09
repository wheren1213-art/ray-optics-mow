// 数值验证：复刻的光学模型是否符合已知物理结论
const O = require('./optics.js');

let pass = 0, fail = 0;
function check(name, cond, info) {
  if (cond) { pass++; console.log('  PASS  ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (info ? '  -> ' + info : '')); }
}
const approx = (a, b, t = 1e-3) => Math.abs(a - b) <= t;
const norm = O.vec.norm;
const sub = O.vec.sub;
const dist = O.vec.dist;

// ---- 1. 理想透镜：平行光会聚到焦点 (f, 0) ----
{
  const lens = O.TYPES.idealLens.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 });
  let ok = true, focusX = null;
  for (const h of [-60, -30, 0, 30, 60]) {
    const ray = { origin: { x: -200, y: h }, dir: { x: 1, y: 0 }, wavelength: 550, brightness: 1, depth: 0 };
    const hit = lens.intersect(ray.origin, ray.dir);
    const [child] = lens.interact(ray, hit);
    // 求到达 x=100 处的 y（焦点应在 (100,0)）
    const d = child.dir;
    const s = (100 - hit.point.x) / d.x;
    const yAtFocus = hit.point.y + d.y * s;
    if (!approx(yAtFocus, 0, 1e-6)) ok = false;
    focusX = yAtFocus;
  }
  check('理想透镜: 平行光会聚到焦点 (100,0)', ok, 'focusX=' + focusX);
}

// ---- 2. 理想透镜：薄透镜方程 1/v - 1/u = 1/f ----
{
  const f = 100, u = 200; // 物距
  const lens = O.TYPES.idealLens.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: f });
  const objPt = { x: -u, y: 0 };
  // 取一条过透镜上点 (0, 50) 的光线
  const dir = norm(sub({ x: 0, y: 50 }, objPt));
  const ray = { origin: objPt, dir, wavelength: 550, brightness: 1, depth: 0 };
  const hit = lens.intersect(ray.origin, ray.dir);
  const [child] = lens.interact(ray, hit);
  const d = child.dir;
  const s = d.y !== 0 ? (-hit.point.y) / d.y : Infinity;
  const imgX = hit.point.x + d.x * s;
  const expectedV = 1 / (1 / f - 1 / u); // = 200
  check('理想透镜: 薄透镜方程 (像距 v=200)', approx(imgX, expectedV, 1e-6), 'imgX=' + imgX);
}

// ---- 3. 平面镜：反射角 = 入射角 ----
{
  const mirror = O.TYPES.mirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } });
  const u = norm({ x: 1, y: 0.5 }); // 入射方向（指向镜面 x=0）
  const ray = { origin: { x: -100, y: -50 }, dir: u, wavelength: 550, brightness: 1, depth: 0 };
  const hit = mirror.intersect(ray.origin, ray.dir);
  const [child] = mirror.interact(ray, hit);
  // 入射角(法线x) 与 反射角 应相等；反射后 x 分量应反向
  check('平面镜: 反射后 x 分量反向 (镜面法线为 x)', approx(child.dir.x, -u.x, 1e-9) && approx(child.dir.y, u.y, 1e-9));
}

// ---- 4. 折射界面：Snell 定律 ----
{
  const face = O.TYPES.planeInterface.create({
    p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, refIndex: 1.5, partialReflect: false,
  });
  const scene = { objects: [face], settings: { simulateColors: false } };
  const u = norm({ x: -Math.cos(Math.PI / 6), y: Math.sin(Math.PI / 6) }); // 30° 入射
  const ray = { origin: { x: 100, y: 0 }, dir: u, wavelength: 550, brightness: 1, depth: 0 };
  const hit = face.intersect(ray.origin, ray.dir);
  const [child] = face.interact(ray, hit, scene);
  const d = child.dir;
  // 折射角 θt: cosθt = d.x (法线沿 x)； sinθt = d.y
  const thetaT = Math.asin(d.y);
  const expected = Math.asin(Math.sin(Math.PI / 6) / 1.5);
  check('折射界面: Snell 定律 (30°→19.47°)', approx(thetaT * 180 / Math.PI, expected * 180 / Math.PI, 1e-3),
    'θt=' + (thetaT * 180 / Math.PI).toFixed(3));
}

// ---- 5. 折射：全内反射 ----
{
  const face = O.TYPES.planeInterface.create({
    p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, refIndex: 1.5, partialReflect: false,
  });
  const scene = { objects: [face], settings: { simulateColors: false } };
  // 从玻璃侧(左)以大角度射向界面 -> 全内反射
  const u = norm({ x: Math.cos(Math.PI / 2.2), y: Math.sin(Math.PI / 2.2) }); // 约 81.8°
  const ray = { origin: { x: -100, y: 0 }, dir: u, wavelength: 550, brightness: 1, depth: 0 };
  const hit = face.intersect(ray.origin, ray.dir);
  const [child] = face.interact(ray, hit, scene);
  // 全内反射：反射回玻璃侧（x 分量应 < 0，仍在玻璃一侧）
  check('折射界面: 全内反射 (反射支存在, x<0 留在玻璃侧)', child && child.dir.x < 0, child && ('dir.x=' + child.dir.x.toFixed(3)));
}

// ---- 6. 分束镜：分成反射(1-T)与透射(T) ----
{
  const bs = O.TYPES.beamSplitter.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, transRatio: 0.3 });
  const u = { x: 1, y: 0 };
  const ray = { origin: { x: -100, y: 0 }, dir: u, wavelength: 550, brightness: 1, depth: 0 };
  const hit = bs.intersect(ray.origin, ray.dir);
  const children = bs.interact(ray, hit);
  check('分束镜: 产生 2 条光线', children.length === 2);
  const trans = children.find(c => approx(c.dir.x, 1, 1e-9));
  const refl = children.find(c => approx(c.dir.x, -1, 1e-9));
  check('分束镜: 透射亮度=T=0.3', trans && approx(trans.brightness, 0.3, 1e-9), trans && trans.brightness);
  check('分束镜: 反射亮度=1-T=0.7', refl && approx(refl.brightness, 0.7, 1e-9), refl && refl.brightness);
}

// ---- 7. 光栅：多级衍射角 d·sinθ = mλ ----
{
  const g = O.TYPES.grating.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, lineDensity: 1000, slitRatio: 0.5, mirrored: false });
  const u = { x: 1, y: 0 }; // 正入射
  const ray = { origin: { x: -100, y: 0 }, dir: u, wavelength: 550, brightness: 1, depth: 0 };
  const hit = g.intersect(ray.origin, ray.dir);
  const children = g.interact(ray, hit);
  // d=1000nm, λ=550nm => sinθ1=0.55 => θ1=33.367°
  const m1 = children.find(c => Math.abs(Math.abs(c.dir.y) - 0.55) < 1e-3 && c.dir.x > 0);
  const m0 = children.find(c => approx(c.dir.y, 0, 1e-6) && c.dir.x > 0);
  check('光栅: 0级沿直线透射', !!m0);
  check('光栅: ±1级衍射角 sinθ≈0.55', !!m1, m1 && ('sinθ=' + m1.dir.y.toFixed(3)));
  const s = Math.asin(m1.dir.y) * 180 / Math.PI;
  check('光栅: 衍射角数值正确', approx(Math.abs(s), 33.367, 0.05), 'θ=' + s.toFixed(3));
}

// ---- 8. 完整 trace：点光源+会聚透镜应使水平光线在焦点附近会聚 ----
{
  const scene = {
    settings: { rayDensity: 0.05, simulateColors: false, defaultWavelength: 550, cutoff: 0.001 },
    objects: [
      O.TYPES.pointSource.create({ x: -200, y: 0, brightness: 1, wavelength: 550 }),
      O.TYPES.idealLens.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 }),
    ],
  };
  const res = O.trace(scene);
  check('trace: 产生光线折线', res.rays.length > 10, 'rays=' + res.rays.length);
  // 对每条光线，求其穿过 x=100 处的 y（焦点应在 (100,0)）
  function yAtX(poly, X) {
    for (let i = 0; i < poly.length - 1; i++) {
      const a = poly[i], b = poly[i + 1];
      if ((a.x - X) * (b.x - X) <= 0 && a.x !== b.x) {
        const t = (X - a.x) / (b.x - a.x);
        return a.y + t * (b.y - a.y);
      }
    }
    return null;
  }
  const ys = [];
  for (const r of res.rays) {
    const yLens = yAtX(r.points, 0);          // 是否穿过透镜平面 x=0
    if (yLens === null || Math.abs(yLens) > 100) continue; // 仅统计经过透镜的光线
    const y = yAtX(r.points, 200);
    if (y !== null) ys.push(y);
  }
  const spread = ys.length ? Math.max(...ys.map(Math.abs)) : 999;
  check('trace: 点光源成像在像点(x=200,y=0)收拢 (|y|<30)', ys.length >= 3 && spread < 30,
    'n=' + ys.length + ' spread=' + spread.toFixed(2));
}

// ---- 14. 偏振：菲涅耳 R_s / R_p 分别作用于 s/p 通道 ----
{
  const n = 1.5, deg = Math.PI / 180;
  const ang = 45 * deg;                       // 入射角 45°
  const face = O.TYPES.planeInterface.create({
    p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, refIndex: n, partialReflect: true,
  });
  const scene = { objects: [face], settings: { simulateColors: false } };
  const u = norm({ x: -Math.cos(ang), y: Math.sin(ang) });
  const ray = { origin: { x: 100, y: 0 }, dir: u, wavelength: 550, brightness: 1, bs: 0.5, bp: 0.5, depth: 0 };
  const hit = face.intersect(ray.origin, ray.dir);
  const kids = face.interact(ray, hit, scene);
  // 区分：与入射同向（点乘 > 0）为透射，反向为反射
  const fwd = k => k.dir.x * u.x + k.dir.y * u.y;
  const trans = kids.find(k => fwd(k) > 0), refl = kids.find(k => fwd(k) < 0);

  // 独立算一遍菲涅耳（空气 n1=1 → 玻璃 n2=n）
  const cos1 = Math.cos(ang), cos2 = Math.sqrt(1 - (Math.sin(ang) / n) ** 2);
  const Rs = ((cos1 - n * cos2) / (cos1 + n * cos2)) ** 2;
  const Rp = ((cos2 - n * cos1) / (cos2 + n * cos1)) ** 2;

  check('偏振: 反射光 s 分量 = 0.5·R_s', refl && approx(refl.bs, 0.5 * Rs, 1e-9),
    refl ? ('bs=' + refl.bs.toFixed(6) + ' 期望 ' + (0.5 * Rs).toFixed(6)) : '无反射支');
  check('偏振: 反射光 p 分量 = 0.5·R_p', refl && approx(refl.bp, 0.5 * Rp, 1e-9),
    refl ? ('bp=' + refl.bp.toFixed(6) + ' 期望 ' + (0.5 * Rp).toFixed(6)) : '无反射支');
  check('偏振: 透射光 s+p = 1 − (R_s+R_p)/2', trans && approx(trans.bs + trans.bp, 1 - (Rs + Rp) / 2, 1e-9),
    trans ? ((trans.bs + trans.bp).toFixed(6)) : '无透射支');
  check('偏振: 子射线 brightness 恒等于 bs+bp',
    kids.every(k => approx(k.brightness, k.bs + k.bp, 1e-12)));
}

// ---- 15. 偏振：线偏振 s 光在反射后 p 分量严格为 0；布儒斯特角 p 反射为 0 ----
{
  const n = 1.5;
  const face = O.TYPES.planeInterface.create({
    p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, refIndex: n, partialReflect: true,
  });
  const scene = { objects: [face], settings: { simulateColors: false } };
  const send = (ang, pol) => {
    const u = norm({ x: -Math.cos(ang), y: Math.sin(ang) });
    const ray = { origin: { x: 100, y: 0 }, dir: u, wavelength: 550, brightness: 1, bs: pol === 's' ? 1 : 0, bp: pol === 'p' ? 1 : 0, depth: 0 };
    const hit = face.intersect(ray.origin, ray.dir);
    return face.interact(ray, hit, scene).find(k => k.dir.x * u.x + k.dir.y * u.y < 0);
  };
  const reflS = send(45 * Math.PI / 180, 's');
  check('偏振: s 偏振光反射后只有 s 分量', reflS && approx(reflS.bp, 0, 1e-12) && reflS.bs > 0.05,
    reflS ? ('bs=' + reflS.bs.toFixed(4) + ' bp=' + reflS.bp.toFixed(4)) : '无反射支');

  const brewster = Math.atan(n);               // 56.31°，θ1+θ2=90°
  const reflP = send(brewster, 'p');
  // p 分量反射严格为 0 时反射支会被亮度阈值丢弃，此时"无反射支"才是正确结果
  check('偏振: 布儒斯特角处 p 分量反射为 0', !reflP || reflP.brightness < 1e-9,
    reflP ? ('p 反射=' + reflP.brightness.toExponential(2)) : '无反射支（Rp=0，符合预期）');
}

// ---- 16. 偏振：探测器读数 F⊥/F∥ 与实际功率一致 ----
{
  const src = O.TYPES.singleRay.create({
    p1: { x: -200, y: 0 }, p2: { x: -100, y: 0 }, brightness: 1, polarization: 's',
  });
  const det = O.TYPES.detector.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } });
  const scene = { objects: [src, det], settings: { simulateColors: false, rayDensity: 0.5 } };
  const res = O.trace(scene);
  const h = (res.hits || []).filter(x => x.obj === det);
  check('偏振: 探测器记录到命中', h.length === 1, 'hits=' + h.length);
  check('偏振: 探测器 F⊥ = 1（s 偏振光源）', h.length === 1 && approx(h[0].s, 1, 1e-9),
    h.length ? ('s=' + h[0].s.toFixed(4)) : '');
  check('偏振: 探测器 F∥ = 0（s 偏振光源）', h.length === 1 && approx(h[0].p, 0, 1e-12),
    h.length ? ('p=' + h[0].p.toFixed(4)) : '');
  check('偏振: 探测器不阻挡光（光线继续穿过）',
    res.rays.some(r => r.points[r.points.length - 1].x > 100), '末端 x=' +
    (res.rays[0] ? res.rays[0].points[res.rays[0].points.length - 1].x.toFixed(0) : 'n/a'));
}


// ---- 17. 表达式引擎（math.js 子集） ----
{
  const Ev = (src, sc) => { try { return O.compileExpr(src)(sc || {}); } catch (e) { return 'ERR'; } };
  check('表达式: 运算优先级 1+2*3', Ev('1+2*3') === 7);
  check('表达式: 幂右结合 2^3^2 = 512', Ev('2^3^2') === 512);
  check('表达式: 一元负号 -2^2 = -4', Ev('-2^2') === -4);
  check('表达式: 隐式乘法 2pi', approx(Ev('2pi'), Math.PI * 2, 1e-12));
  check('表达式: 隐式乘法 3(x+1)', Ev('3(x+1)', { x: 2 }) === 9);
  check('表达式: 函数 sqrt+abs', Ev('sqrt(16)+abs(-3)') === 7);
  check('表达式: 常量与变量', Ev('R*cos(0)', { R: 50 }) === 50);
  check('表达式: deg() 角度转弧度', approx(Ev('sin(deg(30))'), 0.5, 1e-12));
  check('表达式: 未知变量报错', Ev('foo') === 'ERR');
  check('表达式: 未知函数报错', Ev('bar(1)') === 'ERR');
  check('表达式: 语法不完整报错', Ev('1+') === 'ERR');
  check('表达式: 非有限结果报错', Ev('1/0') === 'ERR');
}

// ---- 18. 公式属性求解：写回数值、出错保留旧值 ----
{
  const lens = O.TYPES.idealLens.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 123 });
  lens._expr = { focalLength: 'F*2', 'p1.y': '-H' };
  O.resolveExpressions([lens], { F: 60, H: 30 });
  check('公式: 写回数值属性', lens.focalLength === 120 && lens.p1.y === -30,
    'f=' + lens.focalLength + ' p1.y=' + lens.p1.y);
  check('公式: 求解成功不残留 error', !lens.error, lens.error);

  lens._expr = { focalLength: 'nope+1' };
  O.resolveExpressions([lens], {});
  check('公式: 出错记录到 error', !!lens.error && /未知变量/.test(lens.error), lens.error);
  check('公式: 出错时保留上一次的值', lens.focalLength === 120, 'f=' + lens.focalLength);

  // 公式被删掉后，残留的错误标记应当自动清掉
  delete lens._expr;
  O.resolveExpressions([lens], {});
  check('公式: 移除公式后自动清除 error', !lens.error, lens.error);
}

// ---- 19. trace 前自动求解公式属性 ----
{
  const lens = O.TYPES.idealLens.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 0 });
  lens._expr = { focalLength: 'F' };
  // 光束沿 perp(p1→p2) 发射：端点顺序决定朝右
  const src = O.TYPES.beam.create({ p1: { x: -200, y: 60 }, p2: { x: -200, y: -60 }, brightness: 1 });
  const scene = { objects: [src, lens], settings: { rayDensity: 0.05, simulateColors: false }, scope: { F: 100 } };
  O.trace(scene);
  check('公式: trace 会自动求解（焦距 = 100）', lens.focalLength === 100, 'f=' + lens.focalLength);
  // 会聚点应落在 (100, 0)
  const res = O.trace(scene);
  let maxY = 0, n = 0;
  for (const r of res.rays) {
    for (let i = 0; i < r.points.length - 1; i++) {
      const a = r.points[i], b = r.points[i + 1];
      if ((a.x - 100) * (b.x - 100) <= 0 && a.x !== b.x) {
        const t = (100 - a.x) / (b.x - a.x);
        maxY = Math.max(maxY, Math.abs(a.y + t * (b.y - a.y)));
        n++;
      }
    }
  }
  check('公式: 按公式焦距正确会聚', n > 0 && maxY < 1e-6, 'n=' + n + ' maxY=' + maxY.toFixed(6));
}


// ---- 20. 自由第三点：圆弧镜 p3 偏离弦法向仍能正确成圆/命中/反射 ----
{
  // 两端点在竖直线上，第三点随意放在右上方 → 圆弧斜置
  const arc = O.TYPES.arcMirror.create({
    p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, p3: { x: 30, y: 40 },
  });
  const fr = O.arcFrame(arc);
  check('自由第三点: 三点等距（同一圆）',
    Math.abs(dist(fr.C, fr.A) - fr.R) < 1e-6 && Math.abs(dist(fr.C, fr.B) - fr.R) < 1e-6
    && Math.abs(dist(fr.C, arc.p3) - fr.R) < 1e-6, 'R=' + fr.R.toFixed(4));
  check('自由第三点: 弧顶就是 p3', dist(fr.P, arc.p3) < 1e-9);

  // 从正上方打下来，命中点必须落在画出的弧上
  const hit = arc.intersect({ x: 30, y: -400 }, { x: 0, y: 1 });
  check('自由第三点: 命中点落在圆弧上',
    !!hit && Math.abs(dist(hit.point, fr.C) - fr.R) < 1e-6,
    hit ? 'dR=' + (dist(hit.point, fr.C) - fr.R).toExponential(2) : 'null');

  // 反射必须满足反射定律：出射方向 = 入射方向关于法线镜像，且入射角＝反射角
  const uIn = { x: 0, y: 1 };
  const kids = arc.interact(
    { origin: { x: 30, y: -400 }, dir: uIn, wavelength: 550, brightness: 1, bs: 0.5, bp: 0.5, depth: 0 },
    hit, { settings: {} });
  const uOut = kids.length ? kids[0].dir : null;
  const nn = hit.normal;                    // 镜面法线
  const mirror = O.vec.sub(uIn, O.vec.mul(nn, 2 * O.vec.dot(uIn, nn)));
  check('自由第三点: 反射满足镜像定律',
    !!uOut && Math.abs(uOut.x - mirror.x) < 1e-6 && Math.abs(uOut.y - mirror.y) < 1e-6,
    uOut ? 'out=' + JSON.stringify(uOut) + ' 期望 ' + JSON.stringify(mirror) : 'none');
  // 出射一小步后必须仍在圆外（不穿过镜面）
  {
    const probe = hit.point;
    const after = O.vec.add(probe, O.vec.mul(uOut || { x: 0, y: 0 }, 0.5));
    check('自由第三点: 反射光不穿过镜面',
      !!uOut && O.vec.dist(after, fr.C) >= fr.R - 1e-9,
      uOut ? 'dR=' + (O.vec.dist(after, fr.C) - fr.R).toExponential(2) : 'none');
  }
}

// ---- 21. 抛物面镜：p3=顶点，焦距由它到弦的垂距决定，且能严格会聚 ----
{
  const pm = O.TYPES.parabolicMirror.create({
    p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, p3: { x: 50, y: 0 },
  });
  const fr = O.parabolaFrame(pm);
  check('抛物面: 顶点即 p3', dist(fr.V, pm.p3) < 1e-9);
  // 拱高的符号由端点顺序定（nC = perp(p1→p2)）：这里 nC 指向 -x，p3 在 +x，故 h = -50
  check('抛物面: 拱高等于顶点到弦的垂距', Math.abs(Math.abs(fr.h) - 50) < 1e-9, 'h=' + fr.h);
  check('抛物面: f = L²/(16h)', Math.abs(fr.f - 200 * 200 / (16 * 50)) < 1e-9, 'f=' + fr.f);

  const F = O.vec.add(fr.V, O.vec.mul(fr.axis, fr.f));
  let dev = 0, n = 0;
  for (const yy of [-40, -20, 0, 20, 40]) {
    const h = pm.intersect({ x: -600, y: yy }, O.vec.sub(pm.p3, { x: -600, y: yy }));
    if (!h) { dev = 1e9; break; }
    const d = O.vec.norm(O.vec.sub(pm.p3, h.point));
    const k = pm.interact({ origin: { x: -600, y: yy }, dir: d, wavelength: 550, brightness: 1, bs: .5, bp: .5, depth: 0 }, h, { settings: {} });
    if (!k.length) { dev = 1e9; break; }
    const w = O.vec.sub(F, h.point);
    dev = Math.max(dev, Math.abs(w.x * k[0].dir.y - w.y * k[0].dir.x));
    n++;
  }
  check('抛物面: 平行光严格会聚到焦点', n === 5 && dev < 1e-6, 'n=' + n + ' dev=' + dev.toExponential(2));
}

// ---- 22. bulge 是派生量：p3 存在时以 p3 为准 ----
{
  const arc = O.TYPES.arcMirror.create({
    p1: { x: -100, y: 0 }, p2: { x: 100, y: 0 }, p3: { x: 0, y: 40 },
  });
  arc.bulge = 999;                       // 人为写入错误的派生值
  check('派生量: 几何只认 p3', Math.abs(O.arcFrame(arc).h - 40) < 1e-9, 'h=' + O.arcFrame(arc).h);
  O.syncDerivedGeometry([arc]);
  check('派生量: syncDerivedGeometry 回写 bulge', Math.abs(arc.bulge - 40) < 1e-9, 'bulge=' + arc.bulge);
}

// ---- 23. 球面透镜：真实球面折射（近轴焦点 = 厚透镜公式，边缘有球差） ----
{
  const lens = O.TYPES.sphericalLens.create({});       // p1=(-30,0) p2=(30,0) H=40 r1=100 r2=-100 n=1.5
  O.syncDerivedGeometry([lens]);
  check('球面透镜: 轮廓 6 点、两条弧面', !!lens.verts && lens.verts.length === 6
    && lens.verts.filter(v => v.arc).length === 2);
  const segs = O.getPathSegments(lens);
  check('球面透镜: 两段直线 + 两段圆弧', segs.filter(s => s.kind === 'line').length === 2
    && segs.filter(s => s.kind === 'arc').length === 2, 'segs=' + segs.length);
  // 段必须首尾相接地绕一圈（填充与描边都依赖这个顺序）
  {
    let ok = true;
    for (let i = 0; i < segs.length; i++) {
      const nx = segs[(i + 1) % segs.length];
      if (dist(segs[i].b, nx.a) > 1e-9) ok = false;
    }
    check('球面透镜: 段首尾相接成闭合轮廓', ok);
  }

  // 竖直面（y=0）上的入射点必须是前后顶点：中心厚度 60
  check('球面透镜: 中心厚度 = |p2-p1|', Math.abs(Math.abs(lens.verts[5].x - lens.verts[2].x) - 60) < 1e-9);

  // 近轴焦距：厚透镜 BFL = f(1-(d/n)φ1)
  function traceFocus(y) {
    const src = O.TYPES.singleRay.create({ p1: { x: -400, y }, p2: { x: -300, y } });
    const sc = { objects: [src, lens], settings: { cutoff: 1e-3, maxDepth: 20, maxRays: 5000 } };
    const r = O.trace(sc).rays.filter(r => r.brightness > 0.5)[0];
    const a = r.points[r.points.length - 2], b = r.points[r.points.length - 1];
    return a.x + (-a.y) / ((b.y - a.y) / (b.x - a.x));
  }
  const d = 60, n = 1.5, R1 = 100, R2 = -100;
  const phi1 = (n - 1) / R1, phi2 = (1 - n) / R2;
  const phi = phi1 + phi2 - (d / n) * phi1 * phi2;
  const bfl = (1 / phi) * (1 - (d / n) * phi1);
  const expect = 30 + bfl;
  check('球面透镜: 近轴焦点 = 厚透镜公式', Math.abs(traceFocus(0.5) - expect) < 0.5,
    '实测 ' + traceFocus(0.5).toFixed(3) + ' 期望 ' + expect.toFixed(3));

  // 出射光必须向轴收拢（不能发散）：这是 pointInPath 判错折射比时的关键症状
  {
    const src = O.TYPES.singleRay.create({ p1: { x: -400, y: 20 }, p2: { x: -300, y: 20 } });
    const sc = { objects: [src, lens], settings: { cutoff: 1e-3, maxDepth: 20, maxRays: 5000 } };
    const r = O.trace(sc).rays.filter(r => r.brightness > 0.5)[0];
    const a = r.points[r.points.length - 2], b = r.points[r.points.length - 1];
    check('球面透镜: 出射光向轴收拢', b.y < a.y && a.x > 20, 'dy=' + (b.y - a.y).toFixed(4));
  }
  // 球差：边缘光线焦点比近轴更近（正球差）
  check('球面透镜: 边缘光线焦点更近（球差方向正确）', traceFocus(35) < traceFocus(1) - 5,
    '近轴 ' + traceFocus(1).toFixed(2) + ' 边缘 ' + traceFocus(35).toFixed(2));

  // 内外判定必须用精确圆弧：贴着出射面内侧的点要判为「玻璃内」
  // （从玻璃内部起射，命中点才是出射面；从外部起射命中的是入射面）
  {
    const hit = lens.intersect({ x: 0, y: 20 }, { x: 1, y: 0 });
    const inner = O.vec.sub(hit.point, { x: 1e-4, y: 0 });
    check('球面透镜: 出射面内侧判为玻璃内', O.pointInPath(inner, lens.verts, lens) === true);
    check('球面透镜: 出射面外侧判为玻璃外',
      O.pointInPath(O.vec.add(hit.point, { x: 1e-3, y: 0 }), lens.verts, lens) === false);
  }

  // 由焦距反推面形
  {
    const l2 = O.TYPES.sphericalLens.create({ defBy: 'F', focalLength: 120 });
    O.syncDerivedGeometry([l2]);
    const rr = O.lensRadiiFromFocal(120, 1.5);
    check('球面透镜: 焦距反推 R = 2(n-1)f', l2.r1 === rr.r1 && l2.r2 === rr.r2
      && Math.abs(l2.r1 - 120) < 1e-9, 'r1=' + l2.r1);
  }
  // 平面-凸面：r=Infinity 时退化为平面，不报错
  {
    const l3 = O.TYPES.sphericalLens.create({ r1: Infinity, r2: -100 });
    O.syncDerivedGeometry([l3]);
    check('球面透镜: 平面 + 球面可正常生成', !!l3.verts && Math.abs(l3.verts[5].x - l3.p1.x) < 1e-9);
  }
}


// ---- 24. 视图模式：像点 / 延长线 / 观察者 ----
{
  const SET = { rayDensity: 0.2, cutoff: 1e-3, maxDepth: 20, maxRays: 5000, defaultWavelength: 550, simulateColors: false };
  const mk = (objs) => O.trace({ objects: objs, settings: SET });

  // 实像：u=200, f=100 → v=200
  {
    const res = mk([
      O.TYPES.pointSource.create({ x: -200, y: 0, spread: 20, rot: 90 }),
      O.TYPES.idealLens.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 }),
    ]);
    const pts = O.computeImagePoints(res, { pixelTol: 5 });
    const real = pts.filter(p => p.type === 'realImage');
    check('像点: 实像落在 v=200 处',
      real.length > 50 && real.every(p => Math.abs(p.x - 200) < 0.5 && Math.abs(p.y) < 0.5),
      'n=' + real.length + ' 首个=' + (pts[0] ? pts[0].x.toFixed(2) + ',' + pts[0].y.toFixed(2) : 'none'));
    check('像点: 没有误判为虚像', pts.every(p => p.type !== 'virtualImage'));
  }

  // 虚像：发散透镜 f=-100, u=200 → v=-66.67
  {
    const res = mk([
      O.TYPES.pointSource.create({ x: -200, y: 0, spread: 20, rot: 90 }),
      O.TYPES.idealLens.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: -100 }),
    ]);
    const pts = O.computeImagePoints(res, { pixelTol: 5 });
    const expect = 1 / (1 / -100 - 1 / 200);
    check('像点: 发散透镜给出虚像 v=-66.67',
      pts.length > 50 && pts.every(p => Math.abs(p.x - expect) < 0.5 && p.type === 'virtualImage'),
      'n=' + pts.length + ' x=' + (pts[0] ? pts[0].x.toFixed(2) : 'none'));
  }

  // 虚物：像点被遮挡物挡在后方
  {
    const res = mk([
      O.TYPES.pointSource.create({ x: -200, y: 0, spread: 20, rot: 90 }),
      O.TYPES.idealLens.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 }),
      O.TYPES.blocker.create({ p1: { x: 120, y: -150 }, p2: { x: 120, y: 150 } }),
    ]);
    const pts = O.computeImagePoints(res, { pixelTol: 5 });
    check('像点: 焦点被挡 → 判为虚物',
      pts.length > 20 && pts.every(p => p.type === 'virtualObject'),
      'n=' + pts.length + ' 类型=' + [...new Set(pts.map(p => p.type))].join(','));
    // 观察者模式不应显示虚物
    const ob = O.computeObserved(res, { x: 200, y: 0, r: 30 }, { pixelTol: 5 });
    check('观察者: 不显示虚物', ob.images.every(i => i.type !== 'virtualObject'), 'n=' + ob.images.length);
  }

  // 延长线：段拆分 + 逃逸标记
  {
    const res = mk([
      O.TYPES.pointSource.create({ x: -200, y: 0, spread: 20, rot: 90 }),
      O.TYPES.idealLens.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 }),
    ]);
    const r0 = res.rays[0];
    const segs = O.raySegments(r0);
    check('延长线: 经过透镜的光线拆成 2 段', segs.length === 2, 'n=' + segs.length);
    check('延长线: 段带单位方向', Math.abs(Math.hypot(segs[0].dir.x, segs[0].dir.y) - 1) < 1e-9);
    check('延长线: 逃逸光线被标记', res.rays.every(r => r.escaped === true || r.escaped === false));
    check('延长线: 逃逸段末点在第一段之外',
      segs[1].len > 1000, 'len=' + segs[1].len.toFixed(1));
  }

  // 抛物面镜（凹面）平行光 → 焦点处实像
  {
    const pm = O.TYPES.parabolicMirror.create({ p1: { x: -40, y: -100 }, p2: { x: -40, y: 100 }, p3: { x: 20, y: 0 } });
    const fr = O.parabolaFrame(pm);
    const F = O.vec.add(fr.V, O.vec.mul(fr.axis, fr.f));
    // 光束方向固定为 perp(p1→p2) 的一侧，端点顺序决定朝 +x
    const beam = O.TYPES.beam.create({ p1: { x: -300, y: 80 }, p2: { x: -300, y: -80 }, brightness: 1 });
    const res = mk([beam, pm]);
    const pts = O.computeImagePoints(res, { pixelTol: 5 });
    check('像点: 凹抛物面镜把平行光聚成焦点处实像',
      pts.length > 20 && pts.every(p => p.type === 'realImage' && dist({ x: p.x, y: p.y }, F) < 0.05),
      'n=' + pts.length + ' 首点=' + (pts[0] ? pts[0].x.toFixed(2) + ',' + pts[0].y.toFixed(2) : 'none') + ' F=' + F.x.toFixed(2));
  }

  // 观察者：瞳孔近侧交点 + 只统计真正穿过瞳孔的光线
  {
    const res = mk([
      O.TYPES.pointSource.create({ x: -200, y: 0, spread: 60, rot: 90 }),
      O.TYPES.idealLens.create({ p1: { x: 0, y: -120 }, p2: { x: 0, y: 120 }, focalLength: 100 }),
    ]);
    const ob = O.computeObserved(res, { x: 300, y: 0, r: 30 }, { pixelTol: 5 });
    check('观察者: 有光线进入瞳孔', ob.seen.length > 0, 'n=' + ob.seen.length);
    const finite = ob.seen.filter(x => !x.infinite);
    check('观察者: 视线终点指向像点',
      finite.length > 0 && finite.every(x => Math.abs(x.to.x - 200) < 1) ,
      'n=' + finite.length + ' to=' + (finite[0] ? finite[0].to.x.toFixed(2) : 'none'));
    check('观察者: 视线起点落在瞳孔圆周上',
      ob.seen.every(x => Math.abs(Math.hypot(x.from.x - 300, x.from.y - 0) - 30) < 1e-6),
      ob.seen.length ? 'r=' + Math.hypot(ob.seen[0].from.x - 300, ob.seen[0].from.y).toFixed(4) : 'none');
    // 观察者放到左边（光不经过）→ 没有视线
    const ob2 = O.computeObserved(res, { x: -600, y: 400, r: 20 }, { pixelTol: 5 });
    check('观察者: 不在光路上时看不到光', ob2.seen.length === 0, 'n=' + ob2.seen.length);
  }
}


// ---- 25. 亮度预算：加一块玻璃不能把光整束滤掉 ----
{
  const S = { rayDensity: 0.1, cutoff: 1e-6, maxDepth: 40, maxRays: 20000, defaultWavelength: 550, simulateColors: false };
  const objs = [
    O.TYPES.pointSource.create({ x: -200, y: 0, spread: 40, rot: 90, brightness: 1 }),
    O.TYPES.glassBlock.create({ verts: [{ x: -20, y: -90 }, { x: 20, y: -90 }, { x: 20, y: 90 }, { x: -20, y: 90 }], refIndex: 1.5 }),
  ];
  const res = O.trace({ objects: objs, settings: S });
  const passed = res.rays.filter(r => r.points[r.points.length - 1].x > 60);
  check('亮度: 光线能穿过玻璃继续走', passed.length >= 40, 'n=' + passed.length);
  check('亮度: 单条亮度高于默认截断值',
    res.rays.length > 0 && res.rays[0].brightness > S.cutoff,
    res.rays.length ? res.rays[0].brightness.toExponential(2) : 'none');
  check('亮度: 玻璃表面有部分反射光（4% 量级）',
    res.rays.some(r => r.brightness > 1e-4 && r.brightness < 5e-3),
    'min=' + Math.min(...res.rays.map(r => r.brightness)).toExponential(2));
}


// ---- 26. 正确亮度：线性光颜色 + 色调映射 ----
{
  const near = (a, b, tol) => Math.abs(a - b) <= (tol || 1e-6);

  // rayLinearColor：强度的线性叠加、色相不变
  {
    const w = O.rayLinearColor([1, 1, 1], 0.5);
    check('线性光: 白色强度 0.5 → 三分量都是 0.5', near(w[0], 0.5, 1e-9) && near(w[1], 0.5, 1e-9));
    const d = O.rayLinearColor([1, 1, 1], 1);
    check('线性光: 白色强度 1 → 三分量都是 1', near(d[0], 1, 1e-9) && near(d[2], 1, 1e-9));
    const half = O.rayLinearColor([1, 1, 1], 0.25);
    const sum = half[0];
    check('线性光: 亮度线性叠加（0.25 正好是 1 的四分之一）', near(sum, 0.25, 1e-9), String(sum));
    const orange = O.rayLinearColor([1, 0.5, 0], 1);
    check('线性光: 最大分量归一，红 > 绿 > 蓝', orange[0] > orange[1] && orange[1] > orange[2],
      orange.map(v => v.toFixed(3)).join(','));
    check('线性光: 亮度为 0 时返回 null', O.rayLinearColor([1, 1, 1], 0) === null);
  }

  // gamma 查表要和真 pow 一致
  {
    let worst = 0;
    for (const v of [0.001, 0.01, 0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3.9]) {
      worst = Math.max(worst, Math.abs(O.gammaFast(v) - Math.pow(v, 1 / 2.2)));
    }
    check('gamma 查表: 与 pow 的误差 < 2e-3', worst < 2e-3, 'maxErr=' + worst.toExponential(2));
    check('gamma 查表: 0 与负值返回 0', O.gammaFast(0) === 0 && O.gammaFast(-1) === 0);
  }

  // linear：超出 1 时整体归一化，保色相
  {
    const c = O.toneMapColor('linear', 2, 1, 0.5);
    check('色调映射 linear: 最大分量为 1（已归一化）', near(c[0], 1, 1e-6), c[0].toFixed(3));
    check('色调映射 linear: 色相比例保持 1:0.5:0.25',
      near(c[1] / c[0], Math.pow(0.5, 1 / 2.2), 1e-4), (c[1] / c[0]).toFixed(4));
    const dim = O.toneMapColor('linear', 0.2, 0.1, 0.05);
    check('色调映射 linear: 暗部按 gamma 提亮（0.2 → 0.48）', near(dim[0], Math.pow(0.2, 1 / 2.2), 1e-3),
      dim[0].toFixed(3));
  }

  // linearRGB：逐通道截断 → 会过曝
  {
    const c = O.toneMapColor('linearRGB', 2, 1, 0.5);
    check('色调映射 linearRGB: 超过 1 的分量不归一（会削顶）', c[0] > 1, c[0].toFixed(3));
  }

  // reinhard：亮度越高被压得越多，但单调递增
  {
    const a = O.toneMapColor('reinhard', 1, 0, 0)[0];
    const b = O.toneMapColor('reinhard', 10, 0, 0)[0];
    const c = O.toneMapColor('reinhard', 100, 0, 0)[0];
    check('色调映射 reinhard: 单调递增且有压缩', a < b && b < c && c < 100, [a, b, c].map(v => v.toFixed(2)).join('<'));
    // 中性灰：linear 把 10 归一化到 1，reinhard 压到 10/11 → 更暗
    const rg = O.toneMapColor('reinhard', 10, 10, 10)[0];
    const lg = O.toneMapColor('linear', 10, 10, 10)[0];
    check('色调映射 reinhard: 高光比 linear 更暗（没说谎）', rg < lg, rg.toFixed(3) + ' vs ' + lg.toFixed(3));
  }

  // colorizedIntensity：对数彩虹，亮度越高越"热"
  {
    const cold = O.toneMapColor('colorizedIntensity', 0.002, 0, 0);
    const warm = O.toneMapColor('colorizedIntensity', 1, 0, 0);
    const hot = O.toneMapColor('colorizedIntensity', 200, 0, 0);
    check('色调映射 伪彩: 低亮度偏蓝（b > r）', cold[2] > cold[0], cold.slice(0, 3).map(v => v.toFixed(2)).join(','));
    check('色调映射 伪彩: 中等亮度偏黄（r、g 都高）', warm[0] > 0.9 && warm[1] > 0.9);
    check('色调映射 伪彩: 高亮度偏红（r=1,g=0）', hot[0] > 0.99 && hot[1] < 0.01);
  }

  // 全黑像素
  {
    const c = O.toneMapColor('linear', 0, 0, 0);
    check('色调映射: 全黑像素 alpha=0', c[3] === 0);
  }

  // 免分配的 toneMapInto 必须与 toneMapColor 完全一致
  {
    const out = new Float32Array(4);
    let worst = 0;
    for (const mode of ['linear', 'linearRGB', 'reinhard', 'colorizedIntensity']) {
      for (const v of [[0.01, 0.005, 0], [0.2, 0.1, 0.05], [1.5, 0.8, 0.3], [4, 2, 1]]) {
        O.toneMapInto(out, mode, v[0], v[1], v[2]);
        const ref = O.toneMapColor(mode, v[0], v[1], v[2]);
        for (let i = 0; i < 4; i++) worst = Math.max(worst, Math.abs(out[i] - ref[i]));
      }
    }
    check('色调映射: toneMapInto 与 toneMapColor 结果一致（误差 < 2e-3）', worst < 2e-3,
      'maxErr=' + worst.toExponential(2));
  }
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
