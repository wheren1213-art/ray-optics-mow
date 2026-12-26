/* node test_scan.js。独立验证网格、可视条件、候选重放与人眼画面积分。 */
'use strict';
const assert = require('node:assert/strict');
const O = require('./optics.js'), E = require('./eye.js'), A = require('./scan.js');
const {sub, add, dot, mul, dist} = O.vec;
const make = (t, p={}) => O.TYPES[t].create(p);
const near = (a,b,tol=1e-7) => assert.ok(Math.abs(a-b)<=tol, a+' ≠ '+b+' (±'+tol+')');
let tests = 0;
function check(name,f) { f(); ++tests; console.log('  PASS  '+name); }
function example() {
  const rad=37.7*Math.PI/180, u={x:Math.cos(rad),y:Math.sin(rad)};
  const ends=(height,gap)=>{
    const c={x:gap*u.y,y:200-gap*u.x}, d=mul(u,height/2);
    return {p1:sub(c,d),p2:add(c,d)};
  };
  const objects=[
    make('lcdSource',{...ends(90,0),panelWidth:160,spread:120,spreadH:120,pattern:'image',image:{w:1,h:1,rgb:[0xffffff]}}),
    make('controlFilm',{...ends(100,1),panelWidth:170,viewAngle:48,axis:90}),
    make('louver',{p1:{x:-160,y:0},p2:{x:380,y:0},wallMedium:1.5,azimuth:45,spacing:0.3,thickness:3}),
    make('windowFilm',{p1:{x:-160,y:-0.5},p2:{x:380,y:-0.5},panelWidth:540,shape:'trapezoid',offsetU:50.5627,
      windowHeight:176.08533,windowWidth:278.1368,endWidth:337.0683}),
  ];
  return {objects,settings:{emit3d:true,sourceWavelengths:true,polRealistic:true,defaultWavelength:550}};
}
const base=example(), eye=E.defaults(base.objects), target=E.subject(base.objects).center;
const quick={nx:3,ny:3,width:200,height:120,quality:'quick'};
function center(s=example(), options={}, e=eye, step=144) {
  const p=A.plan(s,e,{...quick,...options});
  const job=A.evaluator(s,p)(p.positions[4]);
  while (!job.step(step)) {}
  return {...p,cell:job.result};
}
check('扫描参数限幅、奇数点与有效选项',()=>{
  const c=A.settings({width:0,height:Infinity,nx:6,ny:80,plane:'__proto__',metric:'x',windowStep:5000,maxGhost:-9});
  assert.equal(c.width,1); assert.equal(c.height,A.defaults.height);
  assert.equal(c.nx,7); assert.equal(c.ny,31); assert.equal(c.plane,'zy');
  assert.equal(c.metric,'pass'); assert.equal(c.windowStep,99); assert.equal(c.maxGhost,0);
});
check('平面方向、采样间距、中心和自动调焦',()=>{
  for (const plane of Object.keys(A.planes)) {
    const p=A.plan(base,eye,{...quick,plane}), v=p.positions;
    near(dist(v[4].eye,eye),0);
    near(dist(v[3].eye,v[5].eye),200);
    near(dist(v[1].eye,v[7].eye),120);
    near(dot(sub(v[3].eye,v[5].eye),sub(v[1].eye,v[7].eye)),0);
    if (plane==='zy') { near(v[5].eye.z,100); near(v[1].eye.y,eye.y-60); }
    if (plane==='zx') near(v[1].eye.x,eye.x+60);
    if (plane==='xy') near(v[5].eye.x,eye.x+100);
    if (plane==='view') near(dot(E.frame(eye).forward,sub(v[0].eye,eye)),0);
    for (const pos of v) near(dist(target,add(pos.eye,mul(E.frame(pos.eye).forward,pos.eye.focus))),0);
  }
});
check('固定观察模式保持偏航、俯仰、瞳孔和焦距',()=>{
  const e={...eye,lock:false,diameter:6,yaw:15,pitch:-42,focus:456};
  for (const p of A.plan(base,e,quick).positions) {
    for (const k of ['yaw','pitch','focus','diameter']) near(p.eye[k],e[k]);
  }
});
check('不支持的光路有明确诊断',()=>{
  for (const change of [s=>s.objects.pop() && s.objects.pop(),s=>s.objects.push(make('angleSource')),
    s=>s.objects.push(make('mirror')),s=>s.objects.push(make('louver')),s=>s.objects[0].spread=0,
    s=>s.objects[0].brightness=0,s=>s.objects[2].passive=true,s=>s.settings.emit3d=false]) {
    const s=example();change(s);
    assert.ok(A.validate(s));assert.throws(()=>A.plan(s,eye,quick));
  }
});
check('无膜、缺膜、混合启用和锁定或公式均不误写',()=>{
  for (const k of ['locked','_expr']) {
    const s=example();s.objects[1][k]=k==='locked'?true:{bias:'5'};
    assert.equal(A.variants(s.objects,A.settings()).alternatives,null);
  }
  const s=example();
  s.objects.push({...s.objects[1],enabled:false});
  const m=center(s);
  assert.equal(m.current,4);assert.equal(m.list.length,5);
  const reference=center(example());
  assert.deepEqual(m.cell.energy.slice(16,20),reference.cell.energy.slice(12,16));
  assert.ok(m.cell.energy[12]<m.cell.energy[16]);
  s.objects=s.objects.filter(o=>!o.type.endsWith('Film'));
  const b=center(s);assert.equal(b.current,0);assert.equal(b.list[3].available,false);
  assert.deepEqual(b.cell.energy.slice(0,4),b.cell.energy.slice(12,16));
});

