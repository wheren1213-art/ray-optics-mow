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

/* ==================== 27. 3D 扩展层 ==================== */
{
  const n3 = (v) => ({ x: v.x, y: v.y, z: v.z || 0 });
  const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
  const nrm = (v) => { const l = Math.hypot(v.x, v.y, v.z || 0) || 1; return { x: v.x / l, y: v.y / l, z: (v.z || 0) / l }; };
  const ab = (v) => Math.abs(v);

  // ---- 27.1 元件局部坐标系的构造 ----
  {
    const m = O.TYPES.mirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } });
    const f = O.frame3(m);
    check('frame3: 无倾斜时 e1=(1,0,0)', ab(f.e1.x - 1) < 1e-12 && ab(f.e1.y) < 1e-12 && ab(f.e1.z || 0) < 1e-12,
      JSON.stringify(f.e1));
    check('frame3: 无倾斜时 e2=(0,1,0)', ab(f.e2.x) < 1e-12 && ab(f.e2.y - 1) < 1e-12 && ab(f.e2.z || 0) < 1e-12,
      JSON.stringify(f.e2));
    check('frame3: 无倾斜时 e3=(0,0,1)', ab(f.e3.x) < 1e-12 && ab(f.e3.y) < 1e-12 && ab(f.e3.z - 1) < 1e-12,
      JSON.stringify(f.e3));

    const dp = (a, b) => a.x * b.x + a.y * b.y + (a.z || 0) * (b.z || 0);
    const m2 = O.TYPES.mirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } });
    m2.tiltX = 33; m2.tiltY = -71;
    const g = O.frame3(m2);
    const orth = Math.max(ab(dp(g.e1, g.e2)), ab(dp(g.e1, g.e3)), ab(dp(g.e2, g.e3)));
    const unit = Math.max(ab(Math.hypot(g.e1.x, g.e1.y, g.e1.z) - 1), ab(Math.hypot(g.e2.x, g.e2.y, g.e2.z) - 1));
    check('frame3: 任意倾斜下三轴正交归一', orth < 1e-12 && unit < 1e-12,
      'orth=' + orth.toExponential(2) + ' unit=' + unit.toExponential(2));

    const m3 = O.TYPES.mirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } });
    m3.tiltX = 90;
    const h = O.frame3(m3);
    // 绕 x 轴转 90°：元件平面内的 y 轴被抬到 z 轴上，法向随之转到 -y
    check('frame3: tiltX=90 把 e2 抬到 +z', ab(h.e2.z - 1) < 1e-9 && ab(h.e2.y) < 1e-9, JSON.stringify(h.e2));
    check('frame3: tiltX=90 后法向 e3 指向 -y', ab(h.e3.y + 1) < 1e-9, JSON.stringify(h.e3));
  }

  // ---- 27.2 2D 点/方向 → 3D ----
  {
    const m = O.TYPES.mirror.create({ p1: { x: -80, y: 0 }, p2: { x: 80, y: 0 } });
    const flat = O.P3(m, { x: 25, y: -40 });
    check('P3: 无倾斜时 z 恒为 0 且 xy 不变',
      flat.z === 0 && approx(flat.x, 25, 1e-12) && approx(flat.y, -40, 1e-12), JSON.stringify(flat));

    m.z = 120;
    const lifted = O.P3(m, { x: 25, y: -40 });
    check('P3: 纵深 z 整体平移元件（z=120）', approx(lifted.z, 120, 1e-12), 'z=' + lifted.z);
    check('P3: 纵深不改变平面内位置', approx(lifted.x, 25, 1e-12) && approx(lifted.y, -40, 1e-12), JSON.stringify(lifted));

    const m2 = O.TYPES.mirror.create({ p1: { x: -80, y: 0 }, p2: { x: 80, y: 0 } });
    m2.tiltX = 40; m2.tiltY = 25; m2.z = -30;
    const A3 = O.P3(m2, m2.p1), B3 = O.P3(m2, m2.p2);
    check('P3: 倾斜是刚体旋转（端点间距不变）', approx(d3(A3, B3), 160, 1e-9), 'len=' + d3(A3, B3).toFixed(9));
  }

  // ---- 27.3 z=0 无倾斜时，3D 求交必须逐点等于 2D 求交（这是"逻辑只有一份"的硬证据）----
  {
    const cases = [
      ['idealLens', O.TYPES.idealLens.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 120 }), { x: -200, y: 30 }],
      ['mirror', O.TYPES.mirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } }), { x: -200, y: 30 }],
      ['parabolicMirror', O.TYPES.parabolicMirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, bulge: 50 }), { x: -200, y: 30 }],
      ['arcMirror', O.TYPES.arcMirror.create({ p1: { x: 200, y: -100 }, p2: { x: 200, y: 100 }, bulge: 40 }), { x: -200, y: 10 }],
      ['circleGlass', O.TYPES.circleGlass.create({ center: { x: 0, y: 0 }, radius: 90, refIndex: 1.5 }), { x: -200, y: 20 }],
      ['glassBlock', O.TYPES.glassBlock.create({ verts: [{ x: -60, y: -60 }, { x: 60, y: -60 }, { x: 60, y: 60 }, { x: -60, y: 60 }] }), { x: -200, y: 20 }],
      ['sphericalLens', O.TYPES.sphericalLens.create({ p1: { x: -30, y: 0 }, p2: { x: 30, y: 0 }, height: 40, r1: 100, r2: -100 }), { x: -200, y: 10 }],    ];
    for (const [name, o, origin] of cases) {
      O.syncDerivedGeometry([o]);
      const dir = { x: 1, y: 0 };
      const h2 = o.intersect(origin, dir);
      const h3 = O.intersect3(o, { x: origin.x, y: origin.y, z: 0 }, { x: dir.x, y: dir.y, z: 0 });
      if (!h2 || !h3) { check('3D=2D ' + name + ': 都能命中', false, 'h2=' + !!h2 + ' h3=' + !!h3); continue; }
      const dt = ab(h2.t - h3.t);
      const dxy = Math.hypot(h2.point.x - h3.point.x, h2.point.y - h3.point.y);
      check('3D=2D ' + name + ': 命中参数与交点一致',
        dt < 1e-9 && dxy < 1e-9 && ab(h3.point.z || 0) < 1e-12,
        'dt=' + dt.toExponential(2) + ' dxy=' + dxy.toExponential(2));
    }
  }

  // ---- 27.4 整场景：trace3 在 z=0 时与 trace 逐点一致 ----
  {
    const build = () => ([
      O.TYPES.pointSource.create({ x: -300, y: -40, rot: 90, spread: 30, brightness: 1 }),
      O.TYPES.idealLens.create({ p1: { x: -40, y: -150 }, p2: { x: -40, y: 150 }, focalLength: 180 }),
      O.TYPES.parabolicMirror.create({ p1: { x: 250, y: -120 }, p2: { x: 250, y: 120 }, bulge: 70 }),
    ]);
    // emit3d:false = 光源退回平面扇，此时 3D 与 2D 必须逐点相同（这是"逻辑只有一份"的硬证据）
    const st = { rayDensity: 0.2, simulateColors: false, cutoff: 1e-6, emit3d: false };
    const r2 = O.trace({ objects: build(), settings: st });
    const r3 = O.trace3({ objects: build(), settings: st });
    check('trace3: 光线条数与 2D 相同', r2.rays.length === r3.rays.length,
      r2.rays.length + ' vs ' + r3.rays.length);
    let worst = 0, np = 0;
    const N = Math.min(r2.rays.length, r3.rays.length);
    for (let i = 0; i < N; i++) {
      const a = r2.rays[i].points, b = r3.rays[i].points;
      if (a.length !== b.length) { worst = Infinity; break; }
      for (let j = 0; j < a.length; j++) { worst = Math.max(worst, d3(a[j], b[j])); np++; }
    }
    check('trace3: z=0 平面场景与 2D 逐点一致（误差 < 1e-9）', worst < 1e-9,
      'maxDiff=' + worst.toExponential(2) + ' 比对 ' + np + ' 个点');
  }

  // ---- 27.5 旋转抛物面：离面平行光必须会聚到同一个空间焦点 ----
  {
    const pm = O.TYPES.parabolicMirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, bulge: 50 });
    const fr = O.parabolaFrame(pm);
    const F = { x: fr.V.x + fr.axis.x * fr.f, y: fr.V.y + fr.axis.y * fr.f, z: 0 };
    let miss = 0;
    // 口径半径 100：|(y,z)| 必须留在口径内，否则光线本来就打不到镜面上
    for (const z of [0, 20, 45, 70]) {
      for (const off of [-50, -20, 40]) {
        const org = { x: 200, y: off, z };
        const dir = { x: -1, y: 0, z: 0 };
        const h = O.intersect3(pm, org, dir);
        if (!h) { miss = Infinity; continue; }
        const child = O.mirrorInteract({ dir, origin: org }, h, pm)[0];
        const v = { x: F.x - child.origin.x, y: F.y - child.origin.y, z: F.z - (child.origin.z || 0) };
        const w = child.dir;
        const pr = v.x * w.x + v.y * w.y + v.z * (w.z || 0);
        miss = Math.max(miss, Math.hypot(v.x - w.x * pr, v.y - w.y * pr, v.z - (w.z || 0) * pr));
      }
    }
    check('3D 抛物面: 离面平行光全部精确会聚到同一个焦点', miss < 1e-6, 'maxMiss=' + miss.toExponential(2));
  }

  // ---- 27.6 反射定律：任意倾角、任意离面入射都成立 ----
  {
    const objs = [
      O.TYPES.mirror.create({ p1: { x: 0, y: -120 }, p2: { x: 0, y: 120 } }),
      O.TYPES.parabolicMirror.create({ p1: { x: 0, y: -120 }, p2: { x: 0, y: 120 }, bulge: 45 }),
      O.TYPES.arcMirror.create({ p1: { x: 0, y: -120 }, p2: { x: 0, y: 120 }, bulge: 38 }),
      O.TYPES.idealMirror.create({ p1: { x: 0, y: -120 }, p2: { x: 0, y: 120 }, focalLength: 150 }),
    ];
    let worstAng = 0, worstUnit = 0, hits = 0;
    for (const o of objs) {
      o.tiltX = 27; o.tiltY = -33; o.z = 55;
      for (const z of [-80, 0, 40]) {
        const org = { x: -300, y: 30, z };
        const dir = nrm({ x: 1, y: 0.05, z: 0.12 });
        const h = O.intersect3(o, org, dir);
        if (!h) continue;
        hits++;
        const child = O.mirrorInteract({ dir, origin: org }, h, o)[0];
        const w = nrm(child.dir);
        worstUnit = Math.max(worstUnit, ab(Math.hypot(w.x, w.y, w.z) - 1));
        // 入射角与出射角：均相对法线量取
        const ci = -(dir.x * h.normal.x + dir.y * h.normal.y + (dir.z || 0) * (h.normal.z || 0));
        const co = (w.x * h.normal.x + w.y * h.normal.y + (w.z || 0) * (h.normal.z || 0));
        worstAng = Math.max(worstAng, ab(ci - co));
      }
    }
    check('3D 反射: 覆盖到足够多的命中样本', hits >= 10, 'hits=' + hits);
    check('3D 反射: 反射方向仍为单位向量', worstUnit < 1e-12, 'maxErr=' + worstUnit.toExponential(2));
    check('3D 反射: 入射角等于反射角（含倾斜与离面入射）', worstAng < 1e-9, 'maxErr=' + worstAng.toExponential(2));
  }

  // ---- 27.7 回转面法线：环向垂直 + 与解析法线一致（不靠自证）----
  {
    const dot3 = (a, b) => a.x * b.x + a.y * b.y + (a.z || 0) * (b.z || 0);
    const common = (name, o, org, dir, expectNormal) => {
      const h = O.intersect3(o, org, dir);
      if (!h) { check('3D 法线 ' + name, false, '未命中'); return; }
      const ra = O.revAxis2d(o);
      const A3 = O.P3(o, ra.A);
      const u3 = O.D3(o, ra.dir);
      const n = h.normal;

      // 环向：绕轴转一个小角，法线随之转动同一角度，但必须始终垂直于环向切线
      const v = { x: h.point.x - A3.x, y: h.point.y - A3.y, z: (h.point.z || 0) - (A3.z || 0) };
      const along = dot3(v, u3);
      const rad = { x: v.x - u3.x * along, y: v.y - u3.y * along, z: v.z - (u3.z || 0) * along };
      const theta = O.cross3(u3, rad);
      const tl = Math.hypot(theta.x, theta.y, theta.z) || 1;
      const dTheta = Math.abs(dot3(n, theta)) / tl;

      const exp = expectNormal(h);
      const align = Math.abs(dot3(n, exp));

      check('3D 法线 ' + name + ': 垂直于环向', dTheta < 1e-9, 'cos=' + dTheta.toExponential(2));
      check('3D 法线 ' + name + ': 与解析法线一致（含倾斜与离面命中）', align > 1 - 1e-9,
        'align=' + align.toFixed(12));
      check('3D 法线 ' + name + ': 是单位向量', Math.abs(Math.hypot(n.x, n.y, n.z || 0) - 1) < 1e-12);
    };

    // 旋转抛物面：母线 r² = ±4f·s，故子午法线 ∝ (-1, r/(2f))（沿轴、沿径向）
    const pm = O.TYPES.parabolicMirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, bulge: 50 });
    pm.tiltX = 22; pm.tiltY = -35; pm.z = 40;
    const fr = O.parabolaFrame(pm);
    common('抛物面镜', pm, { x: 200, y: 30, z: 60 }, { x: -1, y: 0, z: 0 }, (h) => {
      const A3 = O.P3(pm, fr.V), u3 = O.D3(pm, fr.axis);
      const v = { x: h.point.x - A3.x, y: h.point.y - A3.y, z: (h.point.z || 0) - (A3.z || 0) };
      const s = dot3(v, u3);
      const rad = { x: v.x - u3.x * s, y: v.y - u3.y * s, z: v.z - (u3.z || 0) * s };
      const r = Math.hypot(rad.x, rad.y, rad.z);
      const rh = { x: rad.x / r, y: rad.y / r, z: rad.z / r };
      // r² = 4f·s → 法线 ∝ (-1, r/(2f))；r² = -4f·s 时整体反号，取绝对值对齐即可
      const k = r / (2 * fr.f);
      const nA = { x: -u3.x + rh.x * k, y: -u3.y + rh.y * k, z: -(u3.z || 0) + rh.z * k };
      const l = Math.hypot(nA.x, nA.y, nA.z);
      return { x: nA.x / l, y: nA.y / l, z: nA.z / l };
    });

    // 球面：法线就是「球心 → 命中点」
    const am = O.TYPES.arcMirror.create({ p1: { x: 100, y: -100 }, p2: { x: 100, y: 100 }, bulge: 40 });
    am.tiltX = -18; am.tiltY = 27; am.z = -35;
    const af = O.arcFrame(am);
    common('圆弧镜', am, { x: -200, y: 20, z: 50 }, { x: 1, y: 0, z: 0 }, (h) => {
      const C3 = O.P3(am, af.C);
      const v = { x: h.point.x - C3.x, y: h.point.y - C3.y, z: (h.point.z || 0) - (C3.z || 0) };
      const l = Math.hypot(v.x, v.y, v.z) || 1;
      return { x: v.x / l, y: v.y / l, z: v.z / l };
    });
  }

  // ---- 27.8 回转轴的定义：曲面类用自身对称轴，平面类用过中点的垂线 ----
  {
    const pm = O.TYPES.parabolicMirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, bulge: 50 });
    const fr = O.parabolaFrame(pm);
    const ra = O.revAxis2d(pm);
    check('revAxis2d: 抛物面镜的轴就是抛物线对称轴',
      approx(ra.A.x, fr.V.x, 1e-12) && approx(ra.A.y, fr.V.y, 1e-12) &&
      approx(ra.dir.x, fr.axis.x, 1e-12) && approx(ra.dir.y, fr.axis.y, 1e-12),
      JSON.stringify(ra.dir));

    const m = O.TYPES.mirror.create({ p1: { x: -100, y: 0 }, p2: { x: 100, y: 0 } });
    const rm = O.revAxis2d(m);
    check('revAxis2d: 平面镜的回转轴过中点且垂直于镜面',
      approx(rm.A.x, 0, 1e-12) && approx(rm.A.y, 0, 1e-12) && approx(ab(rm.dir.y), 1, 1e-12),
      JSON.stringify(rm.dir));

    const am = O.TYPES.arcMirror.create({ p1: { x: 100, y: -100 }, p2: { x: 100, y: 100 }, bulge: 40 });
    const af = O.arcFrame(am);
    const rr = O.revAxis2d(am);
    const expect = O.vec.norm(O.vec.sub(af.P, af.C));
    check('revAxis2d: 圆弧镜的轴是「圆心→弧顶」，生成真球面',
      approx(rr.dir.x, expect.x, 1e-9) && approx(rr.dir.y, expect.y, 1e-9), JSON.stringify(rr.dir));
  }

  // ---- 27.9 轴坐标变换是刚体变换（因此可以原样复用 2D 求交）----
  {
    const am = O.TYPES.arcMirror.create({ p1: { x: 100, y: -100 }, p2: { x: 100, y: 100 }, bulge: 40 });
    const ax = O.axisCoords(am);
    const p1 = ax.obj.p1, p2 = ax.obj.p2;
    check('axisCoords: 端点间距保持不变', approx(Math.hypot(p1.x - p2.x, p1.y - p2.y), 200, 1e-9),
      'len=' + Math.hypot(p1.x - p2.x, p1.y - p2.y).toFixed(9));
    check('axisCoords: 两端点到轴的距离相等（对称性保持）', approx(ab(p1.y), ab(p2.y), 1e-9),
      p1.y.toFixed(6) + ' / ' + p2.y.toFixed(6));
  }

  // ---- 27.10 平面类元件的口径：扫掠面宽 = 元件自身尺寸 ----
  /* 平面类元件的 3D 形状 = 2D 轮廓沿面外法向扫掠。为让「画出来的面」等于「参与计算的面」，
     面外偏移超过 sweepHalf（= 元件自身半尺寸）就不算命中；这同时保证 z=0 平面内
     的光线（偏移恒为 0）行为与 2D 完全一致。 */
  {
    const m = O.TYPES.mirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } });
    check('sweepHalf: 取两端点距离的一半', approx(O.sweepHalf(m), 100, 1e-12), 'half=' + O.sweepHalf(m));
    check('sweepHalf: 闭合区域取包围半径', O.sweepHalf(O.TYPES.glassBlock.create({
      verts: [{ x: -60, y: -40 }, { x: 60, y: -40 }, { x: 60, y: 40 }, { x: -60, y: 40 }],
    })) > 60);

    const dirX = { x: 1, y: 0, z: 0 };
    check('口径内命中: z=60 的光线打在镜面上', !!O.intersect3(m, { x: -300, y: 0, z: 60 }, dirX));
    check('口径外不命中: z=150 的光线越过镜面边缘', !O.intersect3(m, { x: -300, y: 0, z: 150 }, dirX));
    check('口径外不命中: y=150 的光线越过镜面顶端', !O.intersect3(m, { x: -300, y: 150, z: 0 }, dirX));
  }

  // ---- 27.10b 绕竖轴转 90°：镜面转向 z 轴 ----
  {
    const v = O.TYPES.mirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } });
    v.tiltY = 90;
    const A = O.P3(v, v.p1), B = O.P3(v, v.p2);
    check('tiltY 旋转后口径长度仍不变（刚体）', approx(d3(A, B), 200, 1e-9));

    const dirX = { x: 1, y: 0, z: 0 };
    check('转 90°: 沿 +x 射向原法向的光变成掠射（不再命中）',
      !O.intersect3(v, { x: -300, y: 0, z: 0 }, dirX));
    // 镜面转向 ±z：改从 z 方向射来就能命中，并被反射回原方向
    const h = O.intersect3(v, { x: 0, y: 0, z: 300 }, { x: 0, y: 0, z: -1 });
    check('转 90°: 改成朝 z 方向入射则命中', !!h, h ? 't=' + h.t.toFixed(2) : '未命中');
    if (h) {
      const child = O.mirrorInteract({ dir: { x: 0, y: 0, z: -1 }, origin: { x: 0, y: 0, z: 300 } }, h, v)[0];
      check('转 90°: 沿 z 入射的光被反射回 +z', (child.dir.z || 0) > 0.99,
        'dir=' + JSON.stringify(child.dir));
    }

    const hz = O.TYPES.mirror.create({ p1: { x: -100, y: 0 }, p2: { x: 100, y: 0 } });
    hz.tiltY = 90;
    const C = O.P3(hz, hz.p1), D = O.P3(hz, hz.p2);
    check('tiltY 对水平镜面是翻转（端点 z 分离）', ab(C.z - D.z) > 150,
      'z=' + C.z.toFixed(2) + ' / ' + D.z.toFixed(2));
  }

  // ---- 27.11 场景里 z 非零时，3D 追踪确实离开平面 ----
  {
    const objects = [
      O.TYPES.pointSource.create({ x: -300, y: 0, rot: 90, spread: 20, brightness: 1 }),
      O.TYPES.mirror.create({ p1: { x: 60, y: -160 }, p2: { x: 60, y: 160 } }),
    ];
    objects[1].tiltX = 45; objects[1].z = -40;
    const res = O.trace3({ objects, settings: { rayDensity: 0.15, simulateColors: false, cutoff: 1e-6 } });
    let maxZ = 0, finite = true;
    for (const r of res.rays) for (const p of r.points) {
      if (!isFinite(p.x) || !isFinite(p.y) || !isFinite(p.z || 0)) finite = false;
      maxZ = Math.max(maxZ, ab(p.z || 0));
    }
    check('3D 追踪: 结果中没有 NaN/Infinity', finite);
    check('3D 追踪: 光线确实离开了 z=0 平面（maxZ > 20）', maxZ > 20, 'maxZ=' + maxZ.toFixed(2));
  }

  // ---- 27.12 命中点必须真的落在曲面上（独立于法线公式的交叉校验）----
  /* 斜交光线不在任何子午面内，是 3D 求交最容易出错的地方：
     早期版本 2D 求交参数没有按射线在轴垂直方向的投影长度换算，
     绕 Y 轴倾斜后命中点整片偏出曲面（抛物面残差 3400），但法线自洽所以看不出来。 */
  {
    const dot3 = (a, b) => a.x * b.x + a.y * b.y + (a.z || 0) * (b.z || 0);
    const cases = [{ tx: 0, ty: 0, z: 0 }, { tx: 0, ty: 35, z: 0 }, { tx: 22, ty: 0, z: 0 }, { tx: 22, ty: -35, z: 40 }];
    let worst = 0;
    for (const c of cases) {
      const pm = O.TYPES.parabolicMirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, bulge: 50 });
      pm.tiltX = c.tx; pm.tiltY = c.ty; pm.z = c.z;
      const fr = O.parabolaFrame(pm);
      const A3 = O.P3(pm, fr.V), u3 = O.D3(pm, fr.axis);
      const h = O.intersect3(pm, { x: 200, y: 30, z: 60 }, { x: -1, y: 0, z: 0 });
      if (!h) { worst = Infinity; continue; }
      const v = { x: h.point.x - A3.x, y: h.point.y - A3.y, z: (h.point.z || 0) - (A3.z || 0) };
      const s = dot3(v, u3);
      const rad = { x: v.x - u3.x * s, y: v.y - u3.y * s, z: v.z - (u3.z || 0) * s };
      const r = Math.hypot(rad.x, rad.y, rad.z);
      worst = Math.max(worst, ab(r * r - 4 * fr.f * s));
    }
    check('3D 抛物面: 命中点满足 r²=4fs（倾斜 + 离面斜入射，残差 < 1e-6）', worst < 1e-6,
      'maxResid=' + worst.toExponential(2));

    const am = O.TYPES.arcMirror.create({ p1: { x: 100, y: -100 }, p2: { x: 100, y: 100 }, bulge: 40 });
    am.tiltX = -18; am.tiltY = 27; am.z = -35;
    const af = O.arcFrame(am), C3 = O.P3(am, af.C);
    const ha = O.intersect3(am, { x: -200, y: 20, z: 50 }, { x: 1, y: 0, z: 0 });
    const rad = Math.hypot(ha.point.x - C3.x, ha.point.y - C3.y, (ha.point.z || 0) - C3.z);
    check('3D 球面: 命中点到球心距离等于半径（残差 < 1e-9）', ab(rad - af.R) < 1e-9,
      'resid=' + ab(rad - af.R).toExponential(2) + ' R=' + af.R.toFixed(3));
  }

  // ---- 27.13 薄壁元件的光焦度必须作用在整个垂轴平面上（不只子午面）----
  /* 理想透镜曾经只处理口径方向 t 的偏折，环向（元件平面法向）原样保留：
     离面的平行光会被压回子午面，聚成一条焦线而不是一个点。
     这里用「同一入射高度、不同 z 的一束平行光」验证它们落到同一个焦点。 */
  {
    const zz = (v) => v || 0;
    const lens = O.TYPES.idealLens.create({ p1: { x: 0, y: -150 }, p2: { x: 0, y: 150 }, focalLength: 200 });
    const px = O.proxy3(lens);
    const pts = [];
    for (const z0 of [-120, -60, 0, 60, 120]) {
      const org = { x: -400, y: 20, z: z0 }, dir = { x: 1, y: 0, z: 0 };
      const h = O.intersect3(lens, org, dir);
      if (!h) { pts.push(null); continue; }
      const k = px.interact(
        { origin: org, dir, wavelength: 550, brightness: 1, bs: 1, bp: 0, depth: 0 }, h, {}
      )[0];
      if (!k) { pts.push(null); continue; }
      const tt = (200 - h.point.x) / (k.dir.x || 1e-9);   // 与 x=200（焦平面）的交点
      pts.push({ y: h.point.y + k.dir.y * tt, z: zz(h.point.z) + zz(k.dir.z) * tt });
    }
    check('理想透镜 3D: 离面平行光全部命中', pts.every(Boolean));
    const ok = pts.every(Boolean);
    const spreadY = ok ? Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y)) : NaN;
    const spreadZ = ok ? Math.max(...pts.map((p) => p.z)) - Math.min(...pts.map((p) => p.z)) : NaN;
    check('理想透镜 3D: 各 z 的平行光会聚到同一焦点（y 展宽 < 1e-6）', ok && spreadY < 1e-6,
      'spreadY=' + spreadY.toExponential(2));
    check('理想透镜 3D: 各 z 的平行光会聚到同一焦点（z 展宽 < 1e-6）', ok && spreadZ < 1e-6,
      'spreadZ=' + spreadZ.toExponential(2));

    // z=0 的入射仍必须与 2D 完全一致（环向光焦度不能污染子午面内的行为）
    const h0 = O.intersect3(lens, { x: -400, y: 20, z: 0 }, { x: 1, y: 0, z: 0 });
    const k0 = px.interact(
      { origin: { x: -400, y: 20, z: 0 }, dir: { x: 1, y: 0, z: 0 }, wavelength: 550, brightness: 1, bs: 1, bp: 0, depth: 0 }, h0, {}
    )[0];
    const h2 = lens.intersect({ x: -400, y: 20 }, { x: 1, y: 0 });
    const k2 = lens.interact(
      { origin: { x: -400, y: 20 }, dir: { x: 1, y: 0 }, wavelength: 550, brightness: 1, bs: 1, bp: 0, depth: 0 }, h2, {}
    )[0];
    check('理想透镜 3D: z=0 入射与 2D 出射方向一致', approx(k0.dir.x, k2.dir.x, 1e-12) && approx(k0.dir.y, k2.dir.y, 1e-12),
      '3D=(' + k0.dir.x.toFixed(9) + ',' + k0.dir.y.toFixed(9) + ') 2D=(' + k2.dir.x.toFixed(9) + ',' + k2.dir.y.toFixed(9) + ')');
    check('理想透镜 3D: z=0 入射不产生面外分量', ab(zz(k0.dir.z)) < 1e-15);
  }

  // ---- 27.14 球面透镜必须绕「光轴」回转，而不是绕垂直光轴的线 ----
  /* p1/p2 是透镜的入射/出射顶点。通用规则（绕垂直 p1→p2 的线）会把两条球面弧
     扫成两个圆环，3D 里根本不像透镜。这里把轴钉死成光轴。 */
  {
    const lens = O.TYPES.sphericalLens.create({
      p1: { x: -20, y: 0 }, p2: { x: 20, y: 0 }, height: 80, r1: 220, r2: -220,
    });
    const ra = O.revAxis2d(lens);
    check('revAxis2d: 球面透镜的回转轴就是光轴（过 p1/p2 中点、指向 p2）',
      approx(ra.A.x, 0, 1e-12) && approx(ra.A.y, 0, 1e-12) &&
      approx(ra.dir.x, 1, 1e-12) && approx(ra.dir.y, 0, 1e-12),
      'A=(' + ra.A.x + ',' + ra.A.y + ') dir=(' + ra.dir.x + ',' + ra.dir.y + ')');

    /* 绕光轴回转的判据：轴向对称。同一入射高度 h 分别放在 y 方向与 z 方向，
       它们的焦点必须**同一点**（挤出成柱面时 z 方向完全没有光焦度，光线根本不收敛）。 */
    O.syncDerivedGeometry([lens]);                 // verts 是派生量，求交前必须先同步
    const px = O.proxy3(lens);
    const focusOf = (y, z) => {
      let ray = {
        origin: { x: -300, y, z }, dir: { x: 1, y: 0, z: 0 },
        wavelength: 550, brightness: 1, bs: 1, bp: 0, depth: 0,
      };
      let nHit = 0;
      for (let i = 0; i < 4; i++) {                // 前表面进 + 后表面出，共两次折射
        const h = O.intersect3(lens, ray.origin, ray.dir);
        if (!h) break;
        const k = px.interact(ray, h, {})[0];
        if (!k) break;
        nHit++;
        ray = Object.assign({}, ray, { origin: k.origin, dir: k.dir });
      }
      const r = Math.hypot(ray.origin.y, ray.origin.z || 0);
      const rt = Math.hypot(ray.dir.y, ray.dir.z || 0);
      return { nHit, rt, x: rt > 1e-12 ? ray.origin.x + ray.dir.x * (r / rt) : Infinity };
    };

    const fy = focusOf(40, 0), fz = focusOf(0, 40);
    check('球面透镜 3D: 离面（z 方向）入射确实被折射', fz.nHit === 2 && fz.rt > 1e-3,
      'nHit=' + fz.nHit + ' rt=' + fz.rt.toExponential(2));
    check('球面透镜 3D: 子午面与环向的焦点重合（真回转体，不是柱面）',
      Math.abs(fy.x - fz.x) < 1e-9,
      'f(y)=' + fy.x.toFixed(9) + ' f(z)=' + fz.x.toFixed(9));

    /* 与厚透镜公式独立对照：R1=+220、R2=-220、t=40、n=1.5 → f≈227 */
    const n = lens.refIndex ?? 1.5, R1 = 220, R2 = -220, t = 40;
    const fTh = 1 / ((n - 1) * (1 / R1 - 1 / R2 + (n - 1) * t / (n * R1 * R2)));
    const fPara = focusOf(10, 0).x;                // 近轴：r=10，近似半径 220 的 4.5%
    check('球面透镜 3D: 近轴焦点与厚透镜公式一致（误差 < 5%）',
      Math.abs(fPara / fTh - 1) < 0.05, 'f=' + fPara.toFixed(3) + ' vs 公式 ' + fTh.toFixed(3));

    // 真球面必有球差：边缘光线比近轴光线先会聚
    check('球面透镜 3D: 边缘光线比近轴光线先会聚（球差方向正确）',
      focusOf(70, 0).x < fPara - 10, 'f(70)=' + focusOf(70, 0).x.toFixed(2) + ' < f(10)=' + fPara.toFixed(2));
  }

  // ---- 27.15 3D 光源：角度光源是锥、点光源 360° 是球，按立体角均匀 ----
  {
    const S = { rayDensity: 0.2, emit3d: true };
    const zz = (p) => p.z || 0;
    const N = Math.round(0.2 * 500);
    const unit = (d) => Math.abs(Math.hypot(d.x, d.y, zz(d)) - 1);

    // 整球
    const ps = O.TYPES.pointSource.create({ x: 0, y: 0, spread: 360, brightness: 1 });
    const rs = O.emit3(ps, S);
    check('3D 光源: 点光源 360° 的条数与 2D 相同', rs.length === N, rs.length + ' vs ' + N);
    check('3D 光源: 方向都是单位向量', rs.every((r) => unit(r.dir) < 1e-12));
    const zs = rs.map((r) => zz(r.dir));
    check('3D 光源: 整球在纵深方向正负都有', Math.min(...zs) < -0.5 && Math.max(...zs) > 0.5,
      'z ∈ [' + Math.min(...zs).toFixed(3) + ', ' + Math.max(...zs).toFixed(3) + ']');
    // 立体角均匀 ⇒ |z|<0.5 的那条带占一半；平均方向趋近 0
    const inBand = zs.filter((v) => ab(v) < 0.5).length;
    check('3D 光源: 整球按立体角均匀（|z|<0.5 占一半）', ab(inBand - N / 2) <= 3,
      inBand + ' / ' + N);
    const mx = rs.reduce((a, r) => a + r.dir.x, 0) / N;
    const my = rs.reduce((a, r) => a + r.dir.y, 0) / N;
    const mz = zs.reduce((a, v) => a + v, 0) / N;
    check('3D 光源: 整球方向平均为 0（不偏堆）', Math.hypot(mx, my, mz) < 0.15,
      'mean=(' + mx.toFixed(3) + ',' + my.toFixed(3) + ',' + mz.toFixed(3) + ')');
    check('3D 光源: 整球总亮度守恒', ab(rs.reduce((a, r) => a + r.brightness, 0) - 1) < 1e-9);

    // 光锥：rot=90° ⇒ 轴 = +x；spread=90 ⇒ 半张角 45°
    const as = O.TYPES.angleSource.create({ x: 0, y: 0, rot: 90, spread: 90, brightness: 1 });
    const rc = O.emit3(as, S);
    let maxAng = 0, off = 0;
    for (const r of rc) {
      const d = r.dir;
      const ang = Math.acos(Math.max(-1, Math.min(1, d.x)));   // 与 +x 的夹角
      maxAng = Math.max(maxAng, ang);
      if (ab(zz(d)) > 0.3) off++;
    }
    check('3D 光源: 角度光源是锥形，张角不超过 spread/2', maxAng <= Math.PI / 4 + 1e-9,
      'max=' + (maxAng * 180 / Math.PI).toFixed(3) + '° ≤ 45°');
    check('3D 光源: 光锥撑满半张角（有贴着锥面的光线）', maxAng > (Math.PI / 4) * 0.9,
      'max=' + (maxAng * 180 / Math.PI).toFixed(2) + '°');
    check('3D 光源: 光锥确实离开 2D 平面', off > rc.length * 0.4, off + ' / ' + rc.length + ' 条 |dz|>0.3');
    check('3D 光源: 光锥总亮度守恒', ab(rc.reduce((a, r) => a + r.brightness, 0) - 1) < 1e-9);

    // 关掉 emit3d：退回与 2D 完全一致的平面扇
    const rf = O.emit3(as, { rayDensity: 0.2, emit3d: false });
    check('3D 光源: emit3d=false 退回平面扇（全部 dz=0）',
      rf.length === rc.length && rf.every((r) => ab(zz(r.dir)) < 1e-15), rf.length + ' 条');

    // 光束：口径从一条线扩成方孔，纵深方向也要铺开
    const bm = O.TYPES.beam.create({ p1: { x: -300, y: -100 }, p2: { x: -300, y: 100 }, brightness: 1 });
    const rb = O.emit3(bm, { rayDensity: 0.05, emit3d: true });
    const bz = rb.map((r) => zz(r.origin));
    check('3D 光源: 光束在纵深方向铺开成方柱', Math.max(...bz) - Math.min(...bz) > 150,
      '纵深跨度 ' + (Math.max(...bz) - Math.min(...bz)).toFixed(1));
    check('3D 光源: 光束总亮度守恒', ab(rb.reduce((a, r) => a + r.brightness, 0) - 1) < 1e-9);
  }
}

