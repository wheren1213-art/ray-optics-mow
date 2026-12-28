/* node test_louver.js。独立逐壁求交，不调用生产计数/折返公式。 */
'use strict';
const assert = require('node:assert/strict');
const O = require('./optics.js');
const pi = Math.PI / 180;
const vec = (x,y,z=0) => ({x,y,z});
const at = (p,d,t) => vec(p.x+d.x*t,p.y+d.y*t,p.z+d.z*t);
const dot = (a,b) => a.x*b.x+a.y*b.y+a.z*b.z;
const unit = (x,y,z=0) => vec(x/Math.hypot(x,y,z),y/Math.hypot(x,y,z),z/Math.hypot(x,y,z));
const board = (type,opts={}) => O.TYPES[type].create({
  p1:{x:-4,y:0},p2:{x:4,y:0},azimuth:0,spacing:1,thickness:1,...opts
});
const near = (a,b,tol=2e-8) => assert.ok(Math.abs(a-b)<tol, a+' vs '+b);
const close3 = (a,b) => {for(const k of ['x','y','z']) near(a[k]||0,b[k]||0);};
function shoot(o,P,dir,real=true) {
  const hit={point:P,normal:vec(0,1)};
  const ray={dir,origin:at(P,dir,-10),wavelength:550,brightness:1,depth:0,S:[1,.3,.4,-.5]};
  const out=o.interact(ray,hit,{settings:{polRealistic:real},__hits:[]})[0];
  return {out,layers:(out?.louver || hit.louver).layers};
}
const counts = (...args) => shoot(...args).layers.map(l=>l.count);

// 水平板：直接维护实空间中的三维位置、方向和两面墙的平面常数。
// 抵达下一层时，用经过上一层逐次反射后的坐标重新寻找所在通道。
function reference(o,P,ray,real) {
  const p=o.spacing,t=o.thickness,single=o.type==='louver1';
  const a=o.azimuth*pi, b=single ? o.blade*pi : 0, sign=Math.sign(ray.y);
  const n=real && o.glassPath ? o.wallMedium : 1;
  const y2=1-(ray.x**2+ray.z**2)/n**2;
  let d=vec(ray.x/n,sign*Math.sqrt(y2),ray.z/n), pos={...P};
  const layers=[];
  const walls=[
    {i:1,w:vec(Math.cos(b)*Math.cos(a),Math.sin(b),Math.cos(b)*Math.sin(a)),
      anchor:vec(o.p1.x,o.p1.y+(sign>0?t:0)),shift:o.shift1},
    {i:2,w:vec(-Math.sin(a),0,Math.cos(a)),anchor:vec((o.p1.x+o.p2.x)/2,o.p1.y),shift:o.shift2}
  ];
  if(single) walls.pop();
  else if(sign>0) walls.reverse();
  for(const {i,w,anchor,shift} of walls) {
    const y=pos.y, start=dot(anchor,w)+p*shift;
    const base=(dot(pos,w)-start)/p;
    const cell=Math.floor(base+(dot(d,w)<0?-1:1)*1e-10);
    const lo=start+p*cell,hi=lo+p;
    const depths=[];
    for(;;) {
      const end=(d.y*sign>0 ? y+sign*t : y);
      const face=(end-pos.y)/d.y, vel=dot(d,w);
      const wall=vel===0?Infinity:((vel>0?hi:lo)-dot(pos,w))/vel;
      if(face<=wall+1e-10) { pos=at(pos,d,face);break; }
      assert.ok(wall>0 && depths.length<30000,'invalid reference intersection');
      pos=at(pos,d,wall);
      depths.push(sign*(pos.y-y)/t);
      d=at(d,w,-2*vel);
    }
    layers.push({index:i,depths});
  }
  const ct2=1-(d.x*d.x+d.z*d.z)*n*n;
  return {pos,dir:ct2>0 ? vec(d.x*n,Math.sign(d.y)*Math.sqrt(ct2),d.z*n) : null,layers};
}
function verify(o,P,d,real) {
  const ref=reference(o,P,d,real), {out,layers}=shoot(o,P,d,real);
  assert.equal(!!out,!!ref.dir,'escape');
  assert.deepEqual(layers.map(l=>[l.index,l.count]),ref.layers.map(l=>[l.index,l.depths.length]));
  for(const [i,{section:s}] of layers.entries()) {
    assert.ok(s.start>=-1e-12&&s.start<=1 && s.end>=-1e-12&&s.end<=1);
    ref.layers[i].depths.forEach((z,k)=>near(z, s.first+Math.floor(k/2)*(s.oddStep+s.evenStep)+(k%2?s.oddStep:0)));
  }
  if(out) {
    close3(out.dir,ref.dir);
    assert.ok(out.brightness>=0 && out.brightness<=1+1e-10);
    if(o.type==='louver1') close3(at({z:0,...out.origin},{z:0,...out.dir},-1e-6),ref.pos);
    if(!real) near(out.brightness,.96**layers.reduce((a,l)=>a+l.count,0));
  }
  return ref;
}

