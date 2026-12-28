/* 3D 人眼观察。保持场景和观察参数分离，转动三维示意图不会改变人眼朝向。 */
(function (global) {
  'use strict';
  const E = global.EyeOptics;
  if (!E) return;
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const fmt = x => String(Math.round(x * 100) / 100);
  const filmTypes = ['controlFilm', 'windowFilm'];
  const names = ['不加膜', '仅控光', '仅开窗', '两膜叠加', '自定义'];
  const controls = [
    ['x', '位置 X', -1200, 1200, 1], ['y', '位置 Y', -1200, 1200, 1], ['z', '左右 Z', -300, 300, 1],
    ['yaw', '偏航 °', -180, 180, 0.5], ['pitch', '俯仰 °', -90, 90, 0.5],
    ['diameter', '瞳孔直径', 0.5, 12, 0.1], ['focus', '调焦距离', 5, 2500, 5], ['fov', '水平视场 °', 10, 130, 1],
    ['ev', '曝光 EV', -6, 8, 0.25],
  ];

  // 对照图案在模拟器内生成，和导入的 LCD 缩略图使用同一条光路。
  function testChart() {
    const w = 128, h = 72, rgb = new Array(w * h).fill(0x030712);
    function rect(x, y, sx, sy, color) {
      for (let j = y; j < y + sy; j++) for (let i = x; i < x + sx; i++) rgb[j * w + i] = color;
    }
    rect(0, 0, 128, 3, 0x42e6d0); rect(0, 69, 128, 3, 0x42e6d0);
    rect(0, 3, 3, 66, 0x42e6d0); rect(125, 3, 3, 66, 0x42e6d0);
    const glyphs = [
      ['01110','11011','11011','11011','11111','11011','11011'],
      ['11111','01110','01110','01110','01110','01110','11111'],
      ['11110','11011','11011','11110','11110','11011','11011'],
    ];
    glyphs.forEach((rows, k) => rows.forEach((r, i) => {
      for (let j = 0; j < 5; j++) if (r[j] === '1') rect(13 + 36 * k + j * 6, 12 + i * 6, 6, 6,
        [0x4adde7, 0xffffff, 0xff9950][k]);
    }));
    for (let j = 0; j < 6; j++) rect(13 + 17 * j, 59, 16, 5, [0xf5555c,0xfabc52,0x7ad899,0x39c4fa,0x9476fe,0xffffff][j]);
    // 屏竖向端点从上到下排列，跨过百叶后的对称像会上下翻转。预翻图卡，便于直接识读。
    const rows = [];
    for (let i = h - 1; i >= 0; i--) rows.push(...rgb.slice(i * w, (i + 1) * w));
    return { w, h, rgb: rows };
  }

  function markup() {
    $('eyeOpt').innerHTML =
      '<div class="eye-heading"><strong>人眼观察</strong><button id="eyeReset">复位</button></div>' +
      '<div class="eye-caption">眼位 · 毫米</div><div id="eyePos" class="eye-fields"></div>' +
      '<div class="eye-seg" id="eyePresets"><button data-z="-60">左 60</button><button data-z="0">居中</button><button data-z="60">右 60</button></div>' +
      '<div class="eye-caption">绕像心观察 <span id="eyeAngle"></span></div>' +
      '<div class="eye-seg" id="eyeOrbit"><button data-side="-45">左 45°</button><button data-side="0">正视</button><button data-side="45">右 45°</button></div>' +
      '<div class="eye-seg" id="eyeSides"><button data-side="-20">左 20°</button><button data-side="20">右 20°</button></div>' +
      '<div class="eye-caption">观察方向</div><div id="eyeDirection" class="eye-fields"></div>' +
      '<label class="eye-check"><input type="checkbox" id="eyeLock">跟随像心并自动调焦</label>' +
      '<div class="eye-caption">入瞳与成像</div><div id="eyeImaging" class="eye-fields"></div>' +
      '<label class="eye-check"><input type="checkbox" id="eyeSmooth">平滑预览</label>' +
      '<label class="eye-quality">采样质量<select id="eyeQuality"><option value="fast">快速</option><option value="normal">标准</option><option value="fine">精细</option></select></label>' +
      '<p class="eye-note">示例中 1 场景单位为 1 mm。正偏航从 +X 转向 +Z，正俯仰向上。手动调方向或焦距会解除跟随。</p>' +
      '<button class="eye-wide" id="eyeDemoBtn">载入人眼与双膜示例</button>' +
      '<button class="eye-wide" id="eyePolarDemo">载入宽视角偏振示例</button>';
    for (const [i, [key, label, min, max, step]] of controls.entries()) {
      const id = 'eye-' + key, row = document.createElement('div');
      row.innerHTML = '<label for="' + id + '">' + label + '</label><input type="number" id="' + id +
        '" step="any"><input aria-label="' + label + '滑动调节" type="range" min="' + min + '" max="' + max + '" step="' + step + '">';
      $(i < 3 ? 'eyePos' : i < 5 ? 'eyeDirection' : 'eyeImaging').appendChild(row);
    }
    $('eyePane').innerHTML =
      '<div class="eye-header"><button id="eyeLayout">查看眼位布局</button><button id="scanOpen">眼位扫描</button><span id="eyeLive"></span></div>' +
      '<div id="eyeDisplay">' +
        '<div class="eye-actions"><div class="eye-seg" id="eyeLayers">' +
          '<button data-layer="all">合成</button><button data-layer="main">主像</button><button data-layer="ghost">鬼像</button>' +
          '<button data-layer="straight">直通 / 绕板</button><button data-layer="stray">全部杂光</button></div>' +
          '<div class="eye-tools"><button id="eyeZoom" title="也可点图，在光标处同步放大">局部放大 2×</button>' +
          '<label class="eye-check"><input id="eyeCompare" type="checkbox">同眼位对照</label></div></div>' +
        '<div id="eyeImages"><figure id="eyeBefore"><figcaption>基准 · 移除两种膜</figcaption><canvas id="eyeBase"></canvas></figure>' +
          '<figure><figcaption id="eyeCurrent"></figcaption><canvas id="eyeImage"></canvas></figure></div>' +
        '<div id="eyeHelp">中键拖动平移　·　滚轮缩放　·　右键拖动绕主像观察</div>' +
        '<div id="eyeMessage"></div><div id="eyeProgress"><i></i></div>' +
        '<div class="eye-foot"><span id="eyeReadout"></span><button id="eyeExport">导出观察图</button></div></div>';
    $('eyeMeter').innerHTML =
      '<div class="eye-heading"><strong>膜片对照</strong><span id="eyeCondition"></span></div>' +
      '<div id="eyeVariants" class="eye-seg">' +
        names.slice(0, 4).map((n, i) => '<button data-case="' + i + '">' + n + '</button>').join('') + '</div>' +
      '<label class="eye-check" id="eyeBareRow"><input type="checkbox" id="eyeBare">基准同时移除波片和偏振片</label>' +
      '<div id="eyeAbsolute"></div>' +
      '<div class="eye-caption" id="eyeDenominator">入瞳能量 · 相对同眼位无膜</div>' +
      '<table id="eyeTable"><thead><tr><th>方案</th><th>主像</th><th>鬼像</th><th>直通等</th></tr></thead><tbody></tbody></table>' +
      '<div id="eyeRatio"></div><p class="eye-note" id="eyeCaveat"></p>' +
      '<div id="eyeParts"></div>';
  }

  function pct(value, base) {
    if (!(base > 0)) return '—';
    if (!(value > 0)) return '0';
    const n = 100 * value / base;
    return n < 0.1 ? '<0.1%' : n > 9999 ? '>9999%' : fmt(Math.round(n * 10) / 10) + '%';
  }

  function install(app) {
    const { state } = app, O = global.Optics;
    markup();
    const wrap = $('app'), pane = $('eyePane'), images = $('eyeImages');
    const list = id => Array.from($(id).querySelectorAll('button'));
    const parts = $('eyeParts'), live = $('eyeLive'), progress = $('eyeProgress').firstElementChild;
    let active = false, layout = false, target = null, result = null, serial = 0, timer = null;
    let key = '', drawKey = '', partKey = '', busy = false, ready = false;
    let sliding = false;
    let referenceKey = '', reference = null;
    const getEye = () => state.settings.eye;
    const orbitButtons = () => [...list('eyeOrbit'),...list('eyeSides')];
    const hasPolar = () => state.objects.some(o => ['polarizer','waveplate','circularPolarizer'].includes(o.type) && !o.passive);
    const canCompare = () => hasPolar() && state.objects.some(o => o.type==='lcdSource') &&
      state.settings.emit3d !== false && !E.capabilities({objects:state.objects,settings:state.settings}).fallback;

    function initialize() {
      const e = getEye(), d = E.defaults(state.objects);
      const eye = e && typeof e === 'object' && !Array.isArray(e) ? e : d;
      for (const [k, , min, max] of controls) {
        const [a, b] = ['x','y','z'].includes(k) ? [-1e6, 1e6] : k === 'focus' ? [1, 1e5] : [min, max];
        eye[k] = Number.isFinite(eye[k]) ? clamp(eye[k], a, b) : d[k];
      }
      if (!['fast','normal','fine'].includes(eye.quality)) eye.quality = 'normal';
      if (!list('eyeLayers').some(b => b.dataset.layer === eye.layer)) eye.layer = 'all';
      for (const k of ['smooth','lock','compare']) if (typeof eye[k] !== 'boolean') eye[k] = d[k];
      if (!Number.isFinite(eye.zoom?.u) || !Number.isFinite(eye.zoom?.v)) eye.zoom = null;
      else {
        eye.zoom.scale = clamp(Number.isFinite(eye.zoom.scale) ? eye.zoom.scale : 2,0.5,16);
        const m = 0.4 / eye.zoom.scale;
        for (const k of ['u','v']) eye.zoom[k] = clamp(eye.zoom[k],-m,1+m);
      }
      return state.settings.eye = eye;
    }

    function updateFields(eye, group) {
      for (const [k] of controls) {
        const el = $('eye-' + k);
        if (document.activeElement !== el) el.value = fmt(eye[k]);
        const range = el.nextElementSibling;
        if (eye[k] < +range.min) range.min = Math.floor(eye[k]);
        if (eye[k] > +range.max) range.max = Math.ceil(eye[k]);
        range.value = eye[k];
      }
      $('eyeLock').checked = eye.lock; $('eyeSmooth').checked = eye.smooth;
      $('eyeQuality').value = eye.quality; $('eyeCompare').checked = eye.compare;
      $('eyeBefore').hidden = !eye.compare;
      $('eyeZoom').textContent = eye.zoom ? '还原全图' : '局部放大 2×';
      $('eyeZoom').setAttribute('aria-pressed', String(!!eye.zoom));
      images.classList.toggle('zoomed', !!eye.zoom);
      $('eyeLayout').textContent = layout ? '返回人眼画面' : '查看眼位布局';
      wrap.classList.toggle('eye-layout', layout);
      for (const el of list('eyeLayers')) el.setAttribute('aria-pressed', String(el.dataset.layer === eye.layer));
      for (const el of list('eyePresets')) el.setAttribute('aria-pressed',
        String(Math.abs(eye.z - target.center.z - Number(el.dataset.z)) < 1e-5));
      const angles = E.orbitAngles(eye,target);
      $('eyeAngle').textContent = fmt(angles.side) + '° / ' + fmt(angles.elevation) + '°';
      for (const el of orbitButtons()) el.setAttribute('aria-pressed',
        String(eye.lock && Math.abs(angles.side - Number(el.dataset.side)) < 1e-5 && Math.abs(angles.elevation)<1e-5));
      const bits = filmTypes.map(t => state.objects.some(o => o.type === t && !o.passive));
      const frozen = state.objects.some(o => filmTypes.includes(o.type) && !o.passive && o.locked);
      for (const b of list('eyeVariants')) {
        const k = Number(b.dataset.case);
        b.disabled = frozen || !!((k & 1) && !bits[0] || (k & 2) && !bits[1]);
        b.title = frozen ? '请先解锁膜片' : b.disabled ? '场景里缺少对应膜片' : '同步修改场景中两类膜的启用状态，可撤销';
        b.setAttribute('aria-pressed', String(k === group));
      }
      const polar = hasPolar();
      const labelsFor = k => polar ? ['仅偏振','加控光','加开窗','加双膜','自定义'][k] : names[k];
      $('eyeBareRow').hidden = !canCompare();
      $('eyeBare').checked = !!eye.bare;
      $('eyeBefore').firstElementChild.textContent = eye.bare && canCompare() ?
        '基准 · 移除两种膜及偏振组' : polar ? '基准 · 移除两种膜，保留偏振组' : '基准 · 移除两种膜';
      list('eyeVariants').forEach((b,k) => { b.textContent = labelsFor(k); });
      $('eyeCondition').textContent = labelsFor(group);
      const layer = list('eyeLayers').find(b => b.dataset.layer === eye.layer).textContent;
      $('eyeCurrent').textContent = '当前 · ' + (polar && group ? '偏振组 · ' : '') + labelsFor(group) + '  /  ' + layer;
      $('eyeReadout').textContent = '眼位 (' + [eye.x,eye.y,eye.z].map(fmt).join(', ') + ')   ·   Ø ' +
        fmt(eye.diameter) + ' mm   ·   对焦 ' + fmt(eye.focus) + ' mm   ·   EV ' + fmt(eye.ev) + '   ·   侧向 ' + fmt(angles.side) + '°' + (eye.zoom ? '   ·   ' + fmt(eye.zoom.scale) + '×' : '');
      const labels = state.objects.map(o => o.name || app.objLabel(o));
      const labelsKey = JSON.stringify([labels, state.objects.indexOf(state.selected)]);
      if (partKey !== labelsKey) {
        partKey = labelsKey; parts.replaceChildren();
        const title = document.createElement('div');
        title.textContent = '编辑场景元件'; title.className = 'eye-caption'; parts.appendChild(title);
        labels.forEach((name, i) => {
          const b = document.createElement('button');
          b.textContent = name; b.title = '在下方属性面板中调节';
          b.setAttribute('aria-pressed', String(state.objects[i] === state.selected));
          b.onclick = () => {
            app.select(state.objects[i]); app.render();
            const props = $('props');
            if (props.getBoundingClientRect().top > innerHeight - 220) {
              $('right').scrollTop += parts.getBoundingClientRect().top - 12;
            }
          };
          parts.appendChild(b);
        });
      }
      sizeImages();
    }

    function sizeImages() {
      if (!active || layout) return;
      const { clientWidth: w, clientHeight: h } = images;
      const pair = getEye().compare, stack = pair && w / h < 1.6;
      images.classList.toggle('stack', stack);
      const wide = pair && !stack ? (w - 12) / 2 : w;
      const tall = (stack ? (h - 12) / 2 : h) - 30;
      const width = Math.max(1, Math.floor(Math.min(wide - 2, tall * 1.6)));
      images.style.setProperty('--frame-width', width + 'px');
    }
    if (global.ResizeObserver) new ResizeObserver(sizeImages).observe(images);

    function meter(r, group) {
      const ref = (r.bare || r).totals[0], a = r.totals[group];
      $('eyeDenominator').textContent = r.bare ? '入瞳能量 · 相对同眼位无膜无偏振组' : '入瞳能量 · 相对同眼位无两膜';
      const table = $('eyeTable').tBodies[0];
      table.replaceChildren();
      for (let k = 0; k < r.totals.length; k++) {
        if (k < 4 && list('eyeVariants')[k].disabled && !state.objects.some(o => o.locked && filmTypes.includes(o.type))) continue;
        const v = r.totals[k], row = table.insertRow();
        if (k === group) row.className = 'selected';
        for (const text of [list('eyeVariants')[k]?.textContent || names[k], pct(v[0], ref[0]), pct(v[1], ref[1]), pct(v[2]+v[3],ref[2]+ref[3])]) {
          row.insertCell().textContent = text;
        }
      }
      const absolute = $('eyeAbsolute');
      absolute.hidden = !r.lcd || r.fallback || !r.hasBoard;
      const fromFront = v => '主像 ' + pct(v[0], reference[0]) + '　鬼像 ' + pct(v[1], reference[1]);
      absolute.textContent = reference
        ? '相对正视' + (r.bare ? '无膜无偏振组' : '无两膜') + ' · 同距离同类光'
          + '\n基准　' + fromFront(ref) + '\n当前　' + fromFront(a)
        : '正在计算正视基准…';
      const stray = a[1] + a[2] + a[3];
      $('eyeRatio').textContent = '杂光 / 主像　' + (a[0] ? pct(stray, a[0]) : '未采到主像');
      $('eyeCaveat').textContent = (r.hasBoard ?
        '主像为两层都奇反射的光，鬼像为仅一层奇反射的光。直通等含双偶和绕板。' :
        '未放置正交百叶，直接看屏请选合成或直通。') +
        '表格按同眼位同类光归一。0 表示未采到，— 表示基准无样本。' +
        (r.bare ? '基准保留 LCD 本身的偏振。眼位扫描共用此基准设置。' : '');
      const notes = [];
      if (!state.objects.some(o => o.isSource)) notes.push('当前没有光源，可载入左侧示例');
      else {
        if (r.coneSamples && !r.lcd) notes.push('点光源汇聚后可能只有一个亮点。整屏图像请用 LCD 面光源');
        if (r.fallback) notes.push('含离散追迹，当前命中 ' + r.forwardHits + ' 条。入瞳样本少时可能漏像');
        if (r.truncated) notes.push('部分射线被截断');
        if (r.lcd && r.hasBoard && state.settings.polRealistic &&
          state.objects.some(o => o.type === 'louver' && !o.glassPath && o.wallMedium > 1))
          notes.push('沿用旧几何。若光先进入玻璃，请在正交百叶勾选「玻璃光路」，并核实单层厚度');
        const l = getEye().layer;
        const shown = l === 'all' ? a[0] + stray : l === 'main' ? a[0] : l === 'ghost' ? a[1] :
          l === 'stray' ? stray : a[2]+a[3];
        if (!shown) notes.push(a[0] + stray ? '当前方案在该图层未采到入瞳光' : '当前没有入瞳光，请检查眼位、朝向和光路');
      }
      $('eyeMessage').textContent = notes.join(' · ');
    }

    function paint() {
      if (!result || !active) return;
      const e = getEye(), g = E.selection(state.objects), r = result;
      if (!r.buffers[g]) return;
      r.current = g; r.forwardHits = r.hitCounts[g] || 0;
      const tag = [e.layer, e.compare, g, e.ev, e.smooth, e.zoom?.u, e.zoom?.v, e.zoom?.scale].join('|');
      if (drawKey === tag) return;
      drawKey = tag;
      function draw(id, variant, source = r) {
        const canvas = $(id);
        canvas.width = r.width; canvas.height = r.height;
        // 缓存未裁切图。连续拖动不重走光路，也不反复做曝光映射。
        const token = [variant,e.layer,e.ev,e.smooth].join('/');
        const cache = r.preview || (r.preview = {});
        if (cache[id]?.token !== token) {
          const raw = document.createElement('canvas');
          raw.width = r.width; raw.height = r.height;
          const rgba = E.pixels(source,variant,e.layer,e.ev,e.smooth);
          raw.getContext('2d').putImageData(new ImageData(rgba,r.width,r.height),0,0);
          cache[id] = { token, raw };
        }
        const ctx = canvas.getContext('2d'), { u,v,scale } = zoomOf();
        ctx.fillStyle = '#000'; ctx.fillRect(0,0,r.width,r.height);
        ctx.drawImage(cache[id].raw, (0.5-u*scale)*r.width, (0.5-v*scale)*r.height, r.width*scale,r.height*scale);
      }
      if (e.compare) draw('eyeBase', 0, r.bare || r);
      draw('eyeImage', g);
      meter(r, g);
    }

    function setBusy(on, text) {
      busy = on; ready = !on && !!result;
      pane.dataset.ready = ready ? '1' : '0';
      $('eyeMeter').classList.toggle('is-busy', on);
      pane.setAttribute('aria-busy', String(on));
      $('eyeExport').disabled = !ready;
      progress.style.width = on ? '0%' : '100%';
      live.textContent = text;
    }

    // 先给出低采样预览，停稳后再细化。每帧只计算若干行，拖动时丢弃过期任务。
    function start() {
      clearTimeout(timer);
      const id = ++serial, e = { ...getEye() };
      const scene = { objects: state.objects.map(o => ({ ...o })), settings: { ...state.settings }, scope: state.scope };
      const mode = E.capabilities(scene, E.frame(e));
      const draft = mode.useLCD && !mode.fallback;
      const drag = sliding && draft && scene.objects.length <= 16;
      // 无膜基准不随侧向角跳变。保持观察距离、孔径、视场和积分采样完全相同。
      const front = E.orbit(e, target, 0);
      const bare = e.bare && canCompare();
      const baseScene = E.referenceScene(scene,bare);
      const refKey = JSON.stringify([baseScene.objects,scene.scope,
        scene.settings.polRealistic,scene.settings.defaultWavelength,scene.settings.sourceWavelengths,scene.settings.simulateColors,
        e.diameter,e.quality,e.fov,Math.round(front.focus*1e6)]);
      if (refKey !== referenceKey) { reference = null; referenceKey = refKey; }
      function calibrate() {
        if (reference || !result.lcd || result.fallback || !result.hasBoard) return;
        if (O.vec.dist(front,e) < 1e-7 && Math.abs(front.focus-e.focus)<1e-7 &&
          Math.abs(front.yaw-e.yaw)+Math.abs(front.pitch-e.pitch) < 1e-7) {
          reference = (result.bare || result).totals[0]; meter(result,result.current); return;
        }
        // 离轴首次打开也要计算一次正视参考。分块，改眼位立即取消。
        const refJob = E.createJob(baseScene, front, { single:true });
        function next() {
          if (id !== serial) return;
          const until = performance.now()+12;
          while (!refJob.step(1) && performance.now()<until) {}
          if (refJob.progress<1) timer=setTimeout(next,0);
          else { reference = refJob.result.totals[0]; meter(result,result.current); }
        }
        timer=setTimeout(next,0);
      }
      result = null;
      setBusy(true, '更新眼位…');
      $('eyeMessage').textContent = '';
      function build(quick) {
        if (id !== serial) return;
        let job;
        const startTime = performance.now();
        function tick() {
          if (id !== serial) return;
          try {
            if (!job) job = E.createJob(scene, { ...e, quality: quick ? 'draft' : e.quality },
              quick && drag ? { width:144, height:90, samples:2, bare } : { bare });
            const deadline = performance.now() + 15;
            while (!job.step(quick && drag ? 90 : 1) && performance.now() < deadline) {}
            const percent = Math.round(job.progress * 100);
            progress.style.width = percent + '%';
            if (job.progress < 1) {
              live.textContent = (quick ? '预览' : '采样') + ' ' + percent + '%';
              timer = setTimeout(tick, 0);
              return;
            }
            result = job.result; drawKey = ''; paint();
            if (layout && !(quick && drag)) app.render();
            if (quick && result.lcd) {
              live.textContent = '预览 · 正在细化';
              timer = setTimeout(() => build(false), 100);
            } else {
              const ms = Math.round(performance.now() - startTime);
              const modeText = result.lcd ? result.width + ' × ' + result.height + ' · ' + result.n + ' 样本/像素'
                : result.coneSamples ? '每点源 ' + result.coneSamples + ' 个瞳孔样本'
                : result.fallback ? '离散入瞳' : '无光源';
              setBusy(false, modeText + ' · ' + ms + ' ms');
              calibrate();
            }
          } catch (err) {
            result = null; key = '';
            setBusy(false, '观察计算中止');
            $('eyeMessage').textContent = '请检查光路或降低采样质量。' + err.message;
            console.error(err);
          }
        }
        tick();
      }
      if (drag) build(true);
      else timer = setTimeout(() => build(draft), 35);
    }

    function sync() {
      const s = state.settings;
      O.syncDerivedGeometry(state.objects);
      target = E.subject(state.objects);
      const e = initialize();
      if (e.lock) E.aim(e, target.center);
      if (!active) {
        active = true; wrap.classList.add('eye-on');
        $('left').scrollTop = $('right').scrollTop = 0;
      }
      const g = E.selection(state.objects);
      updateFields(e, g);
      if (scan?.sync(e, g)) return true;
      const newKey = JSON.stringify([
        state.objects.map(o => g !== 4 && filmTypes.includes(o.type) ? { ...o, enabled: true } : o),
        state.scope, s.mode, s.rayDensity, s.simulateColors, s.polRealistic, s.sourceWavelengths,
        s.defaultWavelength, s.emit3d, s.maxRays, s.cutoff, s.maxDepth,
        e.x, e.y, e.z, e.yaw, e.pitch, e.diameter, e.focus, e.fov, e.quality, e.bare, s.coneFactor,
      ]);
      if (newKey !== key) {
        key = newKey;
        start();
      } else paint();
      return !layout;
    }

    function hide() {
      scan?.hide();
      if (!active) return;
      cancelGesture();
      ++serial; clearTimeout(timer);
      key = drawKey = partKey = '';
      result = null; active = layout = false;
      wrap.classList.remove('eye-on','eye-layout');
      setBusy(false, '');
    }

    function savePNG() {
      if (!ready) return;
      const c = document.createElement('canvas'), ctx = c.getContext('2d');
      const pair = getEye().compare, w = Math.max(640, result.width), h = w / 1.6;
      c.width = (w + 16) * (pair ? 2 : 1) + 16; c.height = h + 116;
      ctx.fillStyle = '#0b1019'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.font = '16px "Microsoft YaHei", sans-serif'; ctx.fillStyle = '#ecf5ff';
      if (pair) {
        ctx.fillText($('eyeBefore').firstElementChild.textContent, 16, 27);
        ctx.drawImage($('eyeBase'), 16, 42, w, h);
      }
      const x = pair ? w + 32 : 16;
      ctx.fillText($('eyeCurrent').textContent, x, 27);
      ctx.drawImage($('eyeImage'), x, 42, w, h);
      ctx.fillStyle = '#becddd'; ctx.font = '14px "Microsoft YaHei", sans-serif';
      ctx.fillText($('eyeReadout').textContent, 16, h + 70, c.width - 32);
      const e = getEye();
      ctx.fillText('偏航 ' + fmt(e.yaw) + '°   ·   俯仰 ' + fmt(e.pitch) + '°   ·   水平视场 ' +
        fmt(e.fov) + '°   ·   ' + $('eyeRatio').textContent + '（全视场）', 16, h + 96, c.width - 32);
      const link = document.createElement('a');
      link.download = 'ray-optics-eye.png'; link.href = c.toDataURL('image/png'); link.click();
    }

    function change(values) {
      Object.assign(getEye(), values);
      app.render();
      app.scheduleAutosave();
    }
    for (const [k] of controls) {
      const el = $('eye-' + k);
      for (const node of [el, el.nextElementSibling]) {
        node.oninput = () => {
          if (!Number.isFinite(node.valueAsNumber)) return;
          if (['focus','yaw','pitch'].includes(k)) getEye().lock = false;
          sliding = node.type === 'range';
          try { change({ [k]: node.valueAsNumber }); } finally { sliding = false; }
        };
      }
      el.onblur = () => { if (active) el.value = fmt(getEye()[k]); };
    }
    $('eyeReset').onclick = () => {
      const e = getEye();
      change({ ...E.defaults(state.objects), compare: e.compare, quality: e.quality, ev: e.ev, smooth: e.smooth, zoom: null });
    };
    $('eyeDemoBtn').onclick = () => { layout = false; app.loadLCDDemo(true); };
    $('eyePolarDemo').onclick = () => { layout = false; app.loadLCDDemo(true,false,true); };
    $('eyeBare').onchange = e => change({ bare:e.target.checked });
    for (const [id, k] of [['eyeLock','lock'],['eyeSmooth','smooth'],['eyeCompare','compare']]) {
      $(id).onchange = e => change({ [k]: e.target.checked });
    }
    $('eyeQuality').onchange = e => change({ quality: e.target.value });
    for (const b of list('eyeLayers')) b.onclick = () => change({ layer: b.dataset.layer });
    for (const b of list('eyePresets')) b.onclick = () => change({ z: target.center.z + Number(b.dataset.z) });
    for (const b of list('eyeVariants')) b.onclick = () => {
      for (const o of state.objects) {
        const i = filmTypes.indexOf(o.type);
        if (i >= 0 && !o.passive && !o.locked) o.enabled = !!(Number(b.dataset.case) & (1 << i));
      }
      app.pushHistory(); app.renderProps(); app.render();
    };
    // 两张画布共享同一个观察裁框，中键与滚轮只改显示。右键沿像心球面移动真实眼位。
    let gesture = null, pendingFrame = 0;
    const zoomOf = () => getEye().zoom || { u:0.5, v:0.5, scale:1 };
    function panZoom(u,v,scale) {
      const margin = 0.4 / scale;
      change({ zoom: Math.abs(scale-1) < 1e-5 && Math.abs(u-0.5)+Math.abs(v-0.5) < 1e-5
        ? null : { u:clamp(u,-margin,1+margin), v:clamp(v,-margin,1+margin), scale } });
    }
    function moveGesture() {
      pendingFrame = 0;
      if (!gesture || !active || layout) return;
      const { dx,dy,zoom,angles,turn,rect } = gesture;
      if (turn) {
        sliding = true;
        try {
          change(E.orbit(getEye(),target,angles.side+dx*100/rect.width,
            angles.elevation-dy*75/rect.height,angles.radius));
        } finally { sliding = false; }
      } else panZoom(zoom.u-dx/rect.width/zoom.scale,zoom.v-dy/rect.height/zoom.scale,zoom.scale);
    }
    function cancelGesture() {
      if (pendingFrame) cancelAnimationFrame(pendingFrame);
      pendingFrame = 0; gesture = null;
      images.classList.remove('moving','turning');
    }
    function endGesture(e) {
      if (gesture?.id !== e.pointerId) return;
      if (pendingFrame) { cancelAnimationFrame(pendingFrame); moveGesture(); }
      cancelGesture();
      if (images.hasPointerCapture(e.pointerId)) images.releasePointerCapture(e.pointerId);
    }
    const underCursor = e => e.target.tagName === 'CANVAS' ? e.target : $('eyeImage');
    images.oncontextmenu = images.onauxclick = e => e.preventDefault();
    images.onpointerdown = e => {
      if (gesture || (e.button !== 1 && e.button !== 2)) return;
      e.preventDefault();
      if (document.activeElement?.tagName === 'INPUT') document.activeElement.blur();
      const rect = underCursor(e).getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      gesture = { id:e.pointerId, turn:e.button === 2, x:e.clientX, y:e.clientY, dx:0, dy:0, rect,
        zoom:zoomOf(), angles:E.orbitAngles(getEye(), target) };
      images.setPointerCapture(e.pointerId);
      images.classList.add(gesture.turn ? 'turning' : 'moving');
    };
    images.onpointermove = e => {
      if (gesture?.id !== e.pointerId) return;
      gesture.dx = e.clientX-gesture.x; gesture.dy = e.clientY-gesture.y;
      if (!pendingFrame) pendingFrame = requestAnimationFrame(moveGesture);
    };
    images.onpointerup = images.onpointercancel = images.onlostpointercapture = endGesture;
    images.addEventListener('wheel', e => {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      if (gesture) return;
      const rect=underCursor(e).getBoundingClientRect(), z=zoomOf();
      const x=clamp((e.clientX-rect.left)/rect.width,0,1)-0.5;
      const y=clamp((e.clientY-rect.top)/rect.height,0,1)-0.5;
      const delta=e.deltaY*(e.deltaMode===1 ? 16 : e.deltaMode===2 ? rect.height : 1);
      const scale=clamp(z.scale*Math.exp(-delta*0.0018),0.5,16);
      panZoom(z.u+x*(1/z.scale-1/scale), z.v+y*(1/z.scale-1/scale), scale);
    }, { passive:false });
    for (const b of orbitButtons()) b.onclick = () => change(E.orbit(getEye(),target,+b.dataset.side));
    function toggleZoom(u = 0.5, v = 0.5) {
      change({ zoom: getEye().zoom ? null : { u, v, scale:2 } });
    }
    $('eyeZoom').onclick = () => toggleZoom();
    for (const canvas of [$('eyeImage'), $('eyeBase')]) {
      canvas.title = '点击在此处同步放大，再点还原。能量统计始终覆盖整个视场。';
      canvas.onclick = event => {
        if (event.button || gesture) return;
        const rect = canvas.getBoundingClientRect();
        toggleZoom((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
      };
    }
    $('eyeLayout').onclick = () => {
      layout = !layout;
      if (layout && global.View3D) {
        const { x,y,z } = getEye();
        global.View3D.fit([...state.objects, { type: 'eye', isSource: true, x,y,z }]);
      }
      app.render();
    };
    $('eyeExport').onclick = savePNG;
    const scan = global.EyeScanUI?.install(app, () => {
      ++serial; clearTimeout(timer);
      key = drawKey = '';
      result = null; layout = false;
      setBusy(false, '');
    });
    $('scanOpen').hidden = !scan;
    return { sync, hide, scan, savePNG, get result() { return result; }, get busy() { return busy; }, get layout() { return layout; } };
  }

  global.EyeUI = { install, testChart };
})(window);