check('整屏白场分区不受黑色图卡影响，黑画面不伪造主像',()=>{
  const s=example();s.objects[0].image.rgb[0]=0;
  const a=center(s), b=center(s,{pattern:'white'});
  assert.ok(a.cell.energy.every(x=>x===0));
  assert.deepEqual(a.cell.tile,b.cell.tile);
  assert.ok(b.cell.energy[0]>0);
  const info=A.assess(a.cell,3,a.opt);
  assert.equal(info.main,null);assert.equal(info.ghost,null);assert.equal(info.pass,false);
});
check('固定样本可切片执行，逐格和一次积分相同',()=>{
  assert.deepEqual(center(base,{},eye,1).cell,center(base).cell);
});
check('候选窗口、控光膜的独立场景重放与并行权重完全相同',()=>{
  for (const [control,win] of [['viewAngle','scale'],['axis','offsetV'],['bias','windowWidth'],['viewAngle','windowHeight'],['bias','offsetU']]) {
    const s=example(), orig=JSON.stringify(s);
    const cfg={control,window:win,controlStep:8,windowStep:12};
    const d=center(s,cfg), candidates=d.list.filter(v=>v.c);
    assert.equal(candidates.length,9);assert.equal(JSON.stringify(s),orig);
    for (const [dc,dw] of [[-1,1],[1,-1]]) {
      const v=candidates.find(x=>x.dc===dc && x.dw===dw);
      const fresh=example();
      Object.assign(fresh.objects[1],v.c);
      Object.assign(fresh.objects[3],v.w);
      const {cell}=center(fresh,{explore:false});
      assert.deepEqual(d.cell.energy.slice(v.id*4,v.id*4+4),cell.energy.slice(12,16));
      assert.deepEqual(d.cell.tile.slice(v.id*A.TILES,(v.id+1)*A.TILES),cell.tile.slice(3*A.TILES));
      assert.deepEqual(d.cell.gates.slice(v.id*A.NODES,(v.id+1)*A.NODES),cell.gates.slice(3*A.NODES));
    }
  }
});
check('主像、鬼像及直通分别归一，杂光按当前主像归一',()=>{
  const cell={energy:new Float64Array([8,4,2,3,4,1,0.25,1]),tile:new Float64Array(2*A.TILES).fill(1),
    gates:new Uint8Array(2*A.NODES).fill(1),hits:[200,100]};
  const opt=A.settings({minMain:50,maxGhost:25,maxStray:56.25});
  const a=A.assess(cell,1,opt);
  near(a.main,50);near(a.ghost,25);near(a.straight,25);near(a.stray,56.25);
  near(a.coverage,100);assert.ok(a.pass);
  for (const change of [{minMain:51},{maxGhost:24},{maxStray:56}]) assert.ok(!A.assess(cell,1,{...opt,...change}).pass);
  cell.energy[1]=cell.energy[5]=0;
  const b=A.assess(cell,1,opt); assert.equal(b.ghost,null);assert.ok(b.pass);
  cell.energy[4]=0;
  assert.equal(A.assess(cell,1,{...opt,minMain:0}).pass,false);
});
check('缺样、裁切、局部过暗分开统计，阈值无需重新积分',()=>{
  const c={energy:[5,1,0,0,4,0,0,0],tile:new Float64Array(2*A.TILES).fill(1),
    gates:new Uint8Array(2*A.NODES).fill(1),hits:[100,100]};
  c.gates[A.NODES]=0;c.tile[A.TILES+1]=0.05;c.tile[2]=0;
  const a=A.assess(c,1,A.defaults,true);
  assert.equal(a.ok,A.TILES-3);assert.equal(a.clipped,1);assert.equal(a.missing,1);
  assert.deepEqual(a.map.slice(0,3),[-2,5,-1]);assert.ok(!a.pass && a.uncertain);
  assert.ok(A.assess(c,1,A.settings({minCover:98,minTile:4})).pass);
});
check('连续矩形不可跨洞，中心约束可解除，单点不虚增面积',()=>{
  const opt={nx:5,ny:5,width:80,height:40}, full=new Uint8Array(25).fill(1);
  assert.equal(A.rectangle(full,opt).area,3200);
  full[12]=0;assert.equal(A.rectangle(full,opt),null);
  const r=A.rectangle(full,opt,false);assert.equal(r.area,800);
  full.fill(0);full[12]=1;const single=A.rectangle(full,opt);
  assert.equal(single.count,1);assert.equal(single.area,0);
  full.fill(0);assert.equal(A.rectangle(full,opt,false),null);
});
check('小网格穷举比较所有矩形，含中心与自由模式',()=>{
  const opt={nx:3,ny:3,width:20,height:30};
  for(let bits=0;bits<512;bits++) for(const centered of [true,false]){
    const mask=Array.from({length:9},(_,i)=>bits>>i&1);
    let best=0;
    for(let l=0;l<3;l++)for(let r=l;r<3;r++)for(let t=0;t<3;t++)for(let b=t;b<3;b++){
      if (centered && (l>1||r<1||t>1||b<1)) continue;
      if (mask.some((on,i)=>!on && i%3>=l && i%3<=r && i>=3*t && i<3*(b+1))) continue;
      best=Math.max(best,(r-l)*(b-t)*1500+(r-l+1)*(b-t+1));
    }
    const a=A.rectangle(mask,opt,centered);assert.equal(a?a.area*10+a.count:0,best);
  }
});

