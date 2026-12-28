/* 眼位扫描。每个眼位使用相同 LCD 面元和圆形瞳孔样本，不生成整张观察图。 */
(function (global, factory) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./optics.js'), require('./eye.js'));
  else global.EyeScan = factory(global.Optics, global.EyeOptics);
})(typeof self !== 'undefined' ? self : globalThis, function (O, E) {
  'use strict';
  const { add, mul } = O.vec;
  const COLS = 16, ROWS = 9, TILES = COLS * ROWS, NODES = (COLS+1)*(ROWS+1);
  const samples = { quick: 40, normal: 144, fine: 576 };
  const metrics = { pass: '综合可视区', main: '主像保留率', ghost: '鬼像残留率', coverage: '整屏覆盖率', stray: '杂光 / 主像' };
  const planes = { zy: '左右 Z × 高度 −Y', zx: '左右 Z × 前后 X', xy: '横向 X × 高度 −Y', view: '垂直于视线' };
  const controlParams = { viewAngle: '全视角', bias: '偏角', axis: '控光方向' };
  const windowParams = { scale: '窗口等比', windowHeight: '窗口高', windowWidth: '窗口宽', offsetU: '偏移 U', offsetV: '偏移 V' };
  const defaults = {
    plane: 'zy', width: 240, height: 120, nx: 13, ny: 13, quality: 'normal', pattern: 'scene',
    minMain: 60, maxGhost: 1, maxStray: 2, minCover: 100, minTile: 10,
    explore: true, control: 'viewAngle', controlStep: 18, window: 'scale', windowStep: 12, metric: 'pass', gain: '1',
  };
  const clamp = (v, a, b) => Math.max(a,Math.min(b,v));
  const rounded = x => Math.round(x * 1e6) / 1e6;
  const pct = (x,y) => y > 0 ? 100 * x/y : null;
  const fmt = v => String(Math.round(v*100)/100);
  function settings(input = {}) {
    const o = { ...defaults };
    for (const [name,choices] of Object.entries({ plane:planes, quality:samples, pattern:{ scene:1,white:1 },
      control:controlParams, window:windowParams, metric:metrics, gain:{1:1,10:1,100:1} })) {
      if (Object.prototype.hasOwnProperty.call(choices,input[name])) o[name] = input[name];
    }
    const lim = { nx:[3,41],ny:[3,31],width:[1,10000],height:[1,10000],minMain:[0,100],
      maxGhost:[0,100],maxStray:[0,10000],minCover:[0,100],minTile:[0,100],
      controlStep:[0.1,180],windowStep:[0.1,o.window==='scale'?99:5000] };
    for (const [k,[a,b]] of Object.entries(lim)) if (Number.isFinite(input[k])) {
      const x = clamp(input[k],a,b);
      o[k] = (k === 'nx' || k === 'ny') ? 2*Math.round((x-1)/2)+1 : x;
    }
    if (typeof input.explore === 'boolean') o.explore = input.explore;
    if (input.bare === true) o.bare = true;
    return o;
  }

  function validate(scene) {
    const { active, lcds, boards, useLCD, fallback } = E.capabilities(scene);
    if (lcds.length !== 1 || boards.length !== 1) return '整屏扫描需要一块 LCD 面光源和一块正交百叶。可直接载入双膜示例。';
    if (scene.settings?.emit3d === false || !(lcds[0].spread > 0 && lcds[0].spreadH > 0)) return '请开启 3D 光源，并将 LCD 两个发光张角都设为正值。';
    if (!useLCD || fallback || active.some(o => o.isSource && o !== lcds[0])) return '请仅保留 LCD、正交百叶、膜片及平面偏振或遮挡元件。离散光线无法可靠判断整屏覆盖。';
    if (!(lcds[0].brightness > 0) || [lcds[0],boards[0]].some(o=>!(O.panelFrame(o,true).height>1e-8))) return '请检查 LCD 亮度、屏高和百叶板尺寸。';
    return '';
  }

  function grid(objects, anchor, opt) {
    const f = E.frame(anchor), target = E.subject(objects).center;
    const x = {x:1,y:0,z:0}, up = {x:0,y:-1,z:0}, z = {x:0,y:0,z:1};
    const axes = { zy:[z,up], zx:[z,x], xy:[x,up], view:[f.right,mul(f.down,-1)] };
    const [h,v] = axes[opt.plane];
    return Array.from({length:opt.nx*opt.ny},(_,i) => {
      const col = i % opt.nx, row = Math.floor(i/opt.nx);
      const dx = (col/(opt.nx-1)-0.5)*opt.width, dy = (0.5-row/(opt.ny-1))*opt.height;
      const p = add(f.center,add(mul(h,dx),mul(v,dy)));
      const eye = { ...anchor, ...p };
      if (eye.lock) E.aim(eye,target);
      return { i,col,row,dx,dy,eye };
    });
  }

  // 前四项是固定方案。多张同类膜处于不同开关状态时，另存当前实际组合。
  function variants(objects, opt) {
    const group = t => objects.filter(o => o.type === t && !o.passive);
    const controls = group('controlFilm'), windows = group('windowFilm');
    const current = E.selection(objects), c = controls[0], w = windows[0];
    const labels = objects.some(o => ['polarizer','waveplate','circularPolarizer'].includes(o.type) && !o.passive)
      ? ['仅偏振','加控光','加开窗','加双膜'] : ['无膜','仅控光','仅开窗','双膜'];
    const list = labels.map((label,i)=>({
      label, available: !((i&1)&&!c || (i&2)&&!w), id:i,
    }));
    if (current===4) list.push({label:'当前组合',available:true,id:4});
    const plain = warning => ({list,current,warning,alternatives:null});
    if (!opt.explore) return plain('');
    if (controls.length!==1 || windows.length!==1) return plain('参数试算需要两种膜各一张，仍可比较现有方案。');
    if (c.locked || w.locked || [c,w].some(o => Object.keys(o._expr || {}).length)) {
      return plain('膜片有锁定或公式，保留原设置，仅计算已有方案。');
    }
    const alternatives = { control:[], window:[] };
    const k = opt.control, l = opt.window;
    const cv = d => {
      if (!d) return c[k];
      const v = c[k] + d*opt.controlStep;
      return rounded(k==='viewAngle'?clamp(v,0.1,180):k==='bias'?clamp(v,-89,89):v);
    };
    function wv(d) {
      if (!d) {
        const keys=l==='scale' ? ['windowHeight','windowWidth','endWidth'] :
          l==='windowWidth' && w.shape==='trapezoid' ? ['windowWidth','endWidth'] : [l];
        return Object.fromEntries(keys.map(key=>[key,w[key]]));
      }
      const step = opt.windowStep*d, v = {};
      if (l==='scale') {
        for (const key of ['windowHeight','windowWidth','endWidth']) v[key] = rounded(w[key]*(1+step/100));
      } else {
        v[l] = rounded(l.startsWith('offset') ? w[l]+step : Math.max(0,w[l]+step));
        if (l==='windowWidth' && w.shape==='trapezoid') v.endWidth = rounded(Math.max(0,w.endWidth+step));
      }
      return v;
    }
    for (const d of [-1,1]) {
      alternatives.control.push({[k]:cv(d)});
      alternatives.window.push(wv(d));
    }
    const seen = new Set();
    for (const dc of [0,-1,1]) for (const dw of [0,-1,1]) {
      const config = { c:{ [k]:cv(dc) }, w:wv(dw) };
      const value = JSON.stringify(config);
      if (seen.has(value)) continue;
      seen.add(value);
      const caption = fmt(cv(dc))+'° · '+(l==='scale'?fmt(100+opt.windowStep*dw)+'%':fmt(config.w[l])+' mm');
      const v = { ...config, caption, dc, dw, ci:dc===0?0:dc<0?3:4, wi:dw===0?1:dw<0?5:6 };
      if (!dc && !dw) Object.assign(list[3],v);
      else list.push({ ...v, label:caption, available:true, id:list.length });
    }
    return {list,current,warning:'',alternatives};
  }

  // 格内坐标和入瞳圆盘用同一组可复现的低差异样本，四维分别错相。
  function sampleSet(n) {
    const a = new Float64Array(n*TILES*4);
    const frac = x => x-Math.floor(x);
    let seed = 3491;
    const rand = () => ((seed=(Math.imul(1664525,seed)+1013904223)>>>0) / 4294967296);
    for (let t=0; t<TILES; t++) {
      const p = rand(), q = rand(), s = rand(), r = rand();
      for (let j=0; j<n; j++) {
        const b = (t*n+j)*4, angle = 2*Math.PI*frac(0.618033988749895*j+s);
        const rad = Math.sqrt(frac(0.414213562373095*j+r));
        a[b] = (Math.floor(t/COLS) + frac((j+0.5)/n+p))/ROWS - 0.5;
        a[b+1] = (t%COLS + frac(0.75487766624669*j+q))/COLS - 0.5;
        a[b+2] = rad*Math.cos(angle); a[b+3] = rad*Math.sin(angle);
      }
    }
    return a;
  }

  function plan(scene, anchor, config) {
    const opt=settings(config);
    O.resolveExpressions(scene.objects, scene.scope); O.syncDerivedGeometry(scene.objects);
    const problem=validate(scene);
    if (problem) throw new Error(problem);
    const {list,current,warning,alternatives}=variants(scene.objects,opt);
    const positions=grid(scene.objects,anchor,opt);
    return { opt,anchor:{...anchor},list,current,warning,alternatives,positions,n:samples[opt.quality] };
  }
  function cornersOpen(gates,k,t) {
    const i=k*NODES+t+Math.floor(t/COLS);
    return !!(gates[i] && gates[i+1] && gates[i+COLS+1] && gates[i+COLS+2]);
  }

  function evaluator(scene, p) {
    const {n, list, opt} = p, count = list.length;
    const {probe,area}=E.createLCDProbe(scene,p.alternatives);
    // 单独计算拆除偏振光学件的基准。保持采样、瞳孔和观察角一一对应。
    const bare=opt.bare ? E.createLCDProbe(E.referenceScene(scene,true)).probe : null;
    const ref=bare ? count : 0, slots=bare ? count+1 : count;
    const seq=sampleSet(n), gains=new Float64Array(count);
    const maxExtra = { quick:2048, normal:4096, fine:8192 }[opt.quality];
    function setGains(w) {
      gains[0]=1; gains[1]=w[0]; gains[2]=w[1]; gains[3]=w[0]*w[1];
      for (let k=4;k<count;k++) {
        const v=list[k];
        gains[k]=v.c ? (w[v.ci] ?? 1)*(w[v.wi] ?? 1) : w[2];
      }
    }
    return function begin(pos) {
      const f=E.frame(pos.eye), factor=area*(f.radius/2)**2/(n*TILES);
      const energy=new Float64Array(4*slots), tile=new Float64Array(TILES*slots);
      const gates=new Uint8Array(NODES*count), hits=new Uint32Array(4);
      let which=0, node=0, diagnostic=false, extra=0, received=0;
      // 只给缺样的屏幕分区补测主像。补测不加入通量积分，避免只给暗区加权。
      function supplement() {
        const y=Math.floor(which/COLS), x=which%COLS;
        diagnostic=true;
        let j=0;
        for (;j<maxExtra && received<4;j++) {
          const a=(j+1)*2.39996322973 + which, r=f.radius*Math.sqrt(((j+1)*0.414213562373095+0.5)%1);
          const u=(y+((j+1)*0.75487766624669+0.35)%1)/ROWS-0.5;
          const v=(x+((j+1)*0.56984029099805+0.65)%1)/COLS-0.5;
          sample(u,v,r*Math.cos(a),r*Math.sin(a),true);
        }
        for (let k=0;k<slots;k++) tile[k*TILES+which]*=n/(n+j);
        extra+=j; diagnostic=false;
      }
      function sample(u,v,x,y,mainOnly=false) {
        probe(f,u,v,x,y,addLight,false,mainOnly);
        if (bare) bare(f,u,v,x,y,addBare,false,mainOnly);
      }
      const luminance = rgb => opt.pattern==='white'?1:((rgb>>16&255)*0.2126 + (rgb>>8&255)*0.7152 + (rgb&255)*0.0722)/255;
      function addBare(_,type,color,flux) {
        const power = flux*factor;
        if (type===0) { received++; tile[ref*TILES+which]+=power; }
        if (diagnostic) return;
        const lum=luminance(color);
        if (lum) { hits[type]++; energy[ref*4+type]+=power*lum; }
      }
      function addLight(_,type,color,flux,w) {
        setGains(w);
        const power = flux * factor;
        if (type===0) {
          if (!bare) received++;
          for (let k=0;k<count;k++) tile[k*TILES+which]+=power*gains[k];
        }
        if (diagnostic) return;
        const lum=luminance(color);
        if (!lum) return;
        if (!bare) hits[type]++;
        for (let k=0;k<count;k++) energy[k*4+type]+=power*lum*gains[k];
      }
      function gate(w) {
        setGains(w);
        for (let k=0; k<count; k++) gates[k*NODES+node]=gains[k]>0 ? 1 : 0;
      }
      for (;node<NODES;node++) probe(f, Math.floor(node/(COLS+1))/ROWS-0.5,
        (node%(COLS+1))/COLS-0.5,0,0,gate,true);
      return {
        get result() { return { energy,tile,gates,hits,extra,ref }; },
        step(batch=TILES) {
          const end=Math.min(TILES,which+batch);
          for (;which<end;which++) {
            received=0;
            for (let b=which*n*4; b<(which+1)*n*4; b+=4) {
              sample(seq[b],seq[b+1],f.radius*seq[b+2],f.radius*seq[b+3]);
            }
            if (received<4 && extra<n*TILES+2*maxExtra && cornersOpen(gates,0,which)) supplement();
          }
          return which>=TILES;
        },
      };
    };
  }

  function measure(scene, anchor, config={}) {
    const p=plan(scene,anchor,config), begin=evaluator(scene,p);
    const cells=p.positions.map(pos=>{const job=begin(pos);job.step();return job.result;});
    return { ...p,cells };
  }

  function assess(cell, id, opt, detail = false) {
    if (!cell) return null;
    const {energy:e,tile,gates,hits,ref=0}=cell, k=4*id, b=4*ref;
    const main=pct(e[k],e[b]), ghost=pct(e[k+1],e[b+1]);
    const straight=pct(e[k+2]+e[k+3],e[b+2]+e[b+3]);
    const stray=pct(e[k+1]+e[k+2]+e[k+3],e[k]);
    let ok=0, missing=0, clipped=0;
    const map=detail?[]:null;
    for (let t=0;t<TILES;t++) {
      const ratio=pct(tile[id*TILES+t],tile[ref*TILES+t]);
      const open=cornersOpen(gates,id,t);
      if (!open) clipped++;
      else if (ratio===null) missing++;
      else if (ratio>0 && ratio+1e-8>=opt.minTile) ok++;
      if (map) map.push(!open?-2:ratio===null?-1:ratio);
    }
    return grade({main,ghost,straight,stray,ok,missing,clipped,map,
      uncertain: missing>0 || hits[0]<32 || (hits[1]>0 && hits[1]<32)}, opt);
  }

  // 分区判断完成后，实时扫描与定版对照使用完全相同的判据。
  function grade(value, opt) {
    const {main,ghost,stray,ok,missing,clipped}=value;
    const coverage=100*ok/TILES;
    const fail=[];
    if (main===null) fail.push('基准主像不足');
    else {
      if (!(main>0) || main+1e-8<opt.minMain) fail.push('主像偏低');
      if (coverage+1e-8<opt.minCover) fail.push(clipped?'屏幕裁切':missing?'屏区缺样':'局部过暗');
      if (ghost!==null && ghost>opt.maxGhost+1e-8) fail.push('鬼像超限');
      if (stray!==null && stray>opt.maxStray+1e-8) fail.push('杂光超限');
    }
    return {...value,coverage,fail,pass:!fail.length};
  }

  // 最大连续矩形只按已通过的实测网格点计算，边界取首末样点，绝不跨越失败或未扫描的格。
  function rectangle(mask,opt,centered=true) {
    const {nx,ny,width,height}=opt, ax=(nx-1)/2, ay=(ny-1)/2;
    const dx=width/(nx-1), dy=height/(ny-1);
    let best=null;
    const columns=new Uint8Array(nx);
    for (let top=0;top<ny;top++) {
      if (centered && top>ay) break;
      columns.fill(1);
      for (let bottom=top;bottom<ny;bottom++) {
        let start=0;
        for (let x=0;x<=nx;x++) {
          if (x<nx && !mask[bottom*nx+x]) columns[x]=0;
          if (x<nx && columns[x]) continue;
          const left=start, right=x-1;
          start=x+1;
          if (right<left || (centered && (bottom<ay || left>ax || right<ax))) continue;
          const w=(right-left)*dx, h=(bottom-top)*dy, area=w*h, count=(right-left+1)*(bottom-top+1);
          if (!best || area>best.area || (area===best.area && count>best.count)) best={left,right,top,bottom,w,h,area,count};
        }
      }
    }
    return best;
  }

  function summary(data, id, opt, centered=true) {
    return summarize(data.positions.map(({i})=>assess(data.cells[i],id,opt)),id,opt,centered);
  }

  function summarize(values,id,opt,centered=true) {
    const mask = new Uint8Array(values.length);
    let count=0, complete=0, minMain=Infinity, maxStray=0, uncertain=0;
    values.forEach((a,i)=>{
      if (a) {
        complete++;
        if (a.pass) {
          mask[i]=1; count++; if (a.uncertain) uncertain++;
          minMain=Math.min(minMain,a.main);maxStray=Math.max(maxStray,a.stray??0);
        }
      }
    });
    const rect=rectangle(mask,opt,centered);
    // 单独汇总连续框内的最差值。离散的合格点不参与此项统计。
    let inside=null;
    if (rect) {
      inside={minMain:Infinity,maxGhost:null,maxStray:0,unknown:0};
      for (let row=rect.top;row<=rect.bottom;row++) for(let col=rect.left;col<=rect.right;col++) {
        const a=values[row*opt.nx+col];
        inside.minMain=Math.min(inside.minMain,a.main);
        inside.maxStray=Math.max(inside.maxStray,a.stray);
        if (a.ghost===null) inside.unknown++;
        else inside.maxGhost=Math.max(inside.maxGhost??0,a.ghost);
      }
    }
    const edges=[];
    if (complete===mask.length) {
      const {nx}=opt;
      if (mask.some((v,i)=>v && i%nx===0)) edges.push('左');
      if (mask.some((v,i)=>v && i%nx===nx-1)) edges.push('右');
      if (mask.slice(0,nx).some(Boolean)) edges.push('上');
      if (mask.slice(-nx).some(Boolean)) edges.push('下');
    }
    return {id,values,mask,count,complete,rect,inside,edges,minMain:count?minMain:null,maxStray:count?maxStray:null,uncertain};
  }

  function ranked(data, opt, centered=true) {
    return data.list.filter(v=>v.available && v.c).map(v=>summary(data,v.id,opt,centered))
      .sort((a,b)=>(b.rect?.area||0)-(a.rect?.area||0) ||
        (b.rect?.count||0)-(a.rect?.count||0) ||
        b.count-a.count || (b.minMain||0)-(a.minMain||0) || (a.maxStray||0)-(b.maxStray||0) || a.id-b.id);
  }

  function csv(data,opt,centered=true) {
    const lines=[['方案','扫描平面','水平偏移 mm','垂直偏移 mm','X mm','Y mm','Z mm','偏航 °','俯仰 °','调焦 mm',
      '瞳孔 mm','视场 °','主像保留率 %','鬼像残留率 %','直通及绕板残留率 %','杂光/主像 %','整屏覆盖率 %',
      '合格','未通过原因','裁切分区','缺样分区','主像通量','鬼像通量','直通及绕板通量','基准主像样本','基准鬼像样本',
      '精度','测试图','每分区基础样本','补采数','主像下限 %','鬼像上限 %','杂光上限 %','覆盖下限 %','分区下限 %',
      '控光试算参数','窗口试算参数','范围口径','位于连续框内','连续宽 mm','连续高 mm','已测点数','计划点数','建议复核','可视区触边','同眼位基准']];
    for (const v of data.list) {
      if (!v.available) continue;
      const {values,rect,complete,edges}=summary(data,v.id,opt,centered);
      for (const {i,eye:e,dx,dy,col,row} of data.positions) {
        const c=data.cells[i];
        if (!c) continue;
        const a=values[i], k=v.id*4, f=c.energy;
        const within=rect && col>=rect.left && col<=rect.right && row>=rect.top && row<=rect.bottom;
        lines.push([v.label,planes[opt.plane],rounded(dx),rounded(dy),rounded(e.x),rounded(e.y),rounded(e.z),
          rounded(e.yaw),rounded(e.pitch),rounded(e.focus),e.diameter,e.fov,
          ...[a.main,a.ghost,a.straight,a.stray,a.coverage].map(x=>x===null?'':rounded(x)),
          a.pass?'是':'否',a.fail.join('、'),a.clipped,a.missing,f[k],f[k+1],f[k+2]+f[k+3],c.hits[0],c.hits[1],
          opt.quality,opt.pattern==='scene'?'当前内容':'白场',data.n,c.extra,
          opt.minMain,opt.maxGhost,opt.maxStray,opt.minCover,opt.minTile,v.c?JSON.stringify(v.c):'',
          v.w?JSON.stringify(v.w):'',centered?'包含中心':'不限位置',within?'是':'否',
          rect?rounded(rect.w):'',rect?rounded(rect.h):'',complete,data.positions.length,a.uncertain?'是':'否',edges.join('、'),
          c.ref?'移除两膜及波片和偏振片':'仅移除控光膜和开窗膜']);
      }
    }
    return '\ufeff'+lines.map(r=>r.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\r\n');
  }

  return { settings,validate,plan,grid,evaluator,measure,assess,grade,summary,summarize,ranked,rectangle,variants,csv,
    defaults,metrics,planes,controlParams,windowParams,samples,COLS,ROWS,TILES,NODES };
});