/* ==================== 28. 正交百叶板（微通道光波导） ==================== */
/* 物理要点：所有管壁都平行于板面法线 →
     · 轴向分量 u·n 守恒：光进得来就一定从背面出去，**不会被原路弹回**；
     · 横向分量每撞一次壁翻一次符号：撞奇数次 → 出射方向是入射方向的镜像；
     · 撞壁次数由「厚度 × tanθ ÷ 间距」加上入射点在单胞里的相位决定。
   这里钉死撞壁次数公式、镜像关系、ρ^k 衰减，以及"一条都不回弹"这条底线
   （旧版把 0 次窗以外的光整片反射回去，那是错的）。 */
{
  const deg = (r) => Math.atan(r) * 180 / Math.PI;
  const sin = (d) => Math.sin(d * Math.PI / 180);
  const cos = (d) => Math.cos(d * Math.PI / 180);
  const mkRay = (a, bright) => ({
    origin: { x: -60 * Math.cos(a), y: -60 * Math.sin(a) },
    dir: { x: Math.cos(a), y: Math.sin(a) },
    wavelength: 550, brightness: bright ?? 1, bs: (bright ?? 1) / 2, bp: (bright ?? 1) / 2, depth: 0,
  });
  const shoot = (lv, aDeg, bright) => {
    const a = aDeg * Math.PI / 180;
    const ray = mkRay(a, bright);
    const hit = lv.intersect(ray.origin, ray.dir);
    if (!hit) return null;
    const [k] = lv.interact(ray, hit);
    return { hit, k, dir: k.dir, ray, b: k.brightness };
  };

  // 对齐基准：方位 0°（一层管壁沿板长、一层沿纵深）。这一组物理断言都在这个基准上做，
  // 方位角的影响单独在 28c 里钉。
  const PL = { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } };
  const def = O.TYPES.louver.create(Object.assign({ azimuth: 0 }, PL));
  const def45 = O.TYPES.louver.create(PL);            // 走 create 的默认值
  check('百叶: 默认 3 / 0.3 → 0 次反射窗半角 ≈ 5.7°',
    approx(deg(O.louverTau(def)), 5.7106, 1e-3), deg(O.louverTau(def)).toFixed(4));
  check('百叶: 方位角默认 45°（方口斜着摆）',
    Math.abs(def45.azimuth - 45) < 1e-12, String(def45.azimuth));
  check('百叶: 方位 45° 时直穿窗沿对角线放宽 √2 倍（±8.05°）',
    approx(deg(O.louverTau(def45)), 8.0495, 1e-3), deg(O.louverTau(def45)).toFixed(4));
  check('百叶: 半角接口与 tau 一致',
    approx(O.louverHalfAngle(def), Math.atan(0.3 / 3), 1e-12));

  // 撞壁次数 = 漂移/间距 向下取整（相位 = 单胞内到下一堵墙的距离）
  check('百叶: 撞壁次数 = floor((漂移−相位)/间距)+1',
    O.louverBounceCount(0.25, 0.3, 0.3) === 0
    && O.louverBounceCount(0.35, 0.3, 0.3) === 1
    && O.louverBounceCount(0.95, 0.3, 0.3) === 3,
    [0.25, 0.35, 0.95].map((d) => O.louverBounceCount(d, 0.3, 0.3)).join('/'));

  // 底线：任何角度都从背面出去，绝不整片反射（旧版的错就在这里）
  let backOk = true, backInfo = '';
  for (const d of [0, 3, 5, 10, 20, 30, 45, 60, 75, 85, 89]) {
    const r = shoot(def, d);
    if (!r || !(r.dir.x > 0)) { backOk = false; backInfo = d + '°'; break; }
  }
  check('百叶: 任何角度都从背面出去（不会被原路弹回）', backOk, backInfo);

  // 横向分量只翻符号、不改大小 → 出射方向必是入射方向的镜像
  let mirrorOk = true, mInfo = '';
  for (const d of [0, 3, 5, 10, 20, 30, 45, 60, 75, 85]) {
    const r = shoot(def, d);
    if (!r || Math.abs(Math.abs(r.dir.y) - sin(d)) > 1e-12) { mirrorOk = false; mInfo = d + '°'; break; }
  }
  check('百叶: 横向分量大小不变（只翻符号 = 出射是入射的镜像）', mirrorOk, mInfo);

  // 具体两档：3° 走 0 次（直穿），20° 走奇数次（镜像成 −20°）
  const r3 = shoot(def, 3), r20 = shoot(def, 20);
  check('百叶: 3° 的 0 次反射 → 方向逐位不变',
    approx(r3.dir.y, sin(3), 1e-12) && approx(r3.dir.x, cos(3), 1e-12),
    r3.dir.y.toFixed(9));
  check('百叶: 20° 走奇数次反射 → 出射 −20°',
    approx(r20.dir.y, -sin(20), 1e-12), r20.dir.y.toFixed(9));

  // 亮度按 ρ^k 衰减：0 次不衰减，越斜越暗
  const r80 = shoot(def, 80);
  check('百叶: 0 次反射亮度不变、多次反射按 ρ 衰减',
    approx(r3.b, 1, 1e-12) && r20.b < r3.b && r80.b < 0.15,
    [r3.b, r20.b, r80.b].map((v) => v.toFixed(3)).join(' → '));

  // 间距越小 → 同角度撞得越多 → 越暗
  const fine = O.TYPES.louver.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, azimuth: 0, thickness: 3, spacing: 0.1 });
  const coarse = O.TYPES.louver.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, azimuth: 0, thickness: 3, spacing: 1.2 });
  const bf = shoot(fine, 30).b, bc = shoot(coarse, 30).b;
  check('百叶: 同角度下间距越小撞得越多、越暗', bf < bc, bf.toFixed(3) + ' < ' + bc.toFixed(3));

  // 斜置的板：镜像关系必须按板自身坐标算
  const tilt = O.TYPES.louver.create({
    azimuth: 0,
    p1: { x: -100 * Math.sin(Math.PI / 6), y: 100 * Math.cos(Math.PI / 6) },
    p2: { x: 100 * Math.sin(Math.PI / 6), y: -100 * Math.cos(Math.PI / 6) },
  });
  const aT = (30 + 8) * Math.PI / 180;
  const rayT = mkRay(aT, 1);
  const hT = tilt.intersect(rayT.origin, rayT.dir);
  const kT = hT ? tilt.interact(rayT, hT)[0] : null;
  const v1T = { x: 0.5, y: -Math.cos(Math.PI / 6) };   // 板长方向（p1→p2 归一化）
  const uT = rayT.dir;
  check('百叶: 斜置 30° 时按板自身坐标镜像（横向分量大小不变、轴向仍向前）',
    !!kT && approx(Math.abs(kT.dir.x * v1T.x + kT.dir.y * v1T.y), Math.abs(uT.x * v1T.x + uT.y * v1T.y), 1e-12)
      && (kT.dir.x > 0) === (uT.x > 0),
    kT ? kT.dir.x.toFixed(3) + ',' + kT.dir.y.toFixed(3) : 'miss');

  /* 整链路：点光源在板前 200，板后应当出现**源的镜像位置 (200,0) 的实像** ——
     凡是翻过符号的出射光线，都精确穿过 (200,0)。这正是 MOW 的成像原理。 */
  const src = O.TYPES.pointSource.create({ x: -200, y: 0, spread: 360, brightness: 1 });
  const rt = O.trace({ objects: [def, src], settings: { rayDensity: 1, cutoff: 1e-9, maxDepth: 6 } });
  let hitN = 0, flipped = 0, imgErr = 0, allBack = true;
  for (const q of rt.rays) {
    const P = q.points;
    if (!P || P.length < 3) continue;
    hitN++;
    const dyIn = P[1].y - P[0].y, dyOut = P[2].y - P[1].y, dxOut = P[2].x - P[1].x;
    if (P[2].x <= P[1].x) allBack = false;             // 必须往背面去
    if (dyIn * dyOut >= 0) continue;                   // 没翻符号的是直穿档
    flipped++;
    // 出射段延长到 x=200，落点必须正好是镜像点 (200,0)
    const yAt200 = P[1].y + dyOut * (200 - P[1].x) / dxOut;
    imgErr = Math.max(imgErr, Math.abs(yAt200));
  }
  check('百叶: 打过板的光线一条都没有被弹回', hitN > 40 && allBack, hitN + ' 条');
  check('百叶: 镜像出射的光线精确汇聚到源的镜像点 (200,0) —— 板后成实像',
    flipped > 10 && imgErr < 1e-6, flipped + ' 条，最大偏差 ' + imgErr.toExponential(2));
}