// 固定种子，正面与背面、平移、倾角、方位、介质、两种偏振模式均覆盖。
let seed=37261;
function r(){ seed=(Math.imul(1664525,seed)+1013904223)>>>0; return seed/4294967296; }
let reflected=0,through=0,rejected=0,returned=0,many=0;
for(let j=0;j<6000;j++){
  const type=j%3===0?'louver':'louver1', x=98*r()-49,y=136*r()-68;
  const o=board(type,{p1:{x:x-13,y},p2:{x:x+13,y},blade:j%3===1?0:156*r()-78,
    spacing:.05+r()*1.1,thickness:.05+8*r(),azimuth:180*r()-90,wallMedium:1+1.1*r(),
    shift1:r(),shift2:r(),glassPath:!!(j%4<2)});
  const P=vec(x+8*r()-4,y,6*r()-3),d=unit(5*r()-2.5,j%2?1:-1,4*r()-2),real=j%5!==0;
  const ref=verify(o,P,d,real);
  const k=ref.layers.reduce((a,l)=>a+l.depths.length,0);
  if(k) reflected++; else through++;
  if(k>=4) many++;
  if(!ref.dir) rejected++;
  else if(ref.dir.y*d.y<0) returned++;
  else {
    // 反过来从内部出口的横向位置照回去，应走原路线（入口平面按等效坐标表示）。
    const end=vec(ref.pos.x,y,ref.pos.z);
    const back=verify(o,end,vec(-ref.dir.x,-ref.dir.y,-ref.dir.z),real);
    close3(back.dir,vec(-d.x,-d.y,-d.z));
    near(back.pos.x,P.x);near(back.pos.z,P.z);
    assert.deepEqual(back.layers.map(l=>l.depths.length),ref.layers.map(l=>l.depths.length).reverse());
  }
}
assert.ok(through && reflected && rejected && returned && many);
console.log('PASS 6000 independent traces and reverse paths', {through,reflected,many,returned,rejected});

for (const real of [false,true]) for (const type of ['louver1','louver']) {
  const b=board(type),P=vec(.5,0,.5);
  for(const h of [0,.49,17.3,-325,731.78]) {
    const B=board(type,{p1:{x:h-4,y:h},p2:{x:h+4,y:h}});
    assert.equal(counts(B,vec(h+.3,h),unit(.29,-1),real)[0],0);
    assert.equal(counts(B,vec(h+.8,h),unit(.29,-1),real)[0],1);
  }
  for(const sign of [-1,1]) {
    // 入口、出口恰好在棱线上时均不算反射，离开端面一个小量后恢复正常。
    for(const [u,k] of [[.5-1e-7,0],[.5,0],[.5+1e-7,1],[1.5,1],[1.5+1e-7,2],[800,800]]) {
      const d=unit(sign*u,-1);
      assert.equal(counts(b,P,d,real)[0],k);
    }
    assert.equal(counts(b,vec(0,0),unit(sign,-1),real)[0],0);
    assert.equal(counts(b,vec(0,0),unit(sign*2,-1),real)[0],1);
  }

  // 一格内均匀取样，不用随机数。漂移 r 格给出 floor(r) 和 ceil(r) 两种结果。
  for(const [slope,hist] of [[0,[400]],[.25,[300,100]],[.75,[100,300]],[1.5,[0,200,200]],[3.75,[0,0,0,100,300]]]){
    const bins=hist.map(()=>0);
    for(let j=0;j<400;j++) bins[counts(b,vec((j+.5)/400,0),unit(slope,-1),real)[0]]++;
    assert.deepEqual(bins,hist);
  }
  const dense=board(type,{spacing:.2,thickness:5});
  assert.equal(counts(dense,vec(.1,0),unit(134,-1),real)[0],3350);
  const out=shoot(dense,vec(.1,0),unit(134,-1),real).out;
  if(!real) near(out.brightness/(.96**3350),1);
}
console.log('PASS phase, ties, density, grazing, 0/1/N and analytic distributions');

