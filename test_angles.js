/* node test_angles.js。玻璃、控光膜、眼位与扫描用独立数值和两种积分方向交叉验证。 */
'use strict';
const assert = require('node:assert/strict');
const O = require('./optics.js'), E = require('./eye.js'), A = require('./scan.js');
const { add, sub, dot, mul, norm, dist } = O.vec;
const make = (type, opts) => O.TYPES[type].create(opts);
const near = (x,y,tol=1e-8) => assert.ok(Math.abs(x-y) <= tol, x+' ≠ '+y+' ±'+tol);
const rad = Math.PI/180;
let tests = 0;
function check(name,fn) { fn(); tests++; console.log('  PASS  '+name); }
const ends = (y=0) => ({ p1:{x:-160,y}, p2:{x:380,y} });
const up = {x:0,y:-1,z:0}, x = {x:1,y:0,z:0}, z = {x:0,y:0,z:1};
const dir = a => add(mul(up,Math.cos(rad*a)),mul(x,Math.sin(rad*a)));
const film = make('controlFilm',{...ends(),axis:0,viewAngle:O.filmFullAngle,realTransmission:true});
const t = (a,o=film) => O.controlResponse(o,dir(a)).transmission;

check('CE2 的三个实测点与两个区间均值',()=>{
  near(t(-30),.048); near(t(0),.643); near(t(30),.136);
  for (const sign of [-1,1]) {
    let sum=0;
    for (let j=0;j<900;j++) sum+=t(sign*(35+(j+.5)/20));
    near(sum/900,sign===1?.0156:.0106,1e-7);
  }
});
check('理想膜保留硬截止，实测参考可缩放并有方向性',()=>{
  const ideal=make('controlFilm',{...ends(),axis:0,viewAngle:48});
  near(t(24,ideal),0); near(t(-35,ideal),0); near(t(0,ideal),1);
  assert.ok(t(45,{...ideal,realTransmission:true})>0);
  const actual={...film,bias:8,peak:.4,viewAngle:48};
  near(t(8,actual),.643*.4);
  near(t(30,{...film,axis:180}),t(-30));
  function boundary(sign){
    let lo=0,hi=70;
    for(let i=0;i<36;i++) {
      const a=(lo+hi)/2;
      if (t(8+sign*a,actual) > .05*.643*.4) lo=a; else hi=a;
    }
    return lo;
  }
  near(boundary(1)+boundary(-1),48,1e-7);
});
check('斜截面的响应互易、有界，沿栅线方向不作二次限角',()=>{
  const base=O.controlResponse(film,add(up,mul(z,1.2))).transmission;
  assert.ok(base>.5 && base<.643 && t(50)<.03);
  for(const bias of [-89,0,80]) for(const filmIndex of [1,1.5,2]) {
    for(let i=0;i<160;i++){
      const a=i*.036, d=norm({x:Math.cos(a),y:Math.sin(a)+.001,z:Math.sin(5*a)});
      const f={...film,axis:43,bias,filmIndex};
      const v=O.controlResponse(f,d).transmission;
      near(v,O.controlResponse(f,mul(d,-1)).transmission);
      assert.ok(v>=0 && v<=.643001);
    }
  }
});
const ray = d => ({dir:d,origin:{x:0,y:5},depth:0,S:[1,0,0,1],brightness:1,wavelength:550});
function output(o,d,real=true) {
  return o.interact(ray(d),{point:{x:.15,y:0,z:0},normal:up},{settings:{polRealistic:real}})[0];
}
check('正交和单层的玻璃入、出射面分别透过 96%，旧几何和理想模式不变',()=>{
  for(const type of ['louver','louver1']) {
    const b=make(type,{...ends(),azimuth:0,glassPath:true,wallMedium:1.5});
    const c=output(b,up);
    near(c.brightness,.96**2); near(c.S[0],.96**2); near(c.S[3],.96**2);
    near(dist(c.dir,up),0);
    near(output({...b,glassPath:false},up).brightness,1);
    near(output(b,up,false).brightness,1);
    assert.equal(make(type,ends()).glassPath,false);
    const a=output(b,dir(38),false),d=output({...b,glassPath:false},dir(38),false);
    near(dist(a.dir,d.dir),0);
    a.S.forEach((v,i)=>near(v,d.S[i]));
  }
});
check('玻璃改变内部折射角，铝壁计数与 Snell 定律及单次反射角一致',()=>{
  const incident=dir(30), internal=Math.asin(.5/1.5);
  for(const type of ['louver1','louver']) {
    const b=make(type,{p1:{x:-3,y:0},p2:{x:3,y:0},spacing:.3,thickness:1,azimuth:0,glassPath:true});
    const r=output(b,incident);
    assert.equal(r.louver.layers[0].count,1);
    assert.equal(output({...b,glassPath:false},incident).louver.layers[0].count,2);
    near(r.louver.layers[0].angle,90-internal/rad);
    near(r.dir.x,-.5); near(r.dir.y,-Math.sqrt(.75));
    near(Math.hypot(...r.S.slice(1)),r.brightness);
    assert.ok(r.brightness<.95 && r.brightness>0);
  }
});
check('两层间横移按实际入射侧交换，与玻璃和偏振开关独立',()=>{
  const b=make('louver',{p1:{x:-4,y:0},p2:{x:4,y:0},azimuth:0,spacing:1,thickness:1,glassPath:true,wallMedium:1});
  const P={x:.5,y:0,z:.5};
  for (const y of [-1,1]) {
    const d=norm({x:.35,y,z:.35});
    const count=real=>O.louverCounts(b,P,d,Math.abs(d.y),x,z,real);
    const expected=y<0?{k1:0,k2:1}:{k1:1,k2:0};
    assert.deepEqual(count(false),expected);
    assert.deepEqual(count(true),expected);
    assert.deepEqual(O.louverCounts({...b,glassPath:false},P,d,Math.abs(d.y),x,z,true),expected);
  }
});

