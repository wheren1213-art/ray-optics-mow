/* node test_eye.js。独立核对有限瞳孔、分类、入瞳路径、能量及膜片组合。 */
'use strict';
const assert = require('node:assert/strict');
const O = require('./optics.js'), E = require('./eye.js');
const { add, sub, mul, dot, norm, dist } = O.vec;
const make = (k, p = {}) => O.TYPES[k].create(p);
const approx = (a,b,eps=1e-7) => assert.ok(Math.abs(a - b) <= eps, a + ' ≠ ' + b);
let tests = 0;
function check(name, fn) { fn(); tests++; console.log('  PASS  ' + name); }
const small = { width: 128, height: 80, samples: 4 };
const chart = { width: 224, height: 140, samples: 8 };
const field = (objects, eye = E.defaults(objects), opts = small, settings = {}) =>
  E.render({ objects, settings: { emit3d: true, polRealistic: true, ...settings } }, eye, opts);
const vertical = x => ({ p1: { x, y: -400 }, p2: { x, y: 400 } });
const screen = make('lcdSource', { ...vertical(0), panelWidth: 800, spread: 120, spreadH: 120 });
const front = E.defaults([screen]);
const f = E.frame(front);

check('向下为 +Y，摄像机三个方向正交', () => {
  approx(dot(f.down, { x:0, y:1, z:0 }), 1);
  for (const v of [f.forward, f.down, f.right]) approx(dot(v, v), 1);
  approx(dot(f.forward, f.down), 0); approx(dot(f.forward, f.right), 0); approx(dot(f.down, f.right), 0);
});
check('任意偏航俯仰下反投影与正向入瞳互逆', () => {
  for (const yaw of [-170, -17, 0, 83, 180]) for (const pitch of [90, -90, -23, 45]) {
    const cam = E.frame({ ...front, yaw, pitch, focus: 350 });
    for (const [x,y] of [[0,0],[1,1],[-1.8,0.25],[0,-2]]) {
      const { origin, dir } = E.cameraRay(cam, 0.12, -0.19, x, y);
      const a = add(origin, mul(dir, 120)), b = sub(origin, mul(dir, 20));
      const p = E.pupilHit(cam, a, b);
      assert.ok(p); approx(p.u, 0.12); approx(p.v, -0.19); approx(dist(p.point, origin), 0);
      assert.equal(E.pupilHit(cam, b, a), null);
      assert.equal(E.pupilHit(cam, a, add(origin, dir)), null);
    }
  }
});
check('圆孔边界、孔外、平行与反向光', () => {
  const hit = (y,z) => E.pupilHit(f, { x:0, y, z }, { x:800, y, z });
  assert.ok(hit(0,2)); assert.ok(!hit(1.5,1.5)); assert.ok(!hit(2.001,0));
  assert.ok(!E.pupilHit(f,{x:500,y:0},{x:500,y:50}));
});
check('调焦距离正确时孔边和孔心重合，离焦时分开', () => {
  const pos = (focus, y) => E.pupilHit(E.frame({ ...front, focus }), { x:0,y:0 }, { x:500, y }).v;
  approx(pos(500,2), pos(500,0));
  approx(pos(250,2) - pos(250,0), 0.004);
});
check('直视均匀屏时瞳孔直径加倍，通量约为四倍', () => {
  const power = diameter => field([screen], { ...front, diameter }).totals[0][2];
  approx(power(4) / power(2), 4, 0.001); approx(power(8) / power(4), 4, 0.002);
});
check('眼睛背向、LCD 背面、遮挡及零亮度均不生成伪像', () => {
  assert.equal(field([screen], { ...front, yaw: 0 }).totals[0][2], 0);
  assert.equal(field([{ ...screen, flip:true }], front).totals[0][2], 0);
  assert.equal(field([screen, make('blocker', vertical(150))]).totals[0][2], 0);
  assert.equal(field([{ ...screen, brightness:0 }]).totals[0][2], 0);
});
check('图卡颜色随 LCD 像素投射，黑场无亮度', () => {
  const rgb = [0xff0000,0x00ff00,0,0x0000ff];
  const r = field([{ ...screen, pattern:'image', image:{ w:2, h:2, rgb } }]);
  const bytes = E.pixels(r, 0, 'all');
  const at = (x,y) => Array.from(bytes.slice((y*r.width+x)*4, (y*r.width+x)*4+3)).map(c => c > 0);
  assert.deepEqual(at(10,15), [false,true,false]); assert.deepEqual(at(98,15), [true,false,false]);
  assert.deepEqual(at(10,68), [false,false,true]); assert.deepEqual(at(98,68), [false,false,false]);
});