// 直接追迹、3D 同剖面以及整体转动后的 3D 路径按相同次序撞壁。
for(const type of ['louver','louver1']) for(const y of [-1,1]) for(const polRealistic of [true,false]) {
  const o=board(type,{blade:17,azimuth:37,shift1:.16,shift2:.81,spacing:.2,thickness:2.5,glassPath:true});
  const P=vec(.315,0),d=unit(.9,y);
  const hit=shoot(o,P,d,polRealistic);
  for(const params of [{},{z:32,tiltX:22,tiltY:-40,spin:-66}]) {
    Object.assign(o,params);
    const w=O.proxy3(o),ray={dir:O.D3(o,d),origin:O.P3(o,at(P,d,-5)),wavelength:550,brightness:1,depth:0,S:[1,.3,.4,-.5]};
    const h=O.intersect3(o,ray.origin,ray.dir);
    assert.ok(h);
    const child=w.interact(ray,h,{settings:{polRealistic},__hits:[]})[0];
    assert.deepEqual((child?.louver || h.louver).layers.map(l=>[l.index,l.count]),hit.layers.map(l=>[l.index,l.count]));
    assert.equal(!!child,!!hit.out);
    if(child) {
      // D3 仅将平面内的输入方向升维，参照的出射方向还含有面外分量。
      const {e1,e2,e3}=O.frame3(o),v=hit.out.dir;
      close3(child.dir,at(at(at(vec(0,0),e1,v.x),e2,v.y),e3,v.z||0));
    }
  }
}
console.log('PASS 2D, 3D and tilted board agreement');

// 宽 120 格的平行光，每层横移 1/4 格。等距时恰好都从格心进入。
{
  const L=120/Math.hypot(1,.25),width=120/(1+.25**2);
  const beam=O.TYPES.beam.create({p1:{x:width/2-7.5,y:30+width/8},p2:{x:-width/2-7.5,y:30-width/8}});
  const b=board('louver1',{p1:{x:-90,y:0},p2:{x:90,y:0}});
  function run(n,dim3=false,emit3d=false) {
    const out=O.trace({objects:[beam,b],settings:{rayDensity:n/L,emit3d},dim3});
    const stats=out.louverStats.get(b);
    return [stats.total,stats.zero,stats.one,stats.many];
  }
  for(const n of [60,120]){
    assert.deepEqual(run(n),[n,3*n/4,n/4,0]);
    assert.deepEqual(run(n,true),run(n));
  }
  assert.deepEqual(run(60,true,true),[3600,2700,900,0]);
  beam.mixCells=false;
  assert.deepEqual(run(120),[120,120,0,0]);
}
console.log('PASS parallel beam does not lock to a single channel phase');

// 统计记在入射事件上。下游分束产生两条出射路径时，百叶仍只记一次。
{
  const b=board('louver'),s=O.TYPES.singleRay.create({p1:{x:.5,y:4},p2:{x:.5,y:0}});
  const splitter=O.TYPES.beamSplitter.create({p1:{x:0,y:-1},p2:{x:1,y:-2},transRatio:.5});
  const out=O.trace({objects:[s,b,splitter],settings:{maxDepth:6}});
  const st=out.louverStats.get(b);
  assert.equal(out.rays.length,2);assert.equal(st.total,1);assert.equal(st.zero,1);assert.equal(st.even,1);
  assert.ok(out.rays.every(r=>r.events[0].louver===st.sample.zero));
}
for (const type of ['louver','louver1']) {
  const src=O.TYPES.angleSource.create({x:0,y:164,rot:180,spread:110,spreadH:60,polarization:'s'});
  const b=board(type,{p1:{x:-264,y:0},p2:{x:264,y:0},thickness:.95,spacing:.3,glassPath:true,azimuth:type==='louver'?45:0});
  const scene={objects:[src,b],settings:{polRealistic:true,rayDensity:.15,emit3d:false}};
  for(const dim3 of [false,true]){
    const res=O.trace({...scene,dim3}),m=res.louverStats.get(b);
    assert.deepEqual([m.total,m.zero,m.one,m.many],type==='louver'?[75,15,20,40]:[75,19,34,22]);
    if(type==='louver') assert.deepEqual([m.main,m.ghost,m.even],[27,30,18]);
    assert.equal([...m.histogram.values()].reduce((x,y)=>x+y,0),75);
  }
}
console.log('PASS no split double-counting and two demos with matching sections');