check('空间采样总功率守恒，左右张角为零时精确复用二维角度光扇',()=>{
  for (const type of ['pointSource','angleSource']) {
    const src=make(type,{x:0,y:80,spread:80,spreadH:60,brightness:.75,polarization:'s'});
    for(const coneFactor of [1,4,9,16]){
      const settings={emit3d:true,coneFactor,rayDensity:.1};
      const seeds=O.emit3(src,settings);
      assert.equal(seeds.length,50*coneFactor);
      near(seeds.reduce((v,r)=>v+r.brightness,0),.75);
    }
  }
  const settings={emit3d:true,coneFactor:16,rayDensity:.1};
  const src=make('angleSource',{x:0,y:0,rot:90,spread:70,spreadH:0,polarization:'s'});
  const flat=src.emit(settings), space=O.emit3(src,settings);
  assert.equal(space.length,50);
  space.forEach((r,i)=>{near(dist(r.dir,flat[i].dir),0);near(r.brightness,flat[i].brightness);});
});

function demo() {
  const u={x:Math.cos(37.7*rad), y:Math.sin(37.7*rad)};
  function along(h,gap) {
    const c={x:gap*u.y,y:200-gap*u.x};
    return {p1:sub(c,mul(u,h/2)),p2:add(c,mul(u,h/2))};
  }
  return {objects:[
    make('lcdSource',{...along(90,0),panelWidth:160,spread:120,spreadH:120,polarization:'s',pattern:'white'}),
    make('controlFilm',{...along(100,1),panelWidth:170,axis:90,viewAngle:48,realTransmission:true,enabled:false}),
    make('louver',{...ends(),wallMedium:1.5,glassPath:true,thickness:.95,spacing:.3,azimuth:45}),
    make('windowFilm',{...ends(-.5),panelWidth:540,shape:'trapezoid',offsetU:51,windowHeight:182,windowWidth:380,endWidth:500}),
    make('waveplate',{...along(180,.3),fastAxis:2,retard:90}),
    make('waveplate',{...ends(-1),fastAxis:-15,retard:180}),
    make('polarizer',{...ends(-1.5),axis:56,extinction:1e-4}),
  ],settings:{polRealistic:true,emit3d:true,sourceWavelengths:true,defaultWavelength:550}};
}
const s=demo(), target=E.subject(s.objects), eye=E.defaults(s.objects);
check('按像面角环绕，保持像心、焦距、瞳孔与半径',()=>{
  for(const t of [target,E.subject(demo().objects.map(o=>({...o,tiltX:12,tiltY:17,spin:6})))]) {
    for(const a of [-45,-20,0,20,45]) for (const h of [0,18,-14]){
      const e=E.orbit({...eye,lock:false},t,a,h,503);
      const p=E.orbitAngles(e,t);
      near(p.side,a); near(p.elevation,h); near(e.focus,503); near(p.radius,503);
      assert.ok(e.lock); near(e.diameter,eye.diameter);
      near(dot(E.frame(e).forward,norm(sub(t.center,e))),1);
    }
  }
  assert.ok(Math.abs(E.orbit(eye,target,45).yaw)>50);
});
const options={width:200,height:125,samples:5};
const white=E.referenceScene(s,true);
check('45° 衰减由玻璃和几何产生，旧板不套统一角度衰减',()=>{
  for (const old of [false,true]){
    const sc=E.referenceScene(demo(),true);
    if(old) Object.assign(sc.objects[1],{glassPath:false,thickness:3});
    const light=a=>E.render(sc,E.orbit(eye,target,a),options).totals[0];
    const mid=light(0);
    for(const side of [-45,45]){
      const v=light(side), m=v[0]/mid[0], g=v[1]/mid[1];
      assert.ok(old ? m>.11 && m<.46 : m>0 && m<.06, 'main '+m);
      assert.ok(g>0 && g<.5,'ghost '+g);
    }
  }
});
check('人眼和扫描使用相同裸板基准，切换基准不改实际通量',()=>{
  assert.deepEqual(white.objects.map(o=>o.type),['lcdSource','louver']);
  assert.equal(E.referenceScene(s,false).objects.length,5);
  const img=E.render(s,eye,{...options,bare:true}), base=E.render(white,eye,options);
  const current=E.render(s,eye,options);
  assert.deepEqual(img.bare.totals[0],base.totals[0]);
  assert.deepEqual(img.totals,current.totals);
  const values=[];
  for (const bare of [true,false]) {
    const plan=A.plan(s,eye,{nx:3,ny:3,quality:'quick',pattern:'white',bare,explore:false});
    const job=A.evaluator(s,plan)(plan.positions[4]);
    while(!job.step(400)) {}
    const v=A.assess(job.result,2,plan.opt,true);
    const den=(bare?img.bare:img).totals[0], pow=img.totals[2];
    assert.equal(img.current,2);
    near(v.main,100*pow[0]/den[0],2.5);
    near(v.ghost,100*pow[1]/den[1],2.5);
    assert.equal(v.coverage,100); values.push(v);
  }
  assert.ok(values[0].main>90 && values[0].main<98 && values[0].ghost<1.5);
  near(values[1].main,100);
  assert.ok(values[1].ghost>values[0].ghost*2);
});
check('LCD 角度亮度独立于几何投影，两个拟合主截面的 90% 全宽与论文相符',()=>{
  for(const [angleModel,h,v] of [['cg247x',28.6,32.6],['u2415b',31.2,31]]){
    const profile=O.lcdProfile({angleModel});
    near(O.lcdGain(profile,0,0),1);
    near(O.lcdGain(profile,0,Math.sin(h/2*rad)),.9,.001);
    near(O.lcdGain(profile,Math.sin(v/2*rad),0),.9,.001);
  }
  const p=O.lcdProfile({angleModel:'custom',at45U:50,at45V:25});
  near(O.lcdGain(p,Math.SQRT1_2,0),.5); near(O.lcdGain(p,0,-Math.SQRT1_2),.25);
  near(O.lcdGain(p,.5,.5),Math.sqrt(.5*.25));
  near(O.lcdGain(O.lcdProfile({}),.5,.5),1);
});
check('LCD 2D 和 3D 只按发光方向改变亮度，波长、方向、Stokes 归一态不变',()=>{
  const src=demo().objects[0], profile=O.lcdProfile({angleModel:'cg247x'});
  for (const dim3 of [false,true]){
    const frame=O.panelFrame(src,dim3);
    const emit=m=>dim3?O.emit3(m,s.settings):m.emit(s.settings);
    const a=emit(src),b=emit({...src,angleModel:'cg247x'});
    assert.equal(a.length,b.length);
    for(let j=0;j<a.length;j++){
      const d=a[j].dir, ratio=O.lcdGain(profile,dot(d,frame.u),dot(d,frame.v));
      near(dist(d,b[j].dir),0);
      near(b[j].brightness/a[j].brightness,ratio);
      assert.equal(a[j].wavelength,b[j].wavelength);
      a[j].S.forEach((value,k)=>near(value*ratio,b[j].S[k]));
    }
  }
});
check('LCD 角度曲线在同一眼位影响人眼和扫描，两支独立积分的相对结果一致',()=>{
  const t=E.referenceScene(demo(),true);
  const ce=E.orbit(eye,target,20);
  const read=model=>{
    Object.assign(t.objects[0],{angleModel:model,at45U:32,at45V:18});
    const panel=E.render(t,ce,{width:160,height:100,samples:6}).totals[0];
    const p=A.plan(t,ce,{nx:3,ny:3,quality:'normal',pattern:'white',explore:false});
    const job=A.evaluator(t,p)(p.positions[4]);job.step();
    return {panel,scan:job.result.energy};
  };
  const base=read('uniform'), adjusted=read('custom');
  for(const k of [0,1]) {
    const img=adjusted.panel[k]/base.panel[k], scan=adjusted.scan[k]/base.scan[k];
    assert.ok(img>0 && img<.99 && scan>0 && scan<.99);
    near(img,scan,.04);
  }
});
console.log(tests+' angle and polarization tests passed.');