check('整网格四方案、参数排名、CSV 及部分完成状态',()=>{
  const d=A.measure(example(),eye,quick);
  const s=A.summary(d,3,d.opt), rank=A.ranked(d,d.opt);
  assert.equal(s.complete,9);assert.ok(s.mask[4]);
  assert.deepEqual(s.edges,[]);
  const relaxed=A.summary(d,0,A.settings({...quick,minCover:0,minMain:0,maxGhost:100,maxStray:10000}));
  assert.deepEqual(relaxed.edges,['左','右','上','下']);
  assert.equal(s.values[4].coverage,100);
  near(s.inside.minMain,s.values[4].main);
  near(s.inside.maxGhost,s.values[4].ghost);near(s.inside.maxStray,s.values[4].stray);
  assert.ok(s.values[5].clipped>0);assert.equal(s.values[5].pass,false);
  assert.equal(rank.length,9);
  assert.ok(rank.every((r,i)=>!i||(r.rect?.area||0)<=(rank[i-1].rect?.area||0)));
  const csv=A.csv(d,d.opt);
  assert.ok(csv.startsWith('\ufeff"方案"') && csv.includes('鬼像残留率'));
  assert.equal(csv.split('\r\n').length,1+d.list.length*9);
  d.cells[4]=null;
  const pending=A.summary(d,3,d.opt);
  assert.equal(pending.complete,8);assert.equal(pending.rect,null);
  assert.equal(A.csv(d,d.opt).split('\r\n').length,1+d.list.length*8);
});
check('角度转离屏幕后的零通量不能达标',()=>{
  const {cell,opt}=center(base,{},{...eye,yaw:180,pitch:52,lock:false});
  assert.ok(cell.energy.every(x=>x===0));
  assert.ok(!A.assess(cell,0,opt).pass);
});
check('有限瞳孔扫描通量与人眼逐像素反向积分一致',()=>{
  const render=E.render(base,eye,{width:320,height:200,samples:10});
  const {cell}=center(base,{quality:'normal'});
  for(const [i,v] of render.totals.entries()) for (let k=0;k<4;k++) {
    near(v[k],cell.energy[4*i+k],0.06*render.totals[0][0]);
  }
  near(A.assess(cell,3,A.defaults).main,100*render.totals[3][0]/render.totals[0][0],1);
});
check('波片、铝百叶和检偏片沿原方向传播，随波长与增强模式改变',()=>{
  const s=example();
  const horizontal=y=>({p1:{x:-300,y},p2:{x:500,y},panelWidth:600});
  s.objects.push(make('waveplate',{...horizontal(120),fastAxis:45,retard:90}),
    make('waveplate',{...horizontal(-2),fastAxis:45,retard:90}),
    make('polarizer',{...horizontal(-3),axis:0,extinction:0}));
  function measure(real,wave) {
    s.settings.polRealistic=real;
    s.objects[0].wavelength=wave;
    return center(s).cell.energy;
  }
  const ideal=measure(false,550), actual=measure(true,550), blue=measure(true,460);
  assert.ok(actual[0]>0 && actual[1]>0);
  assert.ok(Math.abs(actual[1]-ideal[1])>1e-7 && Math.abs(blue[0]-actual[0])>1e-7);
  const view=E.render(s,eye,{width:240,height:150,samples:8});
  for (let k=0;k<3;k++) near(view.totals[0][k],blue[k],0.11*blue[0]);
});
check('瞳孔直径改变接收通量，光线显示密度和渲染曝光不参与计算',()=>{
  const s=example();
  const a=center(s).cell;
  const b=center(s,{},{...eye,diameter:8}).cell;
  assert.ok(b.energy[0]>a.energy[0]*3 && b.energy[0]<a.energy[0]*5);
  s.settings.rayDensity=5;
  assert.deepEqual(a,center(s,{gain:'100',metric:'stray'},{...eye,ev:6}).cell);
});
console.log('眼位扫描 '+tests+' 组全部通过');