// 参考面上、板厚内、出口上和留有空气隙的薄片。检验实际横移、入射方向和排序。
for (const dim3 of [false,true]) for (const sign of [1,-1]) {
  const s=O.TYPES.singleRay.create({p1:{x:-1.25,y:-4*sign},p2:{x:.75,y:0}});
  const b=board('louver1',{thickness:3});
  const film=(h,x)=>O.TYPES.windowFilm.create({p1:{x:-10,y:sign*h},p2:{x:10,y:sign*h},
    windowHeight:.01,offsetU:x,enabled:true});
  const trace=(...items)=>O.trace({objects:[s,...items,b],settings:{emit3d:false},dim3}).rays[0];
  for (const h of [0,.5,3,3.1,9]){
    const x=.25+.5*Math.max(0,h-3);
    const r=trace(film(h,x));
    assert.ok(r.escaped);
    assert.deepEqual(r.events.map(e=>e.obj.type),['louver1','windowFilm']);
    assert.equal(r.events[0].louver.layers[0].count,2);
    close3(O.segmentStart(r,1),vec(.25,sign*3));
    close3(r.events[1].point,vec(x,sign*Math.max(3,h)));
    const seg=O.raySegments(r).at(-1);
    near(seg.dir.x/seg.dir.y,.5*sign);
    const stop=trace(film(h,x+.02));
    assert.ok(!stop.escaped && stop.events.length===2);
  }
  const a=film(0,.25),c=film(3,.25),d=film(5,1.25);
  const b2=board('louver1',{thickness:1,p1:{x:-4,y:3*sign},p2:{x:4,y:3*sign}});
  const r=trace(d,b2,c,a);
  assert.ok(r.escaped);
  assert.deepEqual(r.events.map(e=>e.obj),[b,a,c,b2,d]);
  close3(O.segmentStart(r,4),vec(.75,sign*4));
}
console.log('PASS both faces, parallel outlet films and stacked plates, near and far apertures');

