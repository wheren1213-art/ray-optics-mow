/* 双方案对照只读静态积分结果。点选「扫描详情」或「查看人眼」才载入一个独立、可编辑的场景。 */
(function (global) {
  'use strict';
  const P=global.EyePresets, A=global.EyeScan, charts=global.EyeScanUI, records=global.READINGS_621;
  if (!P || !charts || !records) return;
  const $=id=>document.getElementById(id);
  const {nx,ny,width,height}=P.grid;
  const num=n=>+(n.toFixed(2));
  const pct=(n,d=2)=>n==null?'—':n>0&&n<10**(-d)?'＜'+10**(-d)+'%':Number(n.toFixed(d))+'%';
  const signed=v=>v>0?'+'+v:String(v);
  const offset=i=>({x:(i%nx-(nx-1)/2)*width/(nx-1),y:((ny-1)/2-Math.floor(i/nx))*height/(ny-1)});
  const metrics={pass:'综合可视区',main:'主像保留',ghost:'鬼像残留',coverage:'整屏覆盖',stray:'杂光比'};
  const limits={0:'不设下限',40:'40%',60:'60%'};
  const choices=items=>Object.entries(items).map(([k,v])=>'<button type="button" value="'+k+'">'+v+'</button>').join('');
  function card(kind,index) {
    const f=kind==='film';
    return `<article class="cmp-card" data-case="${kind}">
      <div class="cmp-name"><b>${index?'B':'A'}</b><h2>${P.names[kind]}</h2>
        <span class="cmp-count"></span></div>
      <div class="cmp-stats">
        <div><small>含中心连续范围 · mm</small><strong class="cmp-size"></strong></div>
        <div><small>框内最低主像</small><strong class="cmp-low"></strong></div>
        <div><small>框内最高鬼像</small><strong class="cmp-high"></strong></div>
      </div>
      <canvas tabindex="0" role="img" aria-label="${P.names[kind]}眼位热力图，点击或用方向键选择眼位"></canvas>
      <div class="cmp-bounds"></div>
      <div class="cmp-readout">
        <div class="cmp-status"><strong class="cmp-pos"></strong><span class="cmp-reason"></span></div>
        <div class="cmp-values">${Object.entries(metrics).slice(1).map(([k,label])=>
          '<div><small>'+label+'</small><b data-field="'+k+'"></b></div>').join('')}</div>
      </div>
      <div class="cmp-actions">
        <button type="button" data-action="eye" aria-label="查看${P.names[kind]}在所选眼位的人眼图像">查看该眼位人眼图</button>
        <button type="button" data-action="scan" aria-label="载入${P.names[kind]}的扫描详情和可编辑场景">扫描详情与调参 →</button>
      </div>
      <div class="cmp-recipe">${f?'48° 微百叶防窥膜，控光方向 90°，启用实际透光参考曲线。':'输入 ¼ 波片 2°，输出 ½ 波片 −15° 和检偏片 56°，关闭防窥膜。'}</div>
    </article>`;
  }
  function markup(root) {
    root.innerHTML=`<div class="cmp-shell">
      <header><div><div class="cmp-tag">RAY OPTICS &nbsp; / &nbsp; 眼位扫描</div>
        <h1 id="compareTitle">两套优化方案对比</h1></div>
        <div class="cmp-nav">
          <button type="button" id="cmpShare">复制对比链接</button>
          <button type="button" id="cmpClose" autofocus>返回模拟器 <span aria-hidden="true">×</span></button>
        </div>
      </header>
      <p class="cmp-intro">每套 <b>621</b> 个眼位 · 共用同一梯形窗 · 550 nm 整屏白场模拟</p>
      <div id="cmpCopy" hidden><label for="cmpUrl">可手动复制下方链接</label><input id="cmpUrl" readonly></div>
      <div class="cmp-controls">
        <div class="cmp-seg" id="cmpLayers" role="group" aria-label="热力图指标">${choices(metrics)}</div>
        <div class="cmp-gate"><span>主像最低保留</span><div class="cmp-seg" id="cmpLimits" role="group" aria-label="主像最低保留率">${choices(limits)}</div></div>
      </div>
      <div id="cmpStatement" role="status"></div>
      <div class="cmp-key"><div id="cmpLegend"></div><span class="cmp-dash">含中心的最大连续区域</span>
        <button type="button" id="cmpCenter">回到中心</button></div>
      <div class="cmp-cards">${P.ids.map(card).join('')}</div>
      <div class="cmp-help">两图联动，点格子或用方向键选眼位。金点是选中位置，左右步长 10 mm，上下步长 5 mm。进入人眼或扫描详情会载入所选示例。</div>
      <details><summary>判定标准、光路参数与复测方法</summary>
        <div class="cmp-notes">
          <div><h3>怎样算通过</h3>
            <p>同一眼位下，主像和鬼像分别与移除外加膜片及偏振组后的同类光比较。鬼像残留 ≤ 1%，全部杂光与当前主像之比 ≤ 2%。</p>
            <p>屏幕 16 × 9 个分区都要通过四角检查，各区主像至少保留 10%。取消总主像下限时，仍会检查每个分区。</p></div>
          <div><h3>共用的观察条件</h3>
            <p>LCD 160 × 90 mm，中心距板 200 mm，倾斜 37.7°。正交百叶间距 0.3 mm，单层厚 0.95 mm，玻璃折射率 1.5，铝反射层。梯形窗高 209 mm，两端宽 313 / 412 mm，中心偏移 U +57.5 mm。</p>
            <p>中心眼距 500 mm，瞳孔 4 mm，视场 64°。固定 X 坐标，眼睛始终朝向像心。</p></div>
          <div><h3>如何看实物差异</h3>
            <p>这里使用 27 × 23 点预存结果，每个眼位每分区 576 个基础样本。白框只包含连续通过的采样点，点间未做实物验证。</p>
            <p>人眼图使用彩色图卡，热图按白场计算。请在扫描详情修改实物参数后重新扫描。返回这里始终显示两套原始预设。<a href="使用说明.html#compare621" target="_blank" rel="noopener">查看使用说明 ↗</a></p></div>
        </div>
      </details>
    </div>`;
  }
  function install(load) {
    const root=$('compareDialog');
    markup(root);
    const list=P.ids.map(kind=>{
      const node=root.querySelector('[data-case="'+kind+'"]'), el=s=>node.querySelector(s);
      return {kind,node,el,canvas:el('canvas')};
    });
    let point=P.center, hover=-1, metric='pass', minMain=0, previous='', copyTimer;
    function read(hash) {
      const [page,query]=hash.split('?'), q=new URLSearchParams(query);
      const i=q.has('point') ? +q.get('point') : P.center;
      return {page,point:Number.isInteger(i)&&i>=0&&i<P.size?i:P.center,
        minMain:Object.hasOwn(limits,q.get('min'))?+q.get('min'):0,
        metric:Object.hasOwn(metrics,q.get('layer'))?q.get('layer'):'pass', inspect:q.get('view')==='eye'};
    }
    function route(page='#compare',inspect=false) {
      const q=new URLSearchParams();
      if (metric!=='pass') q.set('layer',metric);
      if (minMain) q.set('min',minMain);
      if (point!==P.center) q.set('point',point);
      if (inspect) q.set('view','eye');
      return page+(q.toString()?'?'+q:'');
    }
    function replace(hash) {
      if (location.hash===hash || location.protocol==='file:') return;
      history.replaceState(null,'',location.pathname+location.search+hash);
    }
    function syncURL() {
      $('cmpCopy').hidden=true;
      replace(route());
    }
    function mark(id,key) {
      for (const button of $(id).children) button.setAttribute('aria-pressed',String(button.value===String(key)));
    }
    function paint() {
      if (!root.open) return;
      const dpr=Math.min(2,global.devicePixelRatio||1);
      const cfg={...A.defaults,...P.grid,minMain,metric};
      for (const card of list) {
        const {canvas,stats}=card;
        const w=canvas.clientWidth, h=canvas.clientHeight;
        if (!stats || !w || !h) continue;
        const width=Math.round(w*dpr), height=Math.round(h*dpr);
        if (canvas.width!==width || canvas.height!==height) {canvas.width=width;canvas.height=height;}
        const ctx=canvas.getContext('2d');
        ctx.setTransform(width/w,0,0,height/h,0,0);
        card.bounds=charts.drawMap(ctx,w,h,stats,cfg,point,hover,true);
      }
    }
    function detail() {
      const i=hover>=0?hover:point, {x,y}=offset(i);
      const pos='左右 '+signed(x)+' · 高度 '+signed(y)+' mm';
      for (const {el,stats,kind,canvas} of list) {
        const v=stats.values[i], reason=el('.cmp-reason');
        el('.cmp-pos').textContent=pos;
        reason.textContent=v.pass?'通过':v.fail.join(' · ');
        reason.dataset.pass=String(v.pass);
        for (const k of ['main','ghost','stray','coverage']) el('[data-field="'+k+'"]').textContent=pct(v[k],k==='ghost'?3:2);
        canvas.setAttribute('aria-label',P.names[kind]+'，'+pos+'，主像 '+pct(v.main)+'，鬼像 '+pct(v.ghost,3)+'，'+reason.textContent+'。方向键选择眼位');
      }
      paint();
    }
    function draw() {
      mark('cmpLayers',metric);mark('cmpLimits',minMain);
      const key=$('cmpLegend');
      if (metric==='pass') {
        key.innerHTML=charts.legend.slice(0,4).map(([c,s])=>'<span><i style="background:'+c+'"></i>'+s+'</span>').join('');
      } else {
        const inverse=metric==='ghost'||metric==='stray', colors=charts.ramp.slice();
        if (inverse) colors.reverse();
        const max=metric==='ghost'?'≥ 2%':metric==='stray'?'≥ 4%':'100%';
        key.innerHTML='<span>'+metrics[metric]+' · '+(inverse?'越低越好':'越高越好')+'</span>0%<i class="cmp-ramp" style="background:linear-gradient(90deg,'+colors.join(',')+')"></i>'+max;
      }
      for (const card of list) {
        const {kind,el}=card;
        const stats=card.stats=P.overview(kind,records[kind],minMain);
        const {inside,rect}=stats;
        el('.cmp-count').textContent=stats.count+' / '+P.size+' 通过';
        el('.cmp-size').textContent=rect?rect.w+' × '+rect.h:'无合格区';
        el('.cmp-low').textContent=pct(inside?.minMain);
        el('.cmp-high').textContent=pct(inside?.maxGhost,3);
        const a=rect&&offset(rect.top*nx+rect.left), b=rect&&offset(rect.bottom*nx+rect.right);
        el('.cmp-bounds').textContent=rect?'左右 '+signed(a.x)+' 至 '+signed(b.x)+' mm　·　高度 '+signed(b.y)+' 至 '+signed(a.y)+' mm':
          stats.count?'中心眼位未通过，暂无含中心范围。':'该门槛下无合格眼位。降低主像门槛可查看变化。';
      }
      const [a,b]=list.map(card=>card.stats);
      $('cmpStatement').textContent=b.rect&&a.rect?
        '防窥膜方案的横向范围多出 '+num(b.rect.w-a.rect.w)+' mm，偏振方案框内最低主像保留率高 '+num(a.inside.minMain-b.inside.minMain)+' 个百分点。':
        '要求主像至少保留 '+minMain+'% 时，偏振方案仍有 '+a.count+' 个合格眼位，防窥膜方案有 '+b.count+' 个。';
      detail();
    }
    function select(i) {
      if (i<0||i>=P.size) return;
      point=i;hover=-1;
      syncURL();detail();
    }
    function show() {
      hover=-1;
      if (!root.open) {root.showModal();root.scrollTop=0;}
      draw();
    }
    function close() {
      root.close();
      replace(previous);
    }
    function enter(kind,inspect) {
      root.close();
      previous=route('#'+kind+'-621',inspect);
      replace(previous);
      load(kind,{point,metric,minMain,inspect});
    }
    function setFromURL() {
      const s=read(location.hash);
      const kind=P.ids.find(k=>s.page==='#'+k+'-621');
      if (!kind && s.page!=='#compare') {
        if (root.open) root.close();
        return false;
      }
      ({point,metric,minMain}=s);
      if (kind) {
        enter(kind,s.inspect);
        return true;
      }
      return false;
    }
    function showInitial() {
      if (read(location.hash).page==='#compare') show();
    }
    global.addEventListener('hashchange',event=>{
      const old=new URL(event.oldURL).hash;
      if (read(old).page!=='#compare') previous=old;
      setFromURL();showInitial();
    });
    for (const id of ['compareOpen','compareScene']) {
      const button=$(id);
      button.hidden=false;
      button.onclick=()=>{
        previous=location.hash;
        syncURL();show();
      };
    }
    root.addEventListener('cancel',event=>{event.preventDefault();close();});
    root.addEventListener('keydown',event=>event.stopPropagation());
    $('cmpClose').onclick=close;
    $('cmpCenter').onclick=()=>select(P.center);
    $('cmpShare').onclick=async()=>{
      const link=new URL(route(),location.href).href;
      try {
        await navigator.clipboard.writeText(link);
        $('cmpShare').textContent='已复制链接';
        clearTimeout(copyTimer);
        copyTimer=setTimeout(()=>{$('cmpShare').textContent='复制对比链接';},1800);
      } catch {
        $('cmpCopy').hidden=false;
        $('cmpUrl').value=link;
        $('cmpUrl').select();
      }
    };
    for (const b of $('cmpLayers').children) b.onclick=()=>{metric=b.value;syncURL();draw();};
    for (const b of $('cmpLimits').children) b.onclick=()=>{minMain=Number(b.value);syncURL();draw();};
    for (const item of list) {
      const {canvas,el,kind}=item;
      el('[data-action="scan"]').onclick=()=>enter(kind,false);
      el('[data-action="eye"]').onclick=()=>enter(kind,true);
      function hit(event) {
        if (!item.bounds) return -1;
        const box=canvas.getBoundingClientRect(), {left,top,cw,ch}=item.bounds;
        const x=Math.floor(((event.clientX-box.left)*canvas.clientWidth/box.width-left)/cw);
        const y=Math.floor(((event.clientY-box.top)*canvas.clientHeight/box.height-top)/ch);
        return x<0||y<0||x>=nx||y>=ny?-1:y*nx+x;
      }
      canvas.onpointermove=event=>{
        if (event.pointerType==='touch') return;
        const i=hit(event);
        if (hover!==i) {hover=i;detail();}
      };
      canvas.onpointerleave=()=>{if (hover>=0) {hover=-1;detail();}};
      canvas.onclick=event=>{select(hit(event));canvas.focus({preventScroll:true});};
      canvas.onkeydown=event=>{
        const step={ArrowLeft:point%nx?-1:0,ArrowRight:point%nx===nx-1?0:1,ArrowUp:-nx,ArrowDown:nx,Home:P.center-point}[event.key];
        if (step!==undefined) {event.preventDefault();select(point+step);}
      };
    }
    if (global.ResizeObserver) {
      const observer=new ResizeObserver(paint);
      for (const {canvas} of list) observer.observe(canvas);
    } else global.addEventListener('resize',paint);
    return {start:setFromURL, showInitial};
  }
  global.EyeComparison={install};
})(window);