/* ==================== 28b. 正交百叶板在 3D 里：两层各管一个方向 ==================== */
{
  const lv = O.TYPES.louver.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } });
  O.syncDerivedGeometry([lv]);
  const px = O.proxy3(lv);
  const zz = (v) => (v && v.z) || 0;
  const probe = (ty, tz) => {
    // 方向 (1, ty, tz) 归一化；起点在板的入射侧，保证命中点在口径内
    const L = Math.hypot(1, ty, tz);
    const dir = { x: 1 / L, y: ty / L, z: tz / L };
    const org = { x: -80, y: -ty * 80, z: -tz * 80 };
    const h = O.intersect3(lv, org, dir);
    if (!h) return null;
    const [k] = px.interact({ origin: org, dir, wavelength: 550, brightness: 1, bs: .5, bp: .5, depth: 0 }, h);
    return { dir: k.dir, b: k.brightness, hit: h };
  };
  const T30 = Math.tan(30 * Math.PI / 180), T75 = Math.tan(75 * Math.PI / 180);
  const inP = probe(T30, 0), outP = probe(0, T30);
  check('百叶 3D: 面内 30° 与面外 30° 都穿过（不再被"锥"整片挡住）',
    inP && inP.dir.x > 0 && outP && outP.dir.x > 0);
  check('百叶 3D: 面外 75° 依然穿过，只是撞得更多、更暗',
    probe(T75, 0) && probe(T75, 0).dir.x > 0 && probe(0, T75).b < probe(0, T30).b,
    probe(0, T75) ? probe(0, T75).b.toFixed(3) : 'miss');
  // 两个横向分量各自独立翻符号 → 出射只可能是「入射」或「点对称（两轴都翻）」
  const both = probe(1.5, 1.5);
  const okY = approx(Math.abs(both.dir.y), Math.abs(1.5 / Math.hypot(1, 1.5, 1.5)), 1e-12);
  const okZ = approx(Math.abs(zz(both.dir)), Math.abs(1.5 / Math.hypot(1, 1.5, 1.5)), 1e-12);
  check('百叶 3D: 两个横向分量各自只翻符号（出射=入射 或 点对称）',
    !!both && both.dir.x > 0 && okY && okZ,
    both ? [both.dir.y.toFixed(6), zz(both.dir).toFixed(6)].join(' / ') : 'miss');
}

/* ==================== 28c. 正交百叶的方位角（两族一起绕板面法线转） ==================== */
/* 方位角 ψ 只在 {b1, b2} 这组正交基里换分解，反射也只翻这两个分量，所以：
     · u·n（轴向）严格守恒 → 任何 ψ 都不会有光被原路弹回；
     · |u| 严格守恒（翻的是正交分量）→ 只是把面内/面外重新分配；
     · ψ=0/90° 时 b1/b2 恰好一个沿板长、一个沿纵深，面内光线不会跑到面外；
     · 其它 ψ 两族都斜跨板面，面内光线撞壁后**会带出面外分量** ——
       2D 侧视里看到的只是投影，真实方向要切 3D 才准。 */
{
  const deg = (r) => Math.atan(r) * 180 / Math.PI;
  const shoot = (o, d) => {
    const a = d * Math.PI / 180;
    const ray = {
      origin: { x: -60 * Math.cos(a), y: -60 * Math.sin(a) },
      dir: { x: Math.cos(a), y: Math.sin(a) },
      wavelength: 550, brightness: 1, bs: .5, bp: .5, depth: 0,
    };
    const h = o.intersect(ray.origin, ray.dir);
    if (!h) return null;
    const k = o.interact(ray, h)[0];
    return { dir: k.dir, b: k.brightness, len: Math.hypot(k.dir.x, k.dir.y, k.dir.z || 0) };
  };
  const AZS = [0, 15, 30, 45, 60, 75, 90];
  const ANG = [0, 5, 10, 20, 30, 45, 60, 75, 85];

  let backOk = true, lenOk = true, bad = '';
  for (const az of AZS) {
    const o = O.TYPES.louver.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, azimuth: az });
    for (const d of ANG) {
      const r = shoot(o, d);
      if (!r || !(r.dir.x > 0)) { backOk = false; bad = 'az' + az + ' / ' + d + '°'; break; }
      if (!approx(r.len, 1, 1e-12)) { lenOk = false; bad = 'az' + az + ' / ' + d + '° → |u|=' + r.len; break; }
    }
    if (!backOk && !lenOk) break;
  }
  check('百叶方位: 任何方位角下光都从背面出去（轴向分量守恒）', backOk, bad);
  check('百叶方位: 任何方位角下出射都是单位向量（两族正交 → 翻分量不改模长）', lenOk, bad);

  // 0° 与 90° 只是两族互换 → 面内光线的面外分量必须严格为 0
  const flatAt = (az, d, shift2 = 0) => {
    const r = shoot(O.TYPES.louver.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, azimuth: az, shift2 }), d);
    return Math.abs(r.dir.z || 0);
  };
  check('百叶方位: 0° / 90° 时面内光线不跑到面外（两族各占一个方向）',
    ANG.every((d) => flatAt(0, d) < 1e-12 && flatAt(90, d) < 1e-12),
    '0° max ' + Math.max(...ANG.map((d) => flatAt(0, d))).toExponential(1)
      + ' · 90° max ' + Math.max(...ANG.map((d) => flatAt(90, d))).toExponential(1));

  // ψ=45° 时，两层同奇偶留在面内。不同奇偶时全部切向分量翻到 z。
  // 默认排条下 20°、30°、60° 各层计数分别为 3/3、4/4、12/12；
  // 第二层偏移半格时 20° 的路径变为 3/2。
  const z45 = [20, 30, 60].map((d) => flatAt(45, d));
  check('百叶方位: 45° 取决于每层的反射奇偶，不能只看入射角',
    z45.every(v => v < 1e-12) && approx(flatAt(45,20,.5), Math.sin(20*Math.PI/180), 1e-12),
    z45.map((v) => v.toFixed(3)).join(' / '));

  // 直穿窗随方位角变：ψ=0 时 5.7°，ψ=45° 时走方口对角线 → 放宽到 8.05°
  const wide = O.TYPES.louver.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, azimuth: 45 });
  const nar = O.TYPES.louver.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, azimuth: 0 });
  check('百叶方位: 45° 的 0 次反射窗比 0° 宽 √2 倍（走方口的对角线）',
    approx(Math.tan(O.louverHalfAngle(wide)) / Math.tan(O.louverHalfAngle(nar)), Math.SQRT2, 1e-9),
    deg(O.louverTau(nar)).toFixed(2) + '° → ' + deg(O.louverTau(wide)).toFixed(2) + '°');
  // 但一过直穿窗就不一样了：45° 是两族同时挡，撞的次数是两族之和 → 比 0° 更暗
  const b20n = shoot(nar, 20).b, b20w = shoot(wide, 20).b;
  check('百叶方位: 超过直穿窗后 45° 撞得更多、比 0° 更暗（两族同时在挡）',
    b20w < b20n, b20n.toFixed(4) + ' vs ' + b20w.toFixed(4));

  // 3D 同样核对 3/2 反射的出射向量。
  const probe3 = (o, ty, tz) => {
    O.syncDerivedGeometry([o]);
    const px = O.proxy3(o);
    const L = Math.hypot(1, ty, tz);
    const dir = { x: 1 / L, y: ty / L, z: tz / L };
    const org = { x: -80, y: -ty * 80, z: -tz * 80 };
    const h = O.intersect3(o, org, dir);
    if (!h) return null;
    const k = px.interact({ origin: org, dir, wavelength: 550, brightness: 1, bs: .5, bp: .5, depth: 0 }, h)[0];
    return k ? { b: k.brightness, dir: k.dir, z: k.dir.z || 0 } : null;
  };
  const t20 = Math.tan(20 * Math.PI / 180);
  const q0 = probe3(O.TYPES.louver.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, azimuth: 0 }), t20, 0);
  const q45 = probe3(O.TYPES.louver.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, azimuth: 45, shift2: .5 }), t20, 0);
  check('百叶 3D: 方位 45° 时面内入射在 3D 里也带出面外分量（0° 时不会）',
    Math.abs(q0.z) < 1e-12 && approx(q45.z, -Math.sin(20*Math.PI/180), 1e-12),
    'az0 z=' + q0.z.toFixed(6) + ' · az45 z=' + q45.z.toFixed(6));
}

/* ==================== 29. 单层百叶（正交百叶的一层，叶片姿态可调） ==================== */
/* 与 28 的区别：28 是「两层正交 = 方通道」，这里是**一层**，而且真的在板内走一遍有限次弹跳
   （逐段比较「到后表面」与「到最近一堵叶片墙」谁先到）。
   两个角度各管一个方向：
     · blade   = 叶片展向从板法线偏开 β —— 在剖面内，2D 看得见，撞一次偏 2β；
     · azimuth = 叶片绕板面法线转到 ψ —— 只改叶片排列方向，ψ=0 沿板长（=正交百叶的单层）、
                 ψ=90° 沿纵深，此时 2D 侧视里完全不挡光，只有面外（z）分量才撞得到墙。 */
{
  const sin = (d) => Math.sin(d * Math.PI / 180);
  const cos = (d) => Math.cos(d * Math.PI / 180);
  const mkRay = (d) => ({
    origin: { x: -60 * cos(d), y: -60 * sin(d) },
    dir: { x: cos(d), y: sin(d) },
    wavelength: 550, brightness: 1, bs: .5, bp: .5, depth: 0,
  });
  const shoot = (o, d) => {
    const ray = mkRay(d);
    const hit = o.intersect(ray.origin, ray.dir);
    if (!hit) return null;
    const r = o.interact(ray, hit)[0];
    return r ? { deg: Math.atan2(r.dir.y, r.dir.x) * 180 / Math.PI, b: r.brightness, dir: r.dir } : null;
  };
  const P = (o = {}) => O.TYPES.louver1.create(Object.assign({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } }, o));

  const def = P();
  check('单层百叶: 默认 厚度3 / 间距0.3 / 倾角0 / 方位0',
    def.thickness === 3 && def.spacing === 0.3 && def.blade === 0 && def.azimuth === 0);

  // 倾角 0、方位的 0：叶片垂直板面、沿板长排列 —— 出射只可能翻符号，且一律往背面走
  let mag = true, back = true, info = '';
  for (const d of [0, 5, 20, 40, 60, 80]) {
    const r = shoot(def, d);
    if (!r || !(r.dir.x > 0)) { back = false; info = d + '°'; break; }
    if (Math.abs(Math.abs(r.deg) - d) > 1e-9) { mag = false; info = d + ' → ' + r.deg.toFixed(4); break; }
  }
  check('单层百叶: 倾角0 时出射角只翻符号、从不倒退', mag && back, info);

  // 倾角 20°：20° 的光正好顺着倾斜的叶片走 —— 一次都不撞，原样穿过
  const b20 = P({ blade: 20 });
  const r20 = shoot(b20, 20);
  check('单层百叶: 倾角20 时 20° 入射沿通道直穿（不衰减）',
    approx(r20.deg, 20, 1e-9) && approx(r20.b, 1, 1e-12),
    r20.deg.toFixed(4) + '°，b=' + r20.b.toFixed(4));

  // 撞一次偏 2β：倾角 10° → 0° 出射变 20°；倾角 20° → 0° 出射变 40°
  // 入口明确设在一格正中央。t=1，三种倾角均恰好反射一次。
  const once = blade => P({ blade, thickness: 1, p1: { x:0, y:-.15/cos(blade) } });
  const r10_0 = shoot(once(10), 0), r20_0 = shoot(once(20), 0);
  check('单层百叶: 倾角把透光窗整体偏开（撞一次偏 2β）',
    approx(r10_0.deg, 20, 1e-6) && approx(r20_0.deg, 40, 1e-6),
    r10_0.deg.toFixed(3) + '° / ' + r20_0.deg.toFixed(3) + '°');

  // 倾角取反 → 偏窗方向也取反（左右对称）
  const neg = shoot(once(-20), 0);
  check('单层百叶: 倾角取反时偏窗左右对称',
    approx(neg.deg, -r20_0.deg, 1e-6), neg.deg.toFixed(3) + '°');

  // 亮度：只乘 ρ，绝不放大；越斜撞越多越暗
  const r5 = shoot(def, 5), r80 = shoot(def, 80);
  check('单层百叶: 亮度只衰减不放大，越斜越暗',
    r5.b <= 1 + 1e-12 && r80.b < r5.b && r80.b < 0.2,
    [r5.b, r80.b].map((v) => v.toFixed(3)).join(' → '));

  // 方位 90° + 倾角 0：叶片沿纵深排列 —— 侧视里一堵墙都撞不到，完全透明
  const az90 = P({ azimuth: 90 });
  let clear = true;
  for (const d of [0, 5, 20, 40, 60, 80]) {
    const r = shoot(az90, d);
    if (!r || !approx(r.deg, d, 1e-9) || !approx(r.b, 1, 1e-12)) { clear = false; info = d + '°'; break; }
  }
  check('单层百叶: 方位90 时侧视完全不受影响（叶片沿纵深，2D 看不见）', clear, info);

  // 入口距 p1 = 100，展开路径横移 3*tan(89°)，直壁中应有 573 次反射。
  const grazing = shoot(def, 89);
  check('单层百叶: 掠射按完整次数衰减，显示截断留给 trace',
    grazing && approx(grazing.deg, -89, 1e-8) && approx(grazing.b / .96**573, 1, 1e-9), String(grazing?.b));

  // ---- 3D：方位角只在面外起作用 ----
  O.syncDerivedGeometry([az90]);
  const px = O.proxy3(az90);
  const probe = (ty, tz) => {
    const L = Math.hypot(1, ty, tz);
    const dir = { x: 1 / L, y: ty / L, z: tz / L };
    const org = { x: -80, y: -ty * 80, z: -tz * 80 };
    const h = O.intersect3(az90, org, dir);
    if (!h) return null;
    const k = px.interact({ origin: org, dir, wavelength: 550, brightness: 1, bs: .5, bp: .5, depth: 0 }, h)[0];
    return k ? { b: k.brightness, dir: k.dir } : null;
  };
  const t30 = Math.tan(30 * Math.PI / 180);
  const inP = probe(t30, 0), outP = probe(0, t30);
  check('单层百叶 3D: 方位90 时面内光不动、面外光被叶片挡（只翻 z）',
    inP && approx(inP.b, 1, 1e-12)
      && outP && outP.b < 0.95
      && approx(outP.dir.z, -t30 / Math.hypot(1, t30), 1e-9),
    (inP ? inP.b.toFixed(3) : '-') + ' / ' + (outP ? outP.b.toFixed(3) : '-'));

  // 方位 0 时叶片全在剖面内 → 面外分量严格守恒（反射不可能改变它）
  const flat = P({ blade: 0 });
  O.syncDerivedGeometry([flat]);
  const px2 = O.proxy3(flat);
  const ty = Math.tan(20 * Math.PI / 180), tz = Math.tan(40 * Math.PI / 180);
  const L2 = Math.hypot(1, ty, tz);
  const d2 = { x: 1 / L2, y: ty / L2, z: tz / L2 };
  const o2 = { x: -80, y: -ty * 80, z: -tz * 80 };
  const h2 = O.intersect3(flat, o2, d2);
  const k2 = h2 ? px2.interact({ origin: o2, dir: d2, wavelength: 550, brightness: 1, bs: .5, bp: .5, depth: 0 }, h2)[0] : null;
  check('单层百叶 3D: 方位0 时面外分量严格守恒',
    !!k2 && approx(k2.dir.z, d2.z, 1e-12), k2 ? k2.dir.z.toFixed(9) : 'miss');

  /* 整链路：点光源在板前 200，镜像出射的光线汇聚到源的镜像点 (200,0)。
     残差不是 0 —— 逐段弹跳会让出射点落在 ±p/2 的阶梯上（真实器件里就是这点重影），
     所以容差按"半个单胞"给，而不是机器精度。 */
  const src = O.TYPES.pointSource.create({ x: -200, y: 0, spread: 360, brightness: 1 });
  const rt = O.trace({ objects: [P(), src], settings: { rayDensity: 1, cutoff: 1e-9, maxDepth: 6 } });
  let hitN = 0, flip = 0, err = 0, allBack = true;
  for (const q of rt.rays) {
    const Q = q.points;
    if (!Q || Q.length < 3) continue;
    hitN++;
    if (Q[2].x <= Q[1].x) allBack = false;
    const dyIn = Q[1].y - Q[0].y, dyOut = Q[2].y - Q[1].y, dxOut = Q[2].x - Q[1].x;
    if (dyIn * dyOut >= 0) continue;
    flip++;
    err = Math.max(err, Math.abs(Q[1].y + dyOut * (200 - Q[1].x) / dxOut));
  }
  check('单层百叶: 光线一条都没有被弹回', hitN > 40 && allBack, hitN + ' 条');
  check('单层百叶: 镜像出射汇聚到源的镜像点 (200,0)（残差 ≤ 半个单胞）',
    flip > 10 && err <= 0.3, flip + ' 条，最大偏差 ' + err.toExponential(2));
}