// 正交百叶必须按两个独立翻转分组。用实际反射后两个方向的符号作独立核对。
{
  const lv = (first, second) => ({layers: [{index:1,count:first},{index:2,count:second}]});
  for (let a=0;a<=12;a++) for (let b=0;b<=12;b++) {
    let x=1,z=1;
    for (let i=0;i<a;i++) x=-x;
    for (let i=0;i<b;i++) z=-z;
    const expected=x===z ? (x<0?'main':'straight') : 'ghost';
    const event=lv(a,b);
    assert.equal(O.louverDirection(event),expected);
    event.layers.reverse();
    assert.equal(O.louverDirection(event),expected);
  }
  assert.equal(O.louverDirection({layers:[{count:3,section:{back:true}}]}),'other');
  assert.equal(O.louverDirection({...lv(1,1),trapped:true}),'other');
  assert.equal(O.louverDirection({layers:[{count:1}]}),'ghost');
  assert.equal(O.louverDirection({layers:[{count:2}]}),'straight');
  assert.deepEqual(O.louverPath({events:[]}),{bounce:'bypass',direction:'other',last:-1});
  const last={type:'polarizer'}, first={type:'circularPolarizer'};
  const tap=(obj,before,after)=>({obj,brightness:before,afterPower:after});
  const out=tap(last,4,2), earlier=tap(first,8,4);
  const paths=[
    {events:[{louver:lv(1,3)},earlier,out]},
    {events:[{louver:lv(1,3)},earlier,out,{}]}, // 下游分支，复用同一检偏事件
    {events:[{louver:lv(1,2)},tap(last,2,.2)]},
    {events:[{louver:lv(2,0)},tap(last,1,0)]}, // 完全消光仍计入到片条数
    {events:[{louver:lv(0,0)},tap(last,1,.6)]},
    {events:[{louver:lv(1,0)},tap(last,4,1.2)]},
    {events:[tap(last,100,90)]}, // 绕板
    {events:[tap(last,80,70),{louver:lv(0,1)}]}, // 仅上游经过
    {events:[{louver:lv(1,1)},tap(first,5,4)]}, // 只到达前一片
    {events:[{louver:{...lv(1,1),trapped:true}},tap(last,8,8)]}
  ];
  const {planes,analyzer}=O.analyzeLouverPaths(paths);
  assert.equal(analyzer,last);
  const {all,many,zero,one}=planes.get(last);
  assert.deepEqual([all.hits,many.hits,one.hits,zero.hits],[5,3,1,1]);
  near(all.after,4);near(many.after,2.2);near(many.before,7);
  near(many.main.after/many.after,2/2.2);near(many.ghost.after/all.after,.05);
  assert.deepEqual(many.straight,{hits:1,before:1,after:0});
  assert.equal(many.pairs.get('1+3').hits,1);
  assert.equal(planes.get(first).all.hits,2);
  assert.equal(O.analyzeLouverPaths([paths[2],paths[8]]).analyzer,null); // 独立末片不混加
  assert.equal(O.analyzeLouverPaths([{events:[{louver:lv(1,1)}]}]).planes.size,0);
  assert.equal(O.analyzeLouverPaths([{events:[{louver:lv(1,1)},earlier,tap(first,3,1)]}]).planes.get(first).all.after,1);
  const multi=O.louverPath({events:[{louver:lv(1,1)},{louver:lv(0,1)}]});
  assert.deepEqual(multi,{bounce:'many',direction:'ghost',last:1});
}
console.log('PASS class parity, reverse traversal, independent analyzer planes and shared hits');

for(const dim3 of [false,true]){
  const line=(type,y,p={})=>O.TYPES[type].create({p1:{x:-4,y},p2:{x:4,y},...p});
  const s=O.TYPES.singleRay.create({p1:{x:.5,y:4},p2:{x:.5,y:0},polarization:'s',wavelength:550});
  const b=line('louver',0), axis=line('polarizer',-1,{axis:90,extinction:0});
  function meter(...objects) {
    const r=O.trace({objects:[s,b,...objects],settings:{maxDepth:10,cutoff:1e-4},dim3});
    const u=O.analyzeLouverPaths(r.rays);
    return {r,plate:u.analyzer,sum:u.planes.get(u.analyzer)?.all};
  }
  const cut=meter(line('polarizer',-1,{axis:0,extinction:1e-7}));
  assert.equal(cut.r.pruned,1);
  assert.equal(cut.r.rays[0].brightness,1); // 被截断时末段仍是片前光强
  near(cut.sum.after,1e-7,1e-14);
  const dark=meter(line('polarizer',-1,{axis:0,extinction:0}));
  assert.equal(dark.sum.hits,1);near(dark.sum.after,0);
  const crossed=line('polarizer',-2,{axis:0,extinction:0});
  const cascade=meter(crossed,line('polarizer',-1,{axis:45,extinction:0}));
  assert.equal(cascade.plate,crossed);near(cascade.sum.before,.5);near(cascade.sum.after,.25);
  const splitter=O.TYPES.beamSplitter.create({p1:{x:0,y:-1},p2:{x:1,y:-2},transRatio:.5});
  const split=meter(axis,splitter);
  assert.equal(split.r.rays.length,2);assert.equal(split.sum.hits,1);near(split.sum.after,1);
  const circ=meter(line('circularPolarizer',-1,{transmission:.6,extinction:0}));
  near(circ.sum.after,.3);
  const clc=meter(line('clcPolarizer',-1,{pitch:335}));
  assert.equal(clc.r.rays.length,2);assert.equal(clc.sum.hits,1);
  const forward=clc.r.rays.find(r=>r.points.at(-1).y<0);
  near(clc.sum.after,forward.brightness);assert.ok(clc.sum.after>0 && clc.sum.after<1);
}
console.log('PASS forward power at linear, circular and CLC analyzers, full extinction and cutoff in 2D and 3D');
