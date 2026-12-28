/* 621 眼位共用的两套定版参数。与宽窗演示独立，测量和人眼观察使用相同几何。 */
(function (global, factory) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('../optics.js'), require('../eye.js'), require('../scan.js'));
  else global.EyePresets = factory(global.Optics, global.EyeOptics, global.EyeScan);
})(typeof window !== 'undefined' ? window : globalThis, function (O, E, A) {
  'use strict';
  const names = {polar:'偏振组 + 开窗', film:'防窥膜 + 开窗'};
  const ids = Object.keys(names);
  const grid = {plane:'zy', nx:27, ny:23, width:260, height:110};
  const size = grid.nx * grid.ny, center = (size - 1) / 2;
  function scene(kind, chart) {
    if (!ids.includes(kind)) throw new Error('未知对照场景');
    const polar = kind === 'polar', angle = 37.7 * Math.PI / 180;
    const u = {x:Math.cos(angle), y:Math.sin(angle)}, n = {x:u.y, y:-u.x};
    function ends(len, offset) {
      const c = O.vec.add({x:0,y:200},O.vec.mul(n,offset)), v = O.vec.mul(u,len/2);
      return {p1:O.vec.sub(c,v),p2:O.vec.add(c,v)};
    }
    const flat = y => ({p1:{x:-160,y}, p2:{x:380,y}});
    const objects = [];
    function add(type, properties) {
      const item = O.TYPES[type].create(properties);
      item.name = O.TYPES[type].label + ' ' + (1 + objects.filter(o=>o.type===type).length);
      objects.push(item);
    }
    // 白场扫描只依赖几何和偏振。人眼画面另外传入共用图卡，不嵌入像素副本。
    add('lcdSource', {...ends(90,0), panelWidth:160, rows:9, cols:16, samples:111, spread:120, spreadH:120,
      polarization:'s', wavelength:550, pattern:chart?'image':'white', image:chart || null});
    add('controlFilm', {...ends(100,1), panelWidth:170, viewAngle:48, axis:90,
      realTransmission:true, enabled:!polar});
    add('louver', {...flat(0), thickness:0.95, spacing:0.3, azimuth:45, wallMedium:1.5, glassPath:true});
    add('windowFilm', {...flat(-0.5), panelWidth:540, shape:'trapezoid', windowHeight:209,
      windowWidth:313, endWidth:412, offsetU:57.5, offsetV:0, enabled:true});
    if (polar) {
      add('waveplate', {...ends(180,0.3), fastAxis:2, retard:90, designWavelength:550});
      add('waveplate', {...flat(-1), fastAxis:-15, retard:180, designWavelength:550});
      add('polarizer', {...flat(-1.5), axis:56, extinction:1e-4});
    }
    const eye = {...E.defaults(objects),compare:true,bare:polar,zoom:null};
    const {x,y,z} = eye;
    eye.scan = {...A.settings({...grid,quality:'fine',pattern:'white',explore:false,bare:polar}), x,y,z, lock:true,centered:true};
    return {objects, cam:{x:90,y:0,scale:1}, settings:{mode:'rays',view:'3d',eyeActive:true,eye,
      emit3d:true,coneFactor:4,lcdView:'all',polRealistic:true,correctBrightness:true,rayExposure:1.5,colorMode:'reinhard',
      simulateColors:false,polColor:false,sourceWavelengths:true,defaultWavelength:550,cutoff:1e-4,maxDepth:40,maxRays:80000}};
  }
  function plan(kind) {
    const s=scene(kind), e=s.settings.eye;
    return A.plan(s,e,e.scan);
  }

  // 每个扫描点保留所有方案及裸板基准的双精度通量、分区、角点、命中数和补采数。
  // 四个固定组合中，偏振场景还要多存一份移除外加偏振组的基准。
  function layout(kind) {
    const ref = kind==='polar' ? 4 : 0, slots = ref ? 5 : 4;
    const counts = {energy:4*slots,tile:A.TILES*slots,gates:A.NODES*4,hits:4};
    const bytes = 8*(counts.energy+counts.tile)+counts.gates+4*(counts.hits+1);
    return {ref,counts,bytes};
  }
  function unpack(kind, buffer) {
    const {ref,counts,bytes} = layout(kind);
    if (buffer.byteLength!==bytes*size) throw new Error('扫描数据长度不符');
    const view=new DataView(buffer);
    let offset=0;
    function read(n,Type,method) {
      const a=new Type(n);
      for (let i=0;i<n;i++,offset+=Type.BYTES_PER_ELEMENT) a[i]=view[method](offset,true);
      return a;
    }
    return Array.from({length:size},()=>{
      const energy=read(counts.energy,Float64Array,'getFloat64'), tile=read(counts.tile,Float64Array,'getFloat64');
      const gates=read(counts.gates,Uint8Array,'getUint8'), hits=read(counts.hits,Uint32Array,'getUint32');
      const extra=view.getUint32(offset,true); offset+=4;
      return {energy,tile,gates,hits,extra,ref};
    });
  }
  function overview(kind, readings, minMain) {
    if (!ids.includes(kind) || readings.rows.length!==size) throw new Error('对照数据不完整');
    // 定版快照的分区合格数以 10% 为限。改变分区条件需在完整扫描视图重新判定。
    const opt=A.settings({...grid,minMain,quality:'fine',pattern:'white',explore:false,bare:kind==='polar'});
    const values=readings.rows.map(([main,ghost,stray,ok,clipped,missing,uncertain])=>
      A.grade({main,ghost,stray,ok,clipped,missing,uncertain:!!uncertain},opt));
    return A.summarize(values,kind==='polar'?2:3,opt,true);
  }

  async function details(kind, record, signal) {
    if (!ids.includes(kind)) throw new Error('未知场景');
    if (location.protocol==='file:' || !globalThis.DecompressionStream || !globalThis.crypto?.subtle) {
      throw new Error('完整预存数据需要在线版和较新的浏览器');
    }
    const res=await fetch('compare/'+kind+'.bin?v='+record.sha256.slice(0,12),{signal});
    if (!res.ok) throw new Error('读取详情失败（'+res.status+'）');
    const payload=await res.arrayBuffer();
    const digest=await crypto.subtle.digest('SHA-256',payload);
    const hex=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
    if (hex!==record.sha256) throw new Error('详情与热图版本不一致');
    const stream=new Blob([payload]).stream().pipeThrough(new DecompressionStream('deflate'));
    return unpack(kind,await new Response(stream).arrayBuffer());
  }
  return {scene,plan,layout,unpack,overview,details,grid,ids,names,size,center};
});