/* ================= 30. 偏振层：Stokes 表示 + 偏振片 / 波片 / 检偏 / 介质镜 ---------------- */
{
  const P = (o) => O.TYPES.polarizer.create(Object.assign({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } }, o));
  // 第二片要另外摆位置：两片都在 x=0 时第二片会被第一片的命中点挡在身后（t<0）
  const P2 = (o) => P(Object.assign({ p1: { x: 40, y: -100 }, p2: { x: 40, y: 100 } }, o));
  const W = (o) => O.TYPES.waveplate.create(Object.assign({ p1: { x: -80, y: -100 }, p2: { x: -80, y: 100 } }, o));
  /* 逐级手算：从光源发出的那条光线开始，按距离顺序依次穿过元件，取第一支子光线。
     不走 trace() 是有原因的：trace 会把"衰减到截断线以下"的子光线换成一条
     **保留入射亮度**的终止光线（否则画面上那一段会凭空消失），于是"透过 0"在
     trace 的返回里读成"入射 0.5"。测物理量就得绕开这层渲染约定。 */
  const chain = (objs, opt, dim3) => {
    const s = O.TYPES.singleRay.create(Object.assign({ p1: { x: -200, y: 0 }, p2: { x: -150, y: 0 } }, opt));
    let ray = s.emit({})[0];
    for (let guard = 0; guard < 16; guard++) {
      let best = null;
      for (const o of objs) {
        const h = dim3 ? O.intersect3(o, ray.origin, ray.dir) : o.intersect(ray.origin, ray.dir);
        if (h && h.t > 1e-6 && (!best || h.t < best.t)) best = Object.assign({}, h, { obj: o });
      }
      if (!best) break;
      const obj = dim3 ? O.proxy3(best.obj) : best.obj;
      const kids = obj.interact(ray, best, {}) || [];
      if (!kids.length) break;
      ray = kids[0];
    }
    return ray;
  };
  // trace 级的对照（用于探测器读数这种必须走完整链路的断言）
  const shoot = (objs, opt, dim3) => {
    const s = O.TYPES.singleRay.create(Object.assign({ p1: { x: -200, y: 0 }, p2: { x: -150, y: 0 } }, opt));
    const r = O.trace({ objects: [...objs, s], settings: { rayDensity: 1, cutoff: 1e-14 }, dim3: !!dim3 });
    const esc = r.rays.filter((q) => q.escaped);
    return esc.length ? esc[esc.length - 1] : r.rays[r.rays.length - 1];
  };
  const info = (r) => O.polInfo(r.S);
  const deg = (rad) => rad * 180 / Math.PI;
  const wrap180 = (a) => ((a % 180) + 180) % 180;

  // ---- 30.1 自然光过理想偏振片：功率精确减半，出射完全偏振且方位沿透光轴 ----
  for (const ax of [0, 30, 90]) {
    const r = chain([P({ axis: ax, extinction: 0 })], { brightness: 1, polarization: 'unpolarized' });
    const p = info(r);
    check(`偏振片: 自然光过 ${ax}° 偏振片损失一半功率、出射 DoP=1、方位=轴角`,
      approx(r.brightness, 0.5, 1e-9) && approx(p.dop, 1, 1e-9) && approx(wrap180(deg(p.az)), wrap180(ax), 1e-6),
      'b=' + r.brightness.toFixed(4) + ' DoP=' + p.dop.toFixed(3) + ' az=' + deg(p.az).toFixed(2));
  }

  // ---- 30.2 Malus：线偏振 θ 入射、检偏轴 α，透过功率 = cos²(θ−α) ----
  {
    let worst = 0, detail = '';
    for (const [th, al] of [[0, 0], [0, 30], [0, 60], [0, 90], [20, 50], [45, 135], [-30, 60]]) {
      const r = chain([P({ axis: al, extinction: 0 })], { brightness: 1, polarization: 'linear', polAngle: th });
      const want = Math.pow(Math.cos((th - al) * Math.PI / 180), 2);
      const d = Math.abs(r.brightness - want);
      if (d > worst) { worst = d; detail = `θ=${th} α=${al} 得 ${r.brightness.toFixed(4)} 期 ${want.toFixed(4)}`; }
    }
    check('偏振片: 线偏振入射严格满足 Malus cos²(θ−α)', worst < 1e-9, detail);
  }

  // ---- 30.3 两片正交彻底消光；45° 双片各减半一次 = 0.25 ----
  {
    const r90 = chain([P({ axis: 0, extinction: 0 }), P2({ axis: 90, extinction: 0 })],
      { brightness: 1, polarization: 'unpolarized' });
    const r45 = chain([P({ axis: 0, extinction: 0 }), P2({ axis: 45, extinction: 0 })], { brightness: 1, polarization: 'unpolarized' });
    check('偏振片: 正交双片（理想）消光到 0', r90.brightness < 1e-12, r90.brightness.toExponential(2));
    check('偏振片: 双片夹角 45° 时透过 1/4', approx(r45.brightness, 0.25, 1e-9), r45.brightness.toFixed(4));
  }

  // ---- 30.4 漏光比：正交双片时透出量与 extinction 同量级 ----
  {
    const r = chain([P({ axis: 0, extinction: 0.02 }), P2({ axis: 90, extinction: 0.02 })],
      { brightness: 1, polarization: 'unpolarized' });
    check('偏振片: 漏光比 2% 时正交双片仍透出 ~1e-2 量级',
      r.brightness > 5e-3 && r.brightness < 5e-2, r.brightness.toExponential(2));
  }

  // ---- 30.5 半波片：线偏振绕快轴镜像（θ → 2α−θ），功率不变 ----
  {
    const r = chain([W({ retard: 180, fastAxis: 45 })], { brightness: 1, polarization: 'p' });
    const p = info(r);
    check('波片: 半波片快轴 45° 把 p 偏振翻到 s（方位 90°）、功率不变',
      approx(r.brightness, 1, 1e-9) && approx(p.dop, 1, 1e-9) && approx(wrap180(deg(p.az)), 90, 1e-6),
      'b=' + r.brightness.toFixed(4) + ' az=' + deg(p.az).toFixed(2));
    // 快轴 22.5°：0° 线偏振 → 45°
    const r2 = chain([W({ retard: 180, fastAxis: 22.5 })], { brightness: 1, polarization: 'p' });
    check('波片: 半波片快轴 22.5° 把 0° 线偏振转到 45°',
      approx(wrap180(deg(info(r2).az)), 45, 1e-6), deg(info(r2).az).toFixed(2));
    // 快轴与偏振方向一致时不改变偏振
    const r3 = chain([W({ retard: 180, fastAxis: 0 })], { brightness: 1, polarization: 'p' });
    check('波片: 半波片快轴与偏振方向重合时偏振态不变',
      approx(r3.brightness, 1, 1e-9) && approx(wrap180(deg(info(r3).az)), 0, 1e-6), deg(info(r3).az).toFixed(2));
  }

  // ---- 30.6 四分之一波片：线偏振 45° 入射变圆偏振 ----
  {
    const r = chain([W({ retard: 90, fastAxis: 45 })], { brightness: 1, polarization: 'p' });
    const p = info(r);
    check('波片: ¼ 波片快轴 45° 把 p 偏振变成圆偏振（DoP≈1、圆度≈±1）',
      approx(r.brightness, 1, 1e-9) && approx(p.dop, 1, 1e-9) && approx(Math.abs(r.S[3] / r.S[0]), 1, 1e-9),
      'DoP=' + p.dop.toFixed(3) + ' S3/S0=' + (r.S[3] / r.S[0]).toFixed(3));
    // 快轴 0 时 p 偏振不变成圆偏振
    const r2 = chain([W({ retard: 90, fastAxis: 0 })], { brightness: 1, polarization: 'p' });
    check('波片: ¼ 波片快轴 0° 对 p 偏振毫无影响', approx(r2.brightness, 1, 1e-9) && Math.abs(r2.S[3]) < 1e-12,
      'S3=' + r2.S[3].toExponential(2));
  }

  // ---- 30.7 圆偏振过半波片：手性翻转 ----
  {
    const r = chain([W({ retard: 180, fastAxis: 0 })], { brightness: 1, polarization: 'circular', polHand: 'right' });
    check('波片: 右旋圆偏振过半波片翻成左旋（S3 由 −1 变 +1）',
      approx(r.S[3] / r.S[0], 1, 1e-9), (r.S[3] / r.S[0]).toFixed(4));
  }

  // ---- 30.10 圆偏振片（圆检偏器）：同旋向全通、反旋向消光、线偏振减半 ----
  {
    const C = (o) => O.TYPES.circularPolarizer.create(Object.assign(
      { p1: { x: 60, y: -100 }, p2: { x: 60, y: 100 } }, o));
    const right = { brightness: 1, polarization: 'circular', polHand: 'right' };
    const left = { brightness: 1, polarization: 'circular', polHand: 'left' };

    const rr = chain([C({ hand: 'right' })], right);
    const rl = chain([C({ hand: 'left' })], right);
    check('圆偏振片: 右旋片全通右旋、反旋向全灭',
      approx(rr.brightness, 1, 1e-9) && approx(rr.S[3] / rr.S[0], -1, 1e-9) &&
      approx(rl.brightness, 0, 1e-9),
      `同旋向 ${rr.brightness.toFixed(4)} · 反旋向 ${rl.brightness.toFixed(4)}`);

    const lr = chain([C({ hand: 'right' })], left);
    const ll = chain([C({ hand: 'left' })], left);
    check('圆偏振片: 左旋片全通左旋、右旋全灭',
      approx(ll.brightness, 1, 1e-9) && approx(ll.S[3] / ll.S[0], 1, 1e-9) &&
      approx(lr.brightness, 0, 1e-9),
      `同旋向 ${ll.brightness.toFixed(4)} · 反旋向 ${lr.brightness.toFixed(4)}`);

    const lin = chain([C({ hand: 'right' })], { brightness: 1, polarization: 'p' });
    const unp = chain([C({ hand: 'right' })], { brightness: 1, polarization: 'unpolarized' });
    check('圆偏振片: 线偏振与自然光透过一半并变成右旋圆偏振',
      approx(lin.brightness, 0.5, 1e-9) && approx(lin.S[3] / lin.S[0], -1, 1e-9) &&
      approx(unp.brightness, 0.5, 1e-9) && approx(unp.S[3] / unp.S[0], -1, 1e-9),
      `线偏振 ${lin.brightness.toFixed(4)} · 自然光 ${unp.brightness.toFixed(4)}`);

    const leak = chain([C({ hand: 'right', transmission: 0.8, extinction: 0.01 })], left);
    check('圆偏振片: 透过率与漏光比按要求衰减',
      approx(leak.brightness, 0.008, 1e-9), leak.brightness.toFixed(5));

    // 完整闭环：0° 线偏振 → λ/4 波片(快轴 45° 朝外) → 左旋圆偏振 → 左旋圆检偏器全通
    const PP = P({ p1: { x: -120, y: -100 }, p2: { x: -120, y: 100 }, axis: 0, extinction: 0 });
    const QW = W({ retard: 90, fastAxis: 45 });
    const passage = chain([PP, QW, C({ hand: 'left' })], { brightness: 1, polarization: 'p' });
    const blocked = chain([PP, QW, C({ hand: 'right' })], { brightness: 1, polarization: 'p' });
    check('圆偏振闭环: 起偏 → ¼ 波片 → 同旋向全通 / 反旋向全灭',
      approx(passage.brightness, 1, 1e-9) && approx(blocked.brightness, 0, 1e-9),
      `同旋向 ${passage.brightness.toFixed(4)} · 反旋向 ${blocked.brightness.toFixed(4)}`);
  }

  // ---- 30.10b 旋向约定（标准光学：迎着光看顺时针＝右旋）：s/p 过 λ/4 快轴 45°（朝外）----
  {
    // 竖直波片（板长沿 +y）快轴 45° = 板长 +y 与纵深 +z（朝观察者）的角平分线
    const sRay = chain([W({ retard: 90, fastAxis: 45 })], { brightness: 1, polarization: 's' });
    const pRay = chain([W({ retard: 90, fastAxis: 45 })], { brightness: 1, polarization: 'p' });
    check('旋向约定: s 线偏振（⊥纸面）过 λ/4 快轴 45°（朝外）→ 右旋（S3<0）',
      approx(sRay.S[3] / sRay.S[0], -1, 1e-9), (sRay.S[3] / sRay.S[0]).toFixed(4));
    check('旋向约定: p 线偏振（面内）过 λ/4 快轴 45°（朝外）→ 左旋（S3>0）',
      approx(pRay.S[3] / pRay.S[0], 1, 1e-9), (pRay.S[3] / pRay.S[0]).toFixed(4));
    const rightC = chain([], { brightness: 1, polarization: 'circular', polHand: 'right' });
    const leftC = chain([], { brightness: 1, polarization: 'circular', polHand: 'left' });
    check('旋向约定: 右旋光源 S3<0、左旋光源 S3>0，polColorOf.hand 与之一致',
      approx(rightC.S[3] / rightC.S[0], -1, 1e-9) && approx(leftC.S[3] / leftC.S[0], 1, 1e-9) &&
      O.polColorOf(rightC.S).hand === 'right' && O.polColorOf(leftC.S).hand === 'left',
      `右 ${O.polColorOf(rightC.S).hand} / 左 ${O.polColorOf(leftC.S).hand}`);
  }

  // ---- 30.11 CLC 圆偏振片：带内同旋向反射且保持旋向、反旋向透射、带外全透 ----
  {
    const CLC = (o) => O.TYPES.clcPolarizer.create(Object.assign(
      { p1: { x: 60, y: -100 }, p2: { x: 60, y: 100 } }, o));
    const src = (opt) => O.TYPES.singleRay.create(Object.assign(
      { p1: { x: -200, y: 0 }, p2: { x: -150, y: 0 }, brightness: 1, wavelength: 550,
        polarization: 'circular', polHand: 'right' }, opt));
    // 按末段方向分离反射（dir<0）与透射（dir>0）终端光线
    const ends = (objs, opt, dim3) => {
      const r = O.trace({ objects: [...objs, src(opt)],
        settings: { cutoff: 1e-14, maxRays: 200, defaultWavelength: 550, simulateColors: true }, dim3: !!dim3 });
      return r.rays.filter((q) => q.escaped).map((q) => {
        const p = q.points, a = p[p.length - 2], b = p[p.length - 1];
        return { b: q.brightness, dir: b.x - a.x, S: q.S };
      });
    };
    const b = O.clcBand(CLC({}));
    check('CLC 参数: λc=n̄p、Δλ=Δn·p、R=tanh²(πNΔn/n̄)',
      approx(b.lambdaC, 560, 1e-9) && approx(b.band, 70, 1e-9) &&
      approx(b.R, Math.pow(Math.tanh(Math.PI * 10 * 0.2 / 1.6), 2), 1e-12),
      `λc=${b.lambdaC} Δλ=${b.band} R=${b.R}`);

    const rr = ends([CLC({ hand: 'right' })], { polHand: 'right' });
    const refl = rr.find((q) => q.dir < 0), trans = rr.find((q) => q.dir > 0);
    check('CLC 带内同旋向: 反射光保持右旋（S3<0）且功率≈R，透射≈1−R',
      !!refl && !!trans && approx(refl.b, b.R, 1e-9) &&
      approx(refl.S[3] / refl.S[0], -1, 1e-9) && approx(trans.b, 1 - b.R, 1e-9) &&
      approx(trans.S[3] / trans.S[0], -1, 1e-9),
      `反射=${refl && refl.b.toFixed(6)} S3/S0=${refl && (refl.S[3] / refl.S[0]).toFixed(4)} 透射=${trans && trans.b.toFixed(6)}`);

    const rl = ends([CLC({ hand: 'right' })], { polHand: 'left' });
    check('CLC 带内反旋向: 全部透射且保持左旋，无反射支路',
      rl.length === 1 && rl[0].dir > 0 && approx(rl[0].b, 1, 1e-9) &&
      approx(rl[0].S[3] / rl[0].S[0], 1, 1e-9),
      `终端数=${rl.length} b=${rl[0] && rl[0].b.toFixed(4)}`);

    const out = ends([CLC({ hand: 'right' })], { wavelength: 700 });
    check('CLC 带外: 同旋向圆偏振全透无反射',
      out.length === 1 && out[0].dir > 0 && approx(out[0].b, 1, 1e-9),
      `终端数=${out.length} b=${out[0] && out[0].b.toFixed(4)}`);

    const ll = ends([CLC({ hand: 'left' })], { polHand: 'left' });
    const lr = ll.find((q) => q.dir < 0);
    check('CLC 左旋螺旋: 反射左旋光且保持 S3>0',
      !!lr && approx(lr.b, b.R, 1e-9) && approx(lr.S[3] / lr.S[0], 1, 1e-9),
      `反射=${lr && lr.b.toFixed(6)} S3/S0=${lr && (lr.S[3] / lr.S[0]).toFixed(4)}`);

    const mir = ends([O.TYPES.mirror.create({ p1: { x: 60, y: -100 }, p2: { x: 60, y: 100 } })], { polHand: 'right' });
    const mRef = mir.find((q) => q.dir < 0);
    check('CLC 反射保持旋向 vs 金属镜反射翻转旋向',
      !!mRef && approx(mRef.S[3] / mRef.S[0], 1, 1e-9) &&
      refl.S[3] < 0 && mRef.S[3] > 0,
      `CLC S3=${refl.S[3].toFixed(4)} 镜 S3=${mRef && mRef.S[3].toFixed(4)}`);

    const thin = O.clcBand(CLC({ turns: 2 })).R, thick = O.clcBand(CLC({ turns: 10 })).R;
    check('CLC 反射率随螺距数 tanh² 饱和',
      thin > 0.4 && thin < 0.5 && thick > 0.99 && thick < 1,
      `N=2 R=${thin.toFixed(4)} N=10 R=${thick.toFixed(6)}`);

    const lin = O.clcStokes([1, 1, 0, 0], 'right', true, b.R);
    check('CLC 线偏振入射: 反射同旋向圆 + 透射部分偏振，总功率守恒',
      approx(lin.refl[0] + lin.trans[0], 1, 1e-9) &&
      approx(lin.refl[3] / lin.refl[0], -1, 1e-12) &&
      Math.hypot(lin.trans[1], lin.trans[2], lin.trans[3]) <= lin.trans[0] + 1e-9,
      `R=${lin.refl[0].toFixed(4)} T=${lin.trans[0].toFixed(4)}`);

    const d3 = ends([CLC({ hand: 'right' })], { polHand: 'right' }, true);
    const d3r = d3.find((q) => q.dir < 0);
    check('CLC 3D: 反射同样保持右旋（S3<0）',
      !!d3r && approx(d3r.S[3] / d3r.S[0], -1, 1e-9),
      `S3/S0=${d3r && (d3r.S[3] / d3r.S[0]).toFixed(4)}`);
  }

  // ---- 30.8 金属镜：p 分量必须反号（几何镜像），否则 45° 线偏振不会翻到 −45° ----
  {
    const m = O.TYPES.mirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } });
    const one = (S) => {
      const ray = { origin: { x: -100, y: 0 }, dir: { x: 1, y: 0 }, wavelength: 550, brightness: 1, bs: .5, bp: .5, S, depth: 0 };
      return m.interact(ray, m.intersect(ray.origin, ray.dir))[0];
    };
    const r45 = one([1, 0, 1, 0]);            // 45° 线偏振
    const rc = one([1, 0, 0, 1]);             // 右旋圆偏振
    check('反射镜: 金属镜把 45° 线偏振反射成 −45°（S2 变号）',
      approx(r45.S[2], -1, 1e-12) && approx(r45.brightness, 1, 1e-12), 'S2=' + r45.S[2].toFixed(4));
    check('反射镜: 金属镜把右旋圆偏振反射成左旋', approx(rc.S[3], -1, 1e-12), 'S3=' + rc.S[3].toFixed(4));
    check('反射镜: 金属镜不改变功率（rs=rp=1）', approx(r45.S[0], 1, 1e-12), r45.S[0].toFixed(4));
  }

  // ---- 30.9 介质镜：布儒斯特角上 p 分量被完全灭掉 ----
  {
    const md = O.TYPES.mirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, refIndex: 1.5 });
    const at = (ang) => {
      const th = ang * Math.PI / 180;
      const ray = {
        origin: { x: -100 * Math.cos(th), y: -100 * Math.sin(th) },
        dir: { x: Math.cos(th), y: Math.sin(th) },
        wavelength: 550, brightness: 1, bs: .5, bp: .5, S: [1, 0, 0, 0], depth: 0,
      };
      const k = md.interact(ray, md.intersect(ray.origin, ray.dir))[0];
      return { k, sp: O.spOfS(k.S) };
    };
    const brew = Math.atan(1.5) * 180 / Math.PI;      // ≈ 56.31°
    const b = at(brew), d30 = at(30), d10 = at(10);
    check('反射镜: 介质镜在布儒斯特角上反射光 p 分量为 0',
      b.sp.p < 1e-9 && b.sp.s > 0.05, 's=' + b.sp.s.toFixed(4) + ' p=' + b.sp.p.toExponential(2));
    check('反射镜: 介质镜的 DoP 随入射角单调上升（10° < 30° < 布儒斯特角）',
      d10.k.brightness > 0 && (Math.abs(d10.sp.s - d10.sp.p) / d10.k.brightness)
      < (Math.abs(d30.sp.s - d30.sp.p) / d30.k.brightness)
      && (Math.abs(d30.sp.s - d30.sp.p) / d30.k.brightness) < 1,
      [10, 30, brew].map((a) => { const q = at(a); return (Math.abs(q.sp.s - q.sp.p) / q.k.brightness).toFixed(3); }).join(' < '));

    // 圆偏振：法线入射必须和金属镜一样翻手性；斜入射时 s/p 相位差使反射变椭圆
    const circAt = (ang) => {
      const th = ang * Math.PI / 180;
      const ray = {
        origin: { x: -100 * Math.cos(th), y: -100 * Math.sin(th) },
        dir: { x: Math.cos(th), y: Math.sin(th) },
        wavelength: 550, brightness: 1, bs: .5, bp: .5, S: [1, 0, 0, 1], depth: 0,
      };
      const k = md.interact(ray, md.intersect(ray.origin, ray.dir))[0];
      return { b: k.brightness, s3: k.S[3] / k.S[0], ell: deg(O.polInfo(k.S).ell) };
    };
    const c0 = circAt(0), c45 = circAt(45), c60 = circAt(60);
    check('反射镜: 介质镜法线入射把右旋圆偏振翻成左旋（S3/S0 = −1）',
      approx(c0.s3, -1, 1e-9) && approx(c0.b, 0.04, 1e-9), `S3/S0=${c0.s3.toFixed(4)} R=${c0.b.toFixed(4)}`);
    check('反射镜: 介质镜斜入射圆偏振变椭圆（45° S3/S0≈−0.556、60°≈+0.200）',
      approx(c45.s3, -0.5556, 2e-3) && approx(c60.s3, 0.2, 2e-3),
      `45° S3/S0=${c45.s3.toFixed(4)} · 60° S3/S0=${c60.s3.toFixed(4)}`);
  }

  // ---- 30.10 折射：布儒斯特角透射光纯净、全内反射不丢功率 ----
  {
    const pi = O.TYPES.planeInterface.create({ p1: { x: 0, y: 100 }, p2: { x: 0, y: -100 }, refIndex: 1.5, partialReflect: true });
    const shootAt = (ang) => {
      const th = ang * Math.PI / 180;
      const ray = {
        origin: { x: -100 * Math.cos(th), y: -100 * Math.sin(th) },
        dir: { x: Math.cos(th), y: Math.sin(th) },
        wavelength: 550, brightness: 1, bs: .5, bp: .5, S: [1, 0, 0, 0], depth: 0,
      };
      return pi.interact(ray, pi.intersect(ray.origin, ray.dir), { settings: {} });
    };
    const brew = Math.atan(1.5) * 180 / Math.PI;
    const kids = shootAt(brew);
    const refl = kids.find((k) => k.dir.x < 0);
    const sp = O.spOfS(refl.S);
    check('折射: 布儒斯特角上平面玻璃的反射光 p 分量为 0',
      refl && sp.p < 1e-9 && sp.s > 0.05, 's=' + sp.s.toFixed(4) + ' p=' + sp.p.toExponential(2));
    // 功率守恒：反射 + 透射 = 入射
    for (const ang of [10, 45, 70]) {
      const ks = shootAt(ang);
      const tot = ks.reduce((a, k) => a + k.brightness, 0);
      check(`折射: ${ang}° 入射时反射+透射总功率守恒`, approx(tot, 1, 1e-9), tot.toFixed(6));
    }
    // 全内反射：从玻璃里斜射出去
    const pi2 = O.TYPES.planeInterface.create({ p1: { x: 0, y: 100 }, p2: { x: 0, y: -100 }, refIndex: 1.5, partialReflect: true });
    const th2 = 60 * Math.PI / 180;
    const r2 = O.trace({
      objects: [pi2, O.TYPES.singleRay.create({ p1: { x: -100, y: 0 }, p2: { x: -60, y: 0 }, polarization: 'unpolarized' })],
      settings: { rayDensity: 1, cutoff: 1e-14 },
    });
    check('折射: 平面玻璃不做全内反射也能正常追迹（回归用）', r2.rays.length > 0, r2.rays.length + ' 条');
  }

  // ---- 30.11 探测器检偏：pass 按 Malus，关掉检偏时等于总功率 ----
  {
    const scan = [];
    for (const ax of [0, 30, 60, 90]) {
      const det = O.TYPES.detector.create({ p1: { x: 120, y: -100 }, p2: { x: 120, y: 100 }, analyzerOn: true, analyzerAxis: ax });
      const s = O.TYPES.singleRay.create({ p1: { x: -200, y: 0 }, p2: { x: -150, y: 0 }, polarization: 'p', brightness: 1 });
      const r = O.trace({ objects: [det, s], settings: { rayDensity: 1, cutoff: 1e-14 } });
      scan.push(r.hits.length ? r.hits[0].pass : NaN);
    }
    check('探测器: 检偏轴 0/30/60/90° 的透过功率严格是 1 / 0.75 / 0.25 / 0',
      scan.every((v, i) => approx(v, Math.pow(Math.cos([0, 30, 60, 90][i] * Math.PI / 180), 2), 1e-9)),
      scan.map((v) => v.toFixed(4)).join(' '));
    const det0 = O.TYPES.detector.create({ p1: { x: 120, y: -100 }, p2: { x: 120, y: 100 } });
    const s0 = O.TYPES.singleRay.create({ p1: { x: -200, y: 0 }, p2: { x: -150, y: 0 }, polarization: 'p', brightness: 1 });
    const r0 = O.trace({ objects: [det0, s0], settings: { rayDensity: 1, cutoff: 1e-14 } });
    check('探测器: 不装检偏器时透过功率 = 命中总功率',
      r0.hits.length === 1 && approx(r0.hits[0].pass, r0.hits[0].brightness, 1e-12),
      r0.hits.length ? r0.hits[0].pass.toFixed(4) : '未命中');
    // 偏振片 + 检偏：正交时读数为 0
    const det2 = O.TYPES.detector.create({ p1: { x: 120, y: -100 }, p2: { x: 120, y: 100 }, analyzerOn: true, analyzerAxis: 90 });
    const s2 = O.TYPES.singleRay.create({ p1: { x: -200, y: 0 }, p2: { x: -150, y: 0 }, polarization: 'unpolarized', brightness: 1 });
    const pl = O.TYPES.polarizer.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, axis: 0, extinction: 0 });
    const r2 = O.trace({ objects: [det2, pl, s2], settings: { rayDensity: 1, cutoff: 1e-14 } });
    check('探测器: 偏振片 0° + 检偏轴 90° 读数归零', r2.hits.length > 0 && r2.hits[0].pass < 1e-9,
      r2.hits.length ? r2.hits[0].pass.toExponential(2) : '未命中');
  }

  // ---- 30.12 3D：偏振元件在立体视图里同样生效（棱柱路径曾把 S 摘掉，等于当透明） ----
  {
    let r3 = chain([P({ axis: 0, extinction: 0 }), P2({ axis: 90, extinction: 0 })],
      { brightness: 1, polarization: 'unpolarized' }, true);
    check('偏振 3D: 正交双片在 3D 里同样消光', r3.brightness < 1e-12, r3.brightness.toExponential(2));
    const det3 = O.TYPES.detector.create({ p1: { x: 120, y: -100 }, p2: { x: 120, y: 100 }, analyzerOn: true, analyzerAxis: 60 });
    const s3 = O.TYPES.singleRay.create({ p1: { x: -200, y: 0 }, p2: { x: -150, y: 0 }, polarization: 'p', brightness: 1 });
    const rr = O.trace({ objects: [det3, s3], settings: { rayDensity: 1, cutoff: 1e-14 }, dim3: true });
    check('偏振 3D: 检偏器 60° 在 3D 里读数与 2D 一致（0.25）',
      rr.hits.length === 1 && approx(rr.hits[0].pass, 0.25, 1e-9),
      rr.hits.length ? rr.hits[0].pass.toFixed(4) : '未命中');
  }

  // ---- 30.13 一致性：S0 恒等于 bs+bp，DoP 不越界 ----
  {
    const r = chain([P({ axis: 33 })], { brightness: 1, polarization: 'linear', polAngle: 12 });
    const sp = O.spOfS(r.S);
    const conv = O.spOfS(O.sourceStokes({ polarization: 'circular' }, { x: 1, y: 0, z: 0 }, 1));
    check('偏振表示: S0 = bs + bp（两套表示不漂移）',
      approx(sp.s + sp.p, r.S[0], 1e-12) && approx(r.bs + r.bp, r.S[0], 1e-12) && approx(r.brightness, r.S[0], 1e-12),
      'S0=' + r.S[0].toFixed(4) + ' s+p=' + (sp.s + sp.p).toFixed(4));
    check('偏振表示: 圆偏振的 s、p 分量各占一半', approx(conv.s, 0.5, 1e-12) && approx(conv.p, 0.5, 1e-12),
      conv.s.toFixed(4) + '/' + conv.p.toFixed(4));
  }

  // ---- 30.14 偏振基旋转：只是换参考系，物理态不变（DoP 与功率守恒） ----
  {
    const d0 = { x: 1, y: 0, z: 0 }, d1 = norm({ x: 0.6, y: 0.8, z: 0 });
    const S = [1, 0.3, -0.4, 0.2];
    const R = O.polDirRot(S, d0, d1);
    const a = O.polInfo(S), b = O.polInfo(R);
    check('偏振基旋转: 换参考系后 S0 与 DoP 不变',
      approx(R[0], S[0], 1e-12) && approx(a.dop, b.dop, 1e-12),
      'DoP ' + a.dop.toFixed(6) + ' → ' + b.dop.toFixed(6));
  }
  // ---- 30.15 3D 命中记录要能反查回元件（代理壳必须先脱壳） ----
  {
    const det = O.TYPES.detector.create({ p1: { x: 150, y: -100 }, p2: { x: 150, y: 100 } });
    const pol = P({ axis: 0, extinction: 0 });
    const src = O.TYPES.singleRay.create({ p1: { x: -200, y: 0 }, p2: { x: -150, y: 0 }, polarization: 'unpolarized', brightness: 1 });
    const pick = (dim3) => {
      const r = O.trace({ objects: [pol, det, src], settings: { rayDensity: 1, cutoff: 1e-14 }, dim3 });
      const hs = r.hits.filter((h) => O.unwrap3(h.obj) === det);
      return { n: hs.length, P: hs.reduce((a, h) => a + h.brightness, 0), raw: r.hits.length };
    };
    const a = pick(false), b = pick(true);
    check('偏振 3D: 命中记录脱壳后能反查到探测器（3D 的 obj 是代理壳）',
      b.n === 1 && a.n === 1, `2D ${a.n}/${a.raw} · 3D ${b.n}/${b.raw}`);
    check('偏振 3D: 探测器读数与 2D 一致（自然光过一片偏振片 = 0.5）',
      approx(a.P, 0.5, 1e-6) && approx(b.P, 0.5, 1e-6), `2D ${a.P.toFixed(4)} · 3D ${b.P.toFixed(4)}`);
  }

  // ---- 30.16 现实增强：金属平面镜按复折射率 n+ik 的菲涅耳反射（随入射角变化） ----
  {
    const mk = (opt) => O.TYPES.mirror.create(Object.assign({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } }, opt));
    const hitAt = (m, ang, realistic, S) => {
      const th = ang * Math.PI / 180;
      const ray = {
        origin: { x: -100 * Math.cos(th), y: -100 * Math.sin(th) },
        dir: { x: Math.cos(th), y: Math.sin(th) },
        wavelength: 550, brightness: 1, bs: .5, bp: .5, S: S || [1, 0, 0, 1], depth: 0,
      };
      const h = m.intersect(ray.origin, ray.dir);
      return m.interact(ray, h, { settings: { polRealistic: !!realistic } })[0];
    };
    const off45 = hitAt(mk({}), 45, false);
    check('现实增强关闭: 金属镜保持理想镜（45° 仍纯圆、S3/S0=−1、亮度 1）',
      approx(off45.S[3] / off45.S[0], -1, 1e-12) && approx(off45.brightness, 1, 1e-12),
      `S3/S0=${(off45.S[3] / off45.S[0]).toFixed(4)} b=${off45.brightness.toFixed(4)}`);

    const on0 = hitAt(mk({}), 0, true);
    const on45 = hitAt(mk({}), 45, true);
    const on75 = hitAt(mk({}), 75, true);
    check('现实增强开启: 法线入射仍翻手性，并按金属复折射率衰减到 ~92%',
      approx(on0.S[3] / on0.S[0], -1, 1e-9) && on0.brightness > 0.90 && on0.brightness < 0.95,
      `S3/S0=${(on0.S[3] / on0.S[0]).toFixed(4)} R=${on0.brightness.toFixed(4)}`);
    check('现实增强开启: 斜入射圆偏振变椭圆，手性翻转程度随角度变化',
      Math.abs(on45.S[3] / on45.S[0]) < 0.995 && Math.abs(on75.S[3] / on75.S[0]) < 0.7
      && Math.abs(on75.S[3] / on75.S[0]) > 0.3 && on75.brightness < on45.brightness
      && on45.brightness < on0.brightness,
      `45° |S3|/S0=${Math.abs(on45.S[3] / on45.S[0]).toFixed(4)} · 75° |S3|/S0=${Math.abs(on75.S[3] / on75.S[0]).toFixed(4)}`);

    // 改 n、k 会改变反射结果（不是写死的常数）
    const on75b = hitAt(mk({ metalN: 0.2, metalK: 3.0 }), 75, true);
    check('现实增强开启: 金属 n/k 可调并改变反射偏振与亮度',
      Math.abs(on75b.S[3] / on75b.S[0] - on75.S[3] / on75.S[0]) > 1e-3
      && Math.abs(on75b.brightness - on75.brightness) > 1e-3,
      `Al b=${on75.brightness.toFixed(4)} · Ag-like b=${on75b.brightness.toFixed(4)}`);

    // trace 路径同样吃到开关（settings 必须传到 interact）
    const shoot = (realistic, dim3) => {
      const th = 75 * Math.PI / 180;
      const s = O.TYPES.singleRay.create({
        p1: { x: -200 * Math.cos(th), y: -200 * Math.sin(th) },
        p2: { x: -150 * Math.cos(th), y: -150 * Math.sin(th) },
        brightness: 1, wavelength: 550, polarization: 'circular', polHand: 'right',
      });
      const r = O.trace({ objects: [s, mk({})], settings: { rayDensity: 0.05, maxRays: 200, cutoff: 1e-6, polRealistic: realistic }, dim3: !!dim3 });
      const q = r.rays[0];
      return q ? { s3: q.S[3] / q.S[0], b: q.brightness } : null;
    };
    const tOff = shoot(false), tOn = shoot(true);
    check('现实增强: 完整 trace 路径按开关切换理想镜 / 金属菲涅耳',
      !!tOff && !!tOn && approx(tOff.s3, 1, 1e-9) && Math.abs(tOn.s3) < 0.7
      && Math.abs(tOn.b - tOff.b) > 0.05,
      `off ${tOff && tOff.s3.toFixed(3)} · on ${tOn && tOn.s3.toFixed(3)} b=${tOn && tOn.b.toFixed(3)}`);
    // 3D 下反射镜不能走棱柱路径（会把 S 摘掉），理想镜也要翻手性、现实增强也要生效
    const t3Off = shoot(false, true), t3On = shoot(true, true);
    check('现实增强 3D: 金属镜反射翻手性，开启后斜入射同样椭圆化',
      !!t3Off && !!t3On && approx(t3Off.s3, 1, 1e-9) && approx(t3On.s3, tOn.s3, 1e-9)
      && approx(t3On.b, tOn.b, 1e-9),
      `3D off ${t3Off && t3Off.s3.toFixed(3)} · on ${t3On && t3On.s3.toFixed(3)} b=${t3On && t3On.b.toFixed(3)}`);
  }

  // ---- 30.17 分束镜反射：和金属镜一样翻手性，透射保持原偏振 ----
  {
    const bs = O.TYPES.beamSplitter.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, transRatio: 0.5 });
    const ray = {
      origin: { x: -100, y: 0 }, dir: { x: 1, y: 0 }, wavelength: 550, brightness: 1, bs: .5, bp: .5,
      S: [1, 0, 0, 1], depth: 0,
    };
    const kids = bs.interact(ray, bs.intersect(ray.origin, ray.dir), {});
    const refl = kids.find((k) => k.dir.x < 0), trans = kids.find((k) => k.dir.x > 0);
    check('分束镜: 反射支翻手性（S3/S0=−1）且亮度 = R',
      !!refl && approx(refl.S[3] / refl.S[0], -1, 1e-9) && approx(refl.brightness, 0.5, 1e-9),
      refl ? `S3/S0=${(refl.S[3] / refl.S[0]).toFixed(4)} b=${refl.brightness.toFixed(4)}` : '无反射支');
    check('分束镜: 透射支保持右旋（S3/S0=+1）且亮度 = T',
      !!trans && approx(trans.S[3] / trans.S[0], 1, 1e-9) && approx(trans.brightness, 0.5, 1e-9),
      trans ? `S3/S0=${(trans.S[3] / trans.S[0]).toFixed(4)} b=${trans.brightness.toFixed(4)}` : '无透射支');
  }

  // ==================== 31. 偏振着色（Stokes → 颜色） ====================
  // ---- 31.1 取色规则：P 红、S 蓝、中间是红蓝线性混合（紫） ----
  {
    const c = O.polColorOf([1, 1, 0, 0]);          // 纯 P（面内）
    check('偏振着色: P（面内）是纯红',
      c.rgb[0] > 250 && c.rgb[1] < 5 && c.rgb[2] < 5 && Math.abs(c.fS) < 1e-12,
      `fS ${c.fS.toFixed(2)} rgb ${c.rgb.join(',')}`);
    const s = O.polColorOf([1, -1, 0, 0]);         // 纯 S（垂直纸面）
    check('偏振着色: S（垂直纸面）是纯蓝',
      s.rgb[2] > 250 && s.rgb[0] < 5 && s.rgb[1] < 5 && Math.abs(s.fS - 1) < 1e-12,
      `fS ${s.fS.toFixed(2)} rgb ${s.rgb.join(',')}`);
    // 用户指定：中间态 = 百分之多少的红 + 百分之多少的蓝 → 45° 是红蓝各半的紫，绝不是绿
    const m = O.polColorOf([1, 0, 1, 0]);          // 45° 线偏振
    check('偏振着色: 45° 是红蓝各半的紫（绿色分量必须为 0）',
      Math.abs(m.fS - 0.5) < 1e-12 && m.rgb[1] === 0 &&
      Math.abs(m.rgb[0] - 128) <= 1 && Math.abs(m.rgb[2] - 128) <= 1,
      `fS ${m.fS.toFixed(2)} rgb ${m.rgb.join(',')}`);
    const mix30 = O.polColorOf([1, Math.cos(Math.PI / 3), Math.sin(Math.PI / 3), 0]);
    check('偏振着色: 30° = 75% 红 + 25% 蓝（按 sin² 分光，不是按角度线性插值）',
      Math.abs(mix30.fS - 0.25) < 1e-12 && Math.abs(mix30.rgb[0] - 191) <= 1 && Math.abs(mix30.rgb[2] - 64) <= 1,
      `fS ${mix30.fS.toFixed(2)} rgb ${mix30.rgb.join(',')}`);
    // 30° 与 −30° 的 p/s 分量大小一样 → 必须同色
    const dn = O.polColorOf([1, Math.cos(Math.PI / 3), -Math.sin(Math.PI / 3), 0]);
    check('偏振着色: +30° 与 −30° 同色（±θ 的 p/s 分量一样）',
      Math.abs(mix30.fS - dn.fS) < 1e-12 && mix30.rgb.join() === dn.rgb.join(),
      `+30° ${mix30.rgb.join(',')} · −30° ${dn.rgb.join(',')}`);
    // 全量程：绿通道恒为 0，红蓝和恒为 255（永远落在红—紫—蓝这条线上）
    const sweep = [];
    for (let a = -90; a <= 90; a += 5) {
      const t = 2 * a * Math.PI / 180;
      sweep.push(O.polColorOf([1, Math.cos(t), Math.sin(t), 0]).rgb);
    }
    check('偏振着色: 全量程没有绿色，且红蓝两通道之和恒为 255',
      sweep.every((r) => r[1] === 0 && Math.abs(r[0] + r[2] - 255) <= 1),
      `G 最大 ${Math.max(...sweep.map((r) => r[1]))} · R+B ${Math.min(...sweep.map((r) => r[0] + r[2]))}~${Math.max(...sweep.map((r) => r[0] + r[2]))}`);
    const u = O.polColorOf([1, 0, 0, 0]);          // 非偏振
    check('偏振着色: 非偏振是中性灰',
      u.dop < 1e-9 && Math.max(u.rgb[0], u.rgb[1], u.rgb[2]) - Math.min(u.rgb[0], u.rgb[1], u.rgb[2]) < 3,
      `dop ${u.dop.toFixed(2)} rgb ${u.rgb.join(',')}`);
    // 圆偏振换两个新色相：右旋青绿、左旋琥珀金；椭圆偏振按 |S3|/S0 连续渐变
    const cr = O.polColorOf([1, 0, 0, -1]);     // 右旋 S3<0
    const cl = O.polColorOf([1, 0, 0, 1]);      // 左旋 S3>0
    check('偏振着色: 右旋圆偏振 = 青绿、左旋 = 琥珀金（与红/蓝/紫明显区分）',
      cr.kind === 'circular' && cl.kind === 'circular' &&
      cr.hand === 'right' && cl.hand === 'left' &&
      cr.rgb.join() === '0,214,170' && cl.rgb.join() === '255,178,34',
      `右旋 ${cr.rgb.join(',')} · 左旋 ${cl.rgb.join(',')}`);
    const ell = O.polColorOf([1, Math.SQRT1_2, 0, -Math.SQRT1_2]);   // 偏右旋的椭圆
    check('偏振着色: 椭圆偏振按 |S3|/S0 在分光色与圆偏振色之间连续渐变',
      Math.abs(ell.circ - Math.SQRT1_2) < 1e-9 &&
      ell.rgb[1] > 0 && ell.rgb[1] < cr.rgb[1] &&
      ell.rgb[0] > cr.rgb[0] && ell.rgb[0] < c.rgb[0],
      `椭圆 ${ell.rgb.join(',')}（P ${c.rgb.join(',')} · 右旋 ${cr.rgb.join(',')}）`);
    const dim = O.polColorOf([0.02, 0.02, 0, 0]), part = O.polColorOf([1, 0.5, 0, 0]);
    check('偏振着色: 颜色只看分光比，与亮度无关（衰减后颜色不变）',
      dim.rgb.join() === c.rgb.join(), `满亮 ${c.rgb.join(',')} · 弱光 ${dim.rgb.join(',')}`);
    check('偏振着色: 部分偏振保持分光比、往灰方向稀释',
      Math.abs(part.fS - c.fS) < 1e-12 && part.rgb.join() !== c.rgb.join() &&
      Math.abs(part.rgb[0] - part.rgb[1]) < Math.abs(c.rgb[0] - c.rgb[1]),
      `DoP ${part.dop.toFixed(2)} rgb ${part.rgb.join(',')}（全偏振 ${c.rgb.join(',')}）`);
  }
  // ---- 31.2 逐段 Stokes：光线折线每段各记一份，才能"一段一色" ----
  {
    const pol = O.TYPES.polarizer.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, axis: 0, extinction: 0 });
    const w = O.TYPES.waveplate.create({ p1: { x: 60, y: -100 }, p2: { x: 60, y: 100 }, retard: 180, fastAxis: 45 });
    const src = O.TYPES.singleRay.create({ p1: { x: -200, y: 0 }, p2: { x: -100, y: 0 }, brightness: 1 });
    const r = O.trace({ objects: [pol, w, src], settings: { rayDensity: 1, cutoff: 1e-14, maxDepth: 10 } }).rays[0];
    check('偏振着色: 每条光线带逐段 Stokes（segS 长度 = 段数）',
      r.segS && r.segS.length === r.points.length - 1,
      `segS ${r.segS && r.segS.length} · points ${r.points.length}`);
    check('偏振着色: 第 0 段还是自然光（灰）',
      O.polColorOf(r.segS[0]).kind === 'unpolarized', `rgb ${O.polColorOf(r.segS[0]).rgb.join(',')}`);
    check('偏振着色: 过偏振片后变 P（红）',
      O.polColorOf(r.segS[1]).rgb[0] > 250 && O.polColorOf(r.segS[1]).rgb[2] < 5,
      `rgb ${O.polColorOf(r.segS[1]).rgb.join(',')}`);
    check('偏振着色: 过半波片后变 S（蓝）',
      O.polColorOf(r.segS[2]).rgb[2] > 250 && O.polColorOf(r.segS[2]).rgb[0] < 5,
      `rgb ${O.polColorOf(r.segS[2]).rgb.join(',')}`);
  }
  // ---- 31.3 s / p 也能再叠加一个偏振角（不必为了一个角度换成"按角度"模式） ----
  {
    const d = { x: 1, y: 0, z: 0 };
    const az0 = O.polInfo(O.sourceStokes({ polarization: 's' }, d, 1)).az * 180 / Math.PI;
    const az1 = O.polInfo(O.sourceStokes({ polarization: 's', polAngle: 30 }, d, 1)).az * 180 / Math.PI;
    check('偏振: s 叠加 30° 后方位角 = -60°（等价 120°）',
      approx(az0, 90, 1e-9) && approx(az1, -60, 1e-9), `s=${az0.toFixed(1)}° · s+30°=${az1.toFixed(1)}°`);
    const p10 = O.polInfo(O.sourceStokes({ polarization: 'p', polAngle: 10 }, d, 1)).az * 180 / Math.PI;
    check('偏振: p 叠加 10° 后方位角 = 10°', approx(p10, 10, 1e-9), `p+10°=${p10.toFixed(1)}°`);
  }
}

  // ---- 32. 亮度截断：量纲是「相对出射亮度」，不是绝对功率 ----
  /* 绝对功率当阈值时有两个坏毛病：
     · 单条光线的起点 = 总亮度/条数，所以同一个滑块位置在不同射线密度下含义不同；
     · 无损场景里所有光线亮度恒等于起点，滑块一过那个点就「全亮 → 全灭」，成了开关。
     改成与 b0（出射亮度）相比之后，滑块的含义固定为「衰减到原始强度的百分之几」。 */
  {
    const glassBlock = () => O.TYPES.glassBlock.create({
      verts: [{ x: -40, y: -100 }, { x: 40, y: -60 }, { x: 40, y: 60 }, { x: -40, y: 100 }], refIndex: 1.5,
    });
    const scene = (b, dens) => ({
      objects: [O.TYPES.pointSource.create({ x: -260, y: 0, brightness: b, wavelength: 550 }), glassBlock()],
      settings: { rayDensity: dens, cutoff: 1e-4, maxDepth: 40, maxRays: 20000, far: 6000, simulateColors: false },
    });
    const run = (b, dens, cut) => {
      const sc = scene(b, dens);
      if (cut !== undefined) sc.settings.cutoff = cut;
      return O.trace(sc).rays;
    };
    const relOf = (rays) => rays.map(r => O.relBrightness(r));

    // (a) 阈值就是相对阈值的下界：任何密度下都不允许出现比它更弱的终端光线
    let okMin = true, minSeen = 1;
    for (const d of [0.05, 0.1, 1.0]) {
      for (const r of relOf(run(1, d))) { if (r < 1e-4 - 1e-12) okMin = false; minSeen = Math.min(minSeen, r); }
    }
    check('亮度截断: 任何密度下都没有低于阈值的终端光线', okMin, '最弱 ' + minSeen.toExponential(2));

    // (b) 高密度下弱光不该被误杀：旧实现的下界是 cutoff×N（密度 1.0 时 = 5e-2），
    //     4% 反射（4e-2）之外的杂光全被砍光；相对量下最弱值应落在阈值附近而不是 1/N 附近
    const m2 = Math.min(...relOf(run(1, 1.0)));
    check('亮度截断: 高密度下仍保留阈值附近的弱光（不被 1/N 顶掉）',
      m2 < 1e-2 && m2 >= 1e-4, `密度1.0 最弱 ${m2.toExponential(2)}`);

    // (c) 光源亮度只是整体缩放，截断行为不变
    const p1 = relOf(run(1, 0.1)).sort(), p2 = relOf(run(0.02, 0.1)).sort();
    check('亮度截断: 与光源亮度无关（相对量）',
      p1.length === p2.length && p1.every((v, i) => Math.abs(v - p2[i]) < 1e-6),
      `${p1.length} 条 vs ${p2.length} 条`);

    // (d) 无损场景：滑块扫到底也不该把主光路扫没（旧实现在右端会全灭）
    const lossless = (cut) => O.trace({
      objects: [O.TYPES.idealLens.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 })],
      settings: { rayDensity: 0.1, cutoff: cut, maxDepth: 40, maxRays: 20000, far: 6000 },
    }).rays.length;
    const lensOnly = (cut) => {
      const src = O.TYPES.singleRay.create({ p1: { x: -300, y: 40 }, p2: { x: -200, y: 40 }, brightness: 1 });
      const lens = O.TYPES.idealLens.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 });
      return O.trace({ objects: [src, lens], settings: { rayDensity: 0.1, cutoff: cut, maxDepth: 40, maxRays: 20000, far: 6000 } }).rays.length;
    };
    check('亮度截断: 无损光路在滑块最右端仍完整保留', lensOnly(1e-7) === lensOnly(1e-1) && lensOnly(1e-1) > 0,
      `1e-7:${lensOnly(1e-7)} 条 · 1e-1:${lensOnly(1e-1)} 条`);

    // (e) 有衰减时是连续阶梯：阈值抬高，可见光线逐级减少
    const cnt = (cut) => run(1, 0.1, cut).length;
    check('亮度截断: 阈值升高时可见光线单调减少（不是开关）',
      cnt(1e-7) >= cnt(1e-5) && cnt(1e-5) > cnt(1e-3) && cnt(1e-3) >= 1,
      `1e-7:${cnt(1e-7)} · 1e-5:${cnt(1e-5)} · 1e-3:${cnt(1e-3)}`);

    // (f) 每条终端光线都带 b0，绘制层才能用同一个量判断
    check('亮度截断: 每条终端光线都带出射亮度 b0',
      run(1, 0.1).every(r => r.b0 > 0), '缺 b0 会让绘制与追踪判据不一致');

    // (g) 引擎把「丢掉了几条分支」报出来，界面才能显示滑块确实起了作用
    const prunedAt = (cut) => O.trace(scene(1, 0.1).objects ? {
      objects: scene(1, 0.1).objects,
      settings: Object.assign({}, scene(1, 0.1).settings, { cutoff: cut }),
    } : null).pruned;
    check('亮度截断: 引擎回报被截断的分支数（阈值越高丢得越多）',
      prunedAt(1e-7) < prunedAt(1e-2) && prunedAt(1e-2) > 0, `1e-7:${prunedAt(1e-7)} · 1e-2:${prunedAt(1e-2)}`);
  }

  // ---- 33. 角度光源：上下/左右两个张角（3D 是椭圆锥）+ 默认值 + 两点放置 ----
  /* 2D 只看得见「上下张角」那一张扇面；3D 里纵深要单独给一个角度，
     否则一个参数被两处共用，改一边另一边跟着变。
     实现上把纵深分量乘 k = tan(h/2)/tan(v/2)，于是
       面内边界角恰为 v/2、纵深边界角恰为 h/2，且 k=1 时与旧圆锥逐位相同。 */
  {
    const S3 = { rayDensity: 0.4, emit3d: true };
    const D2R = Math.PI / 180;
    // 轴取 +x（rot=90）：面内分量 = dir.y、纵深分量 = dir.z
    const extent = (o) => {
      const rs = O.emit3(o, S3);
      let v = 0, w = 0;
      for (const r of rs) {
        const d = r.dir;
        v = Math.max(v, Math.abs(Math.atan2(d.y, d.x)));
        w = Math.max(w, Math.abs(Math.atan2(d.z || 0, d.x)));
      }
      return { n: rs.length, v: v / D2R, w: w / D2R, sum: rs.reduce((a, r) => a + r.brightness, 0) };
    };

    // (a) 默认上下张角 60°，左右张角与它相等（初始是正圆锥，不意外变扁）
    const def = O.TYPES.angleSource.create({});
    check('角度光源: 默认上下张角 60°', def.spread === 60, String(def.spread));
    check('角度光源: 默认左右张角 = 上下张角（正圆锥）', def.spreadH === 60, String(def.spreadH));

    // (b) 旧场景没有 spreadH ⇒ 取 spread，画面不变
    const legacy = O.TYPES.angleSource.create({ rot: 90, spread: 90 });
    check('角度光源: 旧数据缺 spreadH 时补成 spread', legacy.spreadH === 90, String(legacy.spreadH));

    // (c) k=1 必须与旧实现逐位相同（回归）
    const a1 = O.emit3(O.TYPES.angleSource.create({ rot: 90, spread: 90 }), S3);
    const a2 = O.emit3(O.TYPES.angleSource.create({ rot: 90, spread: 90, spreadH: 90 }), S3);
    check('角度光源: 两个张角相等时与旧圆锥逐位相同',
      a1.length === a2.length && a1.every((r, i) => r.dir.x === a2[i].dir.x && r.dir.y === a2[i].dir.y
        && (r.dir.z || 0) === (a2[i].dir.z || 0)), a1.length + ' 条');

    // (d) 两个方向各按各的角度张开
    const e60 = extent(O.TYPES.angleSource.create({ rot: 90, spread: 60, spreadH: 60 }));
    check('角度光源: 60/60 时上下、左右边界都是 30°',
      Math.abs(e60.v - 30) < 0.5 && Math.abs(e60.w - 30) < 0.5, `上下 ${e60.v.toFixed(2)}° 左右 ${e60.w.toFixed(2)}°`);
    const e6020 = extent(O.TYPES.angleSource.create({ rot: 90, spread: 60, spreadH: 20 }));
    check('角度光源: 60/20 时上下 30°、左右 10°（椭圆锥，不再同角）',
      Math.abs(e6020.v - 30) < 0.5 && Math.abs(e6020.w - 10) < 0.5, `上下 ${e6020.v.toFixed(2)}° 左右 ${e6020.w.toFixed(2)}°`);
    const e12060 = extent(O.TYPES.angleSource.create({ rot: 90, spread: 60, spreadH: 120 }));
    check('角度光源: 60/120 时左右比上下宽（扁盘形锥）',
      Math.abs(e12060.v - 30) < 0.5 && Math.abs(e12060.w - 60) < 0.5, `上下 ${e12060.v.toFixed(2)}° 左右 ${e12060.w.toFixed(2)}°`);

    // (e) 归一化后所有光线落在单位椭圆内，且最外圈贴着椭圆边界
    const norm = (o) => {
      const av = Math.tan(Math.min(89.5, o.spread / 2) * D2R);
      const ah = Math.tan(Math.min(89.5, o.spreadH / 2) * D2R);
      let mx = 0;
      for (const r of O.emit3(o, S3)) {
        const d = r.dir;
        mx = Math.max(mx, Math.hypot(d.y / d.x / av, (d.z || 0) / d.x / ah));
      }
      return mx;
    };
    const o1 = O.TYPES.angleSource.create({ rot: 90, spread: 60, spreadH: 20 });
    check('角度光源: 方向全部落在椭圆截面上（归一化半径 ≤ 1 且贴边）',
      norm(o1) <= 1 + 1e-9 && norm(o1) > 0.9, norm(o1).toFixed(4));

    // (f) 左右张角 0 = 一层平光片：纵深分量严格为 0
    const ef = extent(O.TYPES.angleSource.create({ rot: 90, spread: 60, spreadH: 0 }));
    check('角度光源: 左右张角 0 时全部落在 2D 平面内（一层平光片）',
      ef.w < 1e-9 && Math.abs(ef.v - 30) < 0.5, `上下 ${ef.v.toFixed(2)}° 左右 ${ef.w.toExponential(2)}°`);

    // (g) 2D 扇面只由上下张角决定，改左右张角不动它
    const d2a = O.TYPES.angleSource.create({ x: 0, y: 0, rot: 90, spread: 60 }).emit({ rayDensity: 0.1 });
    const d2b = O.TYPES.angleSource.create({ x: 0, y: 0, rot: 90, spread: 60, spreadH: 10 }).emit({ rayDensity: 0.1 });
    const angOf = (d) => Math.atan2(d.x, d.y) * 180 / Math.PI;
    check('角度光源: 2D 扇面张角 = 上下张角，左右张角不参与',
      Math.abs(angOf(d2a[d2a.length - 1].dir) - angOf(d2a[0].dir) - 60) < 1e-9
      && d2a.every((r, i) => r.dir.x === d2b[i].dir.x && r.dir.y === d2b[i].dir.y),
      (angOf(d2a[d2a.length - 1].dir) - angOf(d2a[0].dir)).toFixed(3) + '°');

    // (h) 亮度守恒与条数不变
    check('角度光源: 椭圆锥总亮度守恒、条数不变',
      Math.abs(e6020.sum - 1) < 1e-9 && e6020.n === Math.round(0.4 * 500)
      && e6020.n === e60.n, `${e6020.n} 条 · 总亮度 ${e6020.sum.toFixed(6)}`);
  }

  // ---- 34. 斜百叶的偏振：每撞一次墙 = 一次镜面反射，参考基必须留在纸面内 ----
  /* 用户现象：「偏振光过方位角 45° 的单层百叶，再加一片检偏器，红色光有的能透过
     有的透不过，甚至红蓝同时被挡住」。查到两处：
       · 管壁明明是镜面，却只把方向折了、没做镜面 Jones（rs=+1、rp=−1），
         于是斜墙把一束纯 P 按入射角"拧"出任意角度 —— 同一束光出来五颜六色；
       · 参考基用「竖直轴投影」当 P 方向，光线一旦被弹出纸面，这个投影整个倒向纵深，
         P/S 语义互换了 —— 颜色反过来，检偏器挡住的光看着还是红的。 */
  {
    const u3 = (x, y, z = 0) => { const L = Math.hypot(x, y, z) || 1; return { x: x / L, y: y / L, z: z / L }; };
    const dot3 = (a, b) => a.x * b.x + a.y * b.y + (a.z || 0) * (b.z || 0);
    const dirOf = (r) => { const p = r.points, a = p[p.length - 2], b = p[p.length - 1];
      return u3(b.x - a.x, b.y - a.y, (b.z || 0) - (a.z || 0)); };

    // (a) 参考基：e1 必须真落在 z=0 里，且始终垂直于光线（含离开纸面的方向）
    let okBasis = true, worst = 0;
    for (const [x, y, z] of [[1, 0, 0], [0.3, -0.9, 0], [0.5, 0.2, 0.7], [0, 0.6, 0.8], [-0.8, 0.1, -0.5]]) {
      const d = u3(x, y, z), B = O.polBasis(d);
      worst = Math.max(worst, Math.abs(B.e1.z));
      if (Math.abs(dot3(B.e1, d)) > 1e-9 || Math.abs(B.e1.z) > 1e-12) okBasis = false;
    }
    check('偏振基: e1 恒在纸面内且垂直于光线（光线离开纸面也一样）', okBasis,
      '最大 |e1.z| = ' + worst.toExponential(2));

    const shot = (az, th, axis) => {
      const t = th * Math.PI / 180;
      const src = O.TYPES.singleRay.create({ p1: { x: 0, y: 300 },
        p2: { x: Math.sin(t) * 300, y: 300 - Math.cos(t) * 300 }, brightness: 1, wavelength: 532 });
      src.polarization = 'p'; src.polAngle = 0;
      const lv = O.TYPES.louver1.create({ p1: { x: -600, y: 0 }, p2: { x: 600, y: 0 },
        thickness: 3, spacing: 0.3, blade: 0, azimuth: az });
      const objs = [src, lv];
      if (axis !== null) objs.push(O.TYPES.polarizer.create({ p1: { x: -900, y: -200 }, p2: { x: 900, y: -200 }, axis, extinction: 0 }));
      const r = O.trace({ objects: objs, settings: { rayDensity: 0.1, cutoff: 1e-9, maxDepth: 40, maxRays: 20000, far: 6000, simulateColors: false } });
      const o = r.rays.filter((x) => x.points.length > 1)[0];
      // 被检偏器挡掉的光线仍然带着「到达检偏器时」的亮度，只是从那里起断掉，
      // 所以判定透过与否要看 escaped（能不能一直走到视口外），不能看 brightness
      return o ? { fS: +O.polColorOf(o.S).fS, b: o.brightness, esc: !!o.escaped, dir: dirOf(o) } : null;
    };

    // (b) 方位角 0：百叶对偏振中性 —— 一束 P 不论入射角，出来还是 P
    let flatKeepP = true;
    for (const th of [5, 10, 20, 35, 50]) { const s = shot(0, th, null); if (!s || s.fS > 1e-6) flatKeepP = false; }
    check('单层百叶: 方位角 0° 对偏振中性（任何入射角出来都还是 P）', flatKeepP);

    // (c) 方位角 45：撞一次墙 = 45° 镜面 → 面内 P 转成垂直纸面；且与入射角无关
    let diagOK = true, det = [];
    for (const th of [5, 10, 35, 50]) {
      const s = shot(45, th, null);
      det.push(th + '°:' + (s ? s.fS.toFixed(2) : 'x'));
      if (s && Math.abs(s.dir.z) > 0.05 && s.fS < 0.999) diagOK = false;
    }
    check('单层百叶: 方位角 45° 的弹跳光一律变 S（不再随入射角变出杂色）', diagOK, det.join(' '));

    // (d) 颜色必须与实际透过率一致：蓝 ⇔ 被 0° 检偏挡住、被 90° 放行
    // 按 p1 排条，此处 10° 跨 2 格，20° 跨 3 格，两种检偏结果都验。
    const red = shot(45, 10, null), r0 = shot(45, 10, 0), r90 = shot(45, 10, 90);
    check('单层百叶: 偶次反射仍是 P，0° 检偏通过', red.fS < 1e-8 && r0.esc && !r90.esc);
    const blue = shot(45, 20, null), p0 = shot(45, 20, 0), p90 = shot(45, 20, 90);
    check('单层百叶: 颜色与检偏结果一致（蓝 ⇔ 只透 90°）',
      !!blue && blue.fS > 0.999 && p0 && !p0.esc && p90 && p90.esc,
      `fS=${blue ? blue.fS.toFixed(2) : 'x'} 过0°=${p0 ? (p0.esc ? '通过' : '挡住') : 'x'} 过90°=${p90 ? (p90.esc ? '通过' : '挡住') : 'x'}`);

    // (e) 不变量：只要出射回到纸面，偏振就必须还是 P（方位角任意）
    let inv = true, bad = [];
    for (const az of [0, 30, 45, 60, 90]) {
      for (const off of [-1.2, -0.4, 0.4, 1.2]) {
        const src = O.TYPES.singleRay.create({ p1: { x: off, y: 300 }, p2: { x: off + 40, y: 300 - 30 }, brightness: 1, wavelength: 532 });
        src.polarization = 'p'; src.polAngle = 0;
        const lv = O.TYPES.louver1.create({ p1: { x: -600, y: 0 }, p2: { x: 600, y: 0 }, thickness: 3, spacing: 0.3, azimuth: az });
        const r = O.trace({ objects: [src, lv], settings: { rayDensity: 0.1, cutoff: 1e-9, maxDepth: 40, maxRays: 20000, far: 6000 } });
        const o = r.rays.find((x) => x.points.length > 1);
        if (!o) continue;
        const z = Math.abs(dirOf(o).z), f = O.polColorOf(o.S).fS;
        if (z < 1e-6 && f > 1e-6) { inv = false; bad.push(`方位${az} 面内却 fS=${f.toFixed(2)}`); }
      }
    }
    check('单层百叶: 回到纸面的光线一律仍是 P（偶数次弹跳不该留下杂色）', inv, bad.slice(0, 3).join(' · '));

    // (f) 正交百叶同理：两族各翻一次 = 面内镜像，偏振不能莫名变蓝
    let ok2 = true, det2 = [];
    for (const off of [-1.2, -0.4, 0.4, 1.2]) {
      const src = O.TYPES.singleRay.create({ p1: { x: off, y: 300 }, p2: { x: off + 40, y: 270 }, brightness: 1, wavelength: 532 });
      src.polarization = 'p'; src.polAngle = 0;
      const lv = O.TYPES.louver.create({ p1: { x: -600, y: 0 }, p2: { x: 600, y: 0 }, thickness: 3, spacing: 0.3, azimuth: 45 });
      const r = O.trace({ objects: [src, lv], settings: { rayDensity: 0.1, cutoff: 1e-9, maxDepth: 40, maxRays: 20000, far: 6000 } });
      const o = r.rays.find((x) => x.points.length > 1);
      if (!o) continue;
      const z = Math.abs(dirOf(o).z), f = O.polColorOf(o.S).fS;
      det2.push(`z=${z.toFixed(2)} fS=${f.toFixed(2)}`);
      if (z < 1e-6 && f > 1e-6) ok2 = false;
    }
    check('正交百叶: 回到纸面的光线仍是 P（斜置不改变面内偏振）', ok2, det2.join(' · '));
  }