check('角度限制按屏幕两轴分别裁切', () => {
  const aperture = args => field([{ ...screen, ...args }]).totals[0][2];
  const all = aperture({}), narrow = aperture({ spread:9 }), both = aperture({ spread:9, spreadH:7 });
  assert.ok(all > narrow && narrow > both && both > 0);
});
check('有限遮光膜与偏心窗口，膜外光可以绕行', () => {
  const w = make('windowFilm',{ ...vertical(150), panelWidth:800, windowHeight:0 });
  const test = opts => field([screen, { ...w, ...opts }]).totals;
  const black = test({}); assert.equal(black[2][2], 0); assert.ok(black[0][2] > 0);
  const bypass = test({ panelWidth:30 }); assert.ok(bypass[2][2] > 0 && bypass[2][2] < black[0][2]);
  const open = test({ windowHeight:100, windowWidth:110 });
  assert.ok(open[2][2] > 0); assert.equal(test({ windowHeight:100, offsetV:350 })[2][2], 0);
});
check('控光膜峰值与共面叠层，仅作用一次并保留混合开关', () => {
  const film = make('controlFilm',{ ...vertical(0), panelWidth:800, viewAngle:132, peak:0.7 });
  const a = field([screen, film]), b = field([screen, film, { ...film, enabled:false }]);
  assert.equal(a.current, 1); assert.equal(b.current, 4);
  approx(a.totals[1][2], b.totals[4][2]);
  assert.ok(b.totals[1][2] > 0 && b.totals[1][2] < b.totals[4][2]);
  assert.equal(E.selection([{ ...film, enabled:false }]), 0);
});
check('波片、分析器的先后顺序、波长、理想与增强', () => {
  const pol = make('polarizer',{ ...vertical(250), axis:0, extinction:0 });
  const hwp = make('waveplate',{ ...vertical(50), fastAxis:45, retard:180 });
  const test = (wave, real, back) => field([{ ...screen, wavelength:wave }, pol,
    back ? { ...hwp, ...vertical(350) } : hwp], { ...front, fov: 10 }, small,
    { polRealistic:real, sourceWavelengths:true }).totals[0][2];
  assert.ok(test(550,true) > 10*test(550,true,true));
  assert.ok(test(550,true) > test(430,true)); approx(test(550,false), test(430,false));
});

