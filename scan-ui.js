/* 3D 眼位扫描工作区。光路、网格积分、判定和显示分别更新。 */
(function (global) {
  'use strict';
  const E = global.EyeOptics, A = global.EyeScan;
  if (!E || !A) return;
  const $ = id => document.getElementById(id);
  const fmt = (n, digits=2) => String(+n.toFixed(digits));
  const pct = n => n == null ? '—' : n > 0 && n < 0.01 ? '<0.01%' : fmt(n) + '%';
  const size = rect => rect ? fmt(rect.w) + ' × ' + fmt(rect.h) : '—';
  const plus = n => (n > 0 ? '+' : '') + fmt(n);
  const quality = {quick:'快速', normal:'标准', fine:'精细'};
  const axes = { zy:['左右 Z','高度 −Y'], zx:['左右 Z','前后 X'], xy:['横向 X','高度 −Y'], view:['视线右方','视线上方'] };
  const filmTypes = ['controlFilm','windowFilm'];
  const criteria = ['minMain','maxGhost','maxStray','minCover','minTile'];
  const mapSel = (items, key) => Object.entries(items).map(([k,v]) =>
    '<button type="button" data-' + key + '="' + k + '">' + v + '</button>').join('');
  const press = (id, key, v) => {
    for (const b of $(id).querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset[key] === String(v)));
  };
  function markup() {
    const num = (key, label, step='any', title='') =>
      '<label title="' + title + '">' + label + '<input type="number" step="' + step + '" id="sc-' + key + '"></label>';
    const box = (key, label) => '<label class="eye-check"><input type="checkbox" id="sc-' + key + '">' + label + '</label>';
    const sel = (key, label, options) => '<label>' + label + '<select id="sc-' + key + '">' +
      Object.entries(options).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('') + '</select></label>';
    $('scanOpt').innerHTML = `
      <div class="eye-heading"><strong>眼位扫描</strong><button id="scReset">复位</button></div>
      <div class="sc-pair sc-origin"><div class="eye-caption">扫描中心 · mm</div><button id="scHere">取当前眼位</button></div>
      <div class="sc-inputs sc-xyz">${num('x','X')}${num('y','Y')}${num('z','Z')}</div>
      <div class="sc-inputs sc-stack">${sel('plane','扫描平面',A.planes)}</div>
      <div class="sc-inputs">${num('width','横向跨度 mm',1)}${num('height','纵向跨度 mm',1)}
        ${num('nx','横向点数',2)}${num('ny','纵向点数',2)}</div>
      <div class="sc-note" id="scStep"></div>
      <div class="sc-inputs">${sel('quality','采样精度',quality)}${sel('pattern','能量测试',{scene:'当前画面',white:'整屏白场'})}</div>
      ${box('lock','跟随像心并自动调焦')}
      <div id="scBareRow" hidden>${box('bare','基准同时移除波片和偏振片')}</div>
      <div id="scOptics" class="sc-note"></div>
      <div class="sc-run"><button id="scStart" class="sc-primary">开始扫描</button><button id="scPause" hidden>暂停</button></div>
      <div id="scBar" role="progressbar" aria-label="扫描进度"><i></i></div>
      <div id="scStatus" role="status"></div>
      <button id="scRefine" hidden>加密复核</button>
      <div class="sc-rule">${box('explore','同时试算两种膜的参数')}</div>
      <div id="scExplore">
        <div class="sc-inputs sc-trial">${sel('control','控光膜',A.controlParams)}${num('controlStep','± 步长 °')}</div>
        <div class="sc-inputs sc-trial">${sel('window','遮光膜',A.windowParams)}${num('windowStep','<span id="scUnit"></span>')}</div>
        <p class="sc-note">分别减小、保持、增大一个步长，最多比较 9 组。窗口等比缩放以当前尺寸为 100%。</p>
      </div>
      <button id="scDemo">快速示例 · 169 点</button>
      <button id="scWide" title="载入原双膜场景并预览 56° / 124% 组合">扩展示例 · 775 点</button>`;
    $('scanPane').innerHTML = `
      <div class="sc-head"><button id="scBack">← 人眼观察</button><strong>可视范围</strong><span class="sc-space"></span>
        <button id="scPng" title="导出当前图层与判定条件">导出 PNG</button><button id="scCsv" title="导出所有方案与眼位">导出 CSV</button></div>
      <div class="sc-toolbar">
        <div class="sc-seg" id="scCases">${mapSel(['无膜','仅控光','仅开窗','双膜','当前组合'],'scheme')}</div>
        <div id="scGain" title="只压缩鬼像和杂光的显示量程，不改变数据和判定">
          ${sel('gain','色阶 ',{1:'标准',10:'弱光 10×',100:'弱光 100×'})}</div>
        <div id="scWhich"></div>
      </div>
      <div class="sc-cards">
        <div><span>合格眼位</span><strong id="scCount"></strong></div>
        <div><span id="scRectName">连续范围 · mm</span><strong id="scRect"></strong></div>
        <div><span>框内主像最低</span><strong id="scMin"></strong></div>
        <div><span>框内鬼像最高</span><strong id="scGhost"></strong></div>
        <div><span>框内杂光比最高</span><strong id="scMax"></strong></div>
      </div>
      <div id="scMetrics" class="sc-seg">${mapSel(A.metrics,'metric')}</div>
      <div id="scGraph">
        <canvas id="scMap" tabindex="0" role="img" aria-label="眼位热力图，用方向键移动选中眼位"></canvas>
        <div id="scEmpty"><b></b><span></span><button id="scEmptyAction"></button></div>
        <div id="scTip" hidden></div>
      </div>
      <div id="scRange"></div>
      <div id="scDetail">
        <div class="sc-tiles"><canvas id="scTiles" width="288" height="162" aria-label="LCD 16 × 9 分区"></canvas><span id="scTileInfo"></span></div>
        <div class="sc-point"><div class="sc-pair"><strong id="scPoint"></strong><span id="scPass"></span></div>
          <div id="scValues"></div><div id="scReason"></div></div>
        <button id="scInspect">查看该眼位</button>
      </div>`;
    $('scanMeter').innerHTML = `
      <div class="eye-heading"><strong>合格条件</strong><button id="scLimits">还原阈值</button></div>
      <div class="sc-inputs sc-tests">
        ${num('minMain','主像保留 ≥ %',1,'相对同眼位基准主像')}
        ${num('maxGhost','鬼像残留 ≤ %',0.1,'相对同眼位基准鬼像')}
        ${num('minCover','整屏覆盖 ≥ %',1,'全部通过的 LCD 分区占比')}
        ${num('minTile','分区保留 ≥ %',1,'各分区白场主像相对基准的保留率')}
        ${num('maxStray','杂光 / 主像 ≤ %',0.1,'鬼像、直通、绕板之和除以该方案主像')}
      </div>
      ${box('centered','连续范围必须包含扫描中心')}
      <details id="scHelp"><summary>计算口径与精度</summary>
        <p>主像和鬼像各自除以同眼位基准的同类能量。基准移除控光膜和开窗膜，可选同时移除外加偏振组。杂光还计入双偶直通和绕板。0 表示本次未采到，— 表示基准无样本，鬼像无基准时仅用杂光约束。</p>
        <p>整屏固定用白场，16 × 9 分区逐格检查四角通路和局部能量。连续矩形只覆盖通过的采样点，不保证点间无缺口。建议在边界缩小间距并提高精度复核。</p>
      </details>
      <div class="eye-caption">双膜参数试算</div>
      <div id="scRankNote" class="sc-note"></div>
      <div id="scRank"></div><div id="scDiff"></div>
      <button id="scApply">应用选中方案</button>
      <div class="sc-note" id="scWarning"></div>`;
  }

  const legend = [
    ['#1dbb97','合格'], ['#496788','裁切 / 局部暗'], ['#ce923a','主像低'],
    ['#d36466','鬼像 / 杂光高'], ['#38394e','无主像基准'], ['#192335','未测'],
  ];
  const ramp = ['#342336','#a84a54','#ebad58','#43aeaa','#1aeeac'];
  function shade(power) {
    const value = Math.min(1, Math.max(0,power))*4;
    const i = Math.min(3, Math.floor(value)), t = value-i;
    const rgb = [1,3,5].map(k => Math.round(parseInt(ramp[i].slice(k,k+2),16)*(1-t) + parseInt(ramp[i+1].slice(k,k+2),16)*t));
    return 'rgb(' + rgb.join(',') + ')';
  }
  function passIndex(a) {
    if (!a) return 5;
    if (a.main === null) return 4;
    if (a.pass) return 0;
    if (a.fail.some(t => ['屏幕裁切','局部过暗','屏区缺样'].includes(t))) return 1;
    return a.fail.includes('主像偏低') ? 2 : 3;
  }
  const font = ' "Segoe UI","Microsoft YaHei",sans-serif';
  const labelsOf = (opt, metric) => metric === 'pass' ? legend : [
    ['#38394e','无基准'], ['#192335','未测'],
  ];
  function drawMap(ctx, width, height, stats, opt, chosen, hover, compact=false) {
    const {nx,ny,metric,plane} = opt, {values,rect} = stats;
    const invert = metric==='ghost' || metric==='stray';
    const limit = metric==='ghost' ? opt.maxGhost : opt.maxStray;
    const max = invert ? Math.min(10000, Math.max(0.1,limit*2))/opt.gain : 100;
    const small=width<640, fs=small?11:12;
    const keys=labelsOf(opt,metric);
    const foot=compact ? 0 : metric==='pass'&&small ? 53 : metric==='pass'?31:43;
    const wide=Math.max(10,width-(compact?58:86)), tall=Math.max(10,height-(compact?60:65)-foot);
    // 保留物理纵横比。在很窄的扫描带上保留可点击的格子，坐标以轴刻度为准。
    const ratio=Math.max(0.65,Math.min(3.8,(opt.width*nx/(nx-1))/(opt.height*ny/(ny-1))));
    const w=compact?wide:Math.min(wide,tall*ratio), h=compact?tall:Math.min(tall,wide/ratio);
    const left=(compact?36:55)+(wide-w)/2, top=(compact?28:31)+(tall-h)/2, cw=w/nx, ch=h/ny;
    const x=i=>left+(i+0.5)*cw, y=i=>top+(i+0.5)*ch;
    ctx.fillStyle=compact?'#101c2b':'#0b111b'; ctx.fillRect(0,0,width,height);
    ctx.font=fs+font; ctx.textBaseline='middle';
    const text=(s,px,py,align='center',color='#b0c3d9')=>{
      ctx.fillStyle=color; ctx.textAlign=align; ctx.fillText(s,px,py);
    };
    const lab=axes[plane];
    text(lab[1]+' ↑  mm',left,top-16,'left');
    text(lab[0]+' →  mm',left+w,top-16,'right');
    for (let i=0;i<nx*ny;i++) {
      const col=i%nx,row=Math.floor(i/nx),a=values[i];
      const v=a?.[metric];
      const color = metric==='pass' ? legend[passIndex(a)][0] :
        !a ? legend[5][0] : v==null ? legend[4][0] : shade(invert?1-v/max:v/max);
      const px=left+cw*col, py=top+ch*row;
      ctx.fillStyle=color;
      const gap=compact?0.35:0.65;
      ctx.fillRect(px+gap,py+gap,Math.max(1,cw-gap*2),Math.max(1,ch-gap*2));
      if (metric!=='pass' && a && cw>39 && ch>18 && nx*ny<=375) {
        ctx.font='600 '+fs+font;
        const dark = v!=null && (invert?1-v/max:v/max)>0.43;
        text(v==null?'—':v>999?'>999':v>0&&v<0.01?'<0.01':fmt(v,v<1?2:1),x(col),y(row),'center',dark?'#091929':'#f2f6ff');
      }
    }
    ctx.font=fs+font;
    function ticks(n,step,extent,draw) {
      const half=(n-1)/2, stride=Math.max(1,Math.ceil(extent/step));
      for(let i=0;i<n;i++) if (i===0 || i===half || i===n-1 ||
        (i>=stride && i<n-stride && (i-half)%stride===0)) draw(i);
    }
    ticks(nx,cw,46,i=>text(plus((i/(nx-1)-0.5)*opt.width),x(i),top+h+16));
    ticks(ny,ch,17,i=>text(plus((0.5-i/(ny-1))*opt.height),left-8,y(i),'right'));
    ctx.save();
    ctx.strokeStyle='rgba(228,245,255,.32)'; ctx.setLineDash([2,5]); ctx.lineWidth=1;
    ctx.beginPath(); ctx.moveTo(x((nx-1)/2),top); ctx.lineTo(x((nx-1)/2),top+h);
    ctx.moveTo(left,y((ny-1)/2)); ctx.lineTo(left+w,y((ny-1)/2)); ctx.stroke();
    if (rect) {
      const dx=rect.right-rect.left, dy=rect.bottom-rect.top;
      const a=x(rect.left), b=y(rect.top);
      ctx.setLineDash([]); ctx.lineWidth=3;ctx.strokeStyle='rgba(10,30,44,.6)';
      const outline=()=>{
        ctx.beginPath();
        if (!compact && metric!=='pass') ctx.rect(a-cw/2,b-ch/2,cw*(dx+1),ch*(dy+1));
        else if (dx && dy) ctx.rect(a,b,cw*dx,ch*dy);
        else if (dx||dy) {ctx.moveTo(a,b);ctx.lineTo(a+cw*dx,b+ch*dy);}
        else ctx.arc(a,b,3,0,Math.PI*2);
        ctx.stroke();
      };
      outline(); ctx.setLineDash([6,4]); ctx.lineWidth=2; ctx.strokeStyle='white'; outline();
    }
    ctx.setLineDash([]);
    function outlineCell(i,hovered) {
      if (i<0) return;
      const px=left+cw*(i%nx), py=top+ch*Math.floor(i/nx);
      if (compact) {
        ctx.beginPath();ctx.arc(px+cw/2,py+ch/2,Math.max(3,Math.min(cw,ch)*.37),0,2*Math.PI);
        ctx.fillStyle=hovered?'white':'#ffdf87';ctx.fill();
        ctx.lineWidth=2;ctx.strokeStyle='#061323';ctx.stroke();
        return;
      }
      ctx.lineWidth=4;ctx.strokeStyle='#0d1723';ctx.strokeRect(px+1,py+1,cw-2,ch-2);
      ctx.lineWidth=2;ctx.strokeStyle=hovered?'#fff':'#ffe5a4';ctx.strokeRect(px+1,py+1,cw-2,ch-2);
    }
    outlineCell(chosen,false);
    if (hover!==chosen) outlineCell(hover,true);
    ctx.restore();
    if (compact) return {left,top,cw,ch,w,h};
    const rowSize=small?3:6, base=height-foot/2;
    if (metric==='pass') {
      const stride=(width-12)/rowSize;
      keys.forEach(([c,s],i) => {
        const cur=(i%rowSize+0.5)*stride+6, py=base+(small?i<3?-10:10:0);
        const px=cur-(ctx.measureText(s).width+16)/2;
        ctx.fillStyle=c;ctx.fillRect(px,py-5,10,10);text(s,px+15,py,'left');
      });
    } else {
      const bar=Math.min(width-146,430), px=width/2-bar/2, py=base-8;
      const g=ctx.createLinearGradient(px,py,px+bar,py);
      ramp.forEach((c,i)=>g.addColorStop(i/4,invert?ramp[4-i]:c));
      ctx.fillStyle=g;ctx.fillRect(px,py-4,bar,8);
      text('0%',px-8,py,'right');text((invert?'≥ ':'')+fmt(max,5)+'%',px+bar+8,py,'left');
      const note=invert && opt.gain>1?'   ·   弱光 '+opt.gain+'×':'';
      text((invert?'越低越好':'越高越好')+note+'   ·   深灰为无基准，深蓝为未测',width/2,py+18);
    }
    return {left,top,cw,ch,w,h};
  }

  function drawTiles(a, opt) {
    const ctx=$('scTiles').getContext('2d');
    ctx.clearRect(0,0,288,162);
    if (!a) return;
    a.map.forEach((v,i)=>{
      ctx.fillStyle=v===-2?'#d36466':v===-1?'#667489':v>0 && v+1e-8>=opt.minTile?shade(0.6+0.4*v/100):'#d6a142';
      ctx.fillRect((i%A.COLS)*18,Math.floor(i/A.COLS)*18,16,16);
    });
  }

  // worker 仅用于加速。直接打开目录中的 index.html 或环境禁用 worker 时，按帧让出主线程。
  function compute(scene, data, progress, finished, failed, slow) {
    let workers=[], url=null, timer=0, stopped=false, local=false;
    function stop() {
      stopped=true;
      for (const w of workers) w.terminate();
      workers=[]; clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
      url=null;
    }
    const order=()=>data.positions.filter(p=>!data.cells[p.i]).sort((a,b)=>{
      const {nx,ny}=data.opt;
      const d=p=>(p.col-(nx-1)/2)**2+(p.row-(ny-1)/2)**2;
      return d(a)-d(b);
    });
    let queue=order(), left=queue.length;
    function done(i,cell) {
      data.cells[i]=cell;
      if (!--left) { stop(); finished(); }
      else progress();
    }
    function fallback() {
      if (stopped || local) return;
      stop(); stopped=false; local=true;
      queue=order(); left=queue.length; slow();
      let begin,job,pos;
      function tick() {
        if (stopped) return;
        try {
          begin ||= A.evaluator(scene,data);
          const end=performance.now()+12;
          do {
            if (!job) { pos=queue.shift(); job=begin(pos); }
            if (job.step(2)) { done(pos.i,job.result); job=null; }
          } while (!stopped && performance.now()<end);
          if (!stopped) timer=setTimeout(tick,0);
        } catch (e) { stop(); failed(e.message); }
      }
      timer=setTimeout(tick,0);
    }
    function start() {
      if (stopped) return;
      try {
        if (!left) { stop(); finished(); return; }
        const script=$('scanWorkerSource');
        if (!global.Worker || (!script && location.protocol==='file:')) { fallback(); return; }
        if (script) {
          const src=Array.from(document.querySelectorAll('script[data-scan-source]'),s=>s.textContent);
          url=URL.createObjectURL(new Blob([...src.map(s=>s+'\n;'),script.textContent],{type:'text/javascript'}));
        }
        const n=Math.min(left,6,Math.max(1,(navigator.hardwareConcurrency||4)-1));
        const raw=JSON.parse(JSON.stringify({objects:scene.objects,settings:scene.settings,scope:scene.scope}));
        for (let i=0;i<n;i++) {
          const w=new Worker(url||'scan-worker.js?v=channels1');
          workers.push(w);
          w.onerror=event=>{ event.preventDefault(); fallback(); };
          w.onmessage=({data:m})=>{
            if (stopped || local) return;
            if (m.error) { stop(); failed(m.error); return; }
            if (m.cell) done(m.i,m.cell);
            if (queue.length) w.postMessage({i:queue.shift().i});
            else w.terminate();
          };
          w.postMessage({scene:raw,anchor:data.anchor,opt:data.opt});
        }
      } catch (_) { fallback(); }
    }
    timer=setTimeout(start,0);
    return stop;
  }

  function download(blob,name) {
    const a=document.createElement('a'), link=URL.createObjectURL(blob);
    a.href=link; a.download=name; a.click();
    setTimeout(()=>URL.revokeObjectURL(link),1000);
  }

  function install(app, pauseEye) {
    markup();
    const {state}=app, pane=$('scanPane'), canvas=$('scMap'), wrap=$('app');
    const getEye=()=>state.settings.eye;
    let active=false, cfg, data, key='', message='', problem='', selected=3, chosen=-1, hover=-1;
    let running=false, stop, paintTimer=0, geometry, stats, best, local=false, elapsed=0, startTime=0;
    let group=0, dirty=false, done=0;
    let loading=null, preset='';
    const fields=['x','y','z','lock','centered',...Object.keys(A.defaults).filter(k=>k!=='metric')];
    const position=e=>({x:e.x,y:e.y,z:e.z});
    function scene() {
      const s=state.settings;
      return { objects:state.objects.map(o=>({...o})), scope:state.scope,
        settings:{emit3d:s.emit3d,polRealistic:s.polRealistic,defaultWavelength:s.defaultWavelength,
          sourceWavelengths:s.sourceWavelengths,simulateColors:s.simulateColors,cutoff:s.cutoff,mode:s.mode} };
    }
    function config(e, input) {
      const out=A.settings(input || {});
      for (const k of ['x','y','z']) out[k]=Number.isFinite(input?.[k]) ? Math.min(1e6,Math.max(-1e6,input[k])) : e[k];
      out.lock=typeof input?.lock==='boolean'?input.lock:e.lock;
      out.centered=input?.centered!==false;
      return out;
    }
    function bindFields(e) {
      for (const k of fields) {
        const el=$('sc-'+k);
        if (el.type==='checkbox') el.checked=cfg[k];
        else if (document.activeElement!==el) el.value=typeof cfg[k]==='number'?fmt(cfg[k],['x','y','z'].includes(k)?2:5):cfg[k];
      }
      $('scExplore').hidden=!cfg.explore;
      $('scGain').hidden=!['ghost','stray'].includes(cfg.metric);
      $('scUnit').textContent=cfg.window==='scale'?'± 步长 %':'± 步长 mm';
      $('scStep').textContent=cfg.nx*cfg.ny+' 个眼位 · 间距 '+fmt(cfg.width/(cfg.nx-1))+' × '+fmt(cfg.height/(cfg.ny-1))+' mm';
      $('scOptics').textContent='瞳孔 Ø '+fmt(e.diameter)+' mm · 视场 '+fmt(e.fov)+'°'+
        (cfg.lock?'':' · 固定偏航 '+fmt(e.yaw)+'° / 俯仰 '+fmt(e.pitch)+'° / 对焦 '+fmt(e.focus)+' mm');
      press('scMetrics','metric',cfg.metric);
    }
    function sync(e,g) {
      if (!active) return false;
      const changeGroup=g!==group;
      group=g;
      const polar=state.objects.some(o=>['polarizer','waveplate','circularPolarizer'].includes(o.type) && !o.passive);
      $('scBareRow').hidden=!polar;
      $('sc-bare').checked=!!(polar && e.bare);
      cfg=e.scan=config(e,{...e.scan,bare:$('sc-bare').checked});
      const anchor={...position(cfg),yaw:e.yaw,pitch:e.pitch,focus:e.focus,diameter:e.diameter,fov:e.fov,lock:cfg.lock};
      if (cfg.lock) E.aim(anchor,E.subject(state.objects).center);
      const s=scene(), params={...cfg};
      for (const k of [...criteria,'metric','centered','gain']) delete params[k];
      // 四个基础方案都已积分，仅切换启用状态不重算。多张同类膜混合启用时保留每一张开关。
      const objects=s.objects.map(o=>g!==4 && filmTypes.includes(o.type)?{...o,enabled:true}:o);
      const next=JSON.stringify([objects,s.scope,s.settings,anchor,params]);
      bindFields(e);
      if (next!==key) {
        cancelPreset();
        halt();
        dirty=!!done;
        key=next; problem=''; message=''; data=null; stats=null; best=null; done=0; elapsed=0;
        selected=g; chosen=Math.floor(cfg.nx*cfg.ny/2); hover=-1;
        try {
          data=A.plan(s,anchor,cfg);
          data.cells=Array(data.positions.length).fill(null);
        } catch (error) { problem=error.message; }
      } else if (changeGroup) selected=g;
      draw();
      return true;
    }
    function open(auto=false) {
      if (!getEye()) return;
      pauseEye(); active=true;
      wrap.classList.add('scan-on');
      $('left').scrollTop=$('right').scrollTop=0;
      app.render();
      if (auto) run();
    }
    function cancelPreset() {
      loading?.abort();
      loading=null;
      preset='';
    }
    // 只响应明确载入的定版方案。位置、光路或采样变化后丢弃旧请求和缓存。
    function openPreset(kind,index,inspect=false) {
      const P=global.EyePresets, record=global.READINGS_621?.[kind];
      cancelPreset();
      key='';
      open();
      if (!data) return;
      const target=data, request=new AbortController();
      chosen=index;
      loading=request;
      if (inspect) back();
      else draw();
      const timer=setTimeout(()=>request.abort(),20000);
      P.details(kind,record,request.signal).then(cells=>{
        if (target!==data || request!==loading) return;
        if (data.positions.length!==cells.length || !!data.opt.bare!==(kind==='polar')) throw new Error('预设参数不符');
        data.cells=cells;
        preset=P.names[kind];
        done=cells.length;
      }).catch(err=>{
        if (request===loading) message=(request.signal.aborted?'预存结果加载超时':err.message)+'，可手动开始扫描';
      }).finally(()=>{
        clearTimeout(timer);
        if (request===loading) {loading=null;draw();}
      });
    }
    function demo(wide=false) {
      app.loadLCDDemo(true, true); // 保留原扫描对照的板厚、玻璃和理想膜设置
      key='';
      getEye().scan=wide===true ? {width:300,height:240,nx:31,ny:25,quality:'normal',controlStep:8,windowStep:24} : {quality:'quick'};
      open(true);
      if (wide===true) {
        const preview=data?.list.find(v=>v.dc===1 && v.dw===1);
        if (preview) choose(preview.id);
      }
    }
    function hide() {
      if (!active) return;
      halt(); active=false; hover=-1;
      wrap.classList.remove('scan-on');
      $('left').scrollTop=$('right').scrollTop=0;
    }
    function back() { hide(); app.render(); }
    function halt() {
      clearTimeout(paintTimer); paintTimer=0;
      if (running) elapsed+=performance.now()-startTime;
      stop?.(); stop=null; running=false;
      pane.setAttribute('aria-busy','false');
    }
    function run() {
      if (!data || running) return;
      cancelPreset();
      if (done===data.cells.length) { data.cells.fill(null); done=0; }
      if (!done) elapsed=0;
      running=true; dirty=false; message=''; local=false; startTime=performance.now();
      pane.setAttribute('aria-busy','true');
      stop=compute(scene(),data,()=>{
        if (!paintTimer) paintTimer=setTimeout(()=>{paintTimer=0;draw();},115);
      },()=>{ halt(); draw(); },err=>{
        halt(); message='计算中断 · '+err;draw();
      },()=>{local=true;draw();});
      draw();
    }
    function update(values) {
      const e=getEye();
      e.scan=config(e,{...cfg,...values});
      sync(e,E.selection(state.objects));
      app.scheduleAutosave();
    }
    function setStatus() {
      done=data?data.cells.reduce((count,c)=>count+Number(!!c),0):0;
      const total=cfg.nx*cfg.ny, all=done===total;
      const pctText=fmt(done/total*100,1)+'%';
      pane.dataset.ready=all?'1':'0';
      pane.dataset.count=String(done);
      $('scBar').firstElementChild.style.width=pctText;
      $('scBar').setAttribute('aria-valuenow',String(Math.round(100*done/total)));
      $('scStart').disabled=running||!data||!!loading;
      $('scStart').textContent=loading?'读取扫描详情…':running?'计算中 '+pctText:all?'重新扫描':done?'继续扫描':'开始扫描';
      $('scPause').hidden=!running;
      const denser=refinement();
      $('scRefine').hidden=running || !all || (denser.nx===cfg.nx && denser.ny===cfg.ny);
      $('scRefine').textContent='加密复核 · '+denser.nx+' × '+denser.ny+' · '+quality[denser.quality];
      $('scRefine').title='保持原范围和已有采样位置，尽量将步距减半，最低用标准精度重新计算';
      $('scPng').disabled=$('scCsv').disabled=!done || running;
      $('scStatus').textContent=loading?'正在读取 621 个预存眼位':preset?'已载入 621 点 · '+preset:message||(problem?'请检查场景':running?
        (local?'分批计算':'并行计算')+' · '+done+' / '+total:all?'已完成 '+total+' 点 · '+fmt(elapsed/1000,1)+' s':
        done?'已暂停 · '+done+' / '+total:dirty?'条件已变更，请重新扫描':'等待开始');
      const empty=$('scEmpty');
      empty.hidden=!!done || running;
      if (!empty.hidden) {
        empty.querySelector('b').textContent=loading?'正在载入 621 个眼位':problem?'当前场景不能做整屏扫描':dirty?'扫描条件已变化':'计算整屏可视范围';
        $('scEmptyAction').hidden=!!loading;
        empty.querySelector('span').textContent=loading?'读取精细扫描结果，无需重新计算。':problem||message||'将测量 '+total+' 个眼位。可在右侧调整判定条件，比较两种膜的效果。';
        $('scEmptyAction').textContent=problem?'载入示例':'开始扫描';
      }
    }

    function variant() { return data?.list[selected]; }
    function canApply() {
      return data && variant()?.available && !state.objects.some(o=>filmTypes.includes(o.type) && !o.passive && o.locked);
    }
    function description(v) {
      if (!v) return '';
      return v.id===3 && v.caption?'原双膜 · '+v.caption:v.id>3&&v.c?'试算 · '+v.caption:v.label;
    }
    function describeChange(v) {
      if (!v?.c) return '';
      const w=v.w, win=cfg.window==='scale'?
        '窗口 '+fmt(w.windowHeight)+' × '+fmt(w.windowWidth)+(state.objects.some(o=>o.type==='windowFilm'&&o.shape==='trapezoid')?' / '+fmt(w.endWidth):'')+' mm':
        A.windowParams[cfg.window]+' '+fmt(w[cfg.window])+' mm';
      return A.controlParams[cfg.control]+' '+fmt(v.c[cfg.control])+'°，'+win;
    }
    function choose(id) {
      if (!data?.list[id]?.available) return;
      selected=id;
      draw();
    }
    function ranking() {
      const list=$('scRank');
      list.replaceChildren();
      best=null;
      const possible=data?.alternatives;
      let note=problem?'':data?.warning||(!possible?'可在左侧开启参数试算。':!done || running?'扫描完成后，按连续矩形面积、通过点数排序。':'');
      const v=variant();
      if (possible && done && !running) {
        const ranked=A.ranked(data,cfg,cfg.centered);
        best=ranked[0];
        note=A.controlParams[cfg.control]+' · '+A.windowParams[cfg.window]+'　/　范围 mm　/　合格点';
        if (done!==data.cells.length) note='局部结果 · '+note;
        for (const item of ranked) {
          const opt=data.list[item.id], b=document.createElement('button');
          b.dataset.id=String(item.id);
          b.setAttribute('aria-pressed',String(selected===item.id));
          for (const val of [opt.caption+(item.id===3?' 原':''),size(item.rect),item.count]) {
            const span=document.createElement('span');span.textContent=val;b.appendChild(span);
          }
          b.title=describeChange(opt)+'。点击预览热力图';
          b.onclick=()=>choose(item.id);
          list.appendChild(b);
        }
      }
      $('scRankNote').textContent=note;
      $('scApply').hidden=!v || selected===group;
      $('scApply').disabled=!canApply() || running || !done || (selected>3 && done!==data.cells.length);
      $('scApply').textContent=selected>3?'应用参数并重新扫描':'启用选中膜片组合';
      $('scDiff').textContent=describeChange(v);
      $('scWarning').textContent=problem?'':!canApply()?'有膜片锁定，仅可预览。':
        selected>3&&v?.c?'正在预览，尚未修改场景。应用参数后可撤销。':
        best?.rect?.area>0?'首行是本轮连续面积最大的组合。点击任一行预览。':
        best?'当前候选没有覆盖二维连续区域，可试调步长或扫描间距。':'';
    }
    function bounds(r) {
      const edge=stats.edges.length?' · 可视区触及'+stats.edges.join('、')+'边，建议扩大扫描':'';
      if (!r) return (cfg.centered?'中心未通过，暂无线框':'暂无连续范围')+edge;
      const p=data.positions[r.top*cfg.nx+r.left], q=data.positions[r.bottom*cfg.nx+r.right];
      const a=axes[cfg.plane];
      return '白虚线　'+a[0]+' '+plus(p.dx)+' 至 '+plus(q.dx)+'　'+a[1]+' '+plus(q.dy)+' 至 '+plus(p.dy)+' mm'+
        (r.area===0?' · 仅单排、单列或单点':'')+edge;
    }
    function draw() {
      if (!active) return;
      setStatus();
      stats=data && done?A.summary(data,selected,cfg,cfg.centered):null;
      press('scCases','scheme',selected);
      for (const b of $('scCases').children) {
        const i=Number(b.dataset.scheme);
        if (i<4 && data) b.textContent=data.list[i].label;
        b.hidden=i===4 && group!==4;
        b.disabled=!data?.list[i]?.available;
      }
      $('scWhich').textContent=(selected===group?'当前 · ':'')+description(variant());
      $('scCount').textContent=stats?stats.count+' / '+done+'  ·  '+pct(100*stats.count/done):'—';
      $('scRectName').textContent=(cfg.centered?'含中心':'最大')+'连续范围 · mm';
      $('scRect').textContent=size(stats?.rect);
      $('scMin').textContent=pct(stats?.inside?.minMain);
      $('scGhost').textContent=pct(stats?.inside?.maxGhost);
      $('scMax').textContent=pct(stats?.inside?.maxStray);
      $('scRange').textContent=!stats?'点击热力图选择眼位，方向键微调':
        (done!==data.cells.length?'局部结果 · ':'')+bounds(stats.rect)+(stats.uncertain?' · '+stats.uncertain+' 个合格点建议加密复核':'')+
        (stats.inside?.unknown?' · '+stats.inside.unknown+' 点无鬼像基准':'');
      ranking(); paint(); detail();
    }
    function paint() {
      if (!active) return;
      const {clientWidth:w,clientHeight:h}=canvas;
      if (!w || !h) return;
      const ratio=Math.min(2,global.devicePixelRatio||1);
      canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
      const ctx=canvas.getContext('2d');
      ctx.scale(ratio,ratio);
      geometry=stats ? drawMap(ctx,w,h,stats,cfg,chosen,hover):null;
      if (hover<0 || !geometry) $('scTip').hidden=true;
    }

    function detail() {
      const p=data?.positions[chosen], a=p?A.assess(data.cells[chosen],selected,cfg,true):null;
      drawTiles(a,cfg);
      $('scPoint').textContent=p?'X '+fmt(p.eye.x)+'　Y '+fmt(p.eye.y)+'　Z '+fmt(p.eye.z)+' mm':'未选择眼位';
      $('scPass').textContent=a?(a.pass?'合格':'未通过'):'未测';
      $('scPass').dataset.pass=a?String(a.pass):'';
      $('scTileInfo').textContent=a?'整屏 '+a.ok+' / '+A.TILES:'LCD 16 × 9';
      $('scTiles').title='按 LCD 本地坐标排列。绿为通过，红为裁切，黄为局部太暗，灰为缺样。';
      const values=$('scValues'); values.replaceChildren();
      for (const [label,k] of [['主像','main'],['鬼像','ghost'],['覆盖','coverage'],['杂光比','stray']]) {
        const span=document.createElement('span'), b=document.createElement('b');
        span.textContent=label+' ';b.textContent=pct(a?.[k]);span.appendChild(b);values.appendChild(span);
      }
      const reasons=[];
      if (a) {
        reasons.push(...a.fail);
        if (a.clipped) reasons.push(a.clipped+' 格裁切');
        if (a.missing) reasons.push(a.missing+' 格缺样');
        if (a.ghost===null) reasons.push('基准鬼像无样本');
        if (a.uncertain) reasons.push('建议提高精度');
      }
      $('scReason').textContent=reasons.join(' · ') || (a?'各项达到设定条件 · 可返回人眼画面复核':'点选眼位查看结果');
      const apply=selected!==group;
      $('scInspect').textContent=apply?(selected>3?'应用参数并看图':'启用方案并看图'):'查看该眼位';
      $('scInspect').title=cfg.pattern==='white'?'返回人眼后显示 LCD 实际内容':'使用此眼位、朝向和调焦值，切换到合成层';
      $('scInspect').disabled=!a || (apply && $('scApply').disabled);
    }
    function apply(inspect) {
      const p=data?.positions[chosen], v=variant();
      if (!p || !v) return;
      const different=selected!==group;
      if (different) {
        if ($('scApply').disabled) return;
        for (const o of state.objects) {
          const i=filmTypes.indexOf(o.type);
          if (i<0 || o.passive) continue;
          if (v.c && selected>3) Object.assign(o,i===0?v.c:v.w);
          o.enabled=!!((v.c?3:selected) & (1<<i));
        }
        app.pushHistory(); app.renderProps();
      }
      if (inspect) {
        Object.assign(getEye(),p.eye,{layer:'all',zoom:null,compare:true});
        app.scheduleAutosave();
        back();
      } else {
        const rescan=different && selected>3 && v.c;
        app.render();
        if (rescan) run();
      }
    }
    function at(event) {
      if (!geometry) return -1;
      const {left,top,cw,ch,w,h}=geometry, box=canvas.getBoundingClientRect();
      const x=event.clientX-box.left-left, y=event.clientY-box.top-top;
      return x<0||y<0||x>=w||y>=h?-1:Math.floor(y/ch)*cfg.nx+Math.floor(x/cw);
    }
    function setPoint(i) {
      if (!data || i<0 || i>=data.cells.length) return;
      chosen=i; hover=-1;
      paint(); detail();
    }
    canvas.onpointermove=event=>{
      if (event.pointerType==='touch') return;
      const i=at(event), tip=$('scTip');
      if (i!==hover) {hover=i;paint();}
      if (i<0) return;
      const a=stats.values[i], p=data.positions[i];
      const box=canvas.getBoundingClientRect();
      tip.hidden=false;
      tip.textContent=plus(p.dx)+' / '+plus(p.dy)+' mm　'+(a?(a.pass?'合格':a.fail.join('、'))+
        '\n主像 '+pct(a.main)+'　鬼像 '+pct(a.ghost)+'\n覆盖 '+pct(a.coverage)+'　杂光比 '+pct(a.stray):'未测');
      const px=event.clientX-box.left, py=event.clientY-box.top;
      tip.style.left=Math.max(4,px+tip.offsetWidth+16>box.width?px-tip.offsetWidth-12:px+12)+'px';
      tip.style.top=Math.max(4,py+tip.offsetHeight+16>box.height?py-tip.offsetHeight-12:py+12)+'px';
    };
    canvas.onpointerleave=()=>{hover=-1;paint();};
    canvas.onclick=event=>{setPoint(at(event));canvas.focus({preventScroll:true});};
    canvas.onkeydown=event=>{
      const {nx}=cfg;
      const step={ArrowLeft:chosen%nx===0?0:-1,ArrowRight:chosen%nx===nx-1?0:1,ArrowUp:-nx,ArrowDown:nx}[event.key];
      if (step===undefined) return;
      event.stopPropagation();event.preventDefault();setPoint(chosen+step);
    };
    if (global.ResizeObserver) new ResizeObserver(paint).observe($('scGraph'));
    else global.addEventListener('resize',paint);

    function refinement() {
      const twice=(n,max)=>2*n-1<=max?2*n-1:n;
      return {nx:twice(cfg.nx,41),ny:twice(cfg.ny,31),quality:cfg.quality==='quick'?'normal':cfg.quality};
    }
    function refine() {
      const {col,row}=data.positions[chosen], id=selected, {nx,ny}=cfg;
      const denser=refinement();
      update(denser);
      if (!data) return;
      selected=id;
      chosen=(row*(cfg.ny-1)/(ny-1))*cfg.nx + col*(cfg.nx-1)/(nx-1);
      run();
    }
    function savePNG() {
      if (!stats || running) return;
      const c=document.createElement('canvas'), ctx=c.getContext('2d');
      const w=1120,h=920;
      c.width=w*2;c.height=h*2;ctx.scale(2,2);
      ctx.fillStyle='#0b111b';ctx.fillRect(0,0,w,h);
      const line=(s,y,px=15,color='#b0c3d9')=>{
        ctx.font=px+font; ctx.fillStyle=color;
        ctx.textBaseline='middle';ctx.textAlign='left';ctx.fillText(s,32,y,w-64);
      };
      const v=variant(), e=data.anchor;
      line('眼位扫描  /  '+A.metrics[cfg.metric]+'　　'+description(v)+(done!==data.cells.length?'　　部分结果':''),34,23,'#e6f1ff');
      line('合格眼位 '+stats.count+' / '+done+'　  '+(cfg.centered?'含中心':'最大')+'连续范围 '+size(stats.rect)+' mm　  '+
        '框内主像最低 '+pct(stats.inside?.minMain)+'　  鬼像最高 '+pct(stats.inside?.maxGhost)+'　  杂光比最高 '+pct(stats.inside?.maxStray),74,17,'#59dfc5');
      line('中心 XYZ ('+[cfg.x,cfg.y,cfg.z].map(v=>fmt(v)).join(', ')+') mm　'+A.planes[cfg.plane]+'　'+cfg.nx+' × '+cfg.ny+
        ' 点　瞳孔 Ø '+fmt(e.diameter)+' mm　视场 '+fmt(e.fov)+'°　'+(cfg.lock?'跟随像心':'固定视线')+'　'+quality[cfg.quality]+
        ' · '+(cfg.pattern==='white'?'白场':'当前画面'),108);
      ctx.save();ctx.translate(16,126);drawMap(ctx,w-32,610,stats,cfg,-1,-1);ctx.restore();
      line(bounds(stats.rect)+(stats.inside?.unknown?' · '+stats.inside.unknown+' 点无鬼像基准':''),764,16,'#e6f1ff');
      line('主像 ≥ '+pct(cfg.minMain)+'　鬼像 ≤ '+pct(cfg.maxGhost)+'　杂光 / 主像 ≤ '+pct(cfg.maxStray)+
        '　整屏覆盖 ≥ '+pct(cfg.minCover)+'　分区主像 ≥ '+pct(cfg.minTile),801);
      line((cfg.bare?'基准移除两膜和偏振组。':'基准仅移除控光及开窗膜。')+(describeChange(v)||'直通和绕板光计入杂光。'),839);
      line('整屏按白场 16 × 9 分区检查，连续范围取首末合格采样点。0 代表未采到，— 代表无基准。请对边界加密复核。',882,14,'#8fa3bf');
      c.toBlob(blob=>{if (blob) download(blob,'ray-optics-scan-'+cfg.metric+'.png');},'image/png');
    }
    for (const k of fields) {
      const el=$('sc-'+k);
      el.onchange=()=>{
        const value=el.type==='checkbox'?el.checked:el.type==='number'?el.valueAsNumber:el.value;
        if (el.type!=='number'||Number.isFinite(value)) update({[k]:value});
        if (el.type==='number') el.value=fmt(cfg[k],['x','y','z'].includes(k)?2:5);
      };
    }
    $('sc-bare').onchange=()=>{ getEye().bare=$('sc-bare').checked; update({}); };
    $('scanOpen').onclick=()=>open();
    $('scBack').onclick=back;
    $('scHere').onclick=()=>update({...position(getEye()),lock:getEye().lock});
    $('scReset').onclick=()=>update(config(getEye()));
    $('scLimits').onclick=()=>update(Object.fromEntries(criteria.map(k=>[k,A.defaults[k]])));
    $('scStart').onclick=run;
    $('scRefine').onclick=refine;
    $('scPause').onclick=()=>{halt();draw();};
    $('scDemo').onclick=()=>demo();
    $('scWide').onclick=()=>demo(true);
    $('scEmptyAction').onclick=()=>problem?demo():run();
    $('scApply').onclick=()=>apply(false);
    $('scInspect').onclick=()=>apply(true);
    $('scPng').onclick=savePNG;
    $('scCsv').onclick=()=>download(new Blob([A.csv(data,cfg,cfg.centered)],{type:'text/csv;charset=utf-8'}),'ray-optics-scan.csv');
    for (const b of $('scCases').children) b.onclick=()=>choose(Number(b.dataset.scheme));
    for (const b of $('scMetrics').children) b.onclick=()=>update({metric:b.dataset.metric});
    return { open, openPreset, hide, demo, sync, savePNG, get active(){return active;}, get busy(){return running;},
      get data(){return data;}, get stats(){return stats;}, get chosen(){return chosen;} };
  }
  global.EyeScanUI={install,drawMap,legend,ramp};
})(window);