// ---- 35. 主循环 FIFO：head 游标必须与旧 Array.shift() 结果逐位相同 ----
/* 这是 B1 的回归护栏：把当前源码里的游标版就地替换回 shift() 版，
   在独立的 vm 上下文里跑出第二份引擎，同一场景对比整份 rays JSON。
   只要出队顺序变了一点点（BFS 变 DFS、分支前后颠倒），这里立刻红。 */
{
  const fs = require('fs'), path = require('path'), vm = require('vm');
  const src = fs.readFileSync(path.join(__dirname, 'optics.js'), 'utf8');
  const oldSrc = src
    .replace('while (head < queue.length && n < maxRays)', 'while (queue.length && n < maxRays)')
    .replace('const r = queue[head++];', 'const r = queue.shift();');
  check('主循环: 参考实现确实换回了 shift()（护栏自身有效）',
    oldSrc !== src && oldSrc.includes('const r = queue.shift();') && oldSrc.includes('while (queue.length && n < maxRays)'));

  const mod = { exports: {} };
  vm.runInNewContext(oldSrc, { module: mod, exports: mod.exports, console }, { filename: 'optics.shift.js' });
  const Oshift = mod.exports;

  const buildScene = (maxRays) => {
    const objects = [];
    for (let i = 0; i < 8; i++) {
      objects.push(O.TYPES.pointSource.create({ x: -300 + i * 20, y: -140 + i * 35, brightness: 1, wavelength: 550 }));
    }
    // 玻璃块每次命中都会分出反射 + 透射两支，把队列撑深，才测得出顺序差异
    for (const dx of [-60, 40, 140]) {
      objects.push(O.TYPES.glassBlock.create({
        verts: [{ x: dx - 25, y: -160 }, { x: dx + 25, y: -160 }, { x: dx + 25, y: 160 }, { x: dx - 25, y: 160 }],
        refIndex: 1.5,
      }));
    }
    return {
      objects,
      settings: { rayDensity: 0.12, cutoff: 1e-7, maxDepth: 40, maxRays, far: 6000, simulateColors: false },
    };
  };
  const digest = (res) => JSON.stringify({ n: res.rayCount, pruned: res.pruned, rays: res.rays });

  const sc = buildScene(20000);
  const a = O.trace(sc), b = Oshift.trace(sc);
  check('主循环: 2 万条预算内 rays 与旧 shift() 逐位相同',
    digest(a) === digest(b), `rayCount ${a.rayCount}/${b.rayCount} · rays ${a.rays.length}/${b.rays.length}`);
  check('主循环: 分支场景确实把队列撑起来了（不是空测）',
    a.rayCount > 2000 && a.rays.length > 500, `rayCount=${a.rayCount} rays=${a.rays.length}`);

  // 预算打满时同样不能改出队顺序（退出条件从 queue.length 改成 head < queue.length 也要等价）
  const sc2 = buildScene(7000);
  check('主循环: 预算打满时两者仍逐位相同',
    digest(O.trace(sc2)) === digest(Oshift.trace(sc2)));
}