function scene3() {
  const a = 37.7 * Math.PI / 180, u = { x:Math.cos(a),y:Math.sin(a) };
  function ends(h,g) {
    const c = { x:g*u.y, y:200-g*u.x }, d = mul(u,h/2);
    return { p1:sub(c,d), p2:add(c,d) };
  }
  return [
    make('lcdSource',{ ...ends(90,0), panelWidth:160 }),
    make('controlFilm',{ ...ends(100,1), panelWidth:170, viewAngle:48, axis:90 }),
    make('louver',{ p1:{x:-160,y:0}, p2:{x:380,y:0} }),
    make('windowFilm',{ p1:{x:-160,y:-0.5}, p2:{x:380,y:-0.5}, panelWidth:540,
      offsetU:50.5627, shape:'trapezoid', windowHeight:176.08533, windowWidth:278.1368, endWidth:337.0683 }),
  ];
}
const objects = scene3(), eye = E.defaults(objects), center = E.subject(objects).center;
const base = field(objects, eye, chart);
check('自动对焦选取关于百叶板对称的像心', () => {
  approx(center.y,-200); approx(center.x,0); approx(center.z,0);
  approx(dist(add(eye, mul(E.frame(eye).forward, eye.focus)), center), 0);
});
check('中心眼位能分出主像、鬼像和直通，双膜保留大部分主像', () => {
  assert.equal(base.current,3); assert.equal(base.fallback,false);
  const [all,ctrl,window,both] = base.totals;
  assert.ok(all[0] > 0 && all[1] > 0 && all[2] > 0);
  assert.ok(ctrl[1] < 0.01*all[1] && ctrl[2] > 0.1*all[2]);
  assert.ok(window[2] < 0.01*all[2] && window[0] > 0.99*all[0]);
  assert.ok(both[0] > 0.7*all[0] && both[0] < all[0]);
  for (let i=0; i<4; i++) assert.ok(both[i] <= Math.min(window[i],ctrl[i]) + 1e-12);
});
check('两侧眼位可出现透过开窗膜的鬼像，主像透过率也随眼位改变', () => {
  for (const z of [-100,100]) {
    const moved = E.aim({ ...eye, z }, center), r = field(objects, moved, chart);
    assert.ok(r.totals[2][1] > 0.02*r.totals[0][1]);
    assert.ok(r.totals[3][0] / r.totals[0][0] < base.totals[3][0] / base.totals[0][0]);
  }
});

// 将反求出的具体 LCD 点、初始方向变成单光线，独立交给正向 3D 主循环。
// 这样可同时检查坐标转换、有限口径、实际碰壁次数、绕板、孔径和膜片启停。
function replay(path, elements, g, eye, real) {
  const p = path[0], d = norm(sub(path[1], p));
  const src = make('singleRay',{ p1:{x:p.x,y:p.y}, p2:{x:p.x+Math.hypot(d.x,d.z), y:p.y+d.y} });
  src.tiltY = Math.atan2(-d.z,d.x) * 180 / Math.PI;
  const delta = sub(p,O.P3(src,src.p1));
  for (const k of ['p1','p2']) { src[k].x += delta.x; src[k].y += delta.y; }
  src.z = delta.z;
  const objects = [src, ...elements.slice(1).map(o => ({ ...o, enabled: !!(g & (o.type === 'controlFilm' ? 1 : 2)) }))];
  const traced = O.trace3({objects, settings:{polRealistic:real,cutoff:0}});
  const r = traced.rays[0];
  assert.ok(r && r.escaped);
  approx(dist(p,r.points[0]),0);
  const hit = E.pupilHit(E.frame(eye),r.points.at(-2),r.points.at(-1));
  assert.ok(hit); approx(dist(hit.point,path.at(-1)),0,1e-5);
  const l = r.events.find(e => e.louver);
  if (!l) return 3;
  const odd = l.louver.layers.filter(q => q.count%2).length;
  return [2,1,0][odd];
}