// ---- 36. 光线预算：打满时回报 truncated / budget，不再静默丢分支 ----
{
  const build = (maxRays) => {
    const objects = [];
    for (let i = 0; i < 6; i++) {
      objects.push(O.TYPES.pointSource.create({ x: -280 + i * 30, y: -120 + i * 45, brightness: 1, wavelength: 550 }));
    }
    objects.push(O.TYPES.glassBlock.create({
      verts: [{ x: -40, y: -150 }, { x: 40, y: -150 }, { x: 40, y: 150 }, { x: -40, y: 150 }], refIndex: 1.5,
    }));
    return { objects, settings: { rayDensity: 0.12, cutoff: 1e-4, maxDepth: 40, maxRays, far: 6000 } };
  };
  const tiny = O.trace(build(200));
  const roomy = O.trace(build(20000));
  check('预算: 打满时 rayCount 正好等于上限', tiny.rayCount === 200, 'rayCount=' + tiny.rayCount);
  check('预算: 打满时 truncated > 0，且随预算放宽降为 0',
    tiny.truncated > 0 && roomy.truncated === 0, `200→${tiny.truncated} · 20000→${roomy.truncated}`);
  check('预算: 回报 budget 即本次生效的上限',
    tiny.budget === 200 && roomy.budget === 20000);
  check('预算: truncated 与 pruned 是两个独立计数（弱光截断不等于预算截断）',
    typeof tiny.truncated === 'number' && typeof tiny.pruned === 'number' && tiny.rayCount === tiny.budget);
  check('预算: 3D 追踪同样回报（共用主循环）',
    O.trace3(build(200)).truncated > 0 && O.trace3(build(200)).budget === 200);
}

/* 现实增强。用独立的平面镜路径逐次复核两种百叶。 */
{
  const make = (type, p) => O.TYPES[type].create(p);
  const root = Math.sqrt(3);
  const hit = { point: { x: 0.5, y: 0 }, normal: { x: 0, y: 1 } };
  const ray = (S, dir = { x: 0.5, y: -root / 2 }, wavelength = 550) =>
    ({ S, dir, wavelength, brightness: S[0], depth: 0 });
  const on = { settings: { polRealistic: true } }, off = { settings: { polRealistic: false } };
  const same = (a, b) => a.every((x, j) => approx(x, b[j], 1e-10));
  const horizontal = { p1: { x: -10, y: 0 }, p2: { x: 10, y: 0 }, spacing: 1, azimuth: 0 };
  const right = [1, 0, 0, -1], linear = [1, 0, 1, 0], natural = [1, 0, 0, 0];
  const al = O.aluminumIndex(550);
  check('铝光谱：550 nm 插值、边界和缺省值', approx(al.re, 1.015191782, 1e-8)
    && approx(al.im, 6.627283, 1e-5) && O.aluminumIndex(800).im === 8.3866 && O.aluminumIndex().re === al.re);
  const mirror = (r, normal, medium = 1.5) => {
    const N = O.aluminumIndex(r.wavelength);
    return O.mirrorInteract(r, { point: hit.point, normal }, { refIndex: 0,
      metalN: N.re / medium, metalK: N.im / medium }, on)[0];
  };
  const X = { x: 1, y: 0 };
  for (const type of ['louver1', 'louver']) {
    const plate = (count, wallMedium) => make(type, { ...horizontal, thickness: count * root, wallMedium });
    const single = plate(1).interact(ray(right), hit, on)[0];
    check(type + '：60° 玻璃到铝，单次反射的功率与旋向', approx(single.brightness, 0.86349376568635, 1e-10)
      && approx(single.S[3] / single.S[0], 0.803881142225, 1e-10));
    const ideal = plate(1).interact(ray(right), hit, off)[0];
    check(type + '：关闭增强保持 0.96 与纯圆翻转', same(ideal.S, [0.96, 0, 0, 0.96]));
    check(type + '：直通光不变', same(plate(0.1).interact(ray(linear), hit, on)[0].S, linear));
    let consistent = true;
    for (const S of [right, linear, [1, 1, 0, 0], [1, -1, 0, 0], natural, [1, 0.2, 0.3, -0.4]]) {
      for (const n of [1, 1.5]) for (const wl of [450, 550, 650]) for (const count of [1, 2, 3, 12]) {
        let r = ray(S, undefined, wl);
        const out = plate(count, n).interact(r, hit, on)[0], layer = out.louver.layers[0];
        consistent &&= layer.count === count;
        for (let j = 1; j <= count; ++j) {
          r = mirror(r, X, n);
          consistent &&= same(O.louverReflection(layer, j).S, r.S);
        }
        consistent &&= same(out.S, r.S) && dist(out.dir, r.dir) < 1e-10
          && approx(out.bs + out.bp, out.S[0], 1e-10) && out.S[0] <= S[0] + 1e-12;
      }
    }
    check(type + '：每次撞壁与逐面反射一致，含部分偏振、自然光、两种介质和三个波长', consistent);
    const grazing = plate(1).interact(ray(right, { x: 0.1, y: -Math.sqrt(0.99) }), hit, on)[0];
    check(type + '：窄角直通不衰减', grazing.S[0] === 1 && grazing.louver.layers[0].count === 0);
    const src = make('singleRay', { p1: { x: -0.5, y: root }, p2: hit.point, polarization: 'circular' });
    for (const dim3 of [false, true]) {
      const r = O.trace({ ...on, objects: [src, plate(1)], dim3 }).rays[0];
      check(type + (dim3 ? ' 3D' : ' 2D') + '：追迹传递增强开关并在事件里保留撞壁数',
        same(r.S, single.S) && r.events[0].louver.layers[0].count === 1);
    }
  }
  const cross = make('louver', { ...horizontal, azimuth: 45, thickness: 2 * Math.SQRT2 });
  const normals = [norm({ x: 1, y: 0, z: 1 }), norm({ x: -1, y: 0, z: 1 })];
  for (const sign of [1, -1]) {
    const input = ray([1, 0.6, 0, -0.8], norm({ x: sign, y: -sign }));
    const out = cross.interact(input, hit, on)[0];
    const order = sign > 0 ? [1, 2] : [2, 1];
    let expected = input;
    for (const i of order) for (let j = 0; j < 2; ++j) expected = mirror(expected, normals[i - 1]);
    check('正交百叶：两层各反射两次，顺序 ' + order.join(' → '),
      out.louver.layers.every((l, j) => l.index === order[j] && l.count === 2)
      && same(out.S, expected.S) && !same(out.S, input.S));
  }
  for (const type of ['louver1', 'louver']) {
    const many = make(type, { ...horizontal, thickness: 1024 * root });
    const dim = many.interact(ray(right), hit, on)[0];
    check(type + '：超过 400 次仍按实际次数复乘', dim?.louver.layers[0].count === 1024
      && dim.brightness >= 0 && dim.brightness < 1e-13);
  }
  // 斜壁有可能从前表面折返。不折射时两种偏振模式应得到同一条几何光路。
  let slabOK = true;
  for (const blade of [-48, -11, 0, 27, 65]) for (const azimuth of [0, 17, 45]) {
    const plate = make('louver1', { ...horizontal, blade, azimuth, thickness: 19.31 });
    for (const a of [-62, -25, 0, 37, 70]) {
      const d = a * Math.PI / 180, src = ray(right, { x: Math.sin(d), y: -Math.cos(d) });
      const e3 = { x: 0, y: 0, z: 1 };
      const ref = O.louver1Interact(src, hit, plate, e3, off)[0];
      const out = O.louver1Interact(src, hit, plate, e3, on)[0];
      slabOK &&= !!out && !!ref && out.louver.layers[0].count === ref.louver.layers[0].count
        && dist(out.origin, ref.origin) < 1e-8 && dist(out.dir, ref.dir) < 1e-8;
    }
  }
  check('单层百叶：不折射时两种偏振模式的计数、出射方向与出射点一致', slabOK);

  const qwp = make('waveplate', { ...horizontal, fastAxis: 45, retard: 90 });
  const normal = { x: 0, y: -1 };
  for (const wl of [450, 550, 650]) {
    const r = ray([1, -1, 0, 0], normal, wl);
    const delta = 90 * 550 / wl;
    const t = qwp.interact(r, hit, on)[0], ideal = qwp.interact(r, hit, off)[0];
    check('波片：' + wl + ' nm 法向延迟按设计波长换算，理想模式保持 90°',
      approx(t.waveplate.retard, delta, 1e-9) && approx(t.S[3], -Math.sin(delta * Math.PI / 180), 1e-10)
      && approx(ideal.S[3], -1, 1e-10) && approx(t.S[0], 1, 1e-12));
  }
  const oblique = ray(linear);
  const expectedCos = Math.sqrt(1 - 0.25 / 2.25);
  for (const opticAxis of ['slow', 'fast']) {
    const p = make('waveplate', { ...horizontal, retard: 90, fastAxis: 0, opticAxis });
    const v = p.interact(oblique, hit, on)[0];
    const delta = 90 * (opticAxis === 'fast' ? expectedCos : 1 / expectedCos);
    check('波片：30° 斜入射，晶体光轴 ' + opticAxis, approx(v.waveplate.angle, 30, 1e-10)
      && approx(v.waveplate.retard, delta, 1e-10) && approx(v.S[3], -Math.sin(delta * Math.PI / 180), 1e-10));
  }
  const custom = make('waveplate', { ...horizontal, designWavelength: 630, plateIndex: 1.7, retard: 90 });
  const obs = O.waveplateResponse(custom, oblique.dir, 630);
  check('波片：自设设计波长与片内折射率生效', approx(obs.retard, 90 / Math.sqrt(1 - 0.25 / 1.7 ** 2), 1e-9));
  const invalid = make('waveplate', { ...horizontal, designWavelength: 0, plateIndex: 0, retard: 90 });
  check('波片：旧场景缺省值和无效折射率不会产生非数', Number.isFinite(
    O.waveplateResponse(invalid, { x: 1, y: 0 }, 0).retard));
  const source = make('singleRay', { p1: { x: 0, y: 12 }, p2: { x: 0, y: 1 }, wavelength: 450, polarization: 's' });
  for (const dim3 of [false, true]) {
    const trace = (s) => O.trace({ objects: [source, qwp], settings: { defaultWavelength: 550,
      polRealistic: true, polColor: true, ...s }, dim3 }).rays[0];
    const bySource = trace({ sourceWavelengths: true }), byDefault = trace({}), old = trace({ polRealistic: false, sourceWavelengths: true });
    check('波片：偏振着色可单独读取源波长，' + (dim3 ? '3D' : '2D'),
      bySource.wavelength === 450 && approx(bySource.events[0].waveplate.retard, 110, 1e-9)
      && byDefault.wavelength === 550 && old.wavelength === 550 && !old.events[0].waveplate);
  }
}