check('将四组入瞳示意光线逐条交给原有正向追踪复核', () => {
  let count = 0;
  for (const real of [true,false]) {
    const sample = scene3();
    Object.assign(sample[2], { tiltX:4, tiltY:2, spin:-1 });
    const pos = E.defaults(sample);
    const r = field(sample,pos,chart,{polRealistic:real});
    for (const [g,sets] of r.guides.entries()) for (const [k,paths] of sets.entries()) for (const path of paths) {
      assert.equal(replay(path,sample,g,pos,real),k); count++;
    }
  }
  assert.ok(count >= 80); console.log('  已正向复核 ' + count + ' 条入瞳路径');
});
check('板外直视 LCD 的出光归入绕板', () => {
  const board = make('louver',{p1:{x:250,y:900},p2:{x:250,y:910}});
  const r = field([screen,board],front);
  assert.ok(r.totals[0][3] > 0); assert.equal(r.totals[0][2],0);
});
check('图层分离、曝光与平滑不改变原始数据', () => {
  const sums = JSON.stringify(base.totals);
  const bright = (g,l,v=2,s=false) => E.pixels(base,g,l,v,s).reduce((p,c,i) => i%4 === 3 ? p : p+c,0);
  for (const l of ['main','ghost','straight','stray']) assert.ok(bright(0,l) > 0);
  assert.ok(bright(0,'main',-1) < bright(0,'main',2));
  assert.equal(bright(3,'ghost',8,true),0);
  assert.equal(JSON.stringify(base.totals),sums);
});
check('异步分行累计与一次性采样严格相同，可重复执行', () => {
  const job = E.createJob({objects,settings:{emit3d:true,polRealistic:true}},eye,chart);
  assert.equal(job.progress,0); assert.equal(job.step(7),false);
  while (!job.step(8)) assert.ok(job.progress < 1);
  assert.equal(job.progress,1); assert.equal(job.step(),true);
  assert.deepEqual(job.result.totals,base.totals); assert.deepEqual(job.result.buffers,base.buffers);
});
check('单光线按实际线段入瞳，瞳孔前后放挡片效果不同', () => {
  const src = make('singleRay',{p1:{x:0,y:0},p2:{x:20,y:0}});
  const r = field([src],front);
  assert.ok(r.fallback && !r.lcd && r.forwardHits === 1);
  assert.equal(field([src],{ ...front,z:3 }).forwardHits,0);
  assert.equal(field([src],{ ...front,z:3,diameter:7 }).forwardHits,1);
  assert.equal(field([src,make('blocker',vertical(200))],front).forwardHits,0);
  assert.equal(field([src,make('blocker',vertical(510))],front).forwardHits,1);
  const film = make('windowFilm',{...vertical(30),windowWidth:0});
  assert.deepEqual(field([src,film],front).hitCounts,[1,1,0,0]);
});
check('含转向件或零出光张角时明确走离散追踪', () => {
  for (const obs of [[{...screen,spread:0,samples:1}],[{...screen,samples:1},make('mirror',vertical(80))]]) {
    const r = field(obs,front); assert.ok(r.fallback && !r.lcd);
  }
});
check('点源直接入瞳的通量与立体角吻合，圆锥偏离视线时消失', () => {
  const src = make('pointSource',{x:0,y:0,rot:90,spread:360});
  const r = field([src],front);
  assert.ok(!r.fallback && r.coneSamples > 0);
  const omega = 2*Math.PI*(1-500/Math.hypot(500,2));
  approx(r.totals[0][2], omega/(4*Math.PI)/(4*Math.PI), 1e-12);
  const cone = { ...src, type:'angleSource', spread:60, spreadH:20 };
  assert.ok(field([cone],front).totals[0][2] > r.totals[0][2]);
  assert.equal(field([{ ...cone, rot:270 }],front).totals[0][2],0);
  assert.equal(field([cone,make('blocker',vertical(150))],front).totals[0][2],0);
});
check('角度源共用原光锥与百叶算法，增减线框密度不影响观察图', () => {
  const obs = scene3();
  obs[0] = make('angleSource',{ x:0, y:200, rot:142.3, spread:120, spreadH:120 });
  const pos = E.defaults(obs);
  const a = field(obs,pos,small,{rayDensity:0.01}), b = field(obs,pos,small,{rayDensity:3});
  assert.deepEqual(a.totals,b.totals);
  assert.ok(a.totals[0][0]>0 && a.totals[0][2]>0);
  for (const [g,sets] of a.guides.entries()) for (const [k,paths] of sets.entries()) for (const path of paths) {
    assert.equal(replay(path,obs,g,pos,true),k);
  }
  const image = E.subject(obs).center;
  assert.ok(field(obs,{...pos,...image}).fallback);
});
check('空场景无假亮度，无膜下四组相同', () => {
  assert.deepEqual(field([]).totals[0],[0,0,0,0]);
  const a = field([screen]);
  for (const b of a.totals) assert.deepEqual(b,a.totals[0]);
});
console.log('人眼观察 ' + tests + ' 组全部通过');