// ---- 整屏发光与薄膜 ----
{
  const { add, mul, dot, sub, norm, dist } = O.vec;
  const make = (type, data) => O.TYPES[type].create(data);
  const dir = (a, axis = 0) => {
    const ang = a * Math.PI / 180, az = axis * Math.PI / 180;
    return { x: Math.sin(ang) * Math.cos(az), y: -Math.cos(ang), z: Math.sin(ang) * Math.sin(az) };
  };
  const film = make('controlFilm', { axis: 0 });
  const t = (a, axis) => O.controlResponse(film, dir(a, axis)).transmission;
  check('吸收式控光膜 | 正入射、48° 全角、边沿截止', t(0) === 1 && t(-24) === 0 && t(24) === 0 && t(26) === 0);
  const q = a => Math.sin(a * Math.PI / 180) / Math.sqrt(2.25 - Math.sin(a * Math.PI / 180) ** 2);
  check('吸收式控光膜 | 折射率 1.5 下的走离衰减', approx(t(12), 1 - q(12) / q(24), 1e-12) && t(20) < t(12));
  check('吸收式控光膜 | 栅线方向不受单轴限角', t(55, 90) === 1);
  film.axis = 90;
  check('吸收式控光膜 | 旋转 90° 后改限纵深', t(55, 90) === 0 && t(55) === 1);
  Object.assign(film, { axis: 37, bias: 15, peak: 0.81 });
  check('吸收式控光膜 | 正偏角移峰，边界 -9° 和 39°', t(-9, 37) === 0 && t(39, 37) === 0 &&
    approx(t(15, 37), 0.81, 1e-12) && t(0, 37) < 0.81);
  const d = dir(20, 37);
  check('吸收式控光膜 | 反向沿原光路透过率一致', approx(O.controlResponse(film, mul(d, -1)).transmission, t(20, 37), 1e-12));
  film.bias = -15;
  check('吸收式控光膜 | 负偏角', approx(t(-15, 37), 0.81) && !t(15, 37));
  Object.assign(film, { axis: 0, bias: 0, peak: 0.5 });
  const src = make('singleRay', { p1: { x: 0, y: 160 }, p2: { x: 0, y: 0 }, polarization: 'circular' });
  const trace = (objects, dim3 = true, settings = {}) => O.trace({
    objects, dim3, settings: { defaultWavelength: 550, ...settings },
  });
  for (const mode of [false, true]) {
    const r = trace([src, film], mode).rays[0];
    check('控光膜 | 只衰减，不转向或改变归一化 Stokes，' + (mode ? '3D' : '2D'),
      r.escaped && approx(r.brightness, 0.5, 1e-10) && r.S.every((x, i) => approx(x, r.segS[0][i] * 0.5, 1e-10))
      && approx(r.points[2].x, 0) && approx(r.events[0].film.transmission, 0.5));
  }
  film.peak = 0;
  check('控光膜 | 完全吸收时记录零透过率', !trace([src, film]).rays[0].escaped && trace([src, film]).rays[0].events[0].film.transmission === 0);
  film.enabled = false;
  check('控光膜 | 原地停用立即透过', trace([src, film]).rays[0].events.length === 0);

  const mask = make('windowFilm', { panelWidth: 200, offsetU: 12, offsetV: -18, windowHeight: 40, windowWidth: 60 });
  function shot(x, z) {
    const source = make('singleRay', { p1: { x, y: 30 }, p2: { x, y: -10 }, polarization: 's' });
    source.z = z;
    return trace([source, mask]).rays[0];
  }
  check('开窗膜 | 窗口中心与边界无损透明', shot(12, -18).escaped && shot(-8, 12).brightness === 1 && shot(-8, 12).escaped);
  check('开窗膜 | U 和 V 两轴的黑框都能吸收', !shot(32.1, -18).escaped && !shot(12, -48.1).escaped);
  check('开窗膜 | 有限膜面允许绕边', shot(12, 101).events.length === 0 && shot(151, 0).events.length === 0);
  mask.panelWidth = 250;
  check('开窗膜 | 不移动中心即改变纵深', !shot(12, 101).escaped);
  Object.assign(mask, { shape: 'trapezoid', endWidth: 20 });
  check('开窗膜 | 梯形近端、中部、远端', shot(-8, 10).escaped && shot(12, 2).escaped && !shot(32, -7).escaped
    && approx(O.windowWidthAt(mask, 12), 40));
  mask.offsetV = 140;
  check('开窗膜 | 边缘裁切及越界', O.windowOutline(mask).every(([u, v]) => Math.abs(v) <= 125 + 1e-8) && !shot(0, 0).escaped);
  mask.offsetV = 200;
  check('开窗膜 | 完全移出时无窗口', O.windowOutline(mask).length === 0 && !shot(0, 0).escaped);
  mask.enabled = false;
  check('开窗膜 | 停用后无命中', shot(0, 0).events.length === 0);
  Object.assign(mask, { enabled: true, p1: { x: 0, y: -20 }, p2: { x: 0, y: 20 } });
  check('开窗膜 | 等中心旋转使光线改为与膜平行', shot(0, 0).events.length === 0);
  Object.assign(mask, { p1: { x: -55, y: 1 }, p2: { x: 55, y: 1 }, tiltX: 26, tiltY: -22,
    spin: 58, z: 19, offsetU: 12, offsetV: 16, windowHeight: 10, windowWidth: 20, shape: 'rect' });
  const f = O.panelFrame(mask, true);
  const shoot = (u, v) => {
    const p = O.panelPoint(f, u, v), a = sub(p, mul(f.n, 60));
    const h = O.intersect3(mask, a, f.n);
    if (!h) return null;
    O.proxy3(mask).interact({ dir: f.n, S: [1, 0, 1, 0], brightness: 1, depth: 0 }, h);
    return h.film;
  };
  const center = shoot(12, 16);
  check('开窗膜 | 三轴姿态下按真实局部坐标判定窗口', center?.transmission === 1 && approx(center.u, 12)
    && approx(center.v, 16) && !shoot(12, 27).transmission && !shoot(18, 16).transmission && !shoot(12, 130));

  const screen = make('lcdSource', { cols: 8, rows: 5, samples: 16, brightness: 1.3, panelWidth: 120,
    wavelength: 460, polAngle: 12, spread: 80, spreadH: 50 });
  Object.assign(screen, { tiltX: 17, tiltY: 36, spin: -31, z: 26 });
  const sf = O.panelFrame(screen, true);
  const cfg = { polRealistic: true, sourceWavelengths: true };
  const seeds = O.emit3(screen, cfg);
  const sum = arr => arr.reduce((s, p) => s + p.brightness, 0);
  const dirs = seeds.map(s => s.dir);
  check('LCD | 8×5 个位置，每点 16 个方向', seeds.length === 640 && new Set(seeds.map(s => s.origin)).size === 40);
  check('LCD | 所有发光点位于经过姿态变换的屏内', seeds.every(s => {
    const v = sub(s.origin, sf.c);
    return Math.abs(dot(v, sf.n)) < 1e-8 && Math.abs(dot(v, sf.u)) < 45 && Math.abs(dot(v, sf.v)) < 60;
  }));
  check('LCD | 单面发光，张角沿两局部轴独立受限', dirs.every(d => dot(d, sf.n) > 0
    && Math.abs(dot(d, sf.u) / dot(d, sf.n)) <= Math.tan(40 * Math.PI / 180) + 1e-8
    && Math.abs(dot(d, sf.v) / dot(d, sf.n)) <= Math.tan(25 * Math.PI / 180) + 1e-8));
  check('LCD | 默认 S 叠加角度后与同轴检偏片相容', seeds.every(s => {
    const a = O.axisOnWave(O.proxy3(screen), 102, s.dir);
    const S = O.polRot(s.S, O.polAngleOf(s.dir, a));
    return approx(S[1], s.brightness, 1e-10) && Math.abs(S[2]) < 1e-10 && s.wavelength === 460;
  }));
  const plane = O.emit3(screen, { emit3d: false });
  check('LCD | 2D 与关闭立体发光的 3D 均取中剖面', plane.length === 80 && screen.emit(cfg).length === 80
    && plane.every(s => Math.abs(dot(s.dir, sf.v)) < 1e-10 && Math.abs(dot(sub(s.origin, sf.c), sf.v)) < 1e-9));
  screen.flip = true;
  check('LCD | 反向发光', O.emit3(screen, cfg).every(s => dot(s.dir, sf.n) < 0));
  Object.assign(screen, { rows: 12, cols: 17, samples: 100 });
  const capped = O.emit3(screen, { maxRays: 4000 });
  check('LCD | 限采保持整屏覆盖、白场总功率守恒', new Set(capped.map(s => s.origin)).size === 204 && capped.length <= 800 &&
    [seeds, plane, capped].every(arr => approx(sum(arr), 1.3, 1e-9)));
  Object.assign(screen, { rows: 2, cols: 2, samples: 5, pattern: 'image', spread: 0, spreadH: 0,
    image: { w: 2, h: 2, rgb: [0, 0xff0000, 0x00ff00, 0x0000ff] } });
  const pixels = O.emit3(screen, cfg);
  check('LCD | 黑像素不发光，彩色像素按亮度加权，平行光每点只发一条', pixels.length === 3 &&
    pixels[1].brightness > pixels[0].brightness && pixels[0].brightness > pixels[2].brightness && approx(sum(pixels), 1.3 / 4, 1e-10));
  screen.pattern = 'checker';
  check('LCD | 棋盘图案只由白格发光', O.emit3(screen, cfg).length === 2);

  const pixel = make('lcdSource', { p1: { x: -0.77, y: 9 }, p2: { x: 1.23, y: 11 },
    cols: 1, rows: 1, spread: 0, spreadH: 0 });
  const board = make('louver', { p1: { x: -50.135, y: 0 }, p2: { x: 50.135, y: 0 }, thickness: 1 });
  for (const [azimuth, spacing, hits, focus] of [[45, Math.SQRT1_2, '1,1', true],
    [0, 0.5, '2,0', false], [0, 1, '1,0', false], [45, Math.SQRT1_2 / 3, '3,3', true]]) {
    Object.assign(board, { azimuth, spacing });
    const r = trace([pixel, board], true, cfg);
    check('空中像 | 两层各反射 ' + hits + ' 次', r.rays[0].events[0].louver.layers.map(l => l.count).join(',') === hits &&
      (focus ? r.lcd.focused === 1 && dist(r.lcd.points[0].p, { x: 0.23, y: -10 }) < 1e-8 :
        r.lcd.stray === 1 && r.lcd.points.length === 0));
  }
  const black = make('windowFilm', { p1: { x: -40, y: -1 }, p2: { x: 40, y: -1 }, windowWidth: 0 });
  const covered = trace([pixel, board, black], true, cfg);
  check('空中像 | 黑框挡住后不得显示对称像点', !covered.lcd.lit && covered.lcd.blocked === 1 && !covered.rays[0].escaped);
  const bypass = trace([pixel], true, cfg);
  check('空中像 | 绕板光单独计数', bypass.lcd.missed === 1 && !bypass.lcd.lit && bypass.lcd.stray === 1);
  const maxDepth = trace([pixel, board], true, { maxDepth: 1 });
  check('空中像 | 达到最大深度时不计为汇聚光', !maxDepth.lcd.lit && maxDepth.lcd.blocked === 1);
  const coat = make('controlFilm', { p1: pixel.p1, p2: pixel.p2, peak: 0.5 });
  const coat2 = make('controlFilm', { ...coat });
  const outer = make('windowFilm', { p1: board.p1, p2: board.p2 });
  for (const is3 of [true, false]) {
    const layers = trace([pixel, outer, coat, board, coat2], is3, cfg).rays[0];
    check('贴合 | LCD 多层膜与百叶共面开窗按光路处理，' + (is3 ? '3D' : '2D'),
      layers.events.map(e => e.obj.type).join(',') === 'controlFilm,controlFilm,louver,windowFilm' &&
      approx(layers.segS[2][0], 0.25, 1e-12) && layers.escaped);
  }
  outer.windowWidth = 0;
  check('贴合 | 共面的黑框不能被跳过', trace([pixel, outer, board], true, cfg).lcd.blocked === 1);
  const pattern = make('lcdSource', { rows: 4, cols: 4, samples: 8 });
  const white = O.emit3(pattern, cfg);
  pattern.pattern = 'checker';
  const checkers = O.emit3(pattern, cfg);
  check('LCD | 修改邻格不改变其他格的出光方向', checkers.every((s, i) =>
    dist(s.dir, white[s.lcd.index * 8 + i % 8].dir) < 1e-10));
  const mini = make('lcdSource', { rows: 1, cols: 1, pattern: 'image',
    image: { w: 2, h: 2, rgb: [0xffffff, 0, 0, 0] } });
  check('LCD | 按像素覆盖面积缩小图片', O.lcdGrid(mini, {}, true).points[0].color.join(',') === '64,64,64');
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
