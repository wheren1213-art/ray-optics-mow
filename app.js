/* app.js — 光线追踪模拟器交互界面（依赖 optics.js 提供的 Optics 全局）
 * 工具栏分类与原版 ray-optics 一致：光源 / 镜 / 玻璃 / 阻挡 / 其他，
 * 各类内用分隔线分组，低频工具收进"更多"折叠区。
 */
(function () {
  'use strict';
  const O = window.Optics;
  const TYPES = O.TYPES;
  let eyeUI = null;

  /* ============================ 全局状态 ============================ */
  const state = {
    objects: [],
    settings: {
      mode: 'rays',            // rays | extended | images | observer
      theme: 'dark',           // dark | light（画布配色）
      observer: null,          // 观察者瞳孔 {x, y, r}，首次切到 observer 模式时创建
      // 与原版一致：光线/延长线模式与成像模式各记一份密度。
      // 成像模式需要密（1.0 ≈ 500 条）才能把像点画实，光线模式稀才不糊。
      rayModeDensity: 0.1,
      imageModeDensity: 1,
      rayDensity: 0.1,          // 当前模式的密度，渲染前由 activeDensity() 同步
      simulateColors: false,
      /* 偏振着色：按每条光线自己的 p/s 分光比给颜色 —— 红蓝线性混合，
         P=全红、45°=紫（各半）、S=全蓝，中间态就是"百分之多少红 + 百分之多少蓝"。
         非偏振光去稀释成中性灰。用来「看见」偏振在元件之间怎么被改变。
         与「按波长着色」互斥（颜色只能有一套语义），开一个自动关另一个。 */
      polColor: false,
      /* 现实增强：开启后金属平面镜（refIndex=0）不再按理想导体（rs=1、rp=−1）处理，
         改用复折射率 N = n + i k 的菲涅耳反射系数 —— rs、rp 随入射角变化且带相位差，
         斜入射时 s/p 分量不再等幅，圆偏振反射后会变成椭圆；关闭时保持理想镜行为。 */
      polRealistic: false,
      sourceWavelengths: false,  // 增强模式可独立读取各光源波长，仍按偏振显示颜色
      // 正确亮度：颜色累加走浮点光层（加法混合 + 色调映射），而不是逐条 alpha 叠加。
      // 关闭时 colorMode 恒为 'default'，用 8 位画布叠加。
      correctBrightness: false, rayExposure: 0,
      colorMode: 'default',     // default | linear | linearRGB | reinhard | colorizedIntensity
      defaultWavelength: 550,
      /* 亮度截断：**相对**出射亮度（1e-4 = 衰减到原始强度的万分之一就不再追）。
         不是绝对功率 —— 绝对功率随「射线密度」漂移（总亮度按条数均分），
         滑块会一半空转、剩下一点变成「全亮/全灭」的开关。 */
      cutoff: 1e-4,
      maxDepth: 40,
      maxRays: 20000,
      showGrid: true,
      /* 3D 光源：开启时角度光源发**椭圆锥**（spread 上下 / spreadH 左右，相等即正圆锥），
         点光源 spread=360 则是整球；关掉则退回「平面扇」——光扇与 2D 逐点一致，用于对照。
         注意 3D 视图里把网格画成水平参考面，与这里的开关无关。 */
      emit3d: true, coneFactor: 4,
      lcdView: 'all',
      eyeActive: false, eye: null,
      // 视图层级：2d 是 z=0 平面上的正交视图，3d 是同一场景的透视观察。
      // 两者读同一份 objects / 同一个引擎，3D 只换渲染与相机。
      view: '2d',
    },
    cam: { x: -50, y: 0, scale: 1 },
    tool: 'select',
    selected: null,      // 单选时的元件（多选时为 null）
    selection: [],       // 当前选中的全部元件
    hover: null,
    pending: null, // {obj, type}
    drag: null,
    box: null,     // 2D 框选：{ a, b, base }（世界坐标）
    box3: null,    // 3D 框选：{ a, b, base }（屏幕坐标，3D 里没有"世界坐标"可用）
    scope: {},     // 表达式作用域（模块参数 / 变量将来注入这里）
    /* 光线探测器：点选一条光线后记录 { index, src, idx }。index 指向 lastResult.rays，
       src/idx 用来校验重算后还是同一条发射光线；场景一改（pushHistory / 撤销）就清空。 */
    raySel: null,
    bounceFilter:'all', // 仅视图，切换时不改场景和撤销栈
    directionFilter:'all', includeStops:false,
  };

  const CATS = [
    ['lightSource', '光源'],
    ['mirror', '反射镜'],
    ['glass', '玻璃/透镜'],
    ['polar', '偏振'],
    ['blocker', '阻挡'],
    ['other', '其他'],
  ];

  /* ============================ 主题 ============================
     画布配色全部集中在 THEMES 里，绘制代码只取语义键（T()），不再写死颜色。
     光线类用 [r,g,b] 数值（0..1）：正确亮度模式要把颜色送进浮点光层做加法，
     元件类用 CSS 字符串（直接交给 canvas）。
     `colorScale` 用于按波长着色：浅色底上原始光谱色（黄/青）几乎不可见，整体压暗。 */
  const THEMES = {
    dark: {
      label: '深色',
      canvasBg: '#05070a',
      grid: 'rgba(120,150,190,0.10)',
      gridAxis: 'rgba(130,170,220,0.30)',
      colorScale: 1,
      // 光线
      ray: [1, 0.82, 0.31],
      extendedRay: [1, 0.54, 0.12],
      forwardExtendedRay: [0.56, 0.56, 0.56],
      observedRay: [0.43, 0.63, 1],
      realImage: [1, 1, 0.5],
      virtualImage: [1, 0.62, 0.25],
      virtualObject: [0.54, 0.54, 0.54],
      // 元件
      source: '#ffd166',
      sourceLine: 'rgba(255,209,102,0.9)',
      sourceFaint: 'rgba(255,209,102,0.35)',
      guide: '#ffd166',
      guideFaint: 'rgba(255,209,102,0.5)',
      guideDimmer: 'rgba(255,209,102,0.25)',
      mirror: '#c8d2df',
      ideal: '#78b4ff',
      idealBody: 'rgba(120,180,255,0.5)',
      sourceDir: '#ff5d5d',        // 方向点（原版是纯红，与发光点区分只靠大小）
      glassRGB: [0.47, 0.71, 1],
      glass: 'rgba(120,180,255,0.95)',
      glassFill: 'rgba(120,180,255,0.16)',
      glassAxis: 'rgba(120,180,255,0.30)',
      curveMirror: '#9aa8bd',
      blocker: '#9aa8bd',
      blockerFill: 'rgba(154,168,189,0.22)',
      dim: '#8a99ad',
      teal: '#2dd4bf',
      purple: '#a78bfa',
      green: '#34d399',
      text: '#e6edf3',
      textSoft: '#a9b6c7',
      warn: '#ffb020',
      // 交互
      select: '#ff4d6d',
      selectFill: 'rgba(255,77,109,0.28)',
      selectDim: 'rgba(255,77,109,0.55)',
      hover: '#6fb4ff',
      hoverFill: 'rgba(111,180,255,0.22)',
      handle: '#ffd166',
      handleInk: '#ffffff',
      handleFill: 'rgba(5,7,10,0.92)',
      boxFill: 'rgba(77,157,255,0.12)',
      boxLine: 'rgba(111,180,255,0.9)',
    },
    light: {
      label: '浅色',
      canvasBg: '#f6f8fb',
      grid: 'rgba(60,90,130,0.13)',
      gridAxis: 'rgba(50,100,170,0.32)',
      colorScale: 0.62,          // 浅底上光谱色整体压暗才看得见
      ray: [0.72, 0.45, 0.0],
      extendedRay: [0.78, 0.30, 0.0],
      forwardExtendedRay: [0.45, 0.45, 0.45],
      observedRay: [0.08, 0.28, 0.75],
      realImage: [0.72, 0.50, 0.0],
      virtualImage: [0.85, 0.33, 0.0],
      virtualObject: [0.42, 0.42, 0.42],
      source: '#b8860b',
      sourceLine: 'rgba(184,134,11,0.95)',
      sourceFaint: 'rgba(184,134,11,0.45)',
      guide: '#b8860b',
      guideFaint: 'rgba(184,134,11,0.6)',
      guideDimmer: 'rgba(184,134,11,0.3)',
      mirror: '#3a4552',
      ideal: '#1f5fbf',
      idealBody: 'rgba(31,95,191,0.45)',
      sourceDir: '#c62828',
      glassRGB: [0.12, 0.37, 0.75],
      glass: 'rgba(31,95,191,0.95)',
      glassFill: 'rgba(70,130,220,0.16)',
      glassAxis: 'rgba(31,95,191,0.28)',
      curveMirror: '#4a5563',
      blocker: '#4a5563',
      blockerFill: 'rgba(90,102,120,0.20)',
      dim: '#5b6675',
      teal: '#0f8a7a',
      purple: '#6b46c1',
      green: '#12855b',
      text: '#1f2937',
      textSoft: '#3d4a5c',
      warn: '#b45309',
      select: '#d62f4f',
      selectFill: 'rgba(214,47,79,0.20)',
      selectDim: 'rgba(214,47,79,0.55)',
      hover: '#1668d6',
      hoverFill: 'rgba(22,104,214,0.18)',
      handle: '#c77700',
      handleInk: '#ffffff',
      handleFill: 'rgba(255,255,255,0.94)',
      boxFill: 'rgba(22,104,214,0.10)',
      boxLine: 'rgba(22,104,214,0.85)',
    },
  };

  function T() { return THEMES[state.settings.theme] || THEMES.dark; }
  // 主题色 → css（可带 alpha）
  function css(c, a) {
    if (typeof c === 'string') return c;
    const p = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255);
    return a === undefined ? `rgb(${p(c[0])},${p(c[1])},${p(c[2])})`
      : `rgba(${p(c[0])},${p(c[1])},${p(c[2])},${a})`;
  }
  // 主题色 → 按波长着色时压暗（浅色主题下光谱色太亮）
  function scaled(c) {
    const k = T().colorScale;
    return [c[0] * k, c[1] * k, c[2] * k];
  }
  /* 玻璃填充色：透明度跟着折射率走（原版 alpha = log(n)/log(1.5)*0.2），
     n 越大填充越"稠" —— 这是原版读图时判断材质的主要线索。 */
  function glassFillOf(o) {
    const n = Math.abs(o && o.refIndex != null ? o.refIndex : 1.5);
    const a = n >= 1 ? Math.min(0.85, Math.log(n) / Math.log(1.5) * 0.2) : 0.08;
    const c = T().glassRGB || [0.47, 0.71, 1];
    return `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a.toFixed(3)})`;
  }

  /* ============================ 画布与坐标 ============================ */
  const canvas = document.getElementById('canvas');
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, DPR = 1;

  function resize() {
    const parent = canvas.parentElement;
    const rect = parent ? parent.getBoundingClientRect() : { width: 0, height: 0 };
    let w = rect.width, h = rect.height;
    if (!w && parent) w = parent.clientWidth;
    if (!h && parent) h = parent.clientHeight;
    if (!w) w = (typeof window !== 'undefined' ? window.innerWidth : 1200) - 470;
    if (!h) h = (typeof window !== 'undefined' ? window.innerHeight : 700);
    if (!(w > 0)) w = 800;
    if (!(h > 0)) h = 600;
    DPR = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    W = w; H = h;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    render();
  }

  function w2s(p) {
    return { x: (p.x - state.cam.x) * state.cam.scale + W / 2, y: (p.y - state.cam.y) * state.cam.scale + H / 2 };
  }
  function s2w(p) {
    return { x: (p.x - W / 2) / state.cam.scale + state.cam.x, y: (p.y - H / 2) / state.cam.scale + state.cam.y };
  }

  /* ============================ 属性编辑 schema ============================ */
  const POL_OPTIONS = [
    { v: 'unpolarized', label: '未偏振（自然光）' },
    { v: 'linear', label: '线偏振（按角度）' },
    { v: 'circular', label: '圆偏振' },
    { v: 's', label: '线偏振 s（⊥纸面）' },
    { v: 'p', label: '线偏振 p（∥纸面）' },
  ];
  const POL_EXTRA = [
    { k: 'polAngle', t: 'num', min: -180, max: 180, step: 1, label: '偏振角(°)', tip: '线偏振方向：0° = 面内(p)，90° = 垂直纸面(s)。"线偏振（按角度）"模式下生效。' },
    { k: 'polHand', t: 'select', label: '旋向', options: [{ v: 'right', label: '右旋' }, { v: 'left', label: '左旋' }] },
  ];

  const WALL_MEDIUM = {
    k: 'wallMedium', t: 'num', min: 1, max: 4, step: 0.01, label: '壁前介质 n', realisticOnly: true,
    tip: '光撞到铝层前所在介质的折射率。玻璃可先取 1.50，空气取 1.00。开启玻璃光路时也参与进出面的折射与透射。'
  };
  const GLASS_PATH = {
    k: 'glassPath', t: 'bool', label: '玻璃光路', realisticOnly: true,
    tip: '玻璃内先折射再撞铝壁，计入两外表面的透射。关闭后按未折射的方向逐层计算。'
  };
  const PANEL_TYPES = ['lcdSource', 'controlFilm', 'windowFilm'];
  const FILM_COMMON = [
    { k: 'enabled', t: 'bool', label: '启用膜片' },
    { k: 'panelWidth', t: 'num', label: '膜宽 V', min: 0.001, tip: '整张膜沿局部纵深的尺寸。外缘以外的光从旁边通过。' },
  ];
  const LCD_SCHEMA = [
    { k: 'panelWidth', t: 'num', label: '屏宽 V', min: 0.001 },
    { k: 'flip', t: 'bool', label: '翻转发光面' },
    { k: 'pattern', t: 'select', label: '显示内容', options: [
      { v: 'white', label: '整屏白场' }, { v: 'frame', label: '边框 + 十字' },
      { v: 'checker', label: '棋盘格' }, { v: 'image', label: '本地图片' },
    ] },
    { k: 'cols', t: 'num', label: '采样列数', min: 1, max: 64, integer: true, tip: '宽度方向 1–64 列，3D 生效' },
    { k: 'rows', t: 'num', label: '采样行数', min: 1, max: 36, integer: true, tip: '沿 p1→p2 采样 1–36 行' },
    { k: 'samples', t: 'num', label: '每点方向数', min: 1, max: 512, integer: true, tip: '1–512。上限由追迹预算和点数共同决定。' },
    { k: 'spread', t: 'num', label: '上下张角(°)', min: 0, max: 179.8, tip: '沿屏高 U 的全角，0–179.8°' },
    { k: 'spreadH', t: 'num', label: '左右张角(°)', min: 0, max: 179.8, tip: '沿屏宽 V 的全角，0–179.8°，3D 生效' },
    { k: 'brightness', t: 'num', label: '白场总亮度', min: 0, tip: '均匀模型的整屏白场相对功率。选择角度曲线后保持正视基准，斜向光按曲线衰减。' },
    { k: 'angleModel', t:'select', label:'角度亮度', options:[
      {v:'uniform',label:'均匀（原设置）'},{v:'cg247x',label:'IPS 参考 · CG247X'},
      {v:'u2415b',label:'IPS 参考 · U2415b'},{v:'custom',label:'自定 45° 衰减'}
    ],tip:'LCD 法线方向为 0°。亮度随发光方向变化，与人眼围绕主像的侧视角分开计算。' },
    { k:'at45U',t:'num',label:'上下 45° (%)',min:.01,max:100,angularOnly:true,tip:'沿屏高 U，45° 白场亮度除以同一屏正视白场亮度，再乘 100。' },
    { k:'at45V',t:'num',label:'左右 45° (%)',min:.01,max:100,angularOnly:true,tip:'沿屏宽 V，45° 白场亮度除以同一屏正视白场亮度，再乘 100。' },
    { k: 'wavelength', t: 'num', label: '波长(nm)', min: 380, max: 780, colorOnly: true },
    { k: 'polarization', t: 'select', label: '屏幕偏振', options: [
      { v: 's', label: '线偏振 s（沿宽 V）' }, { v: 'p', label: '线偏振 p（沿高 U）' },
      { v: 'linear', label: '线偏振（按角度）' }, { v: 'unpolarized', label: '未偏振' },
      { v: 'circular', label: '圆偏振' },
    ] },
    { ...POL_EXTRA[0], tip: 'U 为 0°，V 为 90°。选 s 或 p 时在该基准上叠加偏振角。' },
    POL_EXTRA[1],
  ];

  const SCHEMA = {
    lcdSource: LCD_SCHEMA,
    controlFilm: [
      ...FILM_COMMON,
      { k: 'realTransmission', t: 'bool', label: '实际透光（参考）', tip: '采用市售防窥膜样片的实测参考曲线，视角外仍有透射。独立于偏振现实增强。' },
      { k: 'viewAngle', t: 'num', label: '全视角(°)', min: 0.1, max: 180, tip: '理想模式为零透射边界。实际透光模式按峰值 5% 的左右边界标定，超过半球的部分受掠射限制。' },
      { k: 'bias', t: 'num', label: '偏角(°)', min: -89, max: 89, tip: '峰值透过方向，沿控光方向偏转为正，范围 ±89°' },
      { k: 'axis', t: 'num', label: '控光方向(°)', tip: '0° 沿膜高 U 限角，90° 沿膜宽 V 限角。栅线与控光方向垂直。' },
      { k: 'filmIndex', t: 'num', label: '膜内折射率', min: 1, tip: '用于折算膜内横向走离。平行表面出射方向保持不变。' },
      { k: 'peak', t: 'num', label: '峰值透过率', min: 0, max: 1, tip: '理想模式为峰值。实际透光模式为样片透过率乘数，1 表示保留样片原值。' },
    ],
    windowFilm: [
      ...FILM_COMMON,
      { k: 'shape', t: 'select', label: '窗口形状', options: [
        { v: 'rect', label: '矩形' }, { v: 'trapezoid', label: '梯形' },
      ] },
      { k: 'windowHeight', t: 'num', label: '窗口高 U', min: 0 },
      { k: 'windowWidth', t: 'num', label: '窗口宽 V', min: 0, tip: '梯形时指靠 p1 端的开口宽度' },
      { k: 'endWidth', t: 'num', label: '另端宽 V', min: 0, tip: '梯形靠 p2 端的开口宽度' },
      { k: 'offsetU', t: 'num', label: '中心偏移 U', tip: '从膜中心沿 p1→p2 平移' },
      { k: 'offsetV', t: 'num', label: '中心偏移 V', tip: '从膜中心沿局部纵深方向平移' },
    ],
    singleRay: [{ k: 'brightness', t: 'num', min: 0.01, max: 2, step: 0.01, label: '亮度' }, { k: 'wavelength', t: 'num', min: 380, max: 700, step: 1, label: '波长(nm)', colorOnly: true }, { k: 'polarization', t: 'select', label: '偏振', options: POL_OPTIONS }, ...POL_EXTRA],
    pointSource: [{ k: 'brightness', t: 'num', min: 0.01, max: 2, step: 0.01, label: '亮度' }, { k: 'spread', t: 'num', min: 1, max: 360, step: 1, label: '发散角(°)' }, { k: 'rot', t: 'num', min: -360, max: 360, step: 1, label: '旋转角(°)' }, { k: 'wavelength', t: 'num', min: 380, max: 700, step: 1, label: '波长(nm)' }, { k: 'polarization', t: 'select', label: '偏振', options: POL_OPTIONS }, ...POL_EXTRA],
    angleSource: [{ k: 'rot', t: 'num', min: -360, max: 360, step: 1, label: '中心朝向(°)' }, { k: 'spread', t: 'num', min: 1, max: 360, step: 1, label: '上下张角(°)', tip: '元件平面内的总张角：2D 里看到的就是这张扇面，3D 里是椭圆锥的竖直半轴（＝上下张角的一半）。' }, { k: 'spreadH', t: 'num', min: 0, max: 360, step: 1, label: '左右张角(°)', tip: '垂直于元件平面的纵深总张角，只在 3D 里体现：它决定光锥在纵深方向张开多大。等于「上下张角」时是正圆锥；比它小是扁锥；0 则所有光线都落回元件平面，成为一层平光片。' }, { k: 'brightness', t: 'num', min: 0.01, max: 2, step: 0.01, label: '亮度' }, { k: 'wavelength', t: 'num', min: 380, max: 700, step: 1, label: '波长(nm)' }, { k: 'polarization', t: 'select', label: '偏振', options: POL_OPTIONS }, ...POL_EXTRA],
    beam: [{ k:'mixCells', t:'bool', label:'百叶错位采样', tip:'场景中有百叶且光束不发散时，在每个采样区内错开起点，避免间距巧合导致所有光打在格内同一位置。关闭可恢复等距发射。' }, { k: 'brightness', t: 'num', min: 0.01, max: 2, step: 0.01, label: '亮度' }, { k: 'wavelength', t: 'num', min: 380, max: 700, step: 1, label: '波长(nm)', colorOnly: true }, { k: 'emisAngle', t: 'num', min: 0, max: 180, step: 1, label: '发散角(°)', colorOnly: false }, { k: 'lambert', t: 'bool', label: 'Lambert 余弦' }, { k: 'polarization', t: 'select', label: '偏振', options: POL_OPTIONS }, ...POL_EXTRA],
    idealLens: [{ k: 'focalLength', t: 'num', min: -500, max: 500, step: 1, label: '焦距 f' }],
    idealMirror: [{ k: 'focalLength', t: 'num', min: -500, max: 500, step: 1, label: '焦距 f' }],
    mirror: [
      { k: 'refIndex', t: 'num', min: 0, max: 4, step: 0.01, label: '介质折射率', tip: '0 = 金属镜（关闭「现实增强」时按理想导体 rs=1、rp=−1；开启后按下面金属 n/k 的复折射率算菲涅耳）；填 1.5 之类则按裸介质表面的菲涅耳反射算，布儒斯特角上 s/p 会分开、p 分量被灭掉。' },
      { k: 'metalN', t: 'num', min: 0.01, max: 5, step: 0.01, label: '金属 n', realisticOnly: true, metalOnly: true, tip: '现实增强用的金属复折射率实部 n（N = n + ik）。默认 0.96 ≈ 铝在 550 nm 附近。' },
      { k: 'metalK', t: 'num', min: 0, max: 20, step: 0.01, label: '金属 k', realisticOnly: true, metalOnly: true, tip: '现实增强用的金属复折射率虚部 k（消光系数，N = n + ik）。默认 6.69 ≈ 铝在 550 nm 附近；k 越大反射率越高、越接近理想镜。' },
    ],
    // 圆弧镜 / 抛物面镜的曲率由第三点 p3 决定，没有独立参数
    arcMirror: [],
    parabolicMirror: [],
    beamSplitter: [{ k: 'transRatio', t: 'num', min: 0, max: 1, step: 0.01, label: '透射比 T' }],
    // 方程型镜子：y = f(x)，x 沿 p1→p2 归一化到 [-1,1]，y 以半弦长为单位
    customMirror: [
      { k: 'eqn', t: 'code', label: '方程 y = f(x)', tip: 'x∈[-1,1]，y 以半弦长为单位。例：0.5*sqrt(1-x^2)' },
      { k: 'sampleStep', t: 'num', min: 0.5, max: 40, step: 0.5, label: '采样步长(px)' },
    ],
    curveMirror: [{ k: 'bulge', t: 'num', min: -200, max: 200, step: 1, label: '凸起' }],
    concaveDiffractionGrating: [{ k: 'lineDensity', t: 'num', min: 1, max: 2500, step: 1, label: '刻线密度(线/mm)' }, { k: 'slitRatio', t: 'num', min: 0, max: 1, step: 0.01, label: '缝宽比' }, { k: 'customBrightness', t: 'bool', label: '自定义强度' }, { k: 'brightnesses', t: 'csv', label: '强度[m=0,±1…]', csvOnly: true }],
    planeInterface: [{ k: 'refIndex', t: 'num', min: 0.5, max: 2.5, step: 0.01, label: '折射率 n' }, { k: 'cauchyB', t: 'num', min: 0, max: 0.02, step: 0.0001, label: 'Cauchy B(μm²)', colorOnly: true }, { k: 'partialReflect', t: 'bool', label: '部分反射(Fresnel)' }],
    circleGlass: [{ k: 'refIndex', t: 'num', min: 0.5, max: 2.5, step: 0.01, label: '折射率 n' }, { k: 'cauchyB', t: 'num', min: 0, max: 0.02, step: 0.0001, label: 'Cauchy B(μm²)' }, { k: 'partialReflect', t: 'bool', label: '部分反射(Fresnel)' }],
    glassBlock: [{ k: 'refIndex', t: 'num', min: 0.5, max: 2.5, step: 0.01, label: '折射率 n' }, { k: 'cauchyB', t: 'num', min: 0, max: 0.02, step: 0.0001, label: 'Cauchy B(μm²)', colorOnly: true }, { k: 'partialReflect', t: 'bool', label: '部分反射(Fresnel)' }],
    sphericalLens: [
      { k: 'defBy', t: 'select', label: '定义方式', options: [{ v: 'RR', label: '曲率半径 R1/R2' }, { v: 'F', label: '焦距 f（反推 R）' }] },
      { k: 'r1', t: 'num', min: -2000, max: 2000, step: 1, label: '前表面 R1' },
      { k: 'r2', t: 'num', min: -2000, max: 2000, step: 1, label: '后表面 R2' },
      { k: 'focalLength', t: 'num', min: -2000, max: 2000, step: 1, label: '焦距 f' },
      { k: 'height', t: 'num', min: 2, max: 400, step: 1, label: '半口径' },
      { k: 'refIndex', t: 'num', min: 1, max: 2.5, step: 0.01, label: '折射率 n' },
      { k: 'cauchyB', t: 'num', min: 0, max: 0.02, step: 0.0001, label: 'Cauchy B(μm²)', colorOnly: true },
      { k: 'partialReflect', t: 'bool', label: '部分反射(Fresnel)' },
    ],
    customGlass: [{ k: 'eqn', t: 'code', label: '方程 y = f(x)', tip: 'x∈[-1,1]，y 以半弦长为单位；曲线与弦围成玻璃' }, { k: 'sampleStep', t: 'num', min: 0.5, max: 40, step: 0.5, label: '采样步长(px)' }, { k: 'refIndex', t: 'num', min: 0.5, max: 2.5, step: 0.01, label: '折射率 n' }, { k: 'cauchyB', t: 'num', min: 0, max: 0.02, step: 0.0001, label: 'Cauchy B(μm²)', colorOnly: true }, { k: 'partialReflect', t: 'bool', label: '部分反射(Fresnel)' }],
    // 正交百叶 / 单层百叶：真实判定不是"光锥内外"，而是通道内镜面弹跳的奇偶与次数。
    // 保留原几何参数，增强模式下可指定铝层入射侧介质。
    louver: [
      WALL_MEDIUM, GLASS_PATH,
      { k: 'thickness', t: 'num', min: 0.01, max: 200, step: 0.01, label: '单层厚度' },
      { k: 'spacing', t: 'num', min: 0.01, max: 200, step: 0.01, label: '反光条间距' },
      { k: 'azimuth', t: 'num', min: -90, max: 90, step: 1, label: '百叶方位(°)', tip: '两层绕板面法线一起转。0° 时第一层沿板长排条，第二层沿纵深排条。45° 时两层都斜跨板面。' },
      { k: 'shift1', t:'num', min:-1, max:1, step:.01, label:'第1层偏移(格)', tip:'以端点 p1 为基准，沿第一层的排条方向平移。半格填 0.5。' },
      { k: 'shift2', t:'num', min:-1, max:1, step:.01, label:'第2层偏移(格)', tip:'以板中心为基准，沿第二层的排条方向平移。移动一格回到相同排列。' },
    ],
    louver1: [
      WALL_MEDIUM, GLASS_PATH,
      { k: 'thickness', t: 'num', min: 0.01, max: 200, step: 0.01, label: '单层厚度' },
      { k: 'spacing', t: 'num', min: 0.01, max: 200, step: 0.01, label: '反光条间距' },
      { k: 'blade', t: 'num', min: -80, max: 80, step: 1, label: '叶片倾角(°)', tip: '侧视方向的倾斜：叶片从板法线偏开这个角，剖面里直接看得见。0° = 叶片垂直于板面。' },
      { k: 'azimuth', t: 'num', min: -90, max: 90, step: 1, label: '叶片方位(°)', tip: '排条方向在板内的转角。0° 沿板长，90° 沿纵深。' },
      { k: 'shift1', t:'num', min:-1, max:1, step:.01, label:'排条偏移(格)', tip:'以 p1 为基准，沿叶片法向平移。移动半个间距填 0.5。' },
    ],
    blocker: [],
    circleBlocker: [],
    aperture: [{ k: 'gap', t: 'num', min: 0, max: 1, step: 0.01, label: '缝隙占比' }],
    grating: [{ k: 'lineDensity', t: 'num', min: 1, max: 2500, step: 1, label: '刻线密度(线/mm)' }, { k: 'slitRatio', t: 'num', min: 0, max: 1, step: 0.01, label: '缝宽比' }, { k: 'mirrored', t: 'bool', label: '反射式' }, { k: 'customBrightness', t: 'bool', label: '自定义强度' }, { k: 'brightnesses', t: 'csv', label: '强度[m=0,±1…]', csvOnly: true }],
    ruler: [
      { k: 'scaleInterval', t: 'num', min: 0.5, max: 200, step: 0.5, label: '刻度间距(px)' },
      { k: 'showNumbers', t: 'bool', label: '显示刻度数字' },
    ],
    protractor: [
      { k: 'step', t: 'num', min: 1, max: 30, step: 1, label: '刻度间隔(°)' },
      { k: 'showNumbers', t: 'bool', label: '显示度数' },
    ],
    detector: [
      { k: 'analyzerOn', t: 'bool', label: '装检偏器', tip: '装上之后探测器只收透光轴方向的分量（Malus cos²），扫一遍检偏轴就能读出偏振态。' },
      { k: 'analyzerAxis', t: 'num', min: -180, max: 180, step: 1, label: '检偏轴(°)', tip: '0° 沿板长、90° 沿纵深；读数里给出"透过检偏器的功率"。' },
    ],
    polarizer: [
      { k: 'axis', t: 'num', min: -180, max: 180, step: 1, label: '透光轴(°)', tip: '绕自身法线转：0° = 沿板长（2D 里透过面内偏振），90° = 沿纵深（透过纸面外偏振）。' },
      { k: 'extinction', t: 'num', min: 0, max: 1, step: 0.0001, label: '漏光比', tip: '正交方向的漏光比例，0 = 理想偏振片。' },
    ],
    circularPolarizer: [
      { k: 'hand', t: 'select', label: '透过旋向', options: [{ v: 'right', label: '右旋' }, { v: 'left', label: '左旋' }], tip: '只让这一旋向的圆偏振通过（右旋 = 迎着光看顺时针）；反旋向按漏光比衰减。线偏振过它恒为一半并变成该旋向的圆偏振。' },
      { k: 'transmission', t: 'num', min: 0, max: 1, step: 0.01, label: '透过率', tip: '同旋向圆偏振的透过比例，1 = 理想无损。' },
      { k: 'extinction', t: 'num', min: 0, max: 1, step: 0.0001, label: '漏光比', tip: '反旋向圆偏振相对同旋向的漏光比例，0 = 理想消光。' },
    ],
    clcPolarizer: [
      { k: 'hand', t: 'select', label: '螺旋旋向', options: [{ v: 'right', label: '右旋' }, { v: 'left', label: '左旋' }], tip: '反射带内反射与螺旋同旋向的圆偏振光，反射后旋向保持不变；另一旋向透过。' },
      { k: 'pitch', t: 'num', min: 50, max: 3000, step: 1, label: '螺距 p (nm)', tip: '指向矢转满 360° 的距离。中心波长 λc = n̄·p，带宽 Δλ = Δn·p。' },
      { k: 'nAvg', t: 'num', min: 1, max: 2.5, step: 0.01, label: '平均折射率 n̄', tip: '(ne + no)/2，与螺距一起决定反射带中心波长 λc = n̄·p。' },
      { k: 'dn', t: 'num', min: 0, max: 0.8, step: 0.01, label: '双折射 Δn', tip: 'ne − no，决定反射带宽度 Δλ = Δn·p。' },
      { k: 'turns', t: 'num', min: 0.1, max: 60, step: 0.5, label: '螺距数 N', tip: '膜厚与螺距之比 d/p，决定带中心反射率 R = tanh²(π·N·Δn/n̄)。' },
    ],
    waveplate: [
      { k: 'retard', t: 'num', min: 0, max: 360, step: 1, label: '相位差(°)', tip: '180° = 半波片（线偏振绕快轴翻到镜像方向、圆偏振翻转手性），90° = 四分之一波片（线偏振变圆偏振）。' },
      { k: 'fastAxis', t: 'num', min: -180, max: 180, step: 1, label: '快轴(°)', tip: '0° = 沿板长，90° = 沿纵深。' },
      { k: 'designWavelength', t: 'num', min: 250, max: 2500, step: 1, realisticOnly: true, label: '设计波长(nm)', tip: '相位差对应的正入射波长。请按波片规格填写。' },
      { k: 'plateIndex', t: 'num', min: 1.01, max: 4, step: 0.01, realisticOnly: true, label: '波片等效 n', tip: '用于计算波片斜入射延迟的平均折射率。' },
      { k: 'opticAxis', t: 'select', realisticOnly: true, label: '晶体光轴', options: [
        { v: 'slow', label: '沿慢轴（正单轴）' }, { v: 'fast', label: '沿快轴（负单轴）' },
      ], tip: '晶体光轴的位置决定斜入射延迟如何随方位改变，不改变上方设置的快轴角。' },
    ],
    textLabel: [
      { k: 'text', t: 'text', label: '文本' },
      { k: 'fontSize', t: 'num', min: 4, max: 200, step: 1, label: '字号' },
      { k: 'font', t: 'select', label: '字体', options: [
        { v: 'sans-serif', label: '无衬线' }, { v: 'serif', label: '衬线' },
        { v: 'monospace', label: '等宽' }, { v: 'cursive', label: '手写' }] },
      { k: 'fontStyle', t: 'select', label: '字重/倾斜', options: [
        { v: 'Normal', label: '常规' }, { v: 'Bold', label: '粗体' },
        { v: 'Italic', label: '斜体' }, { v: 'Bold Italic', label: '粗斜体' },
        { v: 'Oblique', label: '倾斜' }, { v: 'Bold Oblique', label: '粗倾斜' }] },
      { k: 'alignment', t: 'select', label: '对齐', options: [
        { v: 'left', label: '左' }, { v: 'center', label: '中' }, { v: 'right', label: '右' }] },
      { k: 'smallCaps', t: 'bool', label: '小型大写' },
      { k: 'angle', t: 'num', min: -360, max: 360, step: 1, label: '旋转(°)' },
    ],
    lineArrow: [
      { k: 'arrow', t: 'bool', label: '前端箭头' },
      { k: 'backArrow', t: 'bool', label: '后端箭头' },
      { k: 'headSize', t: 'num', min: 2, max: 80, step: 1, label: '箭头大小' },
    ],
    drawing: [
      { k: 'width', t: 'num', min: 0.5, max: 40, step: 0.5, label: '线宽' },
    ],
    customSurface: [{ k: 'bulge', t: 'num', min: -200, max: 200, step: 1, label: '曲率' }],
  };

  /* ============================ 元件添加 ============================ */
  function commit(obj) {
    if (obj.type === 'lcdSource' && !state.objects.some(o => o.type === 'lcdSource' || o.type === 'louver'))
      state.settings.lcdView = 'all';
    if (!obj.name) obj.name = uniqueName(obj.type);
    state.objects.push(obj);
    pushHistory();
  }

  // 自动命名：同类别里取最小可用序号（"点光源 1"、"点光源 2"…）
  function uniqueName(type) {
    const label = (TYPES[type] || {}).label || type;
    const used = new Set(state.objects.filter(o => o && o.name).map(o => o.name));
    for (let i = 1; i < 1000; i++) {
      const n = label + ' ' + i;
      if (!used.has(n)) return n;
    }
    return label + ' ' + Date.now();
  }

  // Shift 放置：把目标点按位移较大的主轴吸附到水平/竖直（等长时取水平）。
  // 只改“放置时跟手的那个点”，不改元件自身几何定义。
  function orthoPoint(p, anchor) {
    if (!anchor) return p;
    const dx = p.x - anchor.x, dy = p.y - anchor.y;
    return Math.abs(dx) >= Math.abs(dy) ? { x: p.x, y: anchor.y } : { x: anchor.x, y: p.y };
  }

  function addObject(type, p) {
    const def = TYPES[type];
    const pl = def.placement;
    const obj = def.create();
    if (type === 'louver' || type === 'louver1') obj.glassPath = true;
    if (pl === 'line' || pl === 'axis' || pl === 'curve') {
      obj.p1 = { x: p.x, y: p.y };
      obj.p2 = { x: p.x + 80, y: p.y };
      // curve：第一步定两端点，第二步拖出曲率
      state.pending = { obj, type, stage: 1 };
    } else if (pl === 'point') {
      if (type === 'textLabel') { obj.x = p.x; obj.y = p.y; }
      else { obj.x = p.x; obj.y = p.y; }
      commit(obj); select(obj); setTool('select');
    } else if (pl === 'aim') {
      // 两点式：第一下是光源位置，第二下是朝向（与原版角度光源一致）
      obj.x = p.x; obj.y = p.y;
      state.pending = { obj, type, stage: 1 };
    } else if (pl === 'centerR') {
      // 量角器：圆心放 p1，零点方向先给默认（+x），随后鼠标定半径
      if (type === 'protractor') {
        obj.p1 = { x: p.x, y: p.y };
        obj.p2 = { x: p.x + (obj.radius || 90), y: p.y };
      } else {
        obj.center = { x: p.x, y: p.y };
      }
      state.pending = { obj, type };
    } else if (pl === 'free') {
      // 画笔：按下即开始一笔，拖动连续记点，抬起提交
      obj.strokes = [[{ x: p.x, y: p.y }]];
      state.pending = { obj, type, stage: 'free' };
    } else if (pl === 'box') {
      const s = 60;
      obj.verts = [{ x: p.x - s, y: p.y - s }, { x: p.x + s, y: p.y - s }, { x: p.x + s, y: p.y + s }, { x: p.x - s, y: p.y + s }];
      commit(obj); select(obj); setTool('select');
    }
    render();
  }

  function finishPending(wp, shift) {
    const { obj, type } = state.pending;
    const pl = TYPES[type].placement;
    if (pl === 'aim') {
      // 第二下落点：朝向 = 从光源指向该点；几乎重合时保留上一次的朝向。
      // Shift 时先吸附到水平/竖直，得到 0/90/180/270 四向。
      const q = shift ? orthoPoint(wp, obj) : wp;
      const d = Math.hypot(q.x - obj.x, q.y - obj.y);
      if (d > 4) obj.rot = Math.round(Math.atan2(q.x - obj.x, q.y - obj.y) * 1800 / Math.PI) / 10;
    } else if (pl === 'line' || pl === 'axis') {
      const q = shift ? orthoPoint(wp, obj.p1) : wp;
      obj.p2 = { x: q.x, y: q.y };
    } else if (pl === 'curve') {
      if ((state.pending.stage || 1) === 1) {
        // 第一步：定下第二个端点，进入曲率调整
        const q = shift ? orthoPoint(wp, obj.p1) : wp;
        let p2 = { x: q.x, y: q.y };
        if (Math.hypot(p2.x - obj.p1.x, p2.y - obj.p1.y) < 8) {
          p2 = { x: obj.p1.x + 80, y: obj.p1.y };  // 两点重合时给个默认长度
        }
        obj.p2 = p2;
        state.pending.stage = 2;
        render();
        return;
      }
      // 第二步：确认曲率，提交
    } else if (pl === 'centerR') {
      if (type === 'protractor') {
        // 圆心已在 p1；这一步定零点方向与半径。Shift 时零点只在水平/竖直。
        const q = shift ? orthoPoint(wp, obj.p1) : wp;
        obj.p2 = { x: q.x, y: q.y };
      } else {
        const c = obj.center;
        const r = Math.hypot(wp.x - c.x, wp.y - c.y);
        if (type === 'concaveDiffractionGrating') {
          const ang = Math.atan2(wp.y - c.y, wp.x - c.x);
          obj.radius = r; obj.a1 = ang - 1; obj.a2 = ang + 1; obj.ccw = true;
        } else {
          obj.radius = r;
        }
      }
    }
    commit(obj); select(obj); setTool('select');
    state.pending = null;
    render();
  }

  /* ============================ 选择 / 历史 ============================ */
  function isSelected(o) { return state.selection.indexOf(o) >= 0; }

  function setSelection(list) {
    const out = [];
    for (const o of (list || [])) if (o && out.indexOf(o) < 0) out.push(o);
    state.selection = out;
    state.selected = out.length === 1 ? out[0] : null;
    if (out.length && state.raySel) { state.raySel = null; renderRayPanel(); }
    renderProps(); updateHint(); syncAlignButtons();
    syncPivot3();                 // 3D：选中什么就绕什么转
  }
  function select(obj) { setSelection(obj ? [obj] : []); }

  /* ---------- 撤销 / 重做（快照式，按 type 重建以恢复方法） ---------- */
  const history = { stack: [], idx: -1, key: null, time: 0 };

  function snapshotOf() { return JSON.stringify(state.objects); }

  function rebuildObjects(json) {
    // JSON 不含函数：用 create 重建，再补回名称/锁定/公式等元信息
    return JSON.parse(json).map(d => rehydrate(d)).filter(Boolean);
  }

  // 在任何改变场景的操作「之后」调用：栈顶始终等于当前状态，
  // 撤销 = 回到 idx-1；同一 key 在 700ms 内的连续微调合并为一步。
  function pushHistory(key) {
    const now = Date.now();
    const snap = snapshotOf();
    if (history.idx >= 0 && history.stack[history.idx] === snap) return;   // 无变化
    const coalesce = !!key && key === history.key && now - history.time < 700;
    history.key = key || null; history.time = now;
    state.raySel = null;       // 场景变了，原先选中的光线索引不再可信
    if (coalesce && history.idx > 0) {
      history.stack[history.idx] = snap;
    } else {
      history.stack = history.stack.slice(0, history.idx + 1);
      history.stack.push(snap);
      if (history.stack.length > 200) history.stack.shift();
      history.idx = history.stack.length - 1;
    }
    updateHistoryButtons();
    scheduleAutosave();       // 节流 1s 落盘；启动阶段 autosaveReady=false，不会覆盖上次存档
  }

  function applySnapshot(json) {
    state.objects = rebuildObjects(json);
    state.selection = []; state.selected = null; state.hover = null;
    state.drag = null; state.box = null; state.pending = null;
    state.raySel = null;
    renderProps(); syncAlignButtons(); render();
    scheduleAutosave();       // 撤销/重做也要写盘，否则刷新后回到撤销前的场景
  }

  function undo() {
    if (history.idx <= 0) return false;
    history.idx--; history.key = null;
    applySnapshot(history.stack[history.idx]);
    updateHistoryButtons();
    return true;
  }

  function redo() {
    if (history.idx >= history.stack.length - 1) return false;
    history.idx++; history.key = null;
    applySnapshot(history.stack[history.idx]);
    updateHistoryButtons();
    return true;
  }

  function updateHistoryButtons() {
    const u = document.getElementById('undoBtn'), r = document.getElementById('redoBtn');
    if (u) { u.disabled = history.idx <= 0; u.title = '撤销 ' + (history.idx > 0 ? '' : '(无可撤销)'); }
    if (r) { r.disabled = history.idx >= history.stack.length - 1; }
  }

  const ALIGN_IDS = ['alignLeft', 'alignHCenter', 'alignRight', 'alignTop', 'alignVCenter', 'alignBottom'];
  function syncAlignButtons() {
    const usable = state.selection.filter(o => o && objBounds(o));
    const movable = usable.some(o => !o.locked);
    const ok = usable.length >= 2 && movable;
    for (const id of ALIGN_IDS) {
      const b = document.getElementById(id);
      if (b) b.disabled = !ok;
    }
  }

  /* ---------- 复制 / 粘贴 ---------- */
  let clipboard = [];
  let pasteCount = 0;

  function cloneObjects(list, dx, dy) {
    const data = JSON.parse(JSON.stringify(list));
    const out = data.map(d => rehydrate(d)).filter(Boolean);
    for (const o of out) {
      o.locked = false;                    // 复制品不带锁定，否则新复制的动不了
      o.name = uniqueName(o.type);
      translateObj(o, dx || 0, dy || 0);
    }
    return out;
  }

  function copySelection() {
    if (!state.selection.length) return false;
    clipboard = JSON.parse(JSON.stringify(state.selection));
    pasteCount = 0;
    updateHint();
    return true;
  }

  function pasteClipboard() {
    if (!clipboard.length) return false;
    pasteCount++;
    const off = 20 * pasteCount;
    const copies = cloneObjects(clipboard, off, off);
    if (!copies.length) return false;
    state.objects = state.objects.concat(copies);
    pushHistory();
    setSelection(copies);      // 复制出来的自动被选中，可一起拖动
    render();
    return true;
  }

  function duplicateSelection() {
    if (!state.selection.length) return false;
    const copies = cloneObjects(state.selection, 24, 24);
    state.objects = state.objects.concat(copies);
    pushHistory();
    setSelection(copies);
    render();
    return true;
  }

  /* ============================ 命中测试 ============================ */
  function distToSeg(p, a, b) {
    const ab = { x: b.x - a.x, y: b.y - a.y };
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / (ab.x * ab.x + ab.y * ab.y || 1)));
    const proj = { x: a.x + t * ab.x, y: a.y + t * ab.y };
    return Math.hypot(p.x - proj.x, p.y - proj.y);
  }

  // 圆心+半径型（命中判定为圆环/圆内）
  const ARC_TYPES = ['circleGlass', 'circleBlocker', 'concaveDiffractionGrating'];
  const POINT_TYPES = ['pointSource', 'angleSource', 'textLabel'];
  // 两端点线段型
  const SEG_TYPES = ['mirror', 'idealLens', 'idealMirror', 'planeInterface', 'beamSplitter', 'grating',
    ...PANEL_TYPES,
    'blocker', 'aperture', 'detector', 'lineArrow', 'ruler', 'singleRay', 'beam', 'louver', 'louver1',
    'polarizer', 'waveplate'];
  // 两端点 + 拱高（贝塞尔曲线）型
  const CURVE_TYPES = ['curveMirror', 'customSurface'];
  // 方程 y=f(x) 型
  const FN_TYPES = ['customMirror', 'customGlass'];
  // 参数曲线 x(t),y(t) 型
  const PARAM_TYPES = ['paramMirror', 'paramGlass'];

  function hitTest(obj, p) {
    const th = 12 / state.cam.scale;
    if (SEG_TYPES.includes(obj.type) && obj.p1 && obj.p2) return distToSeg(p, obj.p1, obj.p2) < th;
    if (obj.type === 'parabolicMirror') {
      // 用与实际镜面完全相同的采样点做命中判定
      return distToPolyline(p, O.parabolaPoints(obj, 48)) < th;
    }
    if (obj.type === 'arcMirror') return distToPolyline(p, O.arcPoints(obj, 64)) < th;
    if (CURVE_TYPES.includes(obj.type)) return distToPolyline(p, O.buildCurvePts(obj)) < th;
    // 方程型：命中判定必须用与求交同一套采样
    if (obj.type === 'customMirror' || obj.type === 'customGlass') {
      const pts = O.fnCurvePoints(obj);
      if (obj.type === 'customGlass' && O.pointInPath(p, O.fnCurveVerts(obj))) return true;
      return distToPolyline(p, pts) < th || (obj.type === 'customGlass' && distToSeg(p, obj.p1, obj.p2) < th);
    }
    // 参数曲线
    if (obj.type === 'paramMirror' || obj.type === 'paramGlass') {
      const pts = O.paramCurvePoints(obj);
      if (obj.type === 'paramGlass' && O.pointInPath(p, O.paramCurveVerts(obj))) return true;
      return distToPolyline(p, pts) < th;
    }
    if (obj.type === 'sphericalLens') {
      const verts = obj.verts || O.sphericalLensVerts(obj) || [];
      if (verts.length < 3) return false;
      if (O.pointInPath(p, verts)) return true;
      return distToPolyline(p, O.pathPolyline(verts)) < th;
    }
    if (POINT_TYPES.includes(obj.type)) return Math.hypot(p.x - obj.x, p.y - obj.y) < th;
    if (ARC_TYPES.includes(obj.type)) {
      const d = Math.hypot(p.x - obj.center.x, p.y - obj.center.y);
      const ring = Math.abs(d - obj.radius);
      return ring < th || d < th;
    }
    if (obj.type === 'glassBlock') {
      if (O.pointInPath(p, obj.verts)) return true;
      return distToPolyline(p, O.pathPolyline(obj.verts)) < th;
    }
    // 量角器：圆心 + 零点定半径，圆盘内都算命中
    if (obj.type === 'protractor') {
      const R = O.vec.dist(obj.p1, obj.p2);
      return O.vec.dist(p, obj.p1) <= R + th;
    }
    // 画笔：任意一条笔迹靠近即命中
    if (obj.type === 'drawing') {
      for (const st of (obj.strokes || [])) {
        if (st.length === 1) { if (O.vec.dist(p, st[0]) < th) return true; continue; }
        for (let i = 0; i < st.length - 1; i++) if (distToSeg(p, st[i], st[i + 1]) < th) return true;
      }
      return false;
    }
    return false;
  }

  function distToPolyline(p, pts) {
    let best = Infinity;
    for (let i = 0; i < pts.length - 1; i++) best = Math.min(best, distToSeg(p, pts[i], pts[i + 1]));
    return best;
  }

  // 抛物面镜绘制点：与求交、命中共用 O.parabolaPoints（端点→顶点→端点，完全一致）
  function parabolaPts(o) { return O.parabolaPoints(o, 48); }

  // 曲线类的曲率控制点辅助线：弦中点 → 拱顶（空心圆所在处）

  function sourceAimAngle(obj) {
    if (obj.type === 'pointSource' || obj.type === 'angleSource') return (obj.rot || 0) * Math.PI / 180;
    return 0;
  }

  // 曲率控制点位置：抛物面镜＝焦点（在光轴上），曲线类＝弦中点沿法向偏移 bulge
  function bulgeHandlePos(obj) {
    if (!obj.p1 || !obj.p2) return null;
    const L = Math.max(1e-6, O.vec.dist(obj.p1, obj.p2));
    const nC = O.vec.perp(O.vec.mul(O.vec.sub(obj.p2, obj.p1), 1 / L));
    const M = O.vec.mid(obj.p1, obj.p2);
    if (obj.type === 'parabolicMirror') {
      const fr = O.parabolaFrame(obj);
      return O.vec.add(fr.V, O.vec.mul(fr.axis, fr.f));
    }
    if (obj.type === 'arcMirror') return O.arcFrame(obj).P;
    if (CURVE_TYPES.includes(obj.type)) return O.vec.add(M, O.vec.mul(nC, obj.bulge ?? 0));
    return null;
  }

  const BULGE_MAX = 4000;

  // 弦框架：中点 M、单位法向 nC，用于把鼠标点换算成「拱高」或第三点
  function chordFrame(obj) {
    const L = Math.max(1e-6, O.vec.dist(obj.p1, obj.p2));
    const nC = O.vec.perp(O.vec.mul(O.vec.sub(obj.p2, obj.p1), 1 / L));
    return { L, nC, M: O.vec.mid(obj.p1, obj.p2) };
  }

  // 把鼠标点写进元件的第三点：
  //  - 圆弧镜：第三点自由，鼠标在哪弧顶就在哪（可斜置、可深拱）
  //  - 抛物面镜：抛物线必须关于轴对称，只取鼠标到弦的垂距当拱高
  //  - 其余曲线/方程类：保留 bulge 语义
  function setApexFromPoint(obj, p, minMag) {
    const lo = minMag || 2;
    const { L, nC, M } = chordFrame(obj);
    const q = O.vec.dot(O.vec.sub(p, M), nC);
    if (obj.type === 'arcMirror') {
      obj.p3 = { x: p.x, y: p.y };
      obj.bulge = q;
      return;
    }
    const mag = Math.min(Math.max(Math.abs(q), lo), BULGE_MAX);
    const h = q >= 0 ? mag : -mag;
    if (obj.type === 'parabolicMirror') {
      obj.p3 = O.vec.add(M, O.vec.mul(nC, h));
    }
    obj.bulge = h;
  }

  // 由鼠标点反解曲率（拖空心圆手柄时用）：
  //  - 抛物面镜：拖动的是焦点。焦点到弦的有符号垂距 q = h − sign(h)·f，且 |h|·f = L²/16，
  //    解 h² − q·h − L²/16 = 0 取与当前弯曲方向一致的根，即可让焦点严格跟手。
  //  - 圆弧镜：拖动弧顶本身，直接就是第三点。
  function setBulgeFromPoint(obj, p) {
    const { L, nC, M } = chordFrame(obj);
    const q = O.vec.dot(O.vec.sub(p, M), nC);
    if (obj.type === 'parabolicMirror') {
      const disc = Math.sqrt(q * q + (L * L) / 4);
      const sgn = (obj.bulge ?? 60) >= 0 ? 1 : -1;
      let h = sgn > 0 ? (q + disc) / 2 : (q - disc) / 2;
      if (!isFinite(h) || Math.abs(h) < 1e-6) h = sgn * 1e-6;
      h = Math.max(-BULGE_MAX, Math.min(BULGE_MAX, h));
      obj.bulge = h;
      obj.p3 = O.vec.add(M, O.vec.mul(nC, h));   // 顶点随之移动，保持对称
    } else if (obj.type === 'arcMirror') {
      setApexFromPoint(obj, p, 0.5);
    } else {
      const mag = Math.min(Math.max(Math.abs(q), 2), BULGE_MAX);
      obj.bulge = q >= 0 ? mag : -mag;
    }
  }

  function getHandles(obj) {
    const hs = [];
    if (!obj || obj.locked) return hs;   // 锁定元件不显示手柄
    if (obj.p1 && obj.p2) { hs.push({ p: obj.p1, k: 'p1' }); hs.push({ p: obj.p2, k: 'p2' }); }
    const bp = bulgeHandlePos(obj);
    if (bp) hs.push({ p: bp, k: 'bulge' });
    if (POINT_TYPES.includes(obj.type)) {
      hs.push({ p: { x: obj.x, y: obj.y }, k: 'point' });
      if (obj.type === 'pointSource' || obj.type === 'angleSource') {
        const a = sourceAimAngle(obj);
        const R = 70 / (state.cam.scale || 1);
        // 旋转手柄（画布上显示为黄色方块）
        hs.push({ p: { x: obj.x + R * Math.sin(a), y: obj.y + R * Math.cos(a) }, k: 'rotate' });
      }
    }
    if (ARC_TYPES.includes(obj.type)) hs.push({ p: obj.center, k: 'center' });
    if (obj.type === 'glassBlock') obj.verts.forEach((v, i) => hs.push({ p: v, k: 'v' + i }));
    return hs;
  }

  function applyHandle(obj, k, p) {
    if (!obj || obj.locked) return;
    if (k === 'p1') obj.p1 = p;
    else if (k === 'p2') obj.p2 = p;
    else if (k === 'bulge') setBulgeFromPoint(obj, p);
    else if (k === 'point') { obj.x = p.x; obj.y = p.y; }
    else if (k === 'center') obj.center = p;
    else if (k === 'rotate') {
      const deg = Math.atan2(p.x - obj.x, p.y - obj.y) * 180 / Math.PI;
      if (obj.type === 'pointSource') {
        obj.rot = Math.round(deg * 10) / 10;
        // 若当前是全向光，旋转时自动收窄为可见的定向光，便于看到旋转效果
        if ((obj.spread ?? 360) >= 359.9) obj.spread = 60;
      } else if (obj.type === 'angleSource') {
        obj.rot = Math.round(deg * 10) / 10;
      }
    }
    else if (k && k[0] === 'v') obj.verts[+k.slice(1)] = p;
  }

  function translateObj(obj, dx, dy) {
    if (!obj || obj.locked) return;      // 锁定元件不跟随拖动
    const mv = (q) => (q ? { x: q.x + dx, y: q.y + dy } : q);
    if (obj.p1) obj.p1 = mv(obj.p1);
    if (obj.p2) obj.p2 = mv(obj.p2);
    if (obj.p3) obj.p3 = mv(obj.p3);      // 第三点必须一起走，否则拖动会改变曲率
    if (POINT_TYPES.includes(obj.type)) { obj.x += dx; obj.y += dy; }
    if (ARC_TYPES.includes(obj.type) && obj.center) obj.center = mv(obj.center);
    if (obj.verts) obj.verts = obj.verts.map(v => ({ x: v.x + dx, y: v.y + dy, arc: v.arc }));
    if (obj.strokes) obj.strokes = obj.strokes.map(st => st.map(p => ({ x: p.x + dx, y: p.y + dy })));
    if (obj.origin) obj.origin = mv(obj.origin);
  }

  // 多选对齐：以选区外接框为基准。锁定元件参与定基准但不移动。
  function alignSelection(mode) {
    const boxes = state.selection.filter(o => o && objBounds(o)).map(o => ({ o, b: objBounds(o) }));
    if (boxes.length < 2 || !boxes.some(x => !x.o.locked)) return false;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const x of boxes) {
      minx = Math.min(minx, x.b.minx); maxx = Math.max(maxx, x.b.maxx);
      miny = Math.min(miny, x.b.miny); maxy = Math.max(maxy, x.b.maxy);
    }
    const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2;
    for (const { o, b } of boxes) {
      if (o.locked) continue;
      let dx = 0, dy = 0;
      if (mode === 'left') dx = minx - b.minx;
      else if (mode === 'right') dx = maxx - b.maxx;
      else if (mode === 'hcenter') dx = cx - (b.minx + b.maxx) / 2;
      else if (mode === 'top') dy = miny - b.miny;
      else if (mode === 'bottom') dy = maxy - b.maxy;
      else if (mode === 'vcenter') dy = cy - (b.miny + b.maxy) / 2;
      translateObj(o, dx, dy);
    }
    pushHistory('align:' + mode);
    renderProps(); syncAlignButtons(); render();
    return true;
  }

  /* ============================ 鼠标交互 ============================ */
  function evtPos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  canvas.addEventListener('mousedown', (e) => {
    const sp = evtPos(e);
    const wp = s2w(sp);
    const th = 12;

    if (is3dView()) {
      e.preventDefault();
      const V = window.View3D;
      if (!V) return;

      /* 按键分工（3D 专用）：
           右键 = 绕旋转中心转动，中键（或空格/Alt + 左键）= 平移视图，
           左键 = 点选 / 框选 —— 由这里处理，因为选区属于 app 的 state。
         2D 里"右键 = 平移"，3D 里右键让给旋转：立体视图最常用的就是转。 */
      if (V.onDown(e, sp, { space: state.spaceDown })) {
        canvas.style.cursor = V.dragMode() === 'pan' ? 'move' : 'grabbing';
        return;
      }
      if (state.tool === 'rayProbe') {
        if (e.button !== 0) return;          // 右键旋转 / 中键平移已由 V.onDown 接管
        e.preventDefault();
        const hr = rayHitAt(sp);
        if (hr) selectRay(hr.index);
        else if (state.raySel) clearRaySel(true);
        return;
      }
      if (e.button !== 0) return;              // 其余键不参与选择

      if (PANEL_TYPES.includes(state.tool)) {
        const p = V.onBasePlane(sp, W, H);
        if (!p) { setCamPreset('iso'); return; }
        if (state.pending) {
          if (O.vec.dist(state.pending.obj.p1, p) > 0.01) finishPending(p, e.shiftKey);
        } else {
          addObject(state.tool, p);
          render();
        }
        return;
      }
      const hit = V.pickAt(sp, 10);
      if (hit) {
        canvas.style.cursor = 'pointer';
        if (e.shiftKey) {
          if (isSelected(hit)) setSelection(state.selection.filter(o => o !== hit));
          else setSelection(state.selection.concat([hit]));
        } else if (!(state.selection.length === 1 && state.selection[0] === hit)) {
          setSelection([hit]);
        }
        render();
        return;
      }
      // 空白处按下：开始框选（Shift 叠加到现有选区上）
      const base = e.shiftKey ? state.selection.slice() : [];
      if (!e.shiftKey) setSelection([]);
      state.box3 = { a: sp, b: sp, base };
      canvas.style.cursor = 'crosshair';
      render();
      return;
    }

    if (state.tool === 'rayProbe') {
      if (e.button === 1 || e.button === 2 || state.spaceDown) {
        state.drag = { mode: 'pan', last: sp };
        canvas.style.cursor = 'grabbing';
        e.preventDefault();
        return;
      }
      if (e.button !== 0) return;
      e.preventDefault();
      const hr = rayHitAt(sp);
      if (hr) selectRay(hr.index);
      else if (state.raySel) clearRaySel(true);
      return;
    }

    if (state.tool !== 'select') {
      if (state.pending) { finishPending(wp, e.shiftKey); }
      else { addObject(state.tool, wp); }
      return;
    }

    // 中键 / 右键 / 按住空格：平移视图
    if (e.button === 1 || e.button === 2 || state.spaceDown) {
      state.drag = { mode: 'pan', last: sp };
      canvas.style.cursor = 'grabbing';
      e.preventDefault();
      return;
    }

    // 观察者模式：拖蓝圆移动瞳孔，拖圆右端红色方块改半径
    if ((state.settings.mode || 'rays') === 'observer') {
      const ob = ensureObserver();
      const radS = w2s({ x: ob.x + ob.r, y: ob.y });
      if (Math.hypot(radS.x - sp.x, radS.y - sp.y) < th) {
        state.drag = { mode: 'obsRadius' };
        render();
        return;
      }
      if (Math.hypot(wp.x - ob.x, wp.y - ob.y) <= ob.r) {
        state.drag = { mode: 'obsBody', dx: ob.x - wp.x, dy: ob.y - wp.y };
        render();
        return;
      }
    }

    // 仅单选时显示并使用形状手柄
    if (state.selection.length === 1) {
      for (const h of getHandles(state.selection[0])) {
        const hs = w2s(h.p);
        if (Math.hypot(hs.x - sp.x, hs.y - sp.y) < th) {
          // 锚点取手柄的精确位置（不是鼠标落点，后者可能差十几像素），
          // 这样 Shift 约束的是「手柄自身原位置」的水平/竖直线。
          state.drag = { mode: 'handle', obj: state.selection[0], k: h.k,
            start: { x: h.p.x, y: h.p.y }, pushed: false };
          return;
        }
      }
    }

    // 命中最上层元件
    let hit = null;
    for (let i = state.objects.length - 1; i >= 0; i--) {
      if (hitTest(state.objects[i], wp)) { hit = state.objects[i]; break; }
    }
    if (hit) {
      if (e.shiftKey) {
        // 单选元件上按 Shift 按下：视为「横平竖直拖动」，直接开始正交移动；
        // 多选时 Shift 仍用于加选/减选，整体正交移动可在拖动途中按 Shift。
        if (state.selection.length === 1 && isSelected(hit) && !hit.locked) {
          state.drag = { mode: 'body', start: wp, last: wp, ortho: true, pushed: false };
          render();
          return;
        }
        // Shift 点击：加入 / 移出选区
        if (isSelected(hit)) setSelection(state.selection.filter(o => o !== hit));
        else setSelection(state.selection.concat([hit]));
        render();
        return;
      }
      if (!isSelected(hit)) setSelection([hit]);
      else { renderProps(); updateHint(); }
      if (state.selection.some(o => !o.locked)) {
        state.drag = { mode: 'body', start: wp, last: wp, ortho: false, pushed: false };
      }
      render();
      return;
    }

    // 空白处：左键拖动 = 框选（Shift 叠加选区）
    const base = e.shiftKey ? state.selection.slice() : [];
    if (!e.shiftKey) setSelection([]);
    state.box = { a: wp, b: wp, base };
    render();
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('mousemove', (e) => {
    /* 3D：旋转/平移/框选都挂在 window 上 —— 鼠标拖出画布外时仍然跟手
       （只挂 canvas 的话，一旦甩出去，镜头就卡住不动了）。 */
    if (is3dView()) {
      const V = window.View3D;
      const sp = evtPos(e);
      if (state.box3) { state.box3.b = sp; render(); return; }
      if (V && V.dragging()) { if (V.onMove(e, sp)) render(); return; }
      if (!V || sp.x < 0 || sp.y < 0 || sp.x > W || sp.y > H) return;
      if (PANEL_TYPES.includes(state.tool)) {
        canvas.style.cursor = 'crosshair';
        const p = V.onBasePlane(sp, W, H);
        if (state.pending && p) {
          state.pending.obj.p2 = e.shiftKey ? orthoPoint(p, state.pending.obj.p1) : p;
          render();
        }
        return;
      }
      if (state.tool === 'rayProbe') {
        // 探测光线时不拾取元件：清掉悬停高亮，光标保持十字/指针
        if (state.hover) { state.hover = null; render(); }
        canvas.style.cursor = 'pointer';
        return;
      }
      const hit = V.pickAt(sp, 10);
      if (hit !== state.hover) {
        state.hover = hit;
        canvas.style.cursor = hit ? 'pointer' : 'default';
        render();
      }
      return;
    }
    if (state.box) {
      state.box.b = s2w(evtPos(e));
      render();
      return;
    }
    if (!state.drag) return;
    const sp = evtPos(e);
    const wp = s2w(sp);
    if (state.drag.mode === 'pan') {
      state.cam.x -= (sp.x - state.drag.last.x) / state.cam.scale;
      state.cam.y -= (sp.y - state.drag.last.y) / state.cam.scale;
      state.drag.last = sp;
      render();
    } else if (state.drag.mode === 'handle') {
      const d = state.drag;
      let q = wp;
      if (e.shiftKey) {
        const o = d.obj;
        // 位置类手柄（两端点、圆心、点、曲率、顶点）都以自身原位置为锚，
        // 沿水平或竖直移动，不改另一端的坐标。
        // 旋转手柄例外：以光源中心为锚，吸附到 0/90/180/270 四向。
        q = d.k === 'rotate' ? orthoPoint(wp, { x: o.x, y: o.y }) : orthoPoint(wp, d.start);
      }
      applyHandle(d.obj, d.k, q);
      if (!d.pushed) { pushHistory(); d.pushed = true; }
      render();
    } else if (state.drag.mode === 'obsBody') {
      const ob = state.settings.observer;
      if (ob) { ob.x = wp.x + state.drag.dx; ob.y = wp.y + state.drag.dy; }
      syncViewControls(); render();
    } else if (state.drag.mode === 'obsRadius') {
      const ob = state.settings.observer;
      if (ob) ob.r = Math.max(4, Math.hypot(wp.x - ob.x, wp.y - ob.y));
      syncViewControls(); render();
    } else if (state.drag.mode === 'body') {
      const d = state.drag;
      // 以按下点为锚计算约束后的目标位置，再从上一帧目标位置算增量：
      // Shift 中途按下/松开都不会把已丢掉的横向分量补回来，也不会跳变。
      const target = (e.shiftKey || d.ortho) ? orthoPoint(wp, d.start) : wp;
      const dx = target.x - d.last.x, dy = target.y - d.last.y;
      for (const o of state.selection) translateObj(o, dx, dy);
      d.last = target;
      if (!d.pushed) { pushHistory(); d.pushed = true; }
      render();
    }
  });

  window.addEventListener('mouseup', () => {
    if (is3dView()) {
      const V = window.View3D;
      if (V) V.onUp();
      if (state.box3) {
        const b = state.box3;
        state.box3 = null;
        const small = Math.abs(b.b.x - b.a.x) < 3 && Math.abs(b.b.y - b.a.y) < 3;
        if (small) setSelection(b.base);                    // 点击空白：清除选区
        else setSelection(b.base.concat(V ? V.boxPick(b) : []));
        render();
      }
      canvas.style.cursor = state.tool === 'rayProbe' ? 'pointer' : (state.hover ? 'pointer' : 'default');
      return;
    }
    // 画笔：抬起即完成一笔，提交元件
    if (state.pending && state.pending.stage === 'free') {
      const obj = state.pending.obj;
      state.pending = null;
      const stk = obj.strokes && obj.strokes[obj.strokes.length - 1];
      if (stk && stk.length >= 1) {
        commit(obj); select(obj); setTool('select');
      }
      render();
      return;
    }
    if (state.box) {
      const b = state.box;
      state.box = null;
      const small = Math.abs(b.b.x - b.a.x) * state.cam.scale < 3 && Math.abs(b.b.y - b.a.y) * state.cam.scale < 3;
      if (small) {
        setSelection(b.base);            // 视为点击空白：只清除选区
      } else {
        const x1 = Math.min(b.a.x, b.b.x), x2 = Math.max(b.a.x, b.b.x);
        const y1 = Math.min(b.a.y, b.b.y), y2 = Math.max(b.a.y, b.b.y);
        const picked = state.objects.filter(o => {
          const bb = objBounds(o);
          if (!bb) return false;
          return !(bb.maxx < x1 || bb.minx > x2 || bb.maxy < y1 || bb.miny > y2);
        });
        setSelection(b.base.concat(picked));
      }
      render();
      return;
    }
    if (state.drag) {
      const wasBody = state.drag.mode === 'body' || state.drag.mode === 'handle';
      state.drag = null;
      canvas.style.cursor = state.hover ? 'move' : 'default';
      if (wasBody) renderProps();
      render();
    }
  });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (is3dView()) {
      if (window.View3D) window.View3D.onWheel(e);
      render();
      return;
    }
    const sp = evtPos(e);
    const before = s2w(sp);
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    state.cam.scale = Math.max(0.05, Math.min(20, state.cam.scale * factor));
    const after = s2w(sp);
    state.cam.x += before.x - after.x;
    state.cam.y += before.y - after.y;
    render();
  }, { passive: false });

  canvas.addEventListener('mousemove', (e) => {
    // 3D 的悬停/拖动统一在 window 上处理（见上），这里不能再做一遍，否则一次移动渲染两次
    if (is3dView()) return;
    const wp = s2w(evtPos(e));
    if (state.pending) {
      const pl = TYPES[state.pending.type].placement;
      const obj = state.pending.obj;
      const shift = !!e.shiftKey;
      if (pl === 'centerR') {
        if (state.pending.type === 'protractor') {
          const q = shift ? orthoPoint(wp, obj.p1) : wp;
          obj.p2 = { x: q.x, y: q.y };           // 零点方向 + 半径一起跟手
        } else {
          obj.radius = Math.hypot(wp.x - obj.center.x, wp.y - obj.center.y);
        }
      } else if (pl === 'free') {
        const stk = obj.strokes[obj.strokes.length - 1];
        const last = stk[stk.length - 1];
        // 抽稀：移动超过 1.5px 才记点，避免笔迹点数爆炸
        if (!last || Math.hypot(wp.x - last.x, wp.y - last.y) > 1.5 / state.cam.scale) stk.push({ x: wp.x, y: wp.y });
      } else if (pl === 'curve') {
        if ((state.pending.stage || 1) === 1) {
          obj.p2 = shift ? orthoPoint(wp, obj.p1) : wp;
        } else {
          // 第二步：鼠标位置决定第三点。圆弧镜可任意摆放（自由第三点），
          // 抛物面镜必须关于轴对称，所以取鼠标到弦的有符号垂距当拱高。
          setApexFromPoint(obj, wp, 4);
        }
      } else if (pl === 'aim') {
        // 第二下还没点之前，朝向跟着鼠标走（扇形预览由 render 画）
        const q = shift ? orthoPoint(wp, obj) : wp;
        const d = Math.hypot(q.x - obj.x, q.y - obj.y);
        if (d > 4) obj.rot = Math.atan2(q.x - obj.x, q.y - obj.y) * 180 / Math.PI;
      } else {
        obj.p2 = shift ? orthoPoint(wp, obj.p1) : wp;
      }
      render();
      return;
    }
    if (state.drag || state.tool !== 'select') return;
    const sp2 = evtPos(e);
    // 悬停在手柄上（含曲率空心圆）时给出可拖拽提示
    if (state.selection.length === 1) {
      for (const h of getHandles(state.selection[0])) {
        const hs = w2s(h.p);
        if (Math.hypot(hs.x - sp2.x, hs.y - sp2.y) < 12) {
          canvas.style.cursor = 'move';
          if (state.hover) { state.hover = null; render(); }
          return;
        }
      }
    }
    let hit = null;
    for (let i = state.objects.length - 1; i >= 0; i--) {
      if (hitTest(state.objects[i], wp)) { hit = state.objects[i]; break; }
    }
    if (hit !== state.hover) {
      state.hover = hit;
      canvas.style.cursor = hit ? 'move' : 'default';
      render();
    }
  });

  window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag);

    if (e.key === 'Escape') {
      state.pending = null; state.drag = null; state.box = null; state.box3 = null;
      state.raySel = null;
      setTool('select'); render(); return;
    }
    if (typing) return;                       // 输入框内不拦截快捷键

    if (e.key === ' ') { state.spaceDown = true; canvas.style.cursor = 'grab'; e.preventDefault(); return; }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && (e.key === 'z' || e.key === 'Z')) {
      if (e.shiftKey) redo(); else undo();
      e.preventDefault(); return;
    }
    if (mod && (e.key === 'y' || e.key === 'Y')) { redo(); e.preventDefault(); return; }
    if (mod && (e.key === 'c' || e.key === 'C')) { copySelection(); e.preventDefault(); return; }
    if (mod && (e.key === 'v' || e.key === 'V')) { pasteClipboard(); e.preventDefault(); return; }
    if (mod && (e.key === 'd' || e.key === 'D')) { duplicateSelection(); e.preventDefault(); return; }
    if (mod && (e.key === 'a' || e.key === 'A')) { setSelection(state.objects.slice()); render(); e.preventDefault(); return; }

    if ((e.key === 'Delete' || e.key === 'Backspace') && state.selection.length) {
      state.objects = state.objects.filter(o => !isSelected(o));
      pushHistory();
      setSelection([]); state.hover = null;
      render();
      e.preventDefault();
      return;
    }
    // 方向键微调选区（Shift 加速 10×）
    if (state.selection.length && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      for (const o of state.selection) translateObj(o, dx, dy);
      pushHistory('nudge');
      renderProps(); render();
      e.preventDefault();
    }
  });
  window.addEventListener('keyup', (e) => { if (e.key === ' ') state.spaceDown = false; });

  /* ============================ 渲染 ============================ */
  /* 相对亮度：把「一条光线」的亮度换算成相对「单条满亮光线」的比例。
     引擎按 总亮度/条数 分配，所以条数（模式密度）不同时绝对值也不同；
     用这个比例做透明度，才能既与密度无关，又让衰减多少就暗多少。 */
  function rayRel(ray) {
    // 有 b0（出射亮度）就直接用比例：与密度、与光源亮度都无关
    if (ray && ray.b0 > 0) return Math.max(0, Math.min(1, ray.brightness / ray.b0));
    const n = Math.max(1, (state.settings.rayDensity || 0.1) * 500);
    return Math.max(0, Math.min(1, (ray.brightness || 0) * n));
  }

  /* 正确亮度模式的单条强度 = 亮度 ÷ 射线密度。
     密度低时每条更亮、条数更少，两者相乘守恒，所以画面总亮度与密度无关。
     注意这里**不截断到 1**：光层是浮点的，>1 交给色调映射处理。
     （早期版本照抄原版 clamp 到 1，结果密度 0.1 时 50 条全部饱和，
       总光量只有密度 1 时的 1/10 —— "正确亮度"就不正确了。）
     上限 512 只是防止极端参数把缓冲写成 NaN/Inf。 */
  function rayRelCorrect(ray) {
    return Math.max(0, Math.min(512, (ray.brightness || 0) * 500));
  }
  // 波长色 → 浅色主题下压暗（白底上黄/青不可见）
  function scaledRGB(c) {
    const k = T().colorScale;
    return [c[0] * k, c[1] * k, c[2] * k];
  }

  function rayColor(ray) {
    const rel = rayRel(ray);
    const a = 0.05 + 0.93 * rel;   // 由统一截断阈值决定是否绘制，保留低透射光路
    if (state.settings.polColor && ray.S) {
      // 偏振着色优先级高于波长着色：同一束光不可能既是"550nm 的绿"又是"90° 的蓝"
      const c = O.polColorOf(ray.S).rgb;
      return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
    }
    if (state.settings.simulateColors) {
      const c = scaledRGB(O.wavelengthToColor(ray.wavelength, rel, true));
      return `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;
    }
    return css(T().ray, a);
  }

  function drawGrid() {
    if (!state.settings.showGrid) return;
    const step = 50;
    const x0 = Math.floor((state.cam.x - W / 2 / state.cam.scale) / step) * step;
    const x1 = state.cam.x + W / 2 / state.cam.scale;
    const y0 = Math.floor((state.cam.y - H / 2 / state.cam.scale) / step) * step;
    const y1 = state.cam.y + H / 2 / state.cam.scale;
    ctx.strokeStyle = T().grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = x0; x <= x1; x += step) { const a = w2s({ x, y: y0 }), b = w2s({ x, y: y1 }); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
    for (let y = y0; y <= y1; y += step) { const a = w2s({ x: x0, y }), b = w2s({ x: x1, y }); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
    ctx.stroke();
    // 主轴（世界坐标 x=0 / y=0）加亮
    ctx.strokeStyle = T().gridAxis;
    ctx.beginPath();
    ctx.moveTo(0, 0); const ax1 = w2s({ x: x1, y: 0 }), ax0 = w2s({ x: x0, y: 0 }); ctx.moveTo(ax0.x, ax0.y); ctx.lineTo(ax1.x, ax1.y);
    const ay0 = w2s({ x: 0, y: y0 }), ay1 = w2s({ x: 0, y: y1 }); ctx.moveTo(ay0.x, ay0.y); ctx.lineTo(ay1.x, ay1.y);
    ctx.stroke();
  }

  function line(a, b, color, width) {
    const A = w2s(a), B = w2s(b);
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath();
    ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
  }
  function dot(p, r, fill) { const P = w2s(p); ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(P.x, P.y, r, 0, 2 * Math.PI); ctx.fill(); }
  function polyPts(pts) { return pts.map(w2s); }
  function strokePoly(pts, color, width, close) {
    const P = polyPts(pts);
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.beginPath();
    ctx.moveTo(P[0].x, P[0].y);
    for (let i = 1; i < P.length; i++) ctx.lineTo(P[i].x, P[i].y);
    if (close) ctx.closePath();
    ctx.stroke();
  }
  function fillPoly(pts, fill) {
    const P = polyPts(pts);
    ctx.fillStyle = fill; ctx.beginPath();
    ctx.moveTo(P[0].x, P[0].y);
    for (let i = 1; i < P.length; i++) ctx.lineTo(P[i].x, P[i].y);
    ctx.closePath(); ctx.fill();
  }

  // 按「直线 + 圆弧」段绘制闭合/开放路径（玻璃块、球面透镜共用）
  // verts[i].arc 为真表示 i 是弧中点，边从 i-1 到 i+1 走圆弧
  function drawPath(verts, color, width, close) {
    const segs = O.buildPathSegments(verts);
    if (!segs.length) return;
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.beginPath();
    for (const s of segs) {
      if (s.kind === 'arc') {
        const c = w2s(s.center);
        const r = s.R * state.cam.scale;
        ctx.arc(c.x, c.y, r, s.a1, s.a2, !s.ccw);
      } else {
        const A = w2s(s.a), B = w2s(s.b);
        ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y);
      }
    }
    if (close) ctx.closePath();
    ctx.stroke();
  }

  // 文本样式 → canvas font 串
  function fontCss(obj, px) {
    const st = String(obj.fontStyle || 'Normal');
    const pre = [];
    if (/Bold/i.test(st)) pre.push('bold');
    if (/Italic/i.test(st)) pre.push('italic');
    else if (/Oblique/i.test(st)) pre.push('oblique');
    const fam = obj.font || 'sans-serif';
    ctx.__fam = fam;
    ctx.__weight = pre.length ? pre.join(' ') + ' ' : '';
    return (pre.length ? pre.join(' ') + ' ' : '') + px + 'px ' + fam;
  }

  // 小型大写：小写字母 → 略小的全大写，原大写保持原尺寸
  function drawSmallCaps(text, fs) {
    const small = fs * 0.78;
    const align = ctx.textAlign;
    // 先量总宽以便按对齐方式定位起点
    let total = 0;
    for (const ch of text) {
      const lower = ch.toLowerCase() === ch && ch.toUpperCase() !== ch;
      ctx.font = (lower ? small : fs) + 'px ' + (ctx.__fam || 'sans-serif');
      total += ctx.measureText(ch.toUpperCase()).width;
    }
    let x = 0;
    if (align === 'center') x = -total / 2;
    else if (align === 'right') x = -total;
    for (const ch of text) {
      const lower = ch.toLowerCase() === ch && ch.toUpperCase() !== ch;
      const size = lower ? small : fs;
      ctx.font = (ctx.__weight || '') + size + 'px ' + (ctx.__fam || 'sans-serif');
      const up = ch.toUpperCase();
      const w = ctx.measureText(up).width;
      // 小写字母基线略上移，视觉上与大写对齐
      ctx.fillText(up, x, lower ? (fs - small) * 0.36 : 0);
      x += w;
    }
  }

  // 标尺：p1 是零点，沿 p1→p2 每 scaleInterval 一格；5 格中刻度、10 格长刻度并标数。
  // 原版把刻度固定画在「朝上」的那一侧，并让数字随方向转正 —— 直接照搬它的四象限分支。
  function drawRuler(obj, hl) {
    const A = obj.p1, B = obj.p2;
    const s = state.cam.scale;
    const len = O.vec.dist(A, B);
    if (len < 1e-6) { sq(A, 3, hl || T().dim); return; }
    const par = { x: (B.x - A.x) / len, y: (B.y - A.y) / len };
    const per = { x: par.y, y: -par.x };            // 原版法向：与平面的 perp 反号
    const ang = Math.atan2(B.y - A.y, B.x - A.x);
    const step = Math.max(0.5, obj.scaleInterval ?? 10);

    let dir, lenLong, textAng, align, baseline;
    if (ang > -Math.PI * 0.25 && ang <= Math.PI * 0.25) {          // ↘~↗
      dir = -1; lenLong = 20; textAng = ang; align = 'center'; baseline = 'top';
    } else if (ang > -Math.PI * 0.75 && ang <= -Math.PI * 0.25) {   // ↗~↖
      dir = 1; lenLong = 15; textAng = ang + Math.PI * 0.5; align = 'right'; baseline = 'middle';
    } else if (ang > Math.PI * 0.75 || ang <= -Math.PI * 0.75) {    // ↖~↙
      dir = 1; lenLong = 20; textAng = ang - Math.PI; align = 'center'; baseline = 'top';
    } else {                                                        // ↙~↘
      dir = -1; lenLong = 15; textAng = ang - Math.PI * 0.5; align = 'right'; baseline = 'middle';
    }

    const col = hl || T().dim;
    additive(isDarkBg());
    ctx.strokeStyle = col; ctx.fillStyle = col;
    ctx.lineWidth = W_RULER;
    ctx.font = (14 * s) + 'px Arial, sans-serif';
    const A0 = w2s(A), B0 = w2s(B);
    ctx.beginPath();
    ctx.moveTo(A0.x, A0.y); ctx.lineTo(B0.x, B0.y);
    const n = Math.floor(len / step + 1e-9);
    for (let k = 0; k <= n; k++) {
      const d = k * step;
      const base = w2s(O.vec.add(A, O.vec.mul(par, d)));
      // 刻度一律「从主线出发」，长度按 长/中/短 三档
      const L = (k % 10 === 0) ? lenLong : (k % 5 === 0) ? 15 : 10;
      const tip = { x: base.x + dir * L * per.x * s, y: base.y + dir * L * per.y * s };
      ctx.moveTo(base.x, base.y);
      ctx.lineTo(tip.x, tip.y);
      if (k % 10 === 0 && obj.showNumbers !== false) {
        ctx.save();
        ctx.translate(tip.x, tip.y);
        ctx.rotate(textAng);
        ctx.textAlign = align; ctx.textBaseline = baseline;
        ctx.fillText(String(k * step), 0, 0);
        ctx.restore();
      }
    }
    ctx.stroke();
    additive(false);
  }

  // 量角器：整圆刻度，零点由 p1→p2 决定，半径 = |p2−p1|。
  // 原版没有内圈、没有零点指示线；刻度随半径自动降级（1°→2°→5°→10°）。
  function drawProtractor(obj, hl) {
    const C = obj.p1, Z = obj.p2;
    const s = state.cam.scale;
    const R = O.vec.dist(C, Z);
    if (R < 1e-6) return;
    let step = Math.max(1, Math.min(30, obj.step ?? 1));
    let len = 10, lenMid = 15, lenLong = 20, font = 14;
    const widthLimit = 5 / Math.max(1e-6, 1);      // 原版 scale_width_limit（lengthScale = 1）
    if (R * step * Math.PI / 180 < widthLimit) step = Math.max(step, 2);
    if (R * step * Math.PI / 180 < widthLimit) { step = Math.max(step, 5); len = 5; lenMid = 8; lenLong = 10; font = 10; }
    if (R * step * Math.PI / 180 < widthLimit) step = Math.max(step, 10);

    const col = hl || T().dim;
    const C0 = w2s(C);
    additive(isDarkBg());
    ctx.strokeStyle = col; ctx.fillStyle = col;
    ctx.lineWidth = W_RULER;
    ctx.font = 'bold ' + (font * s) + 'px Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const a0 = Math.atan2(Z.y - C.y, Z.x - C.x);
    ctx.beginPath();
    ctx.arc(C0.x, C0.y, R * s, 0, Math.PI * 2);
    const mid = step * 5, lng = step * 10;
    for (let d = 0; d < 360; d += step) {
      const ang = a0 + d * Math.PI / 180;
      // 角度沿 p1→p2 方向起算，符号与原版一致（屏幕坐标顺时针为正）
      const ex = C0.x + R * s * Math.cos(ang), ey = C0.y + R * s * Math.sin(ang);
      ctx.moveTo(ex, ey);
      const L = (d % lng === 0) ? lenLong : (d % mid === 0) ? lenMid : len;
      const tx = C0.x + (R * s - L * s) * Math.cos(ang);
      const ty = C0.y + (R * s - L * s) * Math.sin(ang);
      ctx.lineTo(tx, ty);
      if (d % lng === 0 && obj.showNumbers !== false) {
        ctx.save();
        ctx.translate(tx, ty);
        ctx.rotate(ang + Math.PI * 0.5);
        ctx.fillText(String(d > 180 ? 360 - d : d), 0, 0);
        ctx.restore();
      }
    }
    ctx.stroke();
    additive(false);
    sq(C, 3, T().dim);                        // 圆心点（原版 centerPoint）
    if (hl) sq(Z, 5, T().select);              // 悬停/选中时标出半径端点
  }
  // 方程/参数曲线写错时的画布提示（函数本身没有位置可依，挂在第一个点上）
  function markCurveError(obj) {
    const base = obj.p1 || obj.origin || (obj.pieces && obj.pieces[0] && obj.pieces[0].at) || { x: 0, y: 0 };
    const P = w2s(base);
    ctx.save();
    ctx.fillStyle = T().warn;
    ctx.beginPath();
    ctx.moveTo(P.x, P.y - 16); ctx.lineTo(P.x + 7, P.y - 4); ctx.lineTo(P.x - 7, P.y - 4);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = T().canvasBg;
    ctx.font = 'bold 9px sans-serif';
    ctx.fillText('!', P.x - 2, P.y - 7);
    ctx.fillStyle = T().warn;
    ctx.font = '11px sans-serif';
    ctx.fillText('曲线方程有误', P.x + 12, P.y - 6);
    ctx.restore();
  }

  function cssWavelength(wl) {
    const c = O.wavelengthToColor(wl, 1, true);
    return `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;
  }

  /* ===================== 绘制常量与通用件（按原版对齐） =====================
     原版画布本身带 scale 变换、lengthScale 恒为 1，所以主题里的 width/size
     都是**屏幕像素**。我们直接在屏幕坐标里画，下面这些宽度就是裸数字：
     乘 scale 会让镜面放大时糊成厚带、缩小时细成虚线，观感就与原版不同了。
     点标记也一律是 size×size 的实心方块（原版 drawPoint 用 fillRect，不是圆）。 */
  const W_MIRROR = 1, W_SPLITTER = 1, W_BLOCKER = 3, W_GRATING = 2,
    W_CUSTOM = 2, W_DECO = 1, W_DETECTOR = 1, W_RULER = 1;
  const SZ_SOURCE = 5, SZ_DIR = 3, SZ_CENTER = 3;
  const ARROW_SZ = 5;                    // idealCurveArrow.size / 2
  const IDEAL_W = 4;                     // 理想透镜线宽 = idealCurveArrow.size/5*2

  function sq(p, size, fill) {
    const P = w2s(p);
    ctx.fillStyle = fill;
    ctx.fillRect(P.x - size / 2, P.y - size / 2, size, size);
  }
  // 深色底用加法混合（原版：背景为纯黑时一律 lighter），浅底用普通混合
  function isDarkBg() { return (state.settings.theme || 'dark') !== 'light'; }
  function additive(on) { ctx.globalCompositeOperation = on ? 'lighter' : 'source-over'; }

  // 从屏幕点 A 到 B 的直线（宽度单位：像素）
  function seg(A, B, width) {
    ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
  }

  /* 半平面玻璃：沿 p1→p2 的**左侧**（+perp 方向，也就是引擎认定的"材料侧"）
     铺满半个平面。原版用一个超大的平行四边形一次 fill 出来，边界不描边，
     靠填充的边沿显示分界 —— 之前画成"两个三角形"是因为四边形顶点顺序错了。 */
  function halfPlaneQuad(obj) {
    const t = O.vec.norm(O.vec.sub(obj.p2, obj.p1));
    const nL = O.vec.perp(t);
    const c = O.vec.mid(obj.p1, obj.p2);
    // 足够大：把当前视口整个包进去（缩放越小需要越大）
    const D = (Math.abs(c.x) + Math.abs(c.y) + (W + H) / Math.max(1e-6, state.cam.scale)) * 1.5 + 1000;
    const A = O.vec.sub(c, O.vec.mul(t, D));
    const B = O.vec.add(c, O.vec.mul(t, D));
    return [A, B, O.vec.add(B, O.vec.mul(nL, D)), O.vec.add(A, O.vec.mul(nL, D))];
  }

  /* 理想元件（理想透镜 / 理想镜）：
       主体线 + 中点垂直短刻 + 两端实心三角箭头。
     原版把焦距写进线宽与不透明度：焦距越短越粗越实；正焦距箭头朝外、负焦距朝内。
     透镜线宽 = idealCurveArrow.size/5*2 = 4px，镜线宽 = mirror.width = 1px。 */
  function drawIdeal(obj, kind, hl) {
    const A = w2s(obj.p1), B = w2s(obj.p2);
    const len = Math.hypot(B.x - A.x, B.y - A.y);
    if (len < 1e-6) { sq(obj.p1, SZ_SOURCE, T().dim); return; }
    const parx = (B.x - A.x) / len, pary = (B.y - A.y) / len;
    const perx = pary, pery = -parx;               // 原版法向
    const f = obj.focalLength || 0;

    if (kind === 'lens') {
      ctx.strokeStyle = hl || T().idealBody;
      ctx.globalAlpha = 1 / (Math.abs(f) / 100 + 1);
      seg(A, B, IDEAL_W);
      ctx.globalAlpha = 1;
    } else {
      ctx.strokeStyle = hl || T().mirror;
      seg(A, B, W_MIRROR);
    }

    // 中点垂直短刻（idealCurveCenter：白色，线宽 1）
    const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
    const cs = kind === 'lens' ? ARROW_SZ / 5 : 1;
    ctx.strokeStyle = hl || T().handleInk;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(mx - perx * cs, my - pery * cs);
    ctx.lineTo(mx + perx * cs, my + pery * cs);
    ctx.stroke();

    // 两端实心三角箭头：p1 用 −par，p2 用 +par；f>0 朝外、f<0 朝内
    const sgn = f > 0 ? 1 : (f < 0 ? -1 : 0);
    if (sgn) {
      ctx.fillStyle = hl || T().ideal;
      for (const e of [0, 1]) {
        const px = e ? B.x : A.x, py = e ? B.y : A.y;
        const d = (e ? 1 : -1) * sgn;              // 尖端方向
        const tipX = px + d * parx * ARROW_SZ, tipY = py + d * pary * ARROW_SZ;
        const baseX = px - d * parx * ARROW_SZ, baseY = py - d * pary * ARROW_SZ;
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(baseX + perx * ARROW_SZ, baseY + pery * ARROW_SZ);
        ctx.lineTo(baseX - perx * ARROW_SZ, baseY - pery * ARROW_SZ);
        ctx.closePath(); ctx.fill();
      }
    }

    // 选中/悬停：标出两侧焦点（原版 hover 时的洋红方点）
    if (hl && f) {
      const s = state.cam.scale;
      ctx.fillStyle = T().select;
      for (const d of [1, -1]) {
        const fx = mx + perx * f * s * d, fy = my + pery * f * s * d;
        ctx.fillRect(fx - 1.5, fy - 1.5, 3, 3);
      }
    }
  }

  // 光栅类：主刻线用虚线（占空比 = 缝宽比），弧面光栅叠在同一条弧上
  function gratingDash(slitRatio, custom) {
    const sr = Math.max(0.02, Math.min(0.98, slitRatio ?? 0.5));
    return custom ? [2, 2] : [2 * 2 * (1 - sr), 2 * 2 * sr];
  }

  /* 标注字号：随缩放变大但封顶，免得放大到 3 倍时一行字糊住整个板 */
  function clampFont() {
    return Math.max(11, Math.min(20, 13 * (state.cam.scale || 1)));
  }

  // 板端靠边时把标注移到手柄下方，保留完整的方位角和半角。
  function drawLouverLabel(txt, color, B, ux, uy, halfPx) {
    ctx.save();
    ctx.fillStyle = color;
    const size = clampFont(), gap = halfPx + 14;
    ctx.font = size + 'px Arial, sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const width = ctx.measureText(txt).width;
    let x = B.x + ux * gap, y = B.y + uy * gap;
    if (B.x >= 0 && B.x <= W && B.y >= 0 && B.y <= H &&
        (x < 6 || x + width > W - 6 || y < size || y > H - size)) {
      x = Math.max(6, Math.min(x, W - 6 - width));
      y = B.y + gap + size <= H ? B.y + gap : B.y - gap;
    }
    ctx.fillText(txt, x, y);
    ctx.restore();
  }

  /* 百叶在纵深为零处的截面。反光条只抽样显示，两层分别位于板线的两侧。 */
  function drawLouver(obj, hl) {
    const A = w2s(obj.p1), B = w2s(obj.p2);
    const s = state.cam.scale;
    const L = Math.hypot(B.x - A.x, B.y - A.y);
    if (L < 1e-6) { sq(obj.p1, SZ_SOURCE, hl || T().dim); return; }
    const ux = (B.x - A.x) / L, uy = (B.y - A.y) / L;
    const nx = -uy, ny = ux;
    const th = Math.abs(obj.thickness ?? 3);
    const sp = Math.max(1e-9, Math.abs(obj.spacing ?? 0.3));

    const halfPx = Math.max(5, th * s);     // 每层各占一半，微尺度时只放大厚度
    const pA1 = { x: A.x + nx * halfPx, y: A.y + ny * halfPx };
    const pB1 = { x: B.x + nx * halfPx, y: B.y + ny * halfPx };
    const pA2 = { x: A.x - nx * halfPx, y: A.y - ny * halfPx };
    const pB2 = { x: B.x - nx * halfPx, y: B.y - ny * halfPx };

    // 板体：只填充不描边（与其它玻璃一致）
    ctx.beginPath();
    ctx.moveTo(pA1.x, pA1.y); ctx.lineTo(pB1.x, pB1.y);
    ctx.lineTo(pB2.x, pB2.y); ctx.lineTo(pA2.x, pA2.y);
    ctx.closePath();
    ctx.fillStyle = glassFillOf(obj);
    ctx.fill();

    // 两层的边界（板面）
    ctx.strokeStyle = hl || T().glass;
    ctx.lineWidth = W_MIRROR;
    ctx.beginPath();
    ctx.moveTo(pA1.x, pA1.y); ctx.lineTo(pB1.x, pB1.y);
    ctx.moveTo(pA2.x, pA2.y); ctx.lineTo(pB2.x, pB2.y);
    ctx.stroke();

    // 侧视取纵深为零的剖面。上、下两层分别从中央接触面延伸到各自的外表面。
    const psi = (obj.azimuth ?? 45) * Math.PI / 180;
    const comb = (proj, base, shift, side, color, dash) => {
      if (Math.abs(proj)<1e-9) return false;
      const pitch=sp*s/Math.abs(proj);
      const samples=O.wallSamples(0,L,base+(shift||0)*sp*s/proj,pitch,48);
      if (!samples.length) return true;
      ctx.save();
      ctx.strokeStyle = hl || color;
      ctx.lineWidth = W_MIRROR;
      if (dash) ctx.setLineDash(dash);
      ctx.beginPath();
      for (const d of samples) {
        const cx = A.x+ux*d, cy = A.y+uy*d;
        ctx.moveTo(cx,cy);
        ctx.lineTo(cx+nx*halfPx*side,cy+ny*halfPx*side);
      }
      ctx.stroke();
      ctx.restore();
      return true;
    };
    const n1=comb(Math.cos(psi),0,obj.shift1,1,T().mirror,null);
    const n2=comb(-Math.sin(psi),L/2,obj.shift2,-1,T().teal,[5,4]);
    if (!n1 || !n2) {
      // 有一族排进了纵深：侧视里它把板切成无数层，只留一条中线示意
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = hl || T().teal;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y);
      ctx.stroke();
      ctx.restore();
    }

    // 悬停 / 选中：标出真实透光半角与方位角
    if (hl) {
      const half = O.louverHalfAngle(obj, state.settings.polRealistic) * 180 / Math.PI;
      const az = Math.round((obj.azimuth ?? 45) * 10) / 10;
      const txt = '±' + half.toFixed(0) + '°' + (Math.abs(az) > 0.05 ? ' / 方位 ' + az + '°' : '');
      drawLouverLabel(txt, hl, B, ux, uy, halfPx);
    }
  }
  /* 单层百叶（正交百叶的其中一层，可调叶片姿态）
     ------------------------------------------------------------
     两种姿态差别很大，画法必须让这一差别一眼看得出来：

     · blade（叶片倾角）= 叶片展向从板法线偏开 β，**在剖面内**。
       侧视里直接看得见：叶片从「垂直板面」倒成斜的，透光窗整体偏到一侧。
       画法上取 shift = halfPx·tanβ·cosψ —— 用可视半宽反算偏移，
       保证「画出来的倾角」就等于 β，不受厚度被放大的影响。

     · azimuth（叶片方位）= 叶片绕板面法线转到 ψ，**在板面内**。
       它把叶片一排排从「沿板长」倒向「沿纵深」，侧视里没有任何变化，
       但可见间距变成 p/|cosψ|：ψ→90° 时疏到看不见，正是"沿纵深排、2D 不挡光"。
       所以 ψ 接近 90° 时不画梳齿，改在选中时标一句提示，免得用户以为画错了。 */
  /* 偏振片 / 波片：都是薄平面，画法上必须一眼就能和平面镜、玻璃分开。
       偏振片 = 实线 + 45° 短斜杠（栅格纹）；
       波片   = 加倍的双实线（两片晶片贴合）。
     透光轴 / 快轴是绕板面法线转的，2D 侧视里只剩板长分量 |cos(角)|，
     所以不画箭头（那会被误读成"轴就指这个方向"），选中时用文字标真实角度。 */
  function plateGeom(obj) {
    const P = w2s(obj.p1), Q = w2s(obj.p2);
    const L = Math.hypot(Q.x - P.x, Q.y - P.y);
    if (!(L > 1e-6)) return null;
    return { P, Q, L, ux: (Q.x - P.x) / L, uy: (Q.y - P.y) / L };
  }

  function plateLabel(obj, hl, txt) {
    if (!hl || !txt) return;
    const g = plateGeom(obj);
    if (!g) return;
    ctx.save();
    ctx.fillStyle = hl;
    ctx.font = clampFont() + 'px Arial, sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    const nx = -g.uy, ny = g.ux;
    let lx = g.Q.x + nx * 8 + 4;
    const ly = g.Q.y + ny * 8;
    // 长板靠右时标签（含「快轴 45°（朝外）」这类提示）会被画布右边裁掉：量一下宽度往回收
    const tw = ctx.measureText ? ctx.measureText(txt).width : 0;
    if (tw > 0 && lx + tw > W - 6) lx = Math.max(6, W - 6 - tw);
    ctx.fillText(txt, lx, ly);
    ctx.restore();
  }

  /* 旋向圆弧箭头：dirSign=+1 右旋（顺时针）、−1 左旋（逆时针）。
     光源圆偏振标记、圆偏振片本体、光线上的旋向箭头共用同一套画法。 */
  function drawHandArrow(cx, cy, r, dirSign, color, headLen, alpha) {
    const hl = headLen || 5;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = alpha !== undefined ? alpha : 0.95;
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI * 0.75, Math.PI * 0.75, dirSign < 0);
    ctx.stroke();
    const ang = dirSign < 0 ? -Math.PI * 0.75 : Math.PI * 0.75;
    const tip = { x: cx + r * Math.cos(ang), y: cy + r * Math.sin(ang) };
    const tang = { x: -Math.sin(ang) * dirSign, y: Math.cos(ang) * dirSign };
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(tip.x - tang.x * hl - tang.y * hl * 0.6, tip.y - tang.y * hl + tang.x * hl * 0.6);
    ctx.lineTo(tip.x - tang.x * hl + tang.y * hl * 0.6, tip.y - tang.y * hl - tang.x * hl * 0.6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /* 板面内轴（0°=沿板长，90°=沿纵深）在 2D 里只看得到板长方向：
     0°/180° 躺在纸面里、90° 垂直于纸面；中间角度有一半在纵深上，2D 看不出朝外还是朝里，
     而朝外 / 朝里会决定圆偏振的旋向，所以标签必须写明。 */
  function axisTiltHint(deg) {
    const a = deg * Math.PI / 180;
    const s = Math.sin(a), c = Math.cos(a);
    if (Math.abs(c) < 0.2) return '（⊥纸面）';
    if (Math.abs(s) < 0.2) return '';
    return Math.sin(2 * a) > 0 ? '（朝外）' : '（朝里）';
  }

  function drawPolarizer(obj, hl) {
    line(obj.p1, obj.p2, hl || T().teal, 2);
    const g = plateGeom(obj);
    if (!g) return;
    // 栅格数量与斜杠长度都跟板长联动：固定 4px 的斜杠在 400px 长的板上会糊成一条粗线
    const n = Math.max(4, Math.min(36, Math.round(g.L / 11)));
    const hh = Math.max(5, Math.min(11, (g.L / n) * 0.42));
    ctx.save();
    ctx.strokeStyle = hl || T().teal;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    // 45° 斜杠纹理（器件标识，与透光轴无关）
    const dx = (g.ux + g.uy) * hh * 0.7, dy = (g.uy - g.ux) * hh * 0.7;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const px = g.P.x + (g.Q.x - g.P.x) * t, py = g.P.y + (g.Q.y - g.P.y) * t;
      ctx.moveTo(px - dx, py - dy);
      ctx.lineTo(px + dx, py + dy);
    }
    ctx.stroke();
    ctx.restore();
    const deg = Math.round(obj.axis || 0);
    plateLabel(obj, hl, '轴 ' + deg + '°' + axisTiltHint(deg));
  }

  function drawWaveplate(obj, hl) {
    line(obj.p1, obj.p2, hl || T().purple, 2);
    const g = plateGeom(obj);
    if (!g) return;
    ctx.save();
    ctx.strokeStyle = hl || T().purple;
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 1.5;
    // 双线间距要看得见：固定 3px 在缩放后基本贴在主线上
    const off = Math.max(4, Math.min(9, g.L * 0.022));
    const nx = -g.uy * off, ny = g.ux * off;
    ctx.beginPath();
    ctx.moveTo(g.P.x + nx, g.P.y + ny); ctx.lineTo(g.Q.x + nx, g.Q.y + ny);
    ctx.moveTo(g.P.x - nx, g.P.y - ny); ctx.lineTo(g.Q.x - nx, g.Q.y - ny);
    ctx.stroke();
    ctx.restore();
    const r = Math.round(obj.retard || 0);
    const kind = r === 180 ? 'λ/2' : r === 90 ? 'λ/4' : 'δ=' + r + '°';
    plateLabel(obj, hl, kind + '  快轴 ' + Math.round(obj.fastAxis || 0) + '°' + axisTiltHint(obj.fastAxis || 0));
  }

  function drawCircularPolarizer(obj, hl) {
    const left = obj.hand === 'left';
    const col = left ? `rgb(${O.POL_LEFT.join(',')})` : `rgb(${O.POL_RIGHT.join(',')})`;
    line(obj.p1, obj.p2, hl || col, 2);
    const g = plateGeom(obj);
    if (!g) return;
    const mx = (g.P.x + g.Q.x) / 2, my = (g.P.y + g.Q.y) / 2;
    const nx = -g.uy, ny = g.ux;
    drawHandArrow(mx + nx * 12, my + ny * 12, 8, left ? -1 : 1, hl || col, 5.2, 0.95);
    plateLabel(obj, hl, (left ? '左旋' : '右旋') + '圆检偏');
  }

  function drawCLCPolarizer(obj, hl) {
    const left = obj.hand === 'left';
    const col = left ? `rgb(${O.POL_LEFT.join(',')})` : `rgb(${O.POL_RIGHT.join(',')})`;
    line(obj.p1, obj.p2, hl || col, 2);
    const g = plateGeom(obj);
    if (!g) return;
    const mx = (g.P.x + g.Q.x) / 2, my = (g.P.y + g.Q.y) / 2;
    const nx = -g.uy, ny = g.ux;
    // 薄膜双线 + 周期短斜纹，示意沿厚度方向扭转的螺旋结构
    ctx.save();
    ctx.strokeStyle = hl || col;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 1.2;
    const off = Math.max(3, Math.min(7, g.L * 0.018));
    ctx.beginPath();
    ctx.moveTo(g.P.x + nx * off, g.P.y + ny * off); ctx.lineTo(g.Q.x + nx * off, g.Q.y + ny * off);
    ctx.moveTo(g.P.x - nx * off, g.P.y - ny * off); ctx.lineTo(g.Q.x - nx * off, g.Q.y - ny * off);
    const step = Math.max(14, 26 / (state.cam.scale || 1));
    for (let s = step * 0.5; s < g.L - step * 0.25; s += step) {
      const px = g.P.x + g.ux * s, py = g.P.y + g.uy * s;
      ctx.moveTo(px - nx * off - g.ux * 3, py - ny * off - g.uy * 3);
      ctx.lineTo(px + nx * off + g.ux * 3, py + ny * off + g.uy * 3);
    }
    ctx.stroke();
    ctx.restore();
    drawHandArrow(mx + nx * (off + 10), my + ny * (off + 10), 8, left ? -1 : 1, hl || col, 5.2, 0.95);
    const b = O.clcBand(obj);
    plateLabel(obj, hl, `CLC ${left ? '左旋' : '右旋'} λc=${Math.round(b.lambdaC)} Δλ=${Math.round(b.band)} R=${(b.R * 100).toFixed(1)}%`);
  }

  function drawLouver1(obj, hl) {
    const A = w2s(obj.p1), B = w2s(obj.p2);
    const s = state.cam.scale;
    const L = Math.hypot(B.x - A.x, B.y - A.y);
    if (L < 1e-6) { sq(obj.p1, SZ_SOURCE, hl || T().dim); return; }
    const ux = (B.x - A.x) / L, uy = (B.y - A.y) / L;
    const nx = -uy, ny = ux;
    const th = Math.abs(obj.thickness ?? 3);
    const sp = Math.max(1e-9, Math.abs(obj.spacing ?? 0.3));
    const beta = (obj.blade ?? 0) * Math.PI / 180;
    const psi = (obj.azimuth ?? 0) * Math.PI / 180;
    const cosP = Math.cos(psi);
    const vis = Math.abs(cosP);                 // 板面内方向在侧视里的投影系数

    const halfPx = Math.max(2.5, th * s / 2);
    const pA1 = { x: A.x + nx * halfPx, y: A.y + ny * halfPx };
    const pB1 = { x: B.x + nx * halfPx, y: B.y + ny * halfPx };
    const pA2 = { x: A.x - nx * halfPx, y: A.y - ny * halfPx };
    const pB2 = { x: B.x - nx * halfPx, y: B.y - ny * halfPx };

    // 板体：只填充不描边（与其它玻璃一致）
    ctx.beginPath();
    ctx.moveTo(pA1.x, pA1.y); ctx.lineTo(pB1.x, pB1.y);
    ctx.lineTo(pB2.x, pB2.y); ctx.lineTo(pA2.x, pA2.y);
    ctx.closePath();
    ctx.fillStyle = glassFillOf(obj);
    ctx.fill();

    // 两个板面
    ctx.strokeStyle = hl || T().glass;
    ctx.lineWidth = W_MIRROR;
    ctx.beginPath();
    ctx.moveTo(pA1.x, pA1.y); ctx.lineTo(pB1.x, pB1.y);
    ctx.moveTo(pA2.x, pA2.y); ctx.lineTo(pB2.x, pB2.y);
    ctx.stroke();

    // 板面上的排条周期为法向间距除以 cosβ。截面再投影到 p1→p2。
    if (vis>1e-8) {
      const pitch=sp*s/(vis*Math.abs(Math.cos(beta)));
      const anchor=(obj.shift1||0)*pitch*Math.sign(cosP);
      // 入射端位置按真实格距，倾斜段只在可视板厚内绘制。
      const slant=2*halfPx*Math.tan(beta)/cosP;
      const slots=O.wallSamples(Math.min(0,-slant),Math.max(L,L-slant),anchor,pitch,48);
      ctx.strokeStyle=hl || T().mirror;
      ctx.lineWidth=W_MIRROR;
      ctx.beginPath();
      for (const x of slots) {
        const x1=Math.min(L,Math.max(0,x)), x2=Math.min(L,Math.max(0,x+slant));
        const y1=slant ? halfPx*(1-2*(x1-x)/slant) : halfPx;
        const y2=slant ? halfPx*(1-2*(x2-x)/slant) : -halfPx;
        ctx.moveTo(A.x+ux*x1+nx*y1,A.y+uy*x1+ny*y1);
        ctx.lineTo(A.x+ux*x2+nx*y2,A.y+uy*x2+ny*y2);
      }
      ctx.stroke();
    }

    // 悬停 / 选中：标出姿态。数字每次重绘实时算，不写死
    if (hl) {
      const bDeg = Math.round((obj.blade ?? 0) * 10) / 10;
      const aDeg = Math.round((obj.azimuth ?? 0) * 10) / 10;
      let txt = '叶片 ' + bDeg + '°';
      if (Math.abs(aDeg) > 0.05) txt += ' / 方位 ' + aDeg + '°';
      if (vis <= 0.04 && Math.abs(bDeg)<0.05) txt += '（直壁沿纵深排列）';
      drawLouverLabel(txt, hl, B, ux, uy, halfPx);
    }
  }
  /* 元件绘制。每个分支都对齐原版 draw() 的形态：
     线条（无描边的只填充玻璃）、点标记用方块、装饰性辅助线（刻度/圆心/轴线）
     一概不加 —— 那些是之前自己加的，和原版长得不一样。 */
  function drawPanel2(o, hl) {
    const f = O.panelFrame(o), scale = state.cam.scale || 1;
    const at = u => O.panelPoint(f, u, 0);
    const h = f.height / 2;
    const c = hl || (o.type === 'lcdSource' ? T().source : o.type === 'controlFilm' ? '#17b9a2' : '#be87ef');
    const vec = O.vec;
    ctx.save();
    if (o.enabled === false) { ctx.setLineDash([5, 5]); ctx.globalAlpha = 0.45; }
    if (o.type === 'windowFilm') {
      const poly = O.windowOutline(o), cuts = [];
      for (let i = 0; i < poly.length; i++) {
        const [u, v] = poly[i], [x, y] = poly[(i + 1) % poly.length];
        if (v === 0) cuts.push(u);
        if (v * y < 0) cuts.push(u + (x - u) * v / (v - y));
      }
      if (cuts.length < 2) line(o.p1, o.p2, c, 5);
      else {
        const l = at(Math.min(...cuts)), r = at(Math.max(...cuts));
        line(o.p1, l, c, 5); line(r, o.p2, c, 5);
        ctx.setLineDash([3, 5]); line(l, r, c, 1); ctx.setLineDash([]);
        dot(l, 3, c); dot(r, 3, c);
      }
    } else {
      const lcd = o.type === 'lcdSource';
      line(o.p1, o.p2, c, lcd ? 4 : 2);
      if (!lcd) {
        const count = Math.min(96, Math.ceil(h * scale / 6));
        for (let i = 0; i < count; i++) {
          const p = at(h * ((2 * i + 1) / count - 1));
          const tick = vec.add(vec.mul(f.n, 4 / scale), vec.mul(f.u, 2 / scale));
          line(vec.sub(p, tick), vec.add(p, tick), c, 1);
        }
      }
      // LCD 正面与控光峰值在 2D 里的投影
      const angle = (lcd ? 0 : o.bias) * Math.PI / 180;
      const normal = lcd && o.flip ? vec.mul(f.n, -1) : f.n;
      const d = vec.add(vec.mul(normal, Math.cos(angle)), vec.mul(f.u, Math.sin(angle) * Math.cos((o.axis || 0) * Math.PI / 180)));
      const tip = vec.add(f.c, vec.mul(d, 20 / scale));
      line(f.c, tip, c, 1.5);
      for (const side of [-1, 1]) line(tip, vec.add(tip, vec.mul(vec.rotate(d, side * 0.52), -6 / scale)), c, 1.6);
    }
    if (hl) {
      const p = w2s(o.p2);
      const text = o.type === 'lcdSource' ? 'LCD ' + fmtNum(o.panelWidth) + ' × ' + fmtNum(f.height)
        : o.type === 'controlFilm' ? '全角 ' + o.viewAngle + '° · 偏角 ' + o.bias + '° · 方向 ' + o.axis + '°'
        : '窗口 ' + fmtNum(o.windowWidth) + ' × ' + fmtNum(o.windowHeight);
      ctx.font = '12px sans-serif'; ctx.fillStyle = c; ctx.fillText(text, p.x + 8, p.y - 10);
    }
    ctx.restore();
  }

  function drawElement(obj, selected, hovered) {
    const s = state.cam.scale;
    const hl = selected ? T().select : hovered ? T().hover : null;
    const hi = (base) => hl || base;
    const simCol = !!state.settings.simulateColors;

    switch (obj.type) {
      /* ---------------- 光源 ---------------- */
      case 'singleRay': {
        // 原版：起点 5px 方点 + 方向点 3px 方点，中间**不画线**
        const c = simCol ? cssWavelength(obj.wavelength) : T().source;
        sq(obj.p1, SZ_SOURCE, hi(c));
        sq(obj.p2, SZ_DIR, hi(T().sourceDir));
        break;
      }
      case 'pointSource': {
        const c = simCol ? cssWavelength(obj.wavelength) : T().source;
        sq({ x: obj.x, y: obj.y }, SZ_SOURCE, hi(c));
        if (simCol) sq({ x: obj.x, y: obj.y }, SZ_CENTER, '#ffffff');
        break;
      }
      case 'angleSource': {
        // 原版：发光点是方点，另有一个方向点（我们把它放在旋转手柄的位置上）
        const c = simCol ? cssWavelength(obj.wavelength) : T().source;
        const a = sourceAimAngle(obj);
        const R = 70 / (s || 1);
        sq({ x: obj.x, y: obj.y }, SZ_SOURCE, hi(c));
        sq({ x: obj.x + R * Math.sin(a), y: obj.y + R * Math.cos(a) }, SZ_DIR, hi(T().sourceDir));
        break;
      }
      case 'lcdSource':
      case 'controlFilm':
      case 'windowFilm':
        drawPanel2(obj, hl);
        break;
      case 'beam': {
        /* 原版：一条"发光条"沿法向偏移 2px 画在一侧（宽 4px），
           口径本身画成 2px 的灰色挡板 —— 合起来才像一支有外壳的光束。 */
        const A = w2s(obj.p1), B = w2s(obj.p2);
        const aL = Math.atan2(A.x - B.x, A.y - B.y) - Math.PI / 2;
        const ox = Math.sin(aL) * 2, oy = Math.cos(aL) * 2;
        ctx.lineCap = 'butt';
        ctx.strokeStyle = hi(simCol ? cssWavelength(obj.wavelength) : T().source);
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(A.x + ox, A.y + oy); ctx.lineTo(B.x + ox, B.y + oy);
        ctx.stroke();
        ctx.strokeStyle = hi(T().dim);
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
        ctx.lineCap = 'butt';
        break;
      }

      /* ---------------- 镜 ---------------- */
      case 'mirror':
        line(obj.p1, obj.p2, hi(T().mirror), W_MIRROR);
        break;
      case 'arcMirror':
        strokePoly(O.arcPoints(obj, 64), hi(T().mirror), W_MIRROR, false);
        break;
      case 'parabolicMirror': {
        strokePoly(parabolaPts(obj), hi(T().mirror), W_MIRROR, false);
        // 原版只在悬停时点出焦点；曲率手柄（空心圆）在选中/悬停时由手柄层绘制
        if (hl) {
          const fr = O.parabolaFrame(obj);
          sq(O.vec.add(fr.V, O.vec.mul(fr.axis, fr.f)), SZ_DIR, hl);
        }
        break;
      }
      case 'idealLens': drawIdeal(obj, 'lens', hl); break;
      case 'idealMirror': drawIdeal(obj, 'mirror', hl); break;
      case 'beamSplitter': {
        line(obj.p1, obj.p2, hi(T().purple), W_SPLITTER);
        if (simCol && obj.wavelength) {
          // 只让某一波长通过时，原版在原线上叠一条同色虚线
          ctx.save();
          ctx.setLineDash([15, 15]);
          line(obj.p1, obj.p2, hi(cssWavelength(obj.wavelength)), W_SPLITTER);
          ctx.restore();
        }
        break;
      }
      case 'customMirror':
        strokePoly(O.fnCurvePoints(obj), hi(T().mirror), W_MIRROR, false);
        if (obj._curveError) markCurveError(obj);
        break;
      case 'paramMirror':
        strokePoly(O.paramCurvePoints(obj), hi(T().mirror), W_MIRROR, false);
        if (obj._curveError) markCurveError(obj);
        break;
      case 'curveMirror':
        strokePoly(O.buildCurvePts(obj), hi(T().mirror), W_MIRROR, false);
        break;
      case 'concaveDiffractionGrating': {
        // 原版：灰色实线弧 + 棕色虚线弧叠在同一段弧上
        const c = w2s(obj.center), r = obj.radius * s;
        ctx.strokeStyle = hi(T().mirror); ctx.lineWidth = W_MIRROR;
        ctx.beginPath(); ctx.arc(c.x, c.y, r, obj.a1, obj.a2, !obj.ccw); ctx.stroke();
        ctx.strokeStyle = hi(T().teal); ctx.lineWidth = W_GRATING;
        ctx.lineCap = 'butt';
        ctx.setLineDash(gratingDash(obj.slitRatio, obj.customBrightness));
        ctx.beginPath(); ctx.arc(c.x, c.y, r, obj.a1, obj.a2, !obj.ccw); ctx.stroke();
        ctx.setLineDash([]);
        break;
      }

      /* ---------------- 玻璃 ---------------- */
      case 'planeInterface': {
        // 半平面：只填充，不描边（边界由填充边沿显示）
        fillPoly(halfPlaneQuad(obj), glassFillOf(obj));
        if (hl) { sq(obj.p1, 3, hl); sq(obj.p2, 3, hl); }
        break;
      }
      case 'circleGlass': {
        const c = w2s(obj.center);
        ctx.fillStyle = glassFillOf(obj);
        ctx.beginPath(); ctx.arc(c.x, c.y, obj.radius * s, 0, 2 * Math.PI); ctx.fill();
        sq(obj.center, SZ_CENTER, hi(T().sourceDir));   // 原版圆心红点
        break;
      }
      case 'glassBlock': {
        fillPoly(O.pathPolyline(obj.verts), glassFillOf(obj));
        break;
      }
      case 'sphericalLens': {
        // 轮廓由引擎生成（真球面 + 边缘），填充与求交同源；原版无描边、无轴线
        const verts = obj.verts || O.sphericalLensVerts(obj) || [];
        if (verts.length > 2) fillPoly(O.pathPolyline(verts), glassFillOf(obj));
        break;
      }
      case 'customGlass': {
        const cp = O.fnCurvePoints(obj);
        if (cp.length > 1) fillPoly(O.fnCurveVerts(obj), glassFillOf(obj));
        if (obj._curveError) markCurveError(obj);
        break;
      }
      case 'paramGlass': {
        const pp = O.paramCurvePoints(obj);
        if (pp.length > 1) fillPoly(O.paramCurveVerts(obj), glassFillOf(obj));
        if (obj._curveError) markCurveError(obj);
        break;
      }
      case 'louver':
        drawLouver(obj, hl);
        break;
      case 'louver1':
        drawLouver1(obj, hl);
        break;

      /* ---------------- 偏振 ---------------- */
      case 'polarizer':
        drawPolarizer(obj, hl);
        break;
      case 'waveplate':
        drawWaveplate(obj, hl);
        break;
      case 'circularPolarizer':
        drawCircularPolarizer(obj, hl);
        break;
      case 'clcPolarizer':
        drawCLCPolarizer(obj, hl);
        break;

      /* ---------------- 阻挡 ---------------- */
      case 'blocker':
        line(obj.p1, obj.p2, hi(T().blocker), W_BLOCKER);
        break;
      case 'circleBlocker': {
        // 原版：只描边、不填充，圆心有红点
        const c = w2s(obj.center);
        ctx.strokeStyle = hi(T().blocker); ctx.lineWidth = W_BLOCKER;
        ctx.beginPath(); ctx.arc(c.x, c.y, obj.radius * s, 0, 2 * Math.PI); ctx.stroke();
        sq(obj.center, SZ_CENTER, hi(T().sourceDir));
        break;
      }
      case 'aperture': {
        const t = O.vec.norm(O.vec.sub(obj.p2, obj.p1));
        const L = O.vec.dist(obj.p1, obj.p2);
        const g = obj.gap * L / 2;
        const mid = O.vec.mid(obj.p1, obj.p2);
        line(obj.p1, O.vec.add(mid, O.vec.mul(t, -g)), hi(T().blocker), W_BLOCKER);
        line(O.vec.add(mid, O.vec.mul(t, g)), obj.p2, hi(T().blocker), W_BLOCKER);
        break;
      }
      case 'grating': {
        // 原版：反射式先画一条镜面实线，再叠虚线刻线（占空比由缝宽比决定）
        if (obj.mirrored) line(obj.p1, obj.p2, hi(T().mirror), W_MIRROR);
        ctx.save();
        ctx.strokeStyle = hi(T().teal);
        ctx.lineWidth = W_GRATING;
        ctx.lineCap = 'butt';
        ctx.setLineDash(gratingDash(obj.slitRatio, obj.customBrightness));
        line(obj.p1, obj.p2, hi(T().teal), W_GRATING);
        ctx.restore();
        break;
      }

      /* ---------------- 其他 ---------------- */
      case 'detector': {
        // 虚线本体 + 读数（原版把 P / F⊥ / F∥ 直接写在 p2 处）
        additive(isDarkBg());
        ctx.save();
        ctx.setLineDash([5, 5]);
        line(obj.p1, obj.p2, hi(T().green), W_DETECTOR);
        if (!obj.twoSided) {
          const A = w2s(obj.p1), B = w2s(obj.p2);
          const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy) || 1;
          const px = -dy / L, py = dx / L;
          ctx.setLineDash([1, 2]);
          ctx.strokeStyle = hi(T().green);
          ctx.lineWidth = W_DETECTOR;
          ctx.beginPath();
          ctx.moveTo(A.x - px * 2, A.y - py * 2);
          ctx.lineTo(B.x - px * 2, B.y - py * 2);
          ctx.stroke();
        }
        ctx.restore();
        additive(false);
        {
          const st = detStats(obj);
          const P = st.ps + st.pp;
          const B = w2s(obj.p2);
          const M = w2s({ x: (obj.p1.x + obj.p2.x) / 2, y: (obj.p1.y + obj.p2.y) / 2 });
          // 小功率（布儒斯特角反射只剩 7%）用定点两位会显示成 0.00，改成两位有效数字
          const fmt = (v) => {
            if (!(Math.abs(v) >= 1e-9)) return '0';
            return Math.abs(v) >= 0.01 ? v.toFixed(2) : v.toPrecision(2);
          };
          // 读数摆在板端外侧：板在画面右半边就往右写，否则往左写，别压在探测器本体上
          const toRight = B.x >= M.x;
          ctx.save();
          ctx.textAlign = toRight ? 'left' : 'right';
          ctx.textBaseline = 'top';
          ctx.font = clampFont() + 'px Arial, sans-serif';
          ctx.fillStyle = hl || T().dim;
          const ox = B.x + (toRight ? 16 : -16);
          const lh = clampFont() + 5;
          ctx.fillText('P=' + fmt(P), ox, B.y + 2);
          ctx.fillText('F⊥=' + fmt(st.ps), ox, B.y + 2 + lh);
          ctx.fillText('F∥=' + fmt(st.pp), ox, B.y + 2 + lh * 2);
          ctx.restore();
        }
        break;
      }
      case 'ruler':
        drawRuler(obj, hl);
        break;
      case 'protractor':
        drawProtractor(obj, hl);
        break;
      case 'textLabel': {
        const P = w2s({ x: obj.x, y: obj.y });
        const fs = (obj.fontSize || 24) * s;
        ctx.save();
        ctx.fillStyle = hi(obj.color || T().text);
        ctx.font = fontCss(obj, fs);
        ctx.textAlign = ({ left: 'left', center: 'center', right: 'right' })[obj.alignment] || 'left';
        ctx.textBaseline = 'bottom';
        ctx.translate(P.x, P.y);
        ctx.rotate(-(obj.angle || 0) * Math.PI / 180);   // 原版：角度逆时针为正
        const lines = String(obj.text ?? '').split('\n');
        for (let i = 0; i < lines.length; i++) {
          if (obj.smallCaps) drawSmallCaps(lines[i], fs);
          else ctx.fillText(lines[i], 0, i * fs * 1.15);
        }
        ctx.restore();
        break;
      }
      case 'lineArrow': {
        // 原版：一条线 + 两道 30° 短线组成的箭头
        const col = hi(obj.color || T().textSoft);
        const A = w2s(obj.p1), B = w2s(obj.p2);
        const head = (from, to) => {
          const ang = Math.atan2(to.y - from.y, to.x - from.x);
          const len = Math.max(W_DECO * 5, 10);
          ctx.beginPath();
          ctx.moveTo(to.x, to.y);
          ctx.lineTo(to.x - len * Math.cos(ang - Math.PI / 6), to.y - len * Math.sin(ang - Math.PI / 6));
          ctx.moveTo(to.x, to.y);
          ctx.lineTo(to.x - len * Math.cos(ang + Math.PI / 6), to.y - len * Math.sin(ang + Math.PI / 6));
          ctx.stroke();
        };
        ctx.strokeStyle = col; ctx.lineWidth = W_DECO;
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
        if (obj.arrow !== false) head(A, B);
        if (obj.backArrow) head(B, A);
        break;
      }
      case 'drawing': {
        const col = hi(obj.color || T().textSoft);
        ctx.strokeStyle = col;
        ctx.lineWidth = obj.width || 3;
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        for (const stk of (obj.strokes || [])) {
          if (!stk || !stk.length) continue;
          if (stk.length === 1) { sq(stk[0], (obj.width || 3), col); continue; }
          const P = polyPts(stk);
          ctx.beginPath(); ctx.moveTo(P[0].x, P[0].y);
          for (let i = 1; i < P.length; i++) ctx.lineTo(P[i].x, P[i].y);
          ctx.stroke();
        }
        ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
        break;
      }
      case 'customSurface': {
        /* 原版：双面 → 一条 2px 实线；单面 → 半宽实线 + 半宽虚线偏移到"被忽略"那一侧 */
        const pts = O.buildCurvePts(obj);
        const col = hi(T().purple);
        if (obj.twoSided !== false) {
          strokePoly(pts, col, W_CUSTOM, false);
        } else {
          strokePoly(pts, col, W_CUSTOM / 2, false);
          ctx.save();
          ctx.setLineDash([2, 2]);
          ctx.strokeStyle = col;
          ctx.lineWidth = W_CUSTOM / 2;
          ctx.beginPath();
          const P = polyPts(pts);
          for (let i = 0; i < P.length; i++) {
            const q = i + 1 < P.length ? P[i + 1] : P[i];
            const p0 = P[i];
            const dx = q.x - p0.x, dy = q.y - p0.y, L = Math.hypot(dx, dy) || 1;
            const ox = -(-dy / L) * (W_CUSTOM / 2), oy = -(dx / L) * (W_CUSTOM / 2);
            if (i === 0) ctx.moveTo(p0.x + ox, p0.y + oy);
            else ctx.lineTo(p0.x + ox, p0.y + oy);
          }
          ctx.stroke();
          ctx.restore();
        }
        break;
      }
    }
    drawSourcePolMark(obj, hl);
  }

  /* 光源方向（单位向量，2D 面内）：决定偏振参考基 e1 的朝向 */
  function sourceDirOf(obj) {
    if (obj.type === 'singleRay') {
      const dx = obj.p2.x - obj.p1.x, dy = obj.p2.y - obj.p1.y;
      const L = Math.hypot(dx, dy) || 1;
      return { x: dx / L, y: dy / L };
    }
    if (obj.type === 'lcdSource') return O.vec.mul(O.panelFrame(obj).n, obj.flip ? -1 : 1);
    if (obj.type === 'beam') {
      const dx = obj.p2.x - obj.p1.x, dy = obj.p2.y - obj.p1.y;
      const L = Math.hypot(dx, dy) || 1;
      return { x: -dy / L, y: dx / L };       // 光束沿口径的法向射出
    }
    const a = sourceAimAngle(obj);
    return { x: Math.sin(a), y: Math.cos(a) };
  }

  function sourceCenterOf(obj) {
    if (obj.type === 'singleRay') return obj.p1;
    if (obj.type === 'beam' || obj.type === 'lcdSource') return O.vec.mid(obj.p1, obj.p2);
    return { x: obj.x, y: obj.y };
  }

  /* 偏振标记：把「这个光源发的光是什么偏振方向」画在光源旁边。
     θ=0（P，面内）→ 一条垂直于光轴的双箭头；θ=90（S，垂直纸面）→ 一个 ⊙；
     中间角两者同时出现、大小按 cosθ / sinθ 分配 —— 就是偏振教科书的画法。
     圆偏振画成带旋向的圆弧箭头。颜色取该光源自己的偏振色，与「偏振着色」后的光线一致，
     所以"光源的标记色 == 它发出的光的颜色"，一眼能对上。 */
  function drawSourcePolMark(obj, hl) {
    if (!obj || !obj.isSource) return;
    const mode = obj.polarization || 'unpolarized';
    if (mode === 'unpolarized') return;
    const d = sourceDirOf(obj);
    const B = O.polBasis(d);
    const S = O.sourceStokes(obj, d, 1);
    const pc = O.polColorOf(S);
    const col = `rgb(${pc.rgb[0]},${pc.rgb[1]},${pc.rgb[2]})`;
    const c = w2s(sourceCenterOf(obj));
    const e1 = { x: B.e1.x, y: B.e1.y };            // 面内、垂直于光轴
    const th = pc.az * Math.PI / 180;                // 相对面内的方位角
    const inPlane = Math.abs(Math.cos(th));          // 面内分量
    const outPlane = Math.abs(Math.sin(th));
    const away = { x: -d.x, y: -d.y };               // 往光源背后偏，避免压住方块

    ctx.save();
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = 1.6;
    ctx.globalAlpha = 0.95;
    const O1 = { x: c.x + away.x * 18, y: c.y + away.y * 18 };

    if (pc.kind === 'circular') {
      /* 圆弧箭头：右旋顺时针、左旋逆时针（俯视光线前进方向） */
      drawHandArrow(O1.x, O1.y, 9, pc.hand === 'left' ? -1 : 1, col, 5.6, 0.95);
    } else {
      /* 线偏振：面内双箭头 + 面外圆点 */
      const L = 4 + 13 * inPlane;
      if (inPlane > 0.06) {
        ctx.beginPath();
        ctx.moveTo(O1.x - e1.x * L, O1.y - e1.y * L);
        ctx.lineTo(O1.x + e1.x * L, O1.y + e1.y * L);
        ctx.stroke();
        // 两端小箭头，强调"这是一条方向线"而不是任意短线
        for (const sgn of [-1, 1]) {
          const tipX = O1.x + e1.x * L * sgn, tipY = O1.y + e1.y * L * sgn;
          const bx = tipX - e1.x * 4.2 * sgn, by = tipY - e1.y * 4.2 * sgn;
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(bx - e1.y * 2.6, by + e1.x * 2.6);
          ctx.lineTo(bx + e1.y * 2.6, by - e1.x * 2.6);
          ctx.closePath(); ctx.fill();
        }
      }
      if (outPlane > 0.2) {
        // ⊙ = 垂直纸面的分量（实心点表示"朝纸面外"，与教科书画法一致）
        const gap = inPlane > 0.06 ? 9 : 0;      // 线、点同时出现时沿光轴错开，不叠在一起
        const px = O1.x + d.x * gap, py = O1.y + d.y * gap;
        ctx.beginPath(); ctx.arc(px, py, 3.2 + 1.8 * outPlane, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }

  // 锁定 / 公式出错的小标记，画在元件包围盒右上角
  function drawBadges(obj) {
    if (!obj || (!obj.locked && !obj.error)) return;
    const b = objBounds(obj);
    if (!b || !isFinite(b.maxx)) return;
    const P = w2s({ x: b.maxx, y: b.miny });
    let x = P.x + 7;
    if (obj.locked) {
      ctx.save();
      ctx.strokeStyle = T().dim;
      ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.rect(x, P.y - 9, 9, 7); ctx.stroke();
      ctx.beginPath(); ctx.arc(x + 4.5, P.y - 9, 3.2, Math.PI, 0); ctx.stroke();
      ctx.restore();
      x += 14;
    }
    if (obj.error) {
      ctx.save();
      ctx.fillStyle = T().select;
      ctx.beginPath(); ctx.arc(x + 4.5, P.y - 4, 4.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = T().canvasBg;
      ctx.font = 'bold 8px sans-serif';
      ctx.fillText('!', x + 3, P.y - 1.2);
      ctx.restore();
    }
  }

  // 探测器：由引擎在命中时记录的精确功率来打点（不再靠事后线段求交，避免 s/p 丢失）
  function drawDetectorHits() {
    if (!lastResult || !lastResult.hits || !lastResult.hits.length) return;
    ctx.fillStyle = T().green;
    let dots=lastResult.hits;
    if (filteringPaths()) {
      // 分束前的同一命中点只标记一次，读数仍取所有入射光。
      dots=new Set();
      lastResult.rays.forEach((r,i)=>{
        if (matchesBounces(i)) for (const ev of r.events) if (ev.obj.type==='detector') dots.add(ev);
      });
    }
    for (const h of dots) {
      const P = w2s(h.point);
      ctx.beginPath(); ctx.arc(P.x, P.y, 3, 0, 2 * Math.PI); ctx.fill();
    }
  }

  // 探测器读数：累计命中功率与 s/p 分量
  function detStats(o) {
    // 3D 下命中记录的 obj 是交互代理壳，得先脱壳再比，否则 3D 读数永远 0
    const uw = (O && O.unwrap3) ? O.unwrap3 : (x) => (x && x.__src) || x;
    const hits = (lastResult && lastResult.hits) ? lastResult.hits.filter(h => uw(h.obj) === o) : [];
    let ps = 0, pp = 0, s1 = 0, s2 = 0, s3 = 0, pass = 0;
    let hasAx = false;
    for (const h of hits) {
      ps += h.s; pp += h.p;
      if (h.S) { s1 += h.S[1]; s2 += h.S[2]; s3 += h.S[3]; }
      if (h.ax !== null && h.ax !== undefined) { hasAx = true; pass += (h.pass || 0); }
    }
    return { n: hits.length, ps, pp, s1, s2, s3, pass, hasAx };
  }

  let detReadoutEl = null;   // 面板读数容器（等价于 #detReadout，直接持引用更稳）

  function fillDetectorReadout() {
    const el = detReadoutEl;
    if (!el) return;
    const o = state.selected;
    if (!o || o.type !== 'detector') { el.textContent = ''; return; }
    const { n, ps, pp, s1, s2, s3, pass, hasAx } = detStats(o);
    const P = ps + pp;
    const dopn = Math.hypot(s1, s2, s3);
    const dop = P > 1e-9 ? Math.min(1, dopn / P) : 0;
    const az = 0.5 * Math.atan2(s2, s1) * 180 / Math.PI;
    const ell = (dop > 1e-9) ? -0.5 * Math.asin(Math.max(-1, Math.min(1, s3 / (P * dop)))) * 180 / Math.PI : 0;
    let html = `命中光线 <b>${n}</b> 条<br>总功率 P = <b>${P.toFixed(4)}</b>`
      + `<br>F⊥（s 分量）= ${ps.toFixed(4)}`
      + `<br>F∥（p 分量）= ${pp.toFixed(4)}`
      + (P > 1e-9 ? `<br>偏振度 DoP = ${dop.toFixed(3)}` : '')
      + (dopn > 1e-6 ? `<br>偏振方位 = ${az.toFixed(1)}°<span class="dim">（0° 面内 / 90° ⊥纸面）</span>` : '')
      + (dopn > 1e-6 && Math.abs(s3) / Math.max(1e-12, dopn) > 1e-3
        ? `<br>椭圆率 = ${ell.toFixed(1)}°<span class="dim">（>0 右旋）</span>` : '')
      + (hasAx ? `<br>透过检偏器 = <b>${pass.toFixed(4)}</b>` : '');
    el.innerHTML = html;
  }

  let lastResult = null;

  // 元件世界坐标包围盒（用于选中虚线框）
  function objBounds(o) {
    const pts = [];
    if (o.p1) pts.push(o.p1);
    if (o.p2) pts.push(o.p2);
    if (o.p3) pts.push(o.p3);
    if (o.verts) pts.push(...o.verts);
    if (o.center) pts.push(o.center);
    if (o.origin) pts.push(o.origin);
    // 曲率元件：把弧/抛物面本身也纳入包围盒，拱高不会跑出选框
    if (o.type === 'arcMirror' && o.p1 && o.p2) pts.push(...O.arcPoints(o, 24));
    if (o.type === 'parabolicMirror' && o.p1 && o.p2) pts.push(...O.parabolaPoints(o, 24));
    if (CURVE_TYPES.includes(o.type) && o.p1 && o.p2) pts.push(...O.buildCurvePts(o));
    // 方程 / 参数曲线：按采样点算（这些元件的实际形状不由 p1/p2 决定）
    if (FN_TYPES.includes(o.type) && o.p1 && o.p2) pts.push(...O.fnCurvePoints(o));
    if (PARAM_TYPES.includes(o.type)) pts.push(...O.paramCurvePoints(o));
    if (o.strokes) for (const st of o.strokes) pts.push(...st);
    if (POINT_TYPES.includes(o.type)) pts.push({ x: o.x, y: o.y });
    if (o.type === 'protractor' && o.p1 && o.p2) {
      const R = O.vec.dist(o.p1, o.p2);
      pts.push({ x: o.p1.x - R, y: o.p1.y - R }, { x: o.p1.x + R, y: o.p1.y + R });
    }
    if (!pts.length) return null;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    for (const p of pts) { minx = Math.min(minx, p.x); miny = Math.min(miny, p.y); maxx = Math.max(maxx, p.x); maxy = Math.max(maxy, p.y); }
    if (o.center && o.radius) {
      if (ARC_TYPES.includes(o.type)) {
        minx = Math.min(minx, o.center.x - o.radius); maxx = Math.max(maxx, o.center.x + o.radius);
        miny = Math.min(miny, o.center.y - o.radius); maxy = Math.max(maxy, o.center.y + o.radius);
      }
    }
    return { minx, miny, maxx, maxy };
  }

  function placementHint(type) {
    const p = TYPES[type].placement;
    const base = p === 'line' || p === 'axis' ? '点两点确定位置'
      : p === 'curve' ? '先点两端点定口径，再移动鼠标拖出曲率，第三下确认'
        : p === 'aim' ? '先点一下定光源位置，第二下点出朝向'
          : p === 'point' ? '点击画布放置'
          : p === 'centerR' ? '点圆心，再拖出半径'
            : p === 'box' ? '点击一处生成方块' : '点击放置';
    const ortho = p === 'line' || p === 'axis' || p === 'curve' || p === 'aim'
      || (p === 'centerR' && type === 'protractor');
    return ortho ? base + ' · 按住 <b>Shift</b> 横平竖直' : base;
  }

  /* ===================== 光线探测器 =====================
     点选一条光线后，右侧列出它的编号、亮度、波长、偏振，
     以及**按顺序经过的全部元件**（命中点、入射亮度、入射偏振、分支数）。
     events 由引擎在 trace() 里逐次命中时追加（见 optics.js）。 */
  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  function objLabel(o) {
    const raw = (O && O.unwrap3) ? O.unwrap3(o) : o;
    if (!raw) return '未知元件';
    if (raw.name) return raw.name;
    const def = TYPES[raw.type];
    return def ? def.label : (raw.type || '元件');
  }

  // 筛选只影响绘制和拾取。反射次数与出射方向相交，分母不随方向按钮变化。
  const bounceKeys = ['all','zero','one','many'];
  const directions = ['main','ghost','straight'];
  const bounceNames = { all:'全部', zero:'零次', one:'一次', many:'多次' };
  const dirNames = { all:'全部方向', main:'主像', ghost:'鬼像', straight:'直通光' };
  let reflectionDemo = false, bounceGroups = null, powerTarget = null;
  const bounceGroup = ray => O.louverPath(ray).bounce;

  function filteringPaths() {
    return !!bounceGroups && (state.bounceFilter !== 'all' || state.directionFilter !== 'all');
  }

  function matchesBounces(index) {
    if (!filteringPaths()) return true;
    const row = bounceGroups.rows[index];
    return !!row && (state.bounceFilter === 'all' || row.bounce === state.bounceFilter)
      && (state.directionFilter === 'all' || row.direction === state.directionFilter);
  }

  function setPathFilters(bounce, direction) {
    if (!bounceGroups || !bounceKeys.includes(bounce) || (direction !== 'all' && !directions.includes(direction))) return;
    state.bounceFilter = bounce;
    state.directionFilter = direction;
    state.raySel = null;
    render({reuseRays:true});
  }
  const setBounceFilter = group => setPathFilters(group, state.directionFilter);
  const setDirectionFilter = kind => setPathFilters(state.bounceFilter, kind);

  function resetBounceFilter() {
    state.bounceFilter = state.directionFilter = 'all';
    reflectionDemo = false;
    state.includeStops = false;
    bounceGroups = powerTarget = null;
  }

  // 百叶出射方向和最终成像是两个判断。被挡、过弱或追迹终止的路径仍可按次数排查。
  function stoppedPath(ray) {
    return !ray.escaped || !(ray.brightness > 0) || ray.depth >= (state.settings.maxDepth ?? 40);
  }

  function visibleGroups(result, lcdView, includeStops) {
    // LCD 引导线只画了部分射线，末片功率始终从完整样本统计。
    const analysis = bounceGroups?.result === result ? bounceGroups.analysis : O.analyzeLouverPaths(result.rays);
    const counts = {};
    for (const key of bounceKeys) counts[key] = {all:0, main:0, ghost:0, straight:0, other:0, stopped:0, unfocused:0};
    let bypass = 0;
    const rows = analysis.rows.map((row, i) => {
      const ray = result.rays[i];
      if (!O.lcdRayVisible(ray, lcdView)) return null;
      const bucket = counts[row.bounce];
      let kind = row.direction;
      if (!bucket) bypass++;
      else if (kind !== 'other') {
        if (stoppedPath(ray)) {
          counts.all.stopped++; bucket.stopped++;
          if (!includeStops) kind = 'other';
        } else if (kind === 'main' && ray.lcdPath === 'stray') {
          // LCD 已做三维像点校验，双奇但后续改向的光不能计作主像。
          counts.all.unfocused++; bucket.unfocused++;
          kind = 'other';
        }
      }
      counts.all.all++;
      counts.all[kind]++;
      if (bucket) { bucket.all++; bucket[kind]++; }
      return kind === row.direction ? row : { ...row, direction: kind };
    });
    return { result, lcdView, analysis, counts, rows, bypass, includeStops };
  }

  function probeLouverPath(result, index, isolate = false) {
    const ray = result.rays[index];
    if (!ray) return;
    const row = O.louverPath(ray);
    const settings = state.settings;
    if (is3dView() && !O.lcdRayVisible(ray,settings.lcdView)) settings.lcdView='all';
    if (state.bounceFilter !== 'all') state.bounceFilter = row.bounce;
    if (isolate || state.directionFilter !== 'all') {
      if (stoppedPath(ray)) state.includeStops = true;
      const valid = directions.includes(row.direction) && !(row.direction === 'main' && ray.lcdPath === 'stray');
      state.directionFilter = valid ? row.direction : 'all';
    }
    updateBounceBar(result);
    setTool('rayProbe');
    selectRay(index);
  }

  function updateBounceBar(result) {
    const bar = document.getElementById('bounceBar'), plate = document.getElementById('reflectionPlate');
    const power = document.getElementById('analyzerPower');
    const hasBoard = state.objects.some(o => o.type === 'louver' || o.type === 'louver1');
    const imageOnly = is3dView() && result?.lcd && state.settings.lcdView === 'image';
    const enabled = hasBoard && !!result && !isEyeView() && !imageOnly &&
      (is3dView() || ['rays','extended'].includes(state.settings.mode));
    if (!hasBoard) resetBounceFilter();
    const board = state.objects[1];
    if (reflectionDemo && state.objects.map(o=>o.type).join(',') !== 'angleSource,louver,waveplate,waveplate,polarizer') {
      reflectionDemo = false;
    }
    if (bar) bar.hidden = !enabled;
    if (plate) {
      plate.hidden = !enabled || !reflectionDemo;
      updateReflectionShare(state.bounceFilter, plate.hidden ? null : board.thickness, state.directionFilter);
    }
    if (power) {
      power.hidden = !enabled;
      if (!enabled) power.lastTrace = null;
    }
    if (!enabled) { bounceGroups = null; return; }
    const lcdView = is3dView() ? state.settings.lcdView : 'all';
    const includeStops = state.includeStops || lcdView === 'blocked';
    if (bounceGroups?.result !== result || bounceGroups.lcdView !== lcdView || bounceGroups.includeStops !== includeStops) {
      bounceGroups = visibleGroups(result, lcdView, includeStops);
    }
    if (power) updateAnalyzerPower(power);
    if (!bar) return;
    const {counts, bypass} = bounceGroups;
    const active = state.bounceFilter, dir = state.directionFilter;
    const total = counts.all.all, shown = counts[active][dir];
    for (const button of bar.querySelectorAll('[data-bounce],[data-direction]')) {
      const key = button.dataset.bounce, kind = button.dataset.direction;
      const count = key ? counts[key].all : counts[active][kind];
      button.setAttribute('aria-pressed', String(key ? key === active : kind === dir));
      const b = button.querySelector('b');
      if (b.textContent !== String(count)) b.textContent = count;
    }
    const info = [], bucket = counts[active];
    const stopLabel = document.getElementById('includeStopsRow');
    if (stopLabel) {
      stopLabel.hidden = !bucket.stopped;
      const cb = document.getElementById('includeStops');
      cb.checked = includeStops; cb.disabled = lcdView === 'blocked';
      const name = '方向分组含受阻或终止光（'+bucket.stopped+' 条）';
      const span = stopLabel.querySelector('span');
      if (span.textContent !== name) span.textContent = name;
    }
    bar.dataset.empty = String(!shown);
    const label = [active === 'all' ? '' : bounceNames[active]+'反射', dir === 'all' ? '' : dirNames[dir]].filter(Boolean).join(' · ');
    if (!total) info.push(result.lcd && lcdView !== 'all' ? '当前 LCD 选项没有光路，请切到全部 LCD 光线。' : '当前没有可显示的光路。');
    else if (!shown) {
      if (!counts[active].all) {
        info.push('本次采样没有'+bounceNames[active]+'反射光。');
        if (reflectionDemo && active === 'zero' && board.thickness === 3 && !board.locked)
          info.push('可点「对照 0.95 mm」查看。');
      } else info.push('当前分组没有'+dirNames[dir]+'，可切换次数或方向。');
    } else if (filteringPaths()) info.push('仅显示'+label+' · '+shown+' / '+total+' 条光路');
    if (bypass && active === 'all') info.push(bypass+' 条未进板，仅计入全部');
    if (bucket.unfocused) info.push(bucket.unfocused+' 条未到达 LCD 对称点');
    const unassigned = bucket.other - (active === 'all' ? bypass : 0) - (includeStops ? 0 : bucket.stopped) - bucket.unfocused;
    if (unassigned > 0) info.push('折返或被困光未归入三个方向');
    if (result.lcd && lcdView !== 'all' && total) info.push('已叠加 LCD 显示条件');
    if (result.truncated) info.push('已达追迹预算');
    const note = document.getElementById('bounceNote'), text = info.join('　');
    if (note.textContent !== text) note.textContent = text;
    if (plate && reflectionDemo) {
      for (const b of plate.querySelectorAll('[data-plate]')) {
        b.setAttribute('aria-pressed',String(Number(b.dataset.plate)===board.thickness));
        b.disabled=!!board.locked;
      }
      const s=state.settings;
      const physics=!s.polRealistic?'理想模式':board.glassPath?'现实增强 · 玻璃光路开':'现实增强 · 玻璃光路关';
      const status=document.getElementById('reflectionStatus');
      const line=physics+' · 单层 '+fmtNum(board.thickness)+' mm'+(board.locked?' · 已锁定':'');
      if (status.textContent!==line) status.textContent=line;
    }
  }

  // 显示相对光强。接近消光时保留小量；无入射或总输出为零时，比例没有定义。
  function powerNumber(n) {
    if (!n) return '0';
    return n < .0001 || n >= 1e4 ? n.toExponential(2) : String(Number(n.toPrecision(4)));
  }
  function powerPercent(part, total) {
    if (!(total > 0)) return '—';
    const percent = 100 * part / total;
    return percent > 0 && percent < .005 ? '&lt;0.01%' : percent.toFixed(2) + '%';
  }

  function powerTable(group, total, active) {
    const all = active === 'all';
    const line = (kind, v) => {
      const tag = kind === 'all' ? 'div' : 'button';
      const label = kind === 'all' ? '合计' : dirNames[kind];
      const action = kind === 'all' ? '' : ' type="button" data-power-kind="'+kind+'" title="单独显示'+label+'，再点一次恢复全部方向"';
      return '<'+tag+action+' class="pa-row" data-hits="'+v.hits+'" data-before="'+v.before+'" data-after="'+v.after+'">'
        + '<span>'+label+'</span><span>'+v.hits+'</span><span>'+(all ? powerNumber(v.after) : powerPercent(v.after,group.after))
        + '</span><span>'+powerPercent(v.after,total.after)+'</span></'+tag+'>';
    };
    const strips = directions.map(k => '<i data-kind="'+k+'" style="width:'+
      (group.after > 0 ? 100*group[k].after/group.after : 0)+'%"></i>').join('');
    return '<div class="pa-track" aria-hidden="true">'+strips+'</div>'
      + '<div class="pa-row pa-label"><span>方向</span><span>到片</span><span>'+(all?'片后光强':'占'+bounceNames[active])+'</span><span>占全部</span></div>'
      + directions.map(k => line(k, group[k])).join('') + line('all',group);
  }

  function powerDetails(group, element) {
    const row = (label,v) => '<tr><th>'+label+'</th><td>'+powerNumber(v.before)+'</td><td>'+powerNumber(v.after)
      +'</td><td>'+powerPercent(v.after,v.before)+'</td></tr>';
    const pairs = [...group.pairs.values()].sort((a,b) => a.count-b.count || parseInt(a.pair,10)-parseInt(b.pair,10));
    const pairRows = pairs.map(v => '<button type="button" class="pa-row" data-power-ray="'+v.index+
      '" title="在光线探测器查看一条代表光路"><span>'+v.pair+'</span><span>'+dirNames[v.direction]+'</span><span>'+v.hits+
      '</span><span>'+powerPercent(v.after,group.after)+'</span></button>').join('');
    element.innerHTML = '<table><thead><tr><th>方向</th><th>片前</th><th>片后</th><th>透过率</th></tr></thead><tbody>'
      +directions.map(k => row(dirNames[k],group[k])).join('')+row('合计',group)+'</tbody></table>'
      +'<p>相对光强按到片光路求和。透过率为片后除以片前。</p>'
      +'<p>正交百叶两层均奇为主像，一奇一偶为鬼像，两层均偶为直通光（含零次）。点下表任一行探测样本。</p>'
      +'<div class="pa-row pa-label"><span>层 1+2</span><span>方向</span><span>到片</span><span>组内占比</span></div>'
      +'<div class="pa-pairs">'+pairRows+'</div>';
  }

  function updateAnalyzerPower(box) {
    const {result, analysis, lcdView} = bounceGroups;
    const list = state.objects.filter(o => O.isAnalyzer(o) && !o.passive);
    if (!list.includes(powerTarget)) powerTarget = null;
    const auto = analysis.analyzer, target = powerTarget || auto;
    const active = state.bounceFilter, dir = state.directionFilter;
    const doc = id => document.getElementById(id);
    const stamp = [active, is3dView(), state.settings.emit3d, lcdView, list.indexOf(powerTarget)].join('/');
    if (box.lastTrace !== result || box.scopeKey !== stamp) {
      box.lastTrace = result;
      box.scopeKey = stamp;
      const scope = is3dView() ? state.settings.emit3d === false ? '3D 中剖面' : '3D 空间' : '2D';
      doc('powerScope').textContent = scope+' · '+bounceNames[active]+(active==='all'?'次数':'反射');
      const picker = doc('powerTarget'), body = doc('powerReadings');
      if (list.length > 1) {
        const caption = auto ? '自动末片 · '+objLabel(auto) : '请选择统计片';
        const options = list.map((o,i) => '<option value="'+i+'">'+(i+1)+' · '+escHtml(objLabel(o))+'</option>').join('');
        const markup = '<select id="powerPlane" aria-label="选择统计偏振片"><option value="-1">'+escHtml(caption)+'</option>'+options+'</select>';
        if (picker.markup !== markup) { picker.innerHTML = markup; picker.markup = markup; }
        doc('powerPlane').value = String(list.indexOf(powerTarget));
      } else {
        picker.markup = null;
        picker.textContent = list.length ? '统计片 · '+objLabel(list[0]) : '';
      }
      const plane = analysis.planes.get(target), group = plane?.[active];
      const notes = [];
      if (!list.length) notes.push('在百叶后放置偏振片即可统计透射光强。');
      else if (!target && analysis.planes.size) notes.push('存在多条独立光路，请在上方选择统计片。');
      else if (!plane) notes.push('没有光线穿过百叶后到达'+(target ? '所选偏振片。' : '偏振片。'));
      else if (!group.hits) notes.push('当前次数组没有光到达统计片。');
      else if (!group.after) notes.push('本组透射光强为零，组内占比无定义。');
      if (plane) {
        const open = body.querySelector('details')?.open;
        const html = powerTable(group,plane.all,active)
          + '<p class="pa-caption">'+(active === 'all' ? '按穿板后到达该片的透射光强计算。' :
              '分母分别为'+bounceNames[active]+'组、全部组的片后光强。')+'</p>'
          + (group.hits ? '<details><summary>片前后光强与逐层反射</summary><div class="pa-details"></div></details>' : '');
        if (body.markup !== html || body.plane !== plane) {
          body.innerHTML = html;
          body.markup = html;
          body.plane = plane;
          const details = body.querySelector('details');
          if (details) {
            const fill = () => {
              const el = details.querySelector('.pa-details');
              if (details.open && !el.firstChild) powerDetails(group,el);
            };
            details.ontoggle = fill;
            if (open) { details.open = true; fill(); }
          }
        }
      } else { body.textContent = ''; body.markup = body.plane = null; }
      if (state.objects.some(o => o.type === 'louver1')) notes.push('单层仅分单轴偏折（鬼像方向）和直通，折返与被困光除外。');
      if (state.objects.filter(o => o.type === 'louver1' || o.type === 'louver').length > 1)
        notes.push('按末块板分方向，反射次数为各板之和。');
      if (plane && result.lcd && lcdView !== 'all') notes.push('统计使用完整追迹，不受 LCD 显示选项影响。');
      if (plane && bounceGroups.counts[active].stopped) notes.push('到片数包含过片后终止的光，透射量取该片出口。');
      if (result.truncated) notes.push('追迹预算不足，仅统计已完成的路径。');
      doc('powerNotice').textContent = notes.join(' ');
    }
    for (const row of box.querySelectorAll('[data-power-kind]')) {
      row.setAttribute('aria-pressed', String(row.dataset.powerKind === dir));
    }
  }

  function bindAnalyzerPower() {
    const box = document.getElementById('analyzerPower');
    if (!box) return;
    box.onchange = e => {
      if (e.target.id !== 'powerPlane' || !bounceGroups) return;
      powerTarget = state.objects.filter(o => O.isAnalyzer(o) && !o.passive)[Number(e.target.value)] || null;
      updateAnalyzerPower(box);
    };
    box.onclick = e => {
      if (!bounceGroups) return;
      const b = e.target.closest('[data-power-kind],[data-power-ray]');
      if (!b) return;
      const kind = b.dataset.powerKind;
      if (kind) {
        setDirectionFilter(state.directionFilter === kind ? 'all' : kind);
        return;
      }
      box.querySelector('details').open = false;
      probeLouverPath(lastResult, Number(b.dataset.powerRay), true);
      document.getElementById('rayPanel')?.scrollIntoView({block:'nearest'});
    };
  }

  // 旧链接默认显示全部方向。只分享示例参数，不带入本地路径或其他搜索条件。
  function reflectionRoute(group, thickness, direction = 'all') {
    if (!bounceKeys.includes(group) || (thickness !== 3 && thickness !== .95)) return '';
    if (direction !== 'all' && !directions.includes(direction)) return '';
    const params = [];
    if (group !== 'all') params.push('show=' + group);
    if (thickness === .95) params.push('thickness=0.95');
    if (direction !== 'all') params.push('image=' + direction);
    return '#reflection' + (params.length ? '?' + params.join('&') : '');
  }

  function updateReflectionShare(group, thickness, direction) {
    const button = document.getElementById('reflectionShare');
    if (!button) return;
    const route = reflectionRoute(group, thickness, direction);
    const hosted = ['http:', 'https:'].includes(window.location.protocol);
    button.hidden = !route || !hosted;
    if (button.dataset.route === route) return;
    button.dataset.route = route;
    document.getElementById('reflectionCopied').textContent = '';
    document.getElementById('reflectionUrl').hidden = true;
  }

  async function copyReflection() {
    const button = document.getElementById('reflectionShare');
    const route = button.dataset.route;
    if (button.hidden || !route) return;
    const url = new URL(route, window.location.origin + window.location.pathname).href;
    const info = document.getElementById('reflectionCopied');
    const field = document.getElementById('reflectionUrl');
    const current = () => reflectionDemo && button.dataset.route === route;
    const description = '默认 2D 示例 · ' + state.objects[1].thickness + ' mm · '
      + bounceNames[state.bounceFilter] + ' · ' + dirNames[state.directionFilter];
    try {
      await navigator.clipboard.writeText(url);
      if (!current()) return;
      field.hidden = true;
      info.textContent = '已复制 · ' + description;
    } catch {
      if (!current()) return;
      info.textContent = '请手动复制 · ' + description;
      field.value = url;
      field.hidden = false;
      field.focus();
      field.select();
    }
  }

  function bindReflectionTools() {
    bindAnalyzerPower();
    const stops = document.getElementById('includeStops');
    if (stops) stops.onchange = () => {
      state.includeStops = stops.checked;
      state.raySel = null;
      render({reuseRays:true});
    };
    const share = document.getElementById('reflectionShare');
    if (share) share.onclick = copyReflection;
    for (const id of ['reflectionOpen','reflectionDemoBtn']) {
      const b=document.getElementById(id);
      if (b) b.onclick=()=>loadReflectionDemo();
    }
    const bar=document.getElementById('bounceBar');
    if (bar) bar.onclick=e=>{
      const b=e.target.closest('[data-bounce],[data-direction]');
      if (b?.dataset.bounce) setBounceFilter(b.dataset.bounce);
      if (b?.dataset.direction) setDirectionFilter(b.dataset.direction);
    };
    const plate=document.getElementById('reflectionPlate');
    if (plate) plate.onclick=e=>{
      const b=e.target.closest('[data-plate]'), o=state.objects[1];
      if (!b || !reflectionDemo || o?.type!=='louver' || o.locked) return;
      applyNumInput(o,'thickness',b.dataset.plate);
      pushHistory(); setTool('select'); select(o); render();
    };
  }

  // 当前选中的光线：用 src/idx 校验重算后还是同一条发射光线
  function selectedRay() {
    const sel = state.raySel;
    if (!sel || !lastResult || !lastResult.rays) return null;
    const r = lastResult.rays[sel.index];
    if (!r) return null;
    if (r.src !== sel.src || r.idx !== sel.idx || !matchesBounces(sel.index)) return null;
    return r;
  }

  function segDist2(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    let t = l2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = ax + t * dx, qy = ay + t * dy;
    return (px - qx) * (px - qx) + (py - qy) * (py - qy);
  }

  // 3D 光线段 → 屏幕线段：与 view3d.js 完全同一套截断（lim）+ 近平面裁剪 + 透视投影
  function raySeg3(V, p0, p1, lim) {
    if (!V || !V.project || !V.segEnds) return null;
    const l = Math.hypot(p1.x - p0.x, p1.y - p0.y, (p1.z || 0) - (p0.z || 0));
    if (l > lim && l > 1e-9) {
      const t = lim / l;
      p1 = { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t, z: (p0.z || 0) + ((p1.z || 0) - (p0.z || 0)) * t };
    }
    const e = V.segEnds(p0, p1);
    if (!e) return null;
    const A = V.project(e[0], W, H), B = V.project(e[1], W, H);
    if (!A || !B) return null;
    return [A, B];
  }

  function rayLimOf(V) {
    if (V && typeof V.rayLim === 'number' && V.rayLim > 0) return V.rayLim;
    const d = (V && V.cam && V.cam.dist) ? V.cam.dist : 300;
    return Math.max(260, d * 3.2);
  }

  // 共用可见性、投影、功率和拾取。遇到分光，子路径共享的入射段只画一次。
  // 每段使用自己的 S0，后方的吸收片不应把它前面的光线一起压暗。
  function visibleSegments(V, lim, visit, draw = false) {
    const seen = draw ? new Set() : null, settings = state.settings;
    let paths = 0, segments = 0;
    for (let index=0; index<lastResult.rays.length; index++) {
      const ray = lastResult.rays[index];
      if (!matchesBounces(index) || (V && !O.lcdRayVisible(ray,settings.lcdView))) continue;
      const pts = V ? ray.points : rayPts(ray);
      let visible = false;
      for (let i=0; i+1<pts.length; i++) {
        const event = ray.events?.[i];
        if (event && seen?.has(event)) { visible = true; continue; }
        const S = ray.segS?.[i] || ray.S;
        const part = { S, brightness:S?.[0] ?? ray.brightness, b0:ray.b0, wavelength:ray.wavelength };
        const rel = O.relBrightness(part);
        if (!(rel>0) || rel < settings.cutoff) continue;
        const start = O.segmentStart(ray,i);
        if (i && start!==pts[i] && O.vec.dist(start,pts[i+1]) < 1e-9) continue;
        const ab = V ? raySeg3(V,start,pts[i+1],lim) : [w2s(start),w2s(pts[i+1])];
        if (!ab) continue;
        if (event && seen) seen.add(event);
        visible = true;
        segments++;
        visit(ab[0],ab[1],part,rel,index,ray);
      }
      if (visible) paths++;
    }
    return { paths, segments };
  }

  function rayHitAt(sp, tolPx) {
    if (!lastResult?.rays) return null;
    const V = is3dView() ? window.View3D : null;
    if (is3dView() && (!V?.project || !V.segEnds)) return null;
    if (!V && !['rays','extended'].includes(state.settings.mode || 'rays')) return null;
    const tol2 = (tolPx ?? 7) ** 2;
    let best = null, bestD2 = Infinity, bestRel = -1;
    visibleSegments(V, rayLimOf(V), (a,b,part,rel,index,ray) => {
      const d2 = segDist2(sp.x,sp.y,a.x,a.y,b.x,b.y);
      if (d2 <= tol2 && (d2 < bestD2 - 0.25 || (Math.abs(d2-bestD2) <= 0.25 && rel > bestRel))) {
        bestD2 = d2; bestRel = rel; best = { index, dist:Math.sqrt(d2), ray };
      }
    });
    return best;
  }

  function selectRay(index) {
    if (!lastResult || !lastResult.rays) return;
    const r = lastResult.rays[index];
    if (!r || !matchesBounces(index)) return;
    state.raySel = { index, src: r.src, idx: r.idx };
    renderRayPanel();
    updateHint();
    render();
  }

  function clearRaySel(needRender) {
    if (!state.raySel) return;
    state.raySel = null;
    renderRayPanel();
    updateHint();
    if (needRender) render();
  }

  // 偏振态的人话描述（与「偏振着色」同一套判据，保证面板与颜色对得上）
  function polSummary(S) {
    if (!S || !(S[0] > 1e-12)) return { text: '无偏振数据', rgb: [150, 150, 150] };
    const pc = O.polColorOf(S);
    const c = Math.min(1, Math.abs(S[3]) / S[0]);
    let text;
    if (pc.dop < 0.02) text = '非偏振';
    else if (c >= 0.995) text = (pc.hand === 'right' ? '右旋' : '左旋') + '圆偏振';
    else if (c > 0.01) text = (pc.hand === 'right' ? '右旋' : '左旋') + `椭圆偏振（椭圆率 ${Math.abs(pc.ell).toFixed(1)}°）`;
    else {
      const a = pc.az;
      const tag = Math.abs(a) < 0.5 ? '（P 面内）' : (Math.abs(Math.abs(a) - 90) < 0.5 ? '（S ⊥纸面）' : '');
      text = `线偏振 ${a.toFixed(1)}°${tag}`;
    }
    if (pc.dop < 0.98) text += ` · 偏振度 ${pc.dop.toFixed(2)}`;
    return { text, rgb: pc.rgb };
  }

  function fmtPoint(p) {
    if (!p) return '—';
    const f = (v) => (Math.round(v * 10) / 10).toString();
    return p.z !== undefined ? `(${f(p.x)}, ${f(p.y)}, ${f(p.z)})` : `(${f(p.x)}, ${f(p.y)})`;
  }

  let rayPanelObjs = [];
  let rayPanelKey = '';

  // 显示光线探测器面板时把「属性」区让出来，避免右侧同时挂两段说明
  function setPropsVisible(v) {
    const p = document.getElementById('props');
    if (!p) return;
    p.style.display = v ? '' : 'none';
    const h = p.previousElementSibling;
    if (h && h.tagName && String(h.tagName).toLowerCase() === 'h3') h.style.display = v ? '' : 'none';
  }

  // 反射计数来自 trace 的入射事件，不依赖绘制了多少条线或后续分成几路。
  function updateLouverStats(result) {
    const o=state.selected;
    if (!o || (o.type!=='louver' && o.type!=='louver1') || isEyeView()) return;
    const box=document.getElementById('louverStats');
    if (!box || (box.source===result && box.board===o)) return;
    box.source=result; box.board=o;
    const s=result?.louverStats?.get(o);
    if (!s) {
      box.textContent=result?.truncated ? '光线预算已用尽，暂未追到这块板。' : '暂无光线进入这块板。';
      return;
    }
    const group=(key,label,color)=>{
      const n=s[key], v=100*n/s.total;
      return '<button type="button" class="lv-count" data-count="'+key+'"'+(n?'':' disabled')
        +' title="查看一条'+label+'光路"><span>'+label+'</span><span class="lv-track"><i style="width:'+v
        +'%;background:var(--'+color+')"></i></span><b>'+n+'</b><small>'+v.toFixed(1)+'%</small></button>';
    };
    const hist=[...s.histogram].sort((a,b)=>a[0]-b[0]);
    const more=box.querySelector?.('details')?.open;
    box.innerHTML='<div class="lv-head"><b>入射 '+s.total+' 条</b><span>最多 '+s.max+' 次反射</span></div>'
      + group('zero','零反射','accent')+group('one','一次','warn')+group('many','两次以上','ok')
      + (o.type==='louver' ? '<div class="lv-sub">按出射方向分组</div>'
        + group('main','主像方向','ok')+group('ghost','鬼像方向','warn')+group('even','原方向','accent')
        : (s.returned ? group('returned','折返','warn'):'')+(s.trapped ? group('trapped','全反射','danger'):''))
      + '<details'+(more?' open':'')+'><summary>各次数明细 · 点选任一行查看光路</summary>'
      + '<div>'+hist.map(([k,n])=>'<button type="button" data-bounces="'+k+'" title="查看反射 '+k+' 次的光路">'+k+' 次 <b>'+n+' 条</b></button>').join('')+'</div></details>'
      + (result.truncated?'<div class="lv-alert">已达追迹预算，仅统计已到达的光线。</div>':'')
      + '<div class="lv-note">按入射条数统计，不代表亮度。板上条纹为抽样示意。</div>';
    box.onclick=e=>{
      const button=e.target.closest?.('[data-count],[data-bounces]');
      if (!button || button.disabled) return;
      const sample=s.sample[button.dataset.count], count=Number(button.dataset.bounces);
      const i=result.rays.findIndex(r=>r.events.some(ev=>ev.obj===o && ev.louver &&
        (sample ? ev.louver===sample : ev.louver.layers.reduce((n,l)=>n+l.count,0)===count)));
      if (i<0) {
        button.title='光路未追完，可提高追迹预算后再查看。';
        box.querySelector('.lv-note').textContent=button.title;
        return;
      }
      // 点选按整块板统计的样本时，让次数和方向筛选一并跟上。
      probeLouverPath(result, i);
      const panel=document.getElementById('right');
      if (panel) panel.scrollTop=0;
    };
  }

  function layerSection(layer) {
    const s=layer.section;
    if (!s) return '';
    const k=layer.count, value=x=>+x.toFixed(4);
    let html='<div class="lv-section"><div>第'+layer.index+'层 · '+k+' 次'
      +' <span>厚 '+value(s.t)+' / 间距 '+value(s.p)+'</span></div>';
    if (k<=64) {
      const pt=(z,y)=>value(10+200*z)+','+value(56-46*y);
      const path=[pt(0,s.start)];
      let dots='';
      for(let i=0;i<k;i++){
        const z=s.first+Math.floor(i/2)*(s.oddStep+s.evenStep)+(i%2?s.oddStep:0);
        path.push(pt(z,i%2?0:1));
        if(k<28) dots+='<circle cx="'+value(10+200*z)+'" cy="'+(i%2?56:10)+'" r="2.3" fill="var(--warn)"/>';
      }
      path.push(pt(s.back?0:1,s.end));
      html+='<svg viewBox="0 0 220 66" role="img" aria-label="第'+layer.index+'层通道剖面，反射'+k+'次">'
        +'<path d="M10 10H210 M10 56H210" stroke="var(--muted)" stroke-width="2"/>'
        +'<path d="M10 10V56 M210 10V56" stroke="var(--muted)" stroke-dasharray="2 3"/>'
        +'<polyline points="'+path.join(' ')+'" stroke="var(--accent)" stroke-width="1.8" fill="none"/>'+dots
        +'<circle cx="10" cy="'+value(56-46*s.start)+'" r="3" fill="var(--accent)"/>'
        +'<circle cx="'+(s.back?10:210)+'" cy="'+value(56-46*s.end)+'" r="3" fill="var(--ok)"/></svg>';
    } else html+='<div>反射过密，省略折线。</div>';
    const first=k?'首撞深度 '+value(s.t*s.first):'未碰壁';
    return html+'<small>'+first+(s.back?' · 从入口折返':'')+'</small></div>';
  }

  function wallReading(layer, j) {
    const { S } = O.louverReflection(layer, j);
    const unit = S[0] > 0 ? S.slice(1).map(v => (v / S[0]).toFixed(3)).join(' / ') : '—';
    return '第 ' + j + ' 次后 · ' + polSummary(S).text + ' · 归一化 S₁ / S₂ / S₃ = ' + unit;
  }

  function rayOpticsDetails(ev, i) {
    if (ev.film) {
      const f = ev.film;
      const info = f.angle === undefined
        ? 'U ' + f.u.toFixed(2) + ' · V ' + f.v.toFixed(2) + (f.transmission ? ' · 窗口内' : ' · 黑框')
        : '控光截面角 ' + f.angle.toFixed(2) + '°';
      return '<div class="evm">' + info + ' · 透过率 <b>' + (100 * f.transmission).toFixed(2) + '%</b></div>';
    }
    if (ev.waveplate) {
      return '<div class="evm">入射角 ' + ev.waveplate.angle.toFixed(2)
        + '° · 实际延迟 <b>' + ev.waveplate.retard.toFixed(3) + '°</b></div>';
    }
    if (!ev.louver) return '';
    const layers = ev.louver.layers;
    const count = layers.reduce((sum, l) => sum + l.count, 0);
    const perLayer = layers.map(l => '第' + l.index + '层 ' + l.count).join(' → ');
    let html = '<div class="evm"><b>反射 ' + count + ' 次</b>' + (layers.length > 1 ? ' · ' + perLayer : '') + '</div>';
    const kind = O.louverDirection(ev.louver);
    if (layers.length === 2 && kind !== 'other') {
      const reason = { straight:'两层均偶数次，原方向', ghost:'一奇一偶', main:'两层均奇数次' };
      html += '<div class="evm">'+dirNames[kind]+'方向（'+reason[kind]+'）</div>';
    }
    if (ev.louver.trapped) html+='<div class="evm">到达端面时发生全反射，后续回光未追踪。</div>';
    if (Number.isFinite(ev.louver.angle)) {
      html+='<div class="evm">入射角 '+ev.louver.angle.toFixed(2)+'° · 板内角 '+ev.louver.inside.toFixed(2)+'°</div>'
        +'<div class="evm">横向为层深，纵向为距壁位置，分别缩放。蓝点进入，绿点到达端面。</div>';
    }
    layers.forEach((layer, k) => {
      html+=layerSection(layer);
      if (!layer.rs || !layer.count) return;  // 直通或理想模式
      const { rs, rp } = layer;
      const phase = Math.atan2(rs.im * rp.re - rs.re * rp.im, rs.re * rp.re + rs.im * rp.im) * 180 / Math.PI;
      const label = (layers.length > 1 ? '第' + layer.index + '层 · ' : '') + '壁面入射 ' + layer.angle.toFixed(2) + '°';
      html += '<div class="evm">' + label + ' · 相位差 ' + phase.toFixed(2) + '°</div>';
      if (layer.count === 1) {
        html += '<div class="evm">' + escHtml(wallReading(layer, 1)) + '</div>';
      } else {
        html += '<details class="ray-wall" data-wall="true" title="查看各次撞壁后的偏振">'
          + '<summary>逐次反射后的偏振（' + layer.count + ' 次）</summary>'
          + '<input type="range" aria-label="第' + layer.index + '层反射序号" min="1" max="' + layer.count
          + '" value="' + layer.count + '" data-event="' + i + '" data-layer="' + k + '">'
          + '<output>' + escHtml(wallReading(layer, layer.count)) + '</output></details>';
      }
    });
    return html;
  }

  function renderRayPanel() {
    const el = document.getElementById('rayPanel');
    if (!el) return;
    const r = selectedRay();
    if (!r) {
      if (state.raySel) state.raySel = null;   // 场景重算后对不上 → 视为未选中
      el.style.display = 'none';
      el.innerHTML = '';
      rayPanelObjs = []; rayPanelKey = '';
      setPropsVisible(true);
      return;
    }
    const sel = state.raySel;
    const evs = r.events || [];
    // 无损波片即使亮度相等，改波长或切换模型也会改变偏振读数。
    const key = JSON.stringify([sel.index, sel.src, sel.idx, r.brightness, r.wavelength, r.S,
      evs.map(ev => [ev.S, ev.waveplate, ev.louver, ev.film, ev.afterPower])]);
    if (key === rayPanelKey && el.innerHTML) return;

    const b0 = r.b0 > 0 ? r.b0 : r.brightness;
    const rel = rayRel(r);
    const srcObj = (state.objects || [])[r.src];
    const srcName = srcObj ? objLabel(srcObj) : `#${r.src + 1}`;
    const endText = r.escaped ? '射出画面（未再命中元件）'
      : (evs.length ? `终止于 ${objLabel(evs[evs.length - 1].obj)}` : '未命中元件');
    const polEnd = polSummary(r.S);
    const nSeg = Math.max(0, (r.points ? r.points.length : 1) - 1);

    let html = '';
    html += `<div class="ptitle">光线 #${r.src + 1}-${r.idx + 1}<span class="tag">探测器</span>`
      + `<button class="rayx" type="button" data-act="clearRay" title="取消选中（Esc）">✕</button></div>`;

    // —— 重点：经过的元件 ——
    html += `<div class="pgroup">经过的元件（按顺序，共 ${evs.length} 个）</div>`;
    if (!evs.length) {
      html += `<div class="ray-empty">这条光线从光源射出后<b>没有经过任何元件</b>，直接射向远处。</div>`;
    } else {
      html += '<div class="ray-chain">';
      evs.forEach((ev, i) => {
        const ps = polSummary(ev.S);
        const relEv = b0 > 0 ? Math.max(0, Math.min(1, ev.brightness / b0)) : 0;
        const cut = i===evs.length-1 && !r.escaped && ev.afterPower!==undefined;
        const brTxt = cut ? '低于追迹阈值' : ev.branch > 1 ? `分出 ${ev.branch} 支` : (ev.branch === 0 ? '终止' : '继续传播');
        let power = '';
        if (Number.isFinite(ev.afterPower) && ev.brightness>0 && b0>0) {
          const pct = x => x>0 && x<.00005 ? '&lt;0.01%' : (100*x).toFixed(2)+'%';
          const label = ev.louver ? '本板出射' : '本片透过';
          power = '<div class="evm ray-energy">'+label+' <b>'+pct(ev.afterPower/ev.brightness)+'</b> · 占源头 '
            +pct(ev.afterPower/b0)+'</div>';
        }
        html += `<div class="ray-ev" data-ev="${i}" title="点击选中该元件">`
          + `<div class="evh"><span class="evno">${i + 1}</span><b>${escHtml(objLabel(ev.obj))}</b>`
          + `<span class="evb">${brTxt}</span></div>`
          + `<div class="evm">命中点 <b>${escHtml(fmtPoint(ev.point))}</b>`
          + ` · 入射亮度 <b>${(ev.brightness || 0).toFixed(4)}</b>（${(relEv * 100).toFixed(1)}%）</div>`
          + `<div class="evm">入射偏振 <span class="poldot" style="background:rgb(${ps.rgb.join(',')})"></span>${escHtml(ps.text)}</div>`
          + power + rayOpticsDetails(ev, i)
          + `</div>`;
      });
      html += '</div>';
    }

    // —— 光线信息 ——
    html += `<div class="pgroup">光线信息</div>`;
    html += `<div class="ray-kv"><span>光源</span><span>${escHtml(srcName)}（第 ${r.src + 1} 个，第 ${r.idx + 1} 条）</span></div>`;
    html += `<div class="ray-kv"><span>出射亮度</span><span>${b0.toFixed(4)}</span></div>`;
    html += `<div class="ray-kv"><span>${r.escaped ? '当前亮度' : '终止前亮度'}</span><span>${r.brightness.toFixed(4)}（${(rel * 100).toFixed(1)}%）</span></div>`;
    html += `<div class="ray-kv"><span>波长</span><span>${r.wavelength !== undefined ? r.wavelength + ' nm' : '—'}</span></div>`;
    html += `<div class="ray-kv"><span>路径</span><span>${nSeg} 段 · 经过 ${evs.length} 个元件</span></div>`;
    html += `<div class="ray-kv"><span>终点</span><span>${escHtml(endText)}</span></div>`;
    html += `<div class="ray-kv"><span>末态偏振</span><span><span class="poldot" style="background:rgb(${polEnd.rgb.join(',')})"></span>${escHtml(polEnd.text)}</span></div>`;
    html += `<div class="ray-tip">点击上方元件卡片可直接选中该元件；点击画布上另一条光线可切换。</div>`;

    el.innerHTML = html;
    el.style.display = 'block';
    setPropsVisible(false);
    rayPanelKey = key;
    rayPanelObjs = evs.map(ev => ev.obj);
    if (!el._rayBound) {
      el._rayBound = true;
      el.oninput = e => {
        const t = e.target, data = t.dataset;
        if (!data || data.layer === undefined) return;
        const layer = selectedRay()?.events[data.event]?.louver?.layers[data.layer];
        if (layer) t.nextElementSibling.textContent = wallReading(layer, Number(t.value));
      };
      el.onclick = (e) => {
        let node = e.target;
        while (node && node !== el) {
          const ds = node.dataset || {};
          if (ds.wall) return;
          if (ds.act === 'clearRay') { clearRaySel(true); return; }
          if (ds.ev !== undefined && ds.ev !== '') {
            const obj = rayPanelObjs[Number(ds.ev)];
            if (obj) {
              const raw = (O && O.unwrap3) ? O.unwrap3(obj) : obj;
              setTool('select');
              select(raw);
              render();
            }
            return;
          }
          node = node.parentNode;
        }
      };
    }
  }

  // 命中点编号标记：①②③…（2D 传 w2s，3D 传透视投影）
  function drawRayEventMarks(evs, proj) {
    for (let i = 0; i < evs.length; i++) {
      const ev = evs[i];
      if (!ev.point) continue;
      const P = proj(ev.point);
      if (!P) continue;
      ctx.beginPath(); ctx.arc(P.x, P.y, 8.5, 0, 2 * Math.PI);
      ctx.fillStyle = T().select; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#ffffff'; ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px "Segoe UI", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), P.x, P.y + 0.5);
    }
  }

  // 选中光线的加粗高亮 + 经过元件的编号标记（2D 与 3D 共用同一套样式）
  function drawSelectedRay() {
    const is3 = is3dView();
    if (!is3) {
      const vm = state.settings.mode || 'rays';
      if (vm !== 'rays' && vm !== 'extended') return;   // 成像/观察者模式不画光线
    }
    const r = selectedRay();
    if (!r) return;
    if (is3) {
      const V = (typeof window !== 'undefined') ? window.View3D : null;
      if (!V || !V.project || !V.segEnds) return;
      const lim = rayLimOf(V);
      const pts = r.points || [];
      const segs = [];
      for (let k = 0; k + 1 < pts.length; k++) {
        const sg = raySeg3(V, O.segmentStart(r,k), pts[k + 1], lim);
        if (sg) segs.push(sg);
      }
      if (!segs.length) return;
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.globalAlpha = 0.38;
      ctx.strokeStyle = T().select;
      ctx.lineWidth = 8;
      ctx.beginPath();
      for (const [A, B] of segs) { ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); }
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const [A, B] of segs) { ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); }
      ctx.stroke();
      drawRayEventMarks(r.events || [], (p) => V.project(p, W, H));
      ctx.restore();
      return;
    }
    const pts = rayPts(r).map(w2s);
    const traceSelection = () => {
      ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        const exit = r.events?.[i-2]?.louver?.exit;
        if (exit) { const a = w2s(exit); ctx.moveTo(a.x,a.y); }
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.stroke();
    };
    if (pts.length < 2) return;
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.globalAlpha = 0.38;
    ctx.strokeStyle = T().select;
    ctx.lineWidth = 8;
    traceSelection();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    traceSelection();
    drawRayEventMarks(r.events || [], w2s);
    ctx.restore();
  }

  function updateHint() {
    const el = document.getElementById('hint');
    if (!el) return;
    if (is3dView()) {
      if (state.tool === 'rayProbe') {
        const r = selectedRay();
        if (r) {
          const names = (r.events || []).map(ev => objLabel(ev.obj));
          el.innerHTML = `光线探测器：已选中 <span class="sel">#${r.src + 1}-${r.idx + 1}</span> · 经过 ${names.length} 个元件${names.length ? '：' + names.map(escHtml).join(' → ') : ''} · 右侧看详情 · <b>右键拖</b>旋转 · <b>中键/空格拖</b>平移 · 点击另一条切换 · <b>Esc</b> 退出`;
        } else {
          el.innerHTML = '光线探测器：<b>点击 3D 画面中的一条光线</b>查看它的信息与经过的全部元件 · <b>右键拖</b>旋转 · <b>中键/空格拖</b>平移 · <b>滚轮</b>缩放 · <b>Esc</b> 退出';
        }
        return;
      }
      if (PANEL_TYPES.includes(state.tool)) {
        el.textContent = TYPES[state.tool].label + ' · 在 z=0 平面上点击' + (state.pending ? '第二个端点' : '第一个端点') +
          ' · Shift 横平竖直 · Esc 取消';
        return;
      }
      const n = state.selection.length;
      const piv = n
        ? `已选中 <span class="sel">${n > 1 ? n + ' 个元件' : TYPES[state.selection[0].type].label}</span> · 旋转中心＝<b>选区中心</b>`
        : '未选中元件：旋转中心＝画面中心';
      el.innerHTML = `<b>3D 视图</b> · <b>右键拖</b>旋转 · <b>中键拖</b>（或空格/Alt+左键）平移 · <b>滚轮</b>缩放 · <b>左键</b>点选 / 空白处拖出框选 · ${piv}`;
      return;
    }
    if (state.tool === 'select') {
      if (state.selection.length > 1) {
        el.innerHTML = `已选中 <span class="sel">${state.selection.length} 个元件</span> · 拖动任意一个可<b>整体移动</b>（按住 <b>Shift</b> 横平竖直） · 右侧「对齐」可排列 · <b>Ctrl+D</b> 复制 · <b>Del</b> 删除`;
      } else if (state.selected) {
        const t = state.selected.type;
        const rotTip = (t === 'pointSource' || t === 'angleSource') ? ' · 拖<b>黄色方块</b>旋转' : '';
        el.innerHTML = `已选中 <span class="sel">${TYPES[t].label}</span> · 拖动移动（按住 <b>Shift</b> 横平竖直）${rotTip} · 右侧可改坐标/参数 · 方向键微调 · <b>Ctrl+D</b> 复制 · <b>Del</b> 删除`;
      } else {
        const mode = state.settings.mode || 'rays';
        const modeTip = {
          rays: '',
          extended: ' · <b>延长线</b>：橙色虚线是反向延长（交点＝虚像），灰点线是被挡住后本该去的方向',
          images: ' · <b>全部像点</b>：黄＝实像，橙＝虚像，灰＝虚物',
          observer: ' · <b>观察者</b>：拖动蓝圆移动瞳孔，拖右侧红方块改瞳孔半径',
        }[mode] || '';
        el.innerHTML = `选择模式：<b>点击</b>选中 · <b>Shift+点击</b> 加选 · 空白处<b>拖动框选</b> · <b>中键/右键</b>拖动平移 · 滚轮缩放 · <b>Ctrl+Z</b> 撤销${modeTip}`;
      }
    } else if (state.tool === 'rayProbe') {
      const vm = state.settings.mode || 'rays';
      if (vm !== 'rays' && vm !== 'extended') {
        el.innerHTML = '光线探测器：当前视图模式不画光线，请先把右侧「视图模式」切回 <b>光线</b> 或 <b>延长线</b>，再点击一条光线 · <b>Esc</b> 退出';
        return;
      }
      const r = selectedRay();
      if (r) {
        const names = (r.events || []).map(ev => objLabel(ev.obj));
        el.innerHTML = `光线探测器：已选中 <span class="sel">#${r.src + 1}-${r.idx + 1}</span> · 经过 ${names.length} 个元件${names.length ? '：' + names.map(escHtml).join(' → ') : ''} · 右侧看详情 · 点击另一条切换 · <b>Esc</b> 退出`;
      } else {
        el.innerHTML = '光线探测器：<b>点击画布上的一条光线</b>查看它的信息与经过的全部元件 · <b>Esc</b> 退出';
      }
    } else {
      el.innerHTML = `放置 <b>${TYPES[state.tool].label}</b>：${placementHint(state.tool)} · <b>Esc</b> 取消`;
    }
  }

  /* ===================== 视图模式渲染 =====================
     rays     原始光线
     extended 每段前后无限延长（橙＝反向延长→虚像方向；灰点＝被挡住后本该去的方向）
     images   只画像点：黄＝实像、橙＝虚像、灰＝虚物
     observer 只画进入瞳孔的光线 + 蓝虚线视线 + 像点 */
  // 视图模式用色同样走主题。注意：这里必须是「不带 alpha 的颜色」，
  // 透明度一律由 drawInfinite 的 alpha 参数给，否则两层 alpha 相乘会把线压到看不见。
  function modeColor(key) {
    const t = T();
    return css(t[key] || t.ray);
  }

  // 从 p 沿 dir 无限延伸（按视口尺寸截断，避免超大坐标）
  function drawInfinite(p, dir, color, dash, width, alpha) {
    if (!isFinite(dir.x) || !isFinite(dir.y)) return;
    const span = ((W + H) / Math.max(1e-6, state.cam.scale)) * 1.5 + 200;
    const A = w2s(p);
    const B = w2s({ x: p.x + dir.x * span, y: p.y + dir.y * span });
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    if (alpha !== undefined) ctx.globalAlpha = alpha;
    ctx.setLineDash(dash || [5, 4]);
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 1;
    ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
    ctx.restore();
  }

  /* 光线的可绘制折线。引擎为了不产生超大坐标，把"射向无穷远"的那一段截在 FAR 处；
     缩放拉小时这段就在画面中间凭空断掉（看起来像光线自己消失了）。
     原版是按画布尺寸把这一束延长到"一定出画面"，这里照做：
     终点取 max(引擎给的段长, 从起点到视口对角的距离)，任何缩放下都盖满可见区域。 */
  function rayPts(ray) {
    const pts = ray.points || [];
    if (!ray.escaped || pts.length < 2) return pts;
    const p0 = O.segmentStart(ray,pts.length - 2), p1 = pts[pts.length - 1];
    const dx = p1.x - p0.x, dy = p1.y - p0.y;
    const l = Math.hypot(dx, dy);
    if (!(l > 1e-9)) return pts;
    const A = w2s(p0);
    const needPx = Math.abs(A.x - W / 2) + Math.abs(A.y - H / 2) + W + H;
    const need = (needPx * 1.2 + 100) / Math.max(1e-6, state.cam.scale);
    const len = Math.max(l, need);
    return pts.slice(0, -1).concat([{ x: p0.x + dx / l * len, y: p0.y + dy / l * len }]);
  }

  /* ===================== 正确亮度：浮点光层 =====================
     原版这块用 WebGL 浮点纹理做加法累加。这里用同一套思路在 CPU 上实现：
       1) 把每条光线按线段光栅化进一个 Float32 的 RGB 缓冲（纯加法，允许 >1）
       2) 按 colorMode 做色调映射 + gamma（toneMapColor 是纯函数，可单测）
       3) 深色主题用加法混合叠回画布；浅色主题改用"吸墨"（同色相、亮度当不透明度）
     好处：不依赖 WebGL；坏处：纯 CPU，所以只对实际写过的包围盒做色调映射。 */
  const LIGHT_SUB = 4;      // 每条线拆成 4 条亚像素线做抗锯齿

  let lightBuf = null, lightW = 0, lightH = 0;
  let lightImage = null, lightCanvas = null, lightCtx = null;
  const lightBox = { x0: 0, y0: 0, x1: -1, y1: -1 };
  const lightTmp = new Float32Array(4);

  function isCorrectBrightness() { return !!state.settings.correctBrightness; }

  function effectiveColorMode() {
    if (!isCorrectBrightness()) return 'default';
    const m = state.settings.colorMode;
    return ['linear', 'linearRGB', 'reinhard', 'colorizedIntensity'].indexOf(m) >= 0 ? m : 'linear';
  }

  function ensureLightBuf(w, h) {
    if (!lightBuf || lightW !== w || lightH !== h) {
      lightBuf = new Float32Array(w * h * 3);
      lightW = w; lightH = h;
      if (typeof document !== 'undefined' && document.createElement) {
        lightCanvas = document.createElement('canvas');
        lightCanvas.width = w; lightCanvas.height = h;
        lightCtx = lightCanvas.getContext && lightCanvas.getContext('2d');
        lightImage = lightCtx && lightCtx.createImageData ? lightCtx.createImageData(w, h) : null;
      }
    } else {
      lightBuf.fill(0);
    }
    lightBox.x0 = w; lightBox.y0 = h; lightBox.x1 = -1; lightBox.y1 = -1;
  }

  // Liang–Barsky：把屏幕线段裁到 [0,w]×[0,h]
  function clipSeg(x0, y0, x1, y1, w, h) {
    let t0 = 0, t1 = 1;
    const dx = x1 - x0, dy = y1 - y0;
    const p = [-dx, dx, -dy, dy];
    const q = [x0, w - x0, y0, h - y0];
    for (let i = 0; i < 4; i++) {
      if (p[i] === 0) { if (q[i] < 0) return null; continue; }
      const r = q[i] / p[i];
      if (p[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
      else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
    return { x0: x0 + t0 * dx, y0: y0 + t0 * dy, x1: x0 + t1 * dx, y1: y0 + t1 * dy };
  }

  function addLightPixel(ix, iy, r, g, b) {
    if (ix < 0 || iy < 0 || ix >= lightW || iy >= lightH) return;
    const o = (iy * lightW + ix) * 3;
    lightBuf[o] += r; lightBuf[o + 1] += g; lightBuf[o + 2] += b;
    if (ix < lightBox.x0) lightBox.x0 = ix;
    if (ix > lightBox.x1) lightBox.x1 = ix;
    if (iy < lightBox.y0) lightBox.y0 = iy;
    if (iy > lightBox.y1) lightBox.y1 = iy;
  }

  function addLightLine(x0, y0, x1, y1, r, g, b) {
    const seg = clipSeg(x0, y0, x1, y1, lightW, lightH);
    if (!seg) return;
    const dx = seg.x1 - seg.x0, dy = seg.y1 - seg.y0;
    const len = Math.max(Math.abs(dx), Math.abs(dy));
    if (!(len > 1e-6)) return;
    const ux = dx / len, uy = dy / len;
    const px = -uy, py = ux;              // 法线方向（亚像素偏移用）
    const sub = 1 / LIGHT_SUB;
    const rr = r * sub, gg = g * sub, bb = b * sub;
    const steps = Math.ceil(len) + 1;
    for (let k = 0; k < LIGHT_SUB; k++) {
      const off = (k + 0.5) / LIGHT_SUB - 0.5;
      let x = seg.x0 + px * off, y = seg.y0 + py * off;
      for (let i = 0; i <= steps; i++) {
        addLightPixel(Math.floor(x), Math.floor(y), rr, gg, bb);
        x += ux; y += uy;
      }
    }
  }

  // 色调映射 + 合成。返回 true 表示真的画了东西
  function toneMapLightLayer(mode, invert) {
    if (lightBox.x1 < lightBox.x0 || !lightCtx || !lightImage) return false;
    const x0 = Math.max(0, lightBox.x0), y0 = Math.max(0, lightBox.y0);
    const x1 = Math.min(lightW - 1, lightBox.x1), y1 = Math.min(lightH - 1, lightBox.y1);
    if (x1 < x0 || y1 < y0) return false;
    const data = lightImage.data;
    const c = lightTmp;                  // 复用一个四元组，避免每像素分配数组
    for (let y = y0; y <= y1; y++) {
      let o = (y * lightW + x0) * 3;
      let p = (y * lightW + x0) * 4;
      for (let x = x0; x <= x1; x++, o += 3, p += 4) {
        const r = lightBuf[o], g = lightBuf[o + 1], b = lightBuf[o + 2];
        if (r === 0 && g === 0 && b === 0) { data[p + 3] = 0; continue; }
        O.toneMapInto(c, mode, r, g, b);
        if (invert) {
          /* 浅色底：白纸上没法"发光"（加光只会更白），所以改成"吸墨"语义：
             保留色调、亮度越大越深、用亮度当不透明度。直接反相会把色相也反过来
             （橙光会变成蓝色），所以这里显式归一化色相再压暗。 */
          const m2 = Math.max(c[0], c[1], c[2]);
          const k = m2 > 1e-6 ? 1 / m2 : 0;
          const dark = 0.25 + 0.45 * Math.min(1, m2);
          data[p] = (c[0] * k * dark * 255) | 0;
          data[p + 1] = (c[1] * k * dark * 255) | 0;
          data[p + 2] = (c[2] * k * dark * 255) | 0;
          data[p + 3] = ((m2 > 1 ? 1 : m2) * 255) | 0;
        } else {
          data[p] = (c[0] * 255) | 0;
          data[p + 1] = (c[1] * 255) | 0;
          data[p + 2] = (c[2] * 255) | 0;
          data[p + 3] = ((c[3] > 1 ? 1 : c[3]) * 255) | 0;
        }
      }
    }
    lightCtx.clearRect(0,0,lightW,lightH); // 转动后不保留上帧包围盒以外的残影
    lightCtx.putImageData(lightImage, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    ctx.save();
    ctx.globalCompositeOperation = invert ? 'source-over' : 'lighter';
    ctx.globalAlpha = 1;
    ctx.drawImage(lightCanvas, 0, 0, W, H);
    ctx.restore();
    return true;
  }

  // 正确亮度模式下的光线绘制：先累加进浮点光层，再一次性色调映射
  function drawRaysInLightLayer(mode, V, lim) {
    ensureLightBuf(Math.max(1, Math.round(W)), Math.max(1, Math.round(H)));
    const baseGlobal = scaled(T().ray);
    // 引导线是少量抽样的路径标注。保留光层中的真实能量，另用虚线勾出位置。
    const guides = V && state.settings.lcdView === 'guide' && lastResult.lcd ? [] : null;
    const stats = visibleSegments(V, lim, (a,b,part,rel,index,ray) => {
      if (guides && ray.lcdGuide) guides.push([a,b,part]);
      let base = baseGlobal;
      if (state.settings.polColor && part.S) base = scaledRGB(O.polColorOf(part.S).rgb.map(v => v / 255));
      else if (state.settings.simulateColors) base = scaledRGB(O.wavelengthToColor(part.wavelength,1,false));
      const col = O.rayLinearColor(base, rayRelCorrect(part) * 2 ** (state.settings.rayExposure || 0));
      if (col) addLightLine(a.x,a.y,b.x,b.y,col[0],col[1],col[2]);
    },true);
    toneMapLightLayer(mode, state.settings.theme === 'light');
    if (guides?.length) {
      ctx.save();
      ctx.setLineDash([5,4]); ctx.lineWidth = 1; ctx.globalAlpha = 0.53;
      for (const [a,b,part] of guides) {
        ctx.strokeStyle = rayColor({ ...part, brightness:part.b0 || 1 });
        ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
      }
      ctx.restore();
    }
    return stats;
  }

  // 光层诊断：测试与调参用，看这一帧到底往缓冲里写了多大一片
  function lightLayerInfo() {
    return {
      w: lightW, h: lightH,
      box: { x0: lightBox.x0, y0: lightBox.y0, x1: lightBox.x1, y1: lightBox.y1 },
      lit: lightBox.x1 >= lightBox.x0 && lightBox.y1 >= lightBox.y0,
    };
  }

  /* 圆/椭圆偏振段上的旋向箭头：右旋顺时针 ⟳、左旋逆时针 ⟲。
     只画在足够长且圆度明显的段中点，并偏到光线一侧，避免高密光束糊成一片。
     内部 S3 的正方向物理上是左旋（见 optics.js 的 S3_OF_HAND 注释），所以 S3<0 才是右旋。 */
  function drawRayHandArrow(A, B, S, alpha) {
    const s0 = (S && S[0]) || 0;
    if (!(s0 > 1e-9)) return;
    if (Math.abs(S[3]) / s0 < 0.5) return;
    const len = Math.hypot(B.x - A.x, B.y - A.y);
    if (len < 36) return;
    const c = O.polColorOf(S).rgb;
    const nx = -(B.y - A.y) / len, ny = (B.x - A.x) / len;
    const cx = (A.x + B.x) / 2 + nx * 9, cy = (A.y + B.y) / 2 + ny * 9;
    drawHandArrow(cx, cy, 5.5, S[3] <= 0 ? 1 : -1,
      `rgb(${c[0]},${c[1]},${c[2]})`, 4.2, Math.max(0.35, Math.min(0.95, alpha)));
  }

  function drawSolidRays(V = null, lim = Infinity) {
    const mode = effectiveColorMode();
    if (mode !== 'default') return drawRaysInLightLayer(mode, V, lim);
    ctx.save();
    ctx.lineWidth = 1.3; ctx.lineCap = 'round'; ctx.globalAlpha = 1;
    const stats = visibleSegments(V, lim, (a,b,part,rel) => {
      ctx.strokeStyle = rayColor(part);
      ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
      if (state.settings.polColor && part.S) drawRayHandArrow(a,b,part.S,0.05+0.93*Math.min(1,rel));
    },true);
    ctx.restore();
    return stats;
  }

  function drawRayExtensions() {
    const cutoff = state.settings.cutoff;
    /* 只对「发生交互之后」的段画反向延长：
       第 0 段是光源直接射出的一段，它的反向延长会从光源朝四面八方铺满整个画布，
       除了糊屏没有任何信息量（原版同样跳过 isNew 的段）。 */
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1;
    for (let i=0; i<lastResult.rays.length; i++) {
      if (!matchesBounces(i)) continue;
      const ray=lastResult.rays[i];
      if (O.relBrightness(ray) < cutoff) continue;
      const segs = O.raySegments(ray);
      for (let i = 0; i < segs.length; i++) {
        const sg = segs[i];
        if (i > 0) {
          // 反向延长：光线「看起来是从哪儿来的」，多条汇聚处即虚像
          drawInfinite(sg.p1, { x: -sg.dir.x, y: -sg.dir.y }, modeColor('extendedRay'), [], 1, 0.18);
        }
        // 正向延长：被挡住之后本该去的方向（逃逸光线已经画到远处，不用再补）
        if (sg.last && !ray.escaped) drawInfinite(sg.p2, sg.dir, modeColor('forwardExtendedRay'), [3, 6], 1, 0.10);
      }
    }
    ctx.restore();
  }

  function drawImageDots(pts) {
    if (!pts || !pts.length) return;
    // 用 source-over 逐个叠加（不用 lighter）：叠加到饱和时颜色仍是本来就该有的
    // 黄/橙/灰，而 lighter 相加会一路冲到白色，实像就分不出颜色了。
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    for (const p of pts) {
      const c = w2s(p);
      const rad = p.type === 'virtualObject' ? 3.2 : 5;
      ctx.globalAlpha = Math.max(0.08, Math.min(0.9, (p.alpha || 0) * 3.5));
      ctx.beginPath(); ctx.arc(c.x, c.y, rad, 0, 2 * Math.PI);
      ctx.fillStyle = css(T()[p.type] || T().realImage);
      ctx.fill();
    }
    ctx.restore();
  }

  // 相邻光线求交 → 像点。pixelTol 用屏幕 5px 换算到世界坐标
  function imagePoints() {
    return O.computeImagePoints(lastResult, {
      pixelTol: 5 / Math.max(1e-6, state.cam.scale),
      includeVirtualObject: true,
    });
  }

  function drawObservedView() {
    const ob = state.settings.observer;
    if (!ob) return;
    const res = O.computeObserved(lastResult, ob, { pixelTol: 5 / Math.max(1e-6, state.cam.scale) });
    for (const s of res.seen) {
      if (s.infinite) {
        drawInfinite(s.from, s.dir, modeColor('observedRay'), [6, 5], 1, 0.18);
      } else {
        const A = w2s(s.from), B = w2s(s.to);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.18;
        ctx.setLineDash([6, 5]);
        ctx.strokeStyle = modeColor('observedRay');
        ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
        ctx.restore();
      }
    }
    drawImageDots(res.images);
  }

  function drawObserver() {
    const ob = state.settings.observer;
    if (!ob) return;
    const c = w2s(ob); const r = Math.max(3, ob.r * state.cam.scale);
    ctx.save();
    ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, 2 * Math.PI);
    ctx.fillStyle = css(T().observedRay, 0.18); ctx.fill();
    ctx.strokeStyle = css(T().observedRay, 0.95); ctx.lineWidth = 1.6; ctx.stroke();
    // 瞳孔中心
    ctx.beginPath(); ctx.arc(c.x, c.y, 2, 0, 2 * Math.PI);
    ctx.fillStyle = css(T().observedRay, 0.9); ctx.fill();
    // 半径手柄（红色方块）
    ctx.beginPath(); ctx.rect(c.x + r - 4.5, c.y - 4.5, 9, 9);
    ctx.fillStyle = T().select; ctx.fill();
    ctx.strokeStyle = T().handleInk; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.restore();
  }

  function fmtCutoff(v) {
    if (!(v > 0)) return '0';
    const e = Math.log10(v);
    return Math.abs(e - Math.round(e)) < 0.05 ? '1e' + Math.round(e) : v.toExponential(1);
  }

  /* 把「相对截断」翻译成人能直接判断的话：百分比 + 大约能追几次 4% 反射。
     4% 是空气—玻璃单界面近法向的反射率，也是这套场景里最常见的衰减步长。 */
  function cutoffHint(v) {
    if (!(v > 0)) return '不截断';
    const pct = v * 100;
    const pctStr = pct >= 0.01 ? pct.toFixed(2) + '%' : pct.toExponential(1) + '%';
    const k = Math.floor(Math.log(v) / Math.log(0.04));
    const ks = k >= 1 ? `，约能追到第 ${k} 次 4% 反射` : '，一次 4% 反射就被截掉';
    return `衰减到原始光强的 ${fmtCutoff(v)}（${pctStr}）以下就不再追踪${ks}`;
  }

  /* 截断行下面的小字：直接回答「这个滑块现在到底有没有起作用」。
     无损场景（演示场景的理想透镜 + 理想镜）里每条光线的亮度都等于出射亮度，
     任何阈值都截不掉东西 —— 那不是滑块坏了，是没有可截的光。 */
  function updateCutoffNote() {
    const el = document.getElementById('covNote');
    if (!el) return;
    const cut = state.settings.cutoff;
    const pruned = (lastResult && lastResult.pruned) || 0;
    const total = (lastResult && lastResult.rays.length) || 0;
    const k = cut > 0 ? Math.floor(Math.log(cut) / Math.log(0.04)) : 99;
    const depth = k >= 1 ? `追到第 ${k} 次 4% 反射` : '一次 4% 反射就截掉';
    let txt;
    if (!total) txt = depth;
    else if (!pruned) txt = `${depth} · 没有更弱的杂光`;
    else txt = `${depth} · 已截断 ${pruned} 条分支`;
    if (el.textContent !== txt) el.textContent = txt;
  }

  /* 光线预算打满的告警：与「亮度截断」是两回事。
     截断是用户主动调滑块丢弱光（上面那行小字）；预算是引擎的硬上限，
     默认 20000 条，先入先出下被丢的是**后入队的深层分支**，
     画面表现为「毫无规律地缺一片杂光」。不告诉用户就会被当成渲染 bug。 */
  function updateBudgetNote(res) {
    const el = document.getElementById('budgetNote');
    if (!el) return;
    const left = (res && res.truncated) || 0;
    if (!left) {
      if (el.style.display !== 'none') el.style.display = 'none';
      if (el.textContent) el.textContent = '';
      return;
    }
    const budget = (res && res.budget) || state.settings.maxRays || 20000;
    const txt = `⚠ 已达 ${budget} 条光线预算，还有 ${left} 条深层分支未追——请降低射线密度或调高亮度截断`;
    if (el.textContent !== txt) el.textContent = txt;
    // CSS 里默认 display:none，这里必须用行内样式显式盖掉，不能用 '' 兜
    if (el.style.display !== 'block') el.style.display = 'block';
  }

  /* 当前模式生效的射线密度（原版 rayDensity getter 的等价物） */
  function activeDensity() {
    const m = state.settings.mode || 'rays';
    return (m === 'rays' || m === 'extended')
      ? (state.settings.rayModeDensity ?? 0.1)
      : (state.settings.imageModeDensity ?? 1);
  }
  function setActiveDensity(v) {
    v = Math.max(0.02, Math.min(1, v));
    const m = state.settings.mode || 'rays';
    if (m === 'rays' || m === 'extended') state.settings.rayModeDensity = v;
    else state.settings.imageModeDensity = v;
    state.settings.rayDensity = v;
    return v;
  }

  function is3dView() { return (state.settings.view || '2d') === '3d'; }
  function isEyeView() { return is3dView() && !!state.settings.eyeActive && !!eyeUI; }

  /* 3D 的旋转中心 = 当前选区的中心（多个元件取各自锚点的平均）。
     没有选区时交回 null，退回"绕目标点转"的默认转盘行为。
     用锚点而不是包围盒中心：锚点是元件自己的定位点，拖动/改参数时稳定，
     不会因为某个弧稍微鼓一点就把旋转中心拽偏。 */
  function syncPivot3() {
    const V = (typeof window !== 'undefined') ? window.View3D : null;
    if (!V) return;
    if (!is3dView() || !state.selection.length) { V.setPivot(null); return; }
    let x = 0, y = 0, z = 0, n = 0;
    for (const o of state.selection) {
      let c = null, p = null;
      try { c = O.center2d(o); } catch (err) { c = null; }
      if (!c) continue;
      try { p = O.P3(o, c); } catch (err) { p = null; }
      if (!p) continue;
      x += p.x; y += p.y; z += (p.z || 0); n++;
    }
    V.setPivot(n ? { x: x / n, y: y / n, z: z / n } : null);
  }

  let trace3Key = null, trace3Res = null, restoreSpace = null;

  /* 3D 视图：与 2D 共用同一份 state.objects 与同一个引擎，只换相机与渲染。
     追踪走 O.trace3()，它内部只是把发射/求交/交互换成升维实现，主循环是同一个。 */
  function showLCDComparison(s, grids) {
    const panel = document.getElementById('lcdCompare');
    if (!panel) return;
    const grid = grids[0];
    panel.hidden = grids.length !== 1 || !grid.full;
    if (panel.hidden) return;
    const o = state.objects.find(x => x.type === 'lcdSource');
    const frame = O.panelFrame(o, true);
    const draw = (id, points, energy) => {
      const el = document.getElementById(id);
      el.width = grid.cols; el.height = grid.rows;
      const aspect = frame.width / Math.max(0.01, frame.height);
      el.style.aspectRatio = String(aspect);
      el.style.maxWidth = 'min(100%, ' + (144 * aspect) + 'px)';
      const g = el.getContext('2d');
      g.fillStyle = '#000'; g.fillRect(0, 0, grid.cols, grid.rows);
      let max = 0;
      if (energy) for (const p of points) max = Math.max(max, p.power);
      for (const p of points) {
        const x = Math.floor((p.v + 0.5) * grid.cols), y = Math.floor((p.u + 0.5) * grid.rows);
        const scale = energy ? 255 * Math.sqrt(p.power / (max || 1)) / Math.max(1, ...p.color) : 1;
        g.fillStyle = 'rgb(' + p.color.map(c => Math.round(c * scale)).join(',') + ')';
        g.fillRect(x, y, 1, 1);
      }
    };
    draw('lcdInput', o.brightness > 0 ? grid.points : [], false);
    draw('lcdOutput', s.points, true);
  }

  let dockResult = null;
  function updateLCDDock(result) {
    const dock = document.getElementById('lcdDock');
    if (!dock) return;
    dock.style.display = result?.lcd ? '' : 'none';
    if (!result?.lcd) { dockResult = null; return; }
    const s = result.lcd, view = document.getElementById('lcdView');
    if (view) view.value = state.settings.lcdView || 'all';
    if (result === dockResult) return;
    dockResult = result;
    const coverage = document.getElementById('lcdCoverage'), counts = document.getElementById('lcdCounts');
    if (coverage) coverage.textContent = '已命中像点 ' + s.lit + ' / ' + s.cells + '　发射 ' + s.emitted;
    if (counts) {
      const clipped = state.objects.filter(o => o.type === 'lcdSource').map(o => O.lcdGrid(o, state.settings, true));
      showLCDComparison(s, clipped);
      const sampling = clipped.map(g => g.count + (g.count < g.requested ? '（预算限采）' : '')).join('、');
      counts.textContent = '汇聚 ' + s.focused + ' · 未汇聚 ' + s.stray + '（绕板 ' + s.missed + '）· 终止 ' + s.blocked +
        '\n每点方向 ' + sampling + (state.settings.emit3d === false ? ' · 仅中剖面' : ' · 全空间统计');
    }
    // 薄膜贴在板上时容易互相遮挡，允许按名称直接选中，勾选框独立切换膜片。
    const list = document.getElementById('lcdElements');
    if (!list) return;
    list.innerHTML = '';
    const names = { lcdSource: 'LCD', controlFilm: '控光', louver: '百叶', windowFilm: '开窗' };
    for (const o of state.objects) {
      if (!names[o.type]) continue;
      const wrap = document.createElement('span');
      if (o.type === 'controlFilm' || o.type === 'windowFilm') {
        const cb = document.createElement('input');
        cb.type = 'checkbox'; cb.checked = o.enabled; cb.disabled = !!o.locked;
        cb.title = '启用' + objLabel(o);
        cb.onchange = () => { o.enabled = cb.checked; pushHistory(); renderProps(); render(); };
        wrap.appendChild(cb);
      }
      const b = document.createElement('button');
      b.textContent = names[o.type]; b.title = objLabel(o);
      b.onclick = () => {
        state.pending = null; setTool('select'); select(o); render();
        const right = document.getElementById('right');
        if (right) right.scrollTop = 0;
      };
      wrap.appendChild(b); list.appendChild(wrap);
    }
  }

  function render3d() {
    const V = typeof window !== 'undefined' ? window.View3D : null;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = T().canvasBg; ctx.fillRect(0, 0, W, H);
    if (!V) return;
    O.resolveExpressions(state.objects, state.scope);
    state.settings.rayDensity = activeDensity();
    if (isEyeView()) {
      updateBounceBar(null);
      if (eyeUI.sync()) return;
    }
    // 相机环绕不需要重算光线：场景与参数没变就复用上一次的 3D 追踪结果
    const key = JSON.stringify([
      state.objects, state.settings.rayDensity, state.settings.mode,
      state.settings.cutoff, state.settings.simulateColors,
      state.settings.defaultWavelength, state.settings.maxDepth,
      state.settings.emit3d, state.settings.coneFactor, state.settings.maxRays,
      state.settings.polRealistic, state.settings.sourceWavelengths,
    ]);
    if (trace3Key !== key || !trace3Res) {
      trace3Res = O.trace3({ objects: state.objects, settings: state.settings, scope: state.scope });
      trace3Key = key;
    }
    const res = trace3Res;
    updateLCDDock(res);
    lastResult = res;
    updateBounceBar(res);
    updateLouverStats(res);
    updateCutoffNote();
    updateBudgetNote(res);
    renderRayPanel();
    V.enabled = true;
    /* 旋转中心恒等于选中元件的中心：每帧重算，元件被改坐标/拖动/撤销后中心立刻跟上。
       代价是每个选中元件一次 center2d + P3（纯算术），远小于追踪本身。 */
    syncPivot3();
    V.render({
      ctx, W, H, objects: state.objects, theme: T(), result: res, settings: state.settings,
      filterRays: filteringPaths(),
      eye: isEyeView() ? state.settings.eye : null,
      eyeGuides: isEyeView() ? eyeUI.result?.guides[eyeUI.result.current] : null,
      preview: PANEL_TYPES.includes(state.pending?.type) ? state.pending.obj : null,
      selected: state.selection, hover: state.hover, box: state.box3,
      drawRays: lim => {
        const count = drawSolidRays(V,lim);
        const info = document.getElementById('rayStats3');
        const toggle = document.getElementById('rayMatch3');
        if (toggle) toggle.textContent = state.settings.emit3d === false ? '恢复空间发光' : '对照 2D 光扇';
        const cone = document.getElementById('coneRow');
        if (cone) cone.style.display = state.settings.emit3d !== false
          && state.objects.some(o => ['pointSource','angleSource'].includes(o.type) && o.spreadH !== 0) ? '' : 'none';
        if (info) info.textContent = (state.settings.emit3d === false ? '中剖面' : '空间')
          + ' · 显示 ' + count.paths + ' / ' + res.rays.length + ' 条路径'
          + (res.lcd && state.settings.lcdView === 'guide' ? ' · 引导线示意' : '');
      },
    });
    drawSelectedRay();       // 光线探测器：选中光线加粗高亮 + 命中点编号（透视投影）

    /* 拖拽会连续改相机角度，让下拉跟上：不重建 DOM，只改值。
       角度一旦离开预设就显示「自由」，用户不会以为还停在「侧视」上。 */
    const ps = document.getElementById('camPreset');
    if (ps && V.PRESETS) {
      let cur = 'free';
      for (const k in V.PRESETS) {
        const p = V.PRESETS[k];
        if (Math.abs(V.cam.yaw - p[0]) < 1e-6 && Math.abs(V.cam.pitch - p[1]) < 1e-6) { cur = k; break; }
      }
      if (ps.value !== cur) ps.value = cur;
    }
    updateHint();
  }

  function syncViewTabs() {
    const box = document.getElementById('viewTabs');
    if (!box || !box.querySelectorAll) return;
    const cur = isEyeView() ? 'eye' : is3dView() ? '3d' : '2d';
    const btns = box.querySelectorAll('button');
    for (let i = 0; i < btns.length; i++) {
      const b = btns[i];
      if (b.dataset && b.dataset.view === cur) b.classList.add('on');
      else b.classList.remove('on');
    }
  }

  function bindViewTabs() {
    const box = document.getElementById('viewTabs');
    if (!box || !box.querySelectorAll) return;
    const btns = box.querySelectorAll('button');
    for (let i = 0; i < btns.length; i++) {
      const b = btns[i];
      if (b.addEventListener) b.addEventListener('click', () => setView((b.dataset && b.dataset.view) || '2d'));
    }
  }

  function setView(v) {
    eyeUI?.scan?.hide();
    if (restoreSpace && v !== '3d') endSlice();
    state.settings.eyeActive = v === 'eye' && !!eyeUI;
    state.settings.view = v === '3d' || v === 'eye' ? '3d' : '2d';
    if (isEyeView()) {
      state.pending = null; state.drag = null; state.box = null;
      setTool('select');
    }
    if (typeof window !== 'undefined' && window.View3D) {
      window.View3D.enabled = is3dView();
      // 进入 3D 时自动取景，场景在纵深上分布开也不会跑出画框
      if (is3dView()) window.View3D.fit(state.objects);
    }
    state.hover = null;
    state.box3 = null;
    syncPivot3();
    syncViewTabs();
    sync3dControls();
    // 属性面板里「3D 纵深 / 姿态」只在 3D 下展开，切换时得重画
    renderProps();
    updateHint();
    render();
  }

  /* 3D 视角预设。侧视 = 相机正对 2D 平面，画面上元件的位置与 2D 画布逐点重合。 */
  function endSlice() {
    if (!restoreSpace) return;
    const s = state.settings;
    s.emit3d = true; s.lcdView = restoreSpace.view;
    Object.assign(window.View3D.cam, restoreSpace.cam);
    const cb = document.getElementById('emit3d');
    if (cb) cb.checked = true;
    restoreSpace = null; trace3Res = null;
  }
  function setCamPreset(name) {
    const V = (typeof window !== 'undefined') ? window.View3D : null;
    if (!V || name === 'free') return;
    V.setPreset(name);
    V.fit(state.objects);
    syncPivot3();
    render();
  }

  /* 3D 视图下明确不起作用的控件：置灰 + 说明。
     与其让用户以为"选了没反应"，不如直接告诉他去哪儿看。 */
  function sync3dControls() {
    const on = is3dView();
    const stat = document.getElementById('stat');
    if (stat) stat.style.display = on ? 'none' : '';
    if (!on) updateLCDDock(null);
    const row = document.getElementById('view3dRow');
    if (row) row.style.display = on ? '' : 'none';
    // 「3D 光源」只在 3D 里有意义（2D 永远是一把光扇）
    const er = document.getElementById('emit3dRow');
    if (er) er.style.display = on ? '' : 'none';
    const cone = document.getElementById('coneRow');
    if (cone) cone.style.display = 'none';
    const dis = (id, why) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.disabled = on;
      el.title = on ? why : '';
    };
    dis('viewMode', '通用像点、延长线与观察者使用 2D 模式。3D 的 LCD 像点在画布右下角切换。');
    for (const id of ['correctBrightness','colorMode']) {
      const element = document.getElementById(id);
      if (element) { element.disabled = false; element.title = ''; }
    }
    const stats3 = document.getElementById('rayCount3');
    if (stats3) stats3.hidden = !on || isEyeView();
    dis('obsX', '观察者视图在 2D 里使用');
    dis('obsY', '观察者视图在 2D 里使用');
    dis('obsR', '观察者视图在 2D 里使用');
  }

  /* 角度光源放置到第二下之前：用虚线把「朝向 + 两条边界」画出来。
     张角正是这时候唯一需要判断的视觉信息，不给预览就得先放好再去面板里改。 */
  function drawAimPreview(obj) {
    const s = state.cam.scale || 1;
    const L = 110 / s;
    const a = sourceAimAngle(obj);
    const half = Math.max(1, Math.min(360, obj.spread ?? 60)) * Math.PI / 360;
    const P = w2s({ x: obj.x, y: obj.y });
    const to = (ang) => w2s({ x: obj.x + Math.sin(ang) * L, y: obj.y + Math.cos(ang) * L });
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = T().sourceDir;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    for (const ang of [a, a - half, a + half]) {
      const Q = to(ang);
      ctx.moveTo(P.x, P.y); ctx.lineTo(Q.x, Q.y);
    }
    ctx.stroke();
    ctx.restore();
  }

  function render(options) {
    if (state.selected?.type === 'controlFilm') document.getElementById('filmChart')?.refresh?.();
    if (!isEyeView()) eyeUI?.hide();
    if (is3dView()) { render3d(); return; }
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = T().canvasBg; ctx.fillRect(0, 0, W, H);
    drawGrid();

    // 先解一遍公式属性，保证几何/绘制/命中看到的是同一份数值
    O.resolveExpressions(state.objects, state.scope);
    state.settings.rayDensity = activeDensity();
    if (!options?.reuseRays || !lastResult) {
      lastResult = O.trace({ objects: state.objects, settings: state.settings, scope: state.scope });
    }
    updateBounceBar(lastResult);
    updateCutoffNote();
    updateBudgetNote(lastResult);
    updateLouverStats(lastResult);
    renderRayPanel();

    const viewMode = state.settings.mode || 'rays';
    /* 玻璃填充画在光线**之下**（原版把玻璃放在 below-light 层，光线叠在它上面），
       否则半平面玻璃那一大片染色会把穿过的光线压暗。其余元件仍画在光线之上。 */
    const GLASS_BG = ['planeInterface', 'circleGlass', 'glassBlock', 'sphericalLens', 'customGlass', 'paramGlass'];
    const paintObj = (obj) => {
      const isSel = isSelected(obj);
      const isHov = obj === state.hover;
      // 玻璃填充可能是半平面那种超大形状，加辉光会把整块阴影重算一遍，直接跳过
      const big = GLASS_BG.indexOf(obj.type) >= 0;
      if (!big && isSel) { ctx.shadowColor = T().selectDim; ctx.shadowBlur = 10; }
      else if (!big && isHov) { ctx.shadowColor = T().hoverFill; ctx.shadowBlur = 8; }
      drawElement(obj, isSel, isHov);
      ctx.shadowBlur = 0;
    };
    for (const obj of state.objects) if (GLASS_BG.indexOf(obj.type) >= 0) paintObj(obj);

    if (viewMode === 'rays') {
      drawSolidRays();
    } else if (viewMode === 'extended') {
      drawRayExtensions();
      drawSolidRays();
    } else if (viewMode === 'images') {
      drawImageDots(imagePoints());
    } else if (viewMode === 'observer') {
      drawObservedView();
    }

    for (const obj of state.objects) if (GLASS_BG.indexOf(obj.type) < 0) paintObj(obj);
    if (state.pending) {
      if (TYPES[state.pending.type].placement === 'aim') drawAimPreview(state.pending.obj);
      ctx.shadowColor = T().selectDim; ctx.shadowBlur = 12; drawElement(state.pending.obj, true, false); ctx.shadowBlur = 0;
    }
    drawSelectedRay();
    if ((state.settings.mode || 'rays') === 'observer') drawObserver();
    for (const obj of state.objects) drawBadges(obj);
    drawDetectorHits();
    fillDetectorReadout();

    // 选中：包围框 + 手柄（多选时只画整体框，不显示单体手柄）
    if (state.selection.length) {
      let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
      for (const o of state.selection) {
        const b = objBounds(o);
        if (!b) continue;
        minx = Math.min(minx, b.minx); miny = Math.min(miny, b.miny);
        maxx = Math.max(maxx, b.maxx); maxy = Math.max(maxy, b.maxy);
      }
      if (isFinite(minx)) {
        const pad = 6 / state.cam.scale;
        const a = w2s({ x: minx - pad, y: miny - pad });
        const c = w2s({ x: maxx + pad, y: maxy + pad });
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = T().selectDim;
        ctx.lineWidth = 1;
        ctx.strokeRect(a.x, a.y, Math.max(1, c.x - a.x), Math.max(1, c.y - a.y));
        ctx.restore();
      }
      if (state.selection.length === 1) {
        for (const h of getHandles(state.selection[0])) {
          const hs = w2s(h.p);
          if (h.k === 'bulge') {
            // 空心圆 = 曲率控制点，可直接拖动改变曲率
            ctx.beginPath();
            ctx.arc(hs.x, hs.y, 7.5, 0, 2 * Math.PI);
            ctx.fillStyle = T().handleFill; ctx.fill();
            ctx.lineWidth = 2.5; ctx.strokeStyle = T().select; ctx.stroke();
            ctx.beginPath(); ctx.arc(hs.x, hs.y, 2, 0, 2 * Math.PI);
            ctx.fillStyle = T().select; ctx.fill();
            continue;
          }
          ctx.beginPath();
          if (h.k === 'rotate') {
            ctx.rect(hs.x - 5, hs.y - 5, 10, 10);
            ctx.fillStyle = T().handle;
          } else {
            ctx.arc(hs.x, hs.y, 5.5, 0, 2 * Math.PI);
            ctx.fillStyle = T().select;
          }
          ctx.fill();
          ctx.lineWidth = 2; ctx.strokeStyle = T().handleInk; ctx.stroke();
        }
      }
    }

    // 框选矩形
    if (state.box) {
      const A = w2s(state.box.a), B = w2s(state.box.b);
      const x = Math.min(A.x, B.x), y = Math.min(A.y, B.y);
      const w = Math.abs(B.x - A.x), h = Math.abs(B.y - A.y);
      ctx.save();
      ctx.fillStyle = T().boxFill;
      ctx.fillRect(x, y, w, h);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = T().boxLine;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
      ctx.restore();
    }

    const st = document.getElementById('stat');
    const pathInfo = filteringPaths() ?
      '显示 '+bounceGroups.counts[state.bounceFilter][state.directionFilter]+' / '+lastResult.rays.length+' 条光路' : '光路 '+lastResult.rays.length;
    if (st) st.textContent = `${pathInfo}  ·  追迹 ${lastResult.rayCount} 段  ·  元件 ${state.objects.length}  ·  ${state.cam.scale.toFixed(2)}×`
      + (autosaveNote ? `  · ${autosaveNote}` : '');
    updateHint();
  }

  /* ---------- 数值输入：支持公式表达式 ---------- */
  const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

  function exprSrc(o, key) {
    const e = o && o._expr && o._expr[key];
    if (!e) return null;
    return (typeof e === 'object') ? e.src : e;
  }

  // 把 "refIndex：表达式意外结束" 变成 "公式有误：表达式意外结束"
  function errText(o, key) {
    const msg = o.error || '公式有误';
    const pre = key + '：';
    return '公式有误：' + (msg.indexOf(pre) === 0 ? msg.slice(pre.length) : msg);
  }

  function fmtNum(v) {
    return (typeof v === 'number' && isFinite(v)) ? (Math.round(v * 100) / 100) : '';
  }

  // 把界面输入写回属性。mul = 界面单位 → 内部单位（度转弧度用 Math.PI/180）
  // 纯数字直接写；含运算/函数则记成公式，追踪前由引擎统一求解。失败把原因写进 o.error。
  function applyNumInput(o, key, raw, mul, clamp, setter) {
    const src = String(raw == null ? '' : raw).trim();
    if (src === '') return false;
    let v;
    if (NUM_RE.test(src)) {
      v = parseFloat(src);
      if (o._expr) delete o._expr[key];
    } else {
      try { v = O.compileExpr(src)(state.scope || {}); }
      catch (e) { o.error = key + '：' + e.message; return false; }
      o._expr = o._expr || {};
      o._expr[key] = (mul && mul !== 1) ? { src: src, mul: mul } : src;
    }
    if (mul && mul !== 1) v = v * mul;
    if (clamp) v = clamp(v);
    if (typeof v !== 'number' || !isFinite(v)) { o.error = key + '：结果不是有限数值'; return false; }
    if (setter) setter(v); else O.pathSet(o, key, v);
    o.error = null;
    return true;
  }

  // JSON 快照 → 元件对象：create() 重建方法，再补回元信息（名称/锁定/公式）
  function rehydrate(d) {
    const def = TYPES[d.type];
    if (!def) return null;
    const o = def.create(d);
    if (!o) return null;
    if (d.name) o.name = d.name;
    if (d.locked) o.locked = true;
    // 姿态属于所有元件共用的几何信息。漏掉这些值会令重载后波片和铝壁的入射角归零或改变。
    for (const k of ['z', 'tiltX', 'tiltY', 'spin']) if (Number.isFinite(d[k])) o[k] = d[k];
    if (d._expr) o._expr = JSON.parse(JSON.stringify(d._expr));
    return o;
  }

  /* ---------- 参数曲线分段编辑器 ---------- */
  // pieces = [{ eqnX, eqnY, tMin, tMax, tStep }]，坐标相对 origin
  function renderParamPieces(panel, o) {
    o.pieces = Array.isArray(o.pieces) && o.pieces.length ? o.pieces : [{ eqnX: '50*cos(t)', eqnY: '50*sin(t)', tMin: 0, tMax: 2 * Math.PI, tStep: 0.02 }];
    const g = document.createElement('div'); g.className = 'pgroup'; g.textContent = '参数方程  x(t), y(t)'; panel.appendChild(g);

    o.pieces.forEach((pc, idx) => {
      const box = document.createElement('div'); box.className = 'piece';
      const head = document.createElement('div'); head.className = 'ph';
      const ttl = document.createElement('span'); ttl.textContent = '分段 ' + (idx + 1);
      head.appendChild(ttl);
      const del = document.createElement('button'); del.textContent = '删除';
      del.onclick = () => {
        if (o.pieces.length <= 1) return;
        o.pieces.splice(idx, 1); pushHistory('piece:del'); renderProps(); render();
      };
      if (o.pieces.length > 1) head.appendChild(del);
      box.appendChild(head);

      const mk = (label, key, type, step) => {
        const r = document.createElement('div'); r.className = (type === 'code') ? 'prow pcol' : 'prow';
        const l = document.createElement('label'); l.textContent = label; r.appendChild(l);
        const inp = document.createElement('input'); inp.type = 'text';
        if (type === 'code') inp.className = 'numin codein';
        else { inp.className = 'numin'; inp.step = step; }
        inp.value = pc[key] ?? '';
        if (o.locked) inp.disabled = true;
        inp.oninput = () => {
          if (type === 'code') pc[key] = inp.value;
          else { const v = parseFloat(inp.value); if (isFinite(v)) pc[key] = v; }
          pushHistory('piece:' + key); render();
        };
        r.appendChild(inp); box.appendChild(r);
      };
      mk('x(t) =', 'eqnX', 'code');
      mk('y(t) =', 'eqnY', 'code');
      mk('t 起', 'tMin', 'num');
      mk('t 止', 'tMax', 'num');
      mk('t 步长', 'tStep', 'num');
      panel.appendChild(box);
    });

    const add = document.createElement('button'); add.className = 'mini'; add.textContent = '+ 添加分段';
    add.onclick = () => {
      o.pieces.push({ eqnX: '60*t', eqnY: '0', tMin: -1, tMax: 1, tStep: 0.05 });
      pushHistory('piece:add'); renderProps(); render();
    };
    if (o.locked) add.disabled = true;
    panel.appendChild(add);
    if (o._curveError) {
      const eb = document.createElement('div'); eb.className = 'errbox';
      eb.textContent = '公式有误 → ' + o._curveError;
      panel.appendChild(eb);
    }
  }

  /* ============================ 属性面板 ============================ */
  // 仅保留本地缩小后的像素，JSON 与撤销历史无需存放原始文件。
  async function loadLCDImage(o, file, message) {
    if (!file || o.locked) return;
    let bitmap;
    try {
      if (!/^image\/(png|jpeg|webp|bmp)$/i.test(file.type)) throw new Error('请选择 PNG、JPEG、WebP 或 BMP 文件');
      bitmap = await createImageBitmap(file);
      if (!state.objects.includes(o) || o.locked) return;
      const c = document.createElement('canvas');
      c.width = 128; c.height = 72;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(bitmap, 0, 0, c.width, c.height);
      const bytes = g.getImageData(0, 0, c.width, c.height).data;
      const rgb = [];
      for (let i = 0; i < bytes.length; i += 4) rgb.push((bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2]);
      o.image = { w: c.width, h: c.height, rgb };
      o.pattern = 'image';
      pushHistory(); renderProps(); render();
    } catch (err) {
      message.textContent = '读取图片失败，' + err.message;
    } finally {
      if (bitmap) bitmap.close();
    }
  }

  // 二维图读取与追迹相同的方向响应。横纵坐标是相对板面法线的两个投影角，
  // 方向旋转时只转控光轴，保持板的 U/V 坐标固定。
  function filmSurface(box,o) {
    if (typeof ImageData==='undefined') return ()=>{};
    const more=document.createElement('details');
    more.id='filmSurface';
    more.innerHTML='<summary>双向透光图 · 局部 U / V 角度</summary>'
      +'<canvas width="576" height="392" tabindex="0" aria-label="双向透光估算图，可用方向键移动取样点"></canvas>'
      +'<output></output><div class="phint">水平 U 沿 p1 到 p2，竖直 V 沿纵深。颜色强调低透过率，移动指针或按方向键读数。斜入射为模型估算。</div>';
    box.appendChild(more);
    const canvas=more.querySelector('canvas'), read=more.querySelector('output'), c=canvas.getContext('2d');
    const grid=document.createElement('canvas');
    grid.width=grid.height=161;
    const gc=grid.getContext('2d');
    let angleU=0,angleV=0,key,local;
    function color(t) {
      const a=Math.log1p(99*t)/Math.log(100);
      const stops=[[9,17,34],[18,52,106],[18,133,154],[84,202,151],[255,230,121]];
      const i=Math.min(3,Math.floor(a*4)), u=a*4-i;
      return stops[i].map((x,j)=>Math.round(x+(stops[i+1][j]-x)*u));
    }
    function value(u,v) {
      return O.controlResponse(local,{x:Math.tan(u*Math.PI/180),y:-1,z:Math.tan(v*Math.PI/180)}).transmission;
    }
    function refresh() {
      if (!more.open || !c || !gc) return;
      const id=[o.axis,o.viewAngle,o.bias,o.filmIndex,o.peak,o.realTransmission].join('/');
      if (key!==id) {
        key=id;
        local={...o,p1:{x:0,y:0},p2:{x:1,y:0}};
        const img=new ImageData(161,161);
        for (let y=0;y<=160;y++) for (let x=0;x<=160;x++) {
          const i=4*(y*161+x);
          img.data.set(color(value(x-80,80-y)),i);img.data[i+3]=255;
        }
        gc.putImageData(img,0,0);
      }
      c.save(); c.scale(2,2);
      c.fillStyle='#101b29';c.fillRect(0,0,288,196);c.drawImage(grid,36,12,161,161);
      c.font='10px sans-serif'; c.fillStyle='#c2d6e7';
      for (const a of [-80,-40,0,40,80]) {
        c.textAlign='right'; c.fillText(a+'°',30,96-a);
        c.textAlign='center'; c.fillText(a+'°',116+a,188);
        c.fillStyle='rgba(220,244,255,.22)';
        c.fillRect(36,92-a,161,.6); c.fillRect(116+a,12,.6,161);c.fillStyle='#c2d6e7';
      }
      c.textAlign='left';
      c.fillText('U',214,188);c.fillText('V',5,10);
      for (let j=0;j<158;j++) {
        c.fillStyle='rgb('+color((Math.pow(100,1-j/157)-1)/99).join(',')+')';c.fillRect(226,14+j,11,1);
      }
      c.fillStyle='#d7e2ef';
      for (const percent of [100,30,10,3,1,0]) {
        const y=171-157*Math.log1p(.99*percent)/Math.log(100);
        c.fillText(percent+'%',242,y+3);
      }
      c.beginPath();c.arc(116.5+angleU,92.5-angleV,4,0,2*Math.PI);
      c.lineWidth=3;c.strokeStyle='#101b29';c.stroke();c.lineWidth=1.3;c.strokeStyle='#fff';c.stroke();c.restore();
      read.textContent='U '+angleU+'°  ·  V '+angleV+'°  ·  透过率 '+(100*value(angleU,angleV)).toFixed(2)+'%';
    }
    const clamp=a=>Math.round(Math.min(80,Math.max(-80,a)));
    canvas.onpointermove=canvas.onpointerdown=e=>{
      const r=canvas.getBoundingClientRect();
      angleU=clamp((e.clientX-r.left)*288/r.width-116.5);
      angleV=clamp(92.5-(e.clientY-r.top)*196/r.height);
      refresh();
    };
    canvas.onkeydown=e=>{
      const d={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]}[e.key];
      if (!d) return;
      e.preventDefault();e.stopPropagation();
      angleU=clamp(angleU+d[0]);angleV=clamp(angleV+d[1]);refresh();
    };
    more.ontoggle=refresh;
    return refresh;
  }

  function controlCurve(panel, o) {
    const box = document.createElement('div'); box.id = 'filmChart';
    const plot = document.createElement('canvas');
    plot.width = 576; plot.height = 250; plot.style.cssText = 'width:100%;display:block;border-radius:6px';
    const note = document.createElement('div'); note.className = 'phint';
    const ref = document.createElement('button');
    ref.className = 'mini'; ref.disabled = !!o.locked;
    ref.textContent = '套用 CE2 样片角度与透过率';
    ref.onclick = () => {
      const values = { viewAngle: O.filmFullAngle, bias: 0, filmIndex: 1.5, peak: 1 };
      for (const [k,v] of Object.entries(values)) applyNumInput(o, k, v, 1);
      pushHistory('opt:filmRef'); renderProps(); render();
    };
    box.appendChild(plot); box.appendChild(note);
    if (o.realTransmission) box.appendChild(ref);
    const refreshSurface=filmSurface(box,o);
    panel.appendChild(box);
    // 固定膜的局部坐标，以便在 2D、3D 和人眼页读到同一截面。
    let last;
    box.refresh = () => {
      refreshSurface();
      const key = [o.viewAngle, o.bias, o.peak, o.filmIndex, o.realTransmission].join('/');
      if (key === last) return;
      last = key;
      const sample = { ...o, axis: 0, p1: {x:0,y:0}, p2: {x:1,y:0} };
      const T = a => O.controlResponse(sample, {x:Math.sin(a*Math.PI/180), y:-Math.cos(a*Math.PI/180), z:0}).transmission;
      const c = plot.getContext('2d');
      if (!c) return;
      c.save(); c.scale(2,2);
      c.fillStyle = '#101b29'; c.fillRect(0,0,288,125);
      const x = a => 153 + 1.42 * a, y = v => 98 - 72*v;
      c.font = '10px sans-serif'; c.textAlign = 'left'; c.fillStyle = '#c2d6e7';
      c.fillText('控光方向  ·  相对无膜透过率',6,14);
      for (const v of [0,0.5,1]) {
        c.fillText(Math.round(v*100)+'',3,y(v)+3);
        c.fillStyle = '#314359'; c.fillRect(x(-90),y(v),256,1); c.fillStyle = '#c2d6e7';
      }
      c.textAlign = 'center';
      for (const a of [-90,-60,-30,0,30,60,90]) {
        c.fillText(a+'°',x(a),115);
        c.fillStyle = '#314359'; c.fillRect(x(a),26,1,72); c.fillStyle = '#c2d6e7';
      }
      c.strokeStyle = '#41dec6'; c.lineWidth = 1.7; c.beginPath();
      for (let j=-360; j<=360; j++) c.lineTo(x(j/4), y(T(j/4)));
      c.stroke(); c.restore();
      note.textContent = [-45,-30,0,30,45].map(a => (a>0?'+':'') + a + '° ' + (100*T(a)).toFixed(1) + '%').join('  ·  ');
    };
    box.refresh();
  }

  function panelHelp(panel, o) {
    const note = document.createElement('div');
    note.className = 'phint';
    if (o.type === 'lcdSource') {
      const file = document.createElement('input');
      file.type = 'file'; file.accept = 'image/png,image/jpeg,image/webp,image/bmp'; file.style.display = 'none';
      file.onchange = () => loadLCDImage(o, file.files[0], note);
      const b = document.createElement('button'); b.className = 'mini'; b.disabled = !!o.locked;
      b.textContent = o.image ? '更换 LCD 图片' : '导入 LCD 图片';
      b.onclick = () => file.click();
      panel.appendChild(file); panel.appendChild(b);
      if (o.image) {
        const remove = document.createElement('button'); remove.className = 'mini'; remove.disabled = !!o.locked;
        remove.textContent = '移除图片';
        remove.onclick = () => { o.image = null; if (o.pattern === 'image') o.pattern = 'white'; pushHistory(); renderProps(); render(); };
        panel.appendChild(remove);
      }
      note.textContent = '沿 p1→p2 为屏高 U，纵深为屏宽 V。2D 取中剖面，3D 开启立体光源后取整屏。图片铺满屏幕，缩略像素随场景保存。图片颜色仅作标识，追迹使用设置的波长。';
      if (o.pattern === 'image' && !o.image) note.textContent = '请导入图片。未导入时显示白场。' + note.textContent;
      const profile=O.lcdProfile(o);
      if (profile) {
        const a=Math.SQRT1_2;
        note.textContent+=(o.angleModel==='custom'
          ? '按屏幕自身的上下、左右 45° 亮度保留率拟合。示例，正视 800 尼特、侧视 400 尼特，填 50。'
          : 'IPS 样屏参考，45° 时上下约 '+(100*O.lcdGain(profile,a,0)).toFixed(1)+'%，左右约 '+(100*O.lcdGain(profile,0,a)).toFixed(1)+'%。两轴实测拟合范围 ±60°，斜向和范围外为估算。')
          +' 角度相对 LCD 法线，与人眼绕像心的角度不同。';
      }
    } else if (o.type === 'controlFilm') {
      controlCurve(panel, o);
      note.textContent = '0° 沿膜高 U 限角，90° 沿膜宽 V 限角。' + (o.realTransmission
        ? '参考 3M 专利 US11947135B2 表 5A、5B 的 CE2 样片。原始 0°、±30° 和两侧 35°–80° 均值来自测量，其余为拟合。全视角按峰值的 5% 标定，改视角或偏角会缩放或移动曲线，角外仍有漏光。'
        : '理想模式，两侧截止角外为零。勾选「实际透光」查看侧向漏光。');
    } else {
      note.textContent = 'U 沿 p1→p2，V 沿纵深。两个偏移量均从膜中心算起。透明窗口超出膜的部分裁掉，膜外可绕行。2D 虚线为 V=0 剖面透光段。';
    }
    panel.appendChild(note);
  }

  function renderProps() {
    const panel = document.getElementById('props');
    if (!panel) return;
    panel.innerHTML = '';
    detReadoutEl = null;
    if (state.selection.length > 1) { renderMultiProps(panel); return; }
    if (!state.selected && isEyeView()) {
      panel.innerHTML = '<p class="hint">点上方元件名可编辑参数。用「查看眼位布局」检查视场和入瞳光路，转动布局不改变人眼朝向。</p>';
      return;
    }
    const o = state.selected;
    if (!o) {
      panel.innerHTML = '<p class="hint">未选中元件。<br>· 鼠标移到画布元件上会高亮，点击即可选中；<br>· 在空白处按住左键拖动可<b>框选</b>多个元件；<br>· <code>Ctrl+D</code> 复制，<code>Ctrl+Z</code> 撤销。</p>';
      return;
    }
    const def = TYPES[o.type];

    const title = document.createElement('div'); title.className = 'ptitle';
    title.textContent = def.label;
    const tag = document.createElement('span'); tag.className = 'tag';
    const catName = (CATS.find(c => c[0] === def.cat) || [, def.cat])[1];
    tag.textContent = catName; title.appendChild(tag);
    panel.appendChild(title);

    const bladeBoard = o.type==='louver' || o.type==='louver1';
    if (bladeBoard && !isEyeView()) {
      const stats=document.createElement('section');
      stats.id='louverStats';
      panel.appendChild(stats);
      updateLouverStats(lastResult);
    }
    // ---- 对象：名称 / 锁定 ----
    const gObj = document.createElement('div'); gObj.className = 'pgroup'; gObj.textContent = '对象'; panel.appendChild(gObj);
    {
      const r1 = document.createElement('div'); r1.className = 'prow';
      const l1 = document.createElement('label'); l1.textContent = '名称'; r1.appendChild(l1);
      const ni = document.createElement('input'); ni.type = 'text'; ni.className = 'numin';
      ni.value = o.name || def.label;
      ni.oninput = () => { o.name = ni.value; pushHistory('name'); };
      r1.appendChild(ni); panel.appendChild(r1);

      const r2 = document.createElement('div'); r2.className = 'prow';
      const l2 = document.createElement('label'); l2.textContent = '锁定'; r2.appendChild(l2);
      const lk = document.createElement('input'); lk.type = 'checkbox'; lk.checked = !!o.locked;
      lk.title = '锁定后不能拖动、不能改参数（仍可选中与删除）';
      lk.onchange = () => { o.locked = lk.checked; pushHistory('lock:' + o.locked); renderProps(); render(); };
      r2.appendChild(lk); panel.appendChild(r2);
    }
    if (o.error) {
      const err = document.createElement('div'); err.className = 'errbox';
      err.textContent = '公式有误 → ' + o.error;
      panel.appendChild(err);
    }

    // 只读展示型数值（派生量，如多边形中心）：直接改数值，不走公式
    const addNum = (label, get, set, step) => {
      const row = document.createElement('div'); row.className = 'prow';
      const lab = document.createElement('label'); lab.textContent = label; row.appendChild(lab);
      const inp = document.createElement('input'); inp.type = 'number'; inp.step = step || 1;
      const cur = get();
      inp.value = fmtNum(cur);
      if (o.locked) inp.disabled = true;
      inp.oninput = () => {
        const v = parseFloat(inp.value); if (!isFinite(v)) return;
        set(v); pushHistory('geo:' + label); render();
      };
      row.appendChild(inp); panel.appendChild(row);
    };

    // 可写公式的数值输入：纯数字＝常量，含运算符＝公式（存放在 o._expr[key]）
    const addNumExpr = (label, key, get, opts) => {
      const mul = (opts && opts.mul) || 1;
      const row = document.createElement('div'); row.className = 'prow';
      const lab = document.createElement('label'); lab.textContent = label; row.appendChild(lab);
      const inp = document.createElement('input'); inp.type = 'text'; inp.className = 'numin';
      const es = exprSrc(o, key);
      inp.value = (es !== null) ? es : fmtNum(get() / mul);
      if (es !== null) inp.classList.add('is-expr');
      if (o.locked) inp.disabled = true;
      inp.title = '可直接填数字，也可写公式，如 50*2、sqrt(2)、R*cos(deg(30))';
      const eb = document.createElement('div');
      eb.className = 'errbox'; eb.style.display = 'none';
      inp.oninput = () => {
        const ok = applyNumInput(o, key, inp.value, mul, opts && opts.clamp, opts && opts.set);
        inp.classList.toggle('bad', !ok);
        inp.classList.toggle('is-expr', exprSrc(o, key) !== null);
        eb.style.display = ok ? 'none' : 'block';
        eb.textContent = ok ? '' : errText(o, key);
        if (ok) { pushHistory('num:' + key); render(); updateHint(); }
      };
      row.appendChild(inp); panel.appendChild(row); panel.appendChild(eb);
    };

    // ---- 位置 / 几何 ----
    const geo = [];
    const gAdd = (label, key, get, opts) => geo.push({ label, key, get, opts });
    const gDer = (label, get, set) => geo.push({ label, get, set });
    if (o.p1 && o.p2) {
      gAdd('p1.x', 'p1.x', () => o.p1.x);
      gAdd('p1.y', 'p1.y', () => o.p1.y);
      gAdd('p2.x', 'p2.x', () => o.p2.x);
      gAdd('p2.y', 'p2.y', () => o.p2.y);
      if (o.p3) {
        const lbl = (o.type === 'arcMirror') ? '弧顶' : '顶点';
        gAdd(lbl + ' x', 'p3.x', () => o.p3.x);
        gAdd(lbl + ' y', 'p3.y', () => o.p3.y);
      }
    } else if (POINT_TYPES.includes(o.type)) {
      gAdd('x', 'x', () => o.x);
      gAdd('y', 'y', () => o.y);
    }
    if (ARC_TYPES.includes(o.type) && o.center) {
      gAdd('圆心 x', 'center.x', () => o.center.x);
      gAdd('圆心 y', 'center.y', () => o.center.y);
      gAdd('半径 R', 'radius', () => o.radius, { clamp: v => Math.max(1, v) });
    }
    if (o.type === 'glassBlock' && o.verts && o.verts.length) {
      const cx = () => o.verts.reduce((s, v) => s + v.x, 0) / o.verts.length;
      const cy = () => o.verts.reduce((s, v) => s + v.y, 0) / o.verts.length;
      gDer('中心 x', cx, v => { const d = v - cx(); o.verts.forEach(p => p.x += d); });
      gDer('中心 y', cy, v => { const d = v - cy(); o.verts.forEach(p => p.y += d); });
    }
    // 正交百叶 / 单层百叶的「平板尺寸」= p1→p2 的长度：直接给数值，改动时以板中心为基准向两侧伸缩
    if ((o.type === 'louver' || o.type === 'louver1' || PANEL_TYPES.includes(o.type)) && o.p1 && o.p2) {
      const sizeLabel = o.type === 'lcdSource' ? '屏高 U' : PANEL_TYPES.includes(o.type) ? '膜高 U' : '平板尺寸';
      gDer(sizeLabel, () => O.vec.dist(o.p1, o.p2), v => {
        const L0 = O.vec.dist(o.p1, o.p2);
        const u = L0 > 0 ? O.vec.mul(O.vec.sub(o.p2, o.p1), 1 / L0) : { x: 1, y: 0 };
        const c = O.vec.mid(o.p1, o.p2);
        const h = Math.max(PANEL_TYPES.includes(o.type) ? 0.001 : 1, Math.abs(v)) / 2;
        o.p1 = O.vec.sub(c, O.vec.mul(u, h));
        o.p2 = O.vec.add(c, O.vec.mul(u, h));
      });
    }
    if (geo.length) {
      const g = document.createElement('div'); g.className = 'pgroup'; g.textContent = '位置 / 几何'; panel.appendChild(g);
      for (const it of geo) {
        if (it.key) addNumExpr(it.label, it.key, it.get, it.opts);
        else addNum(it.label, it.get, it.set);
      }
    }

    /* ---- 3D 纵深 / 姿态 ----
       两种视图下都显示：这几个量改的是**元件在空间里的位置与朝向**，
       而属性面板是唯一能精确改它们的地方；2D 里藏起来会让用户根本找不到。
       （2D 里改了看不到效果，末尾那行提示会说明去哪儿看。）
       倾角单位是度、绕元件自身锚点旋转，元件平面内的形状不变；
       spin 只转口径朝向、不改变元件所在的平面（对回转体无视觉变化）。 */
    {
      const g = document.createElement('div'); g.className = 'pgroup'; g.textContent = '3D 纵深 / 姿态'; panel.appendChild(g);
      const addPose = (label, key, tip) => {
        const row = document.createElement('div'); row.className = 'prow';
        const lab = document.createElement('label'); lab.textContent = label; row.appendChild(lab);
        const es = exprSrc(o, key);
        const inp = document.createElement('input'); inp.type = 'text'; inp.className = 'numin';
        inp.value = (es !== null) ? es : fmtNum(o[key] || 0);
        if (es !== null) inp.classList.add('is-expr');
        if (o.locked) inp.disabled = true;
        inp.title = tip;
        const eb = document.createElement('div'); eb.className = 'errbox'; eb.style.display = 'none';
        inp.oninput = () => {
          const ok = applyNumInput(o, key, inp.value, 1);
          inp.classList.toggle('bad', !ok);
          inp.classList.toggle('is-expr', exprSrc(o, key) !== null);
          eb.style.display = ok ? 'none' : 'block';
          eb.textContent = ok ? '' : errText(o, key);
          if (ok) { pushHistory('pose:' + key); render(); }
        };
        row.appendChild(inp); panel.appendChild(row); panel.appendChild(eb);
      };
      addPose('纵深 z', 'z', '沿 2D 平面法向离开的距离，正负均可；0 表示就贴在 2D 平面上');
      addPose('倾角 X°', 'tiltX', '绕元件的水平轴旋转（抬头 / 低头），绕自身锚点，单位度');
      addPose('倾角 Y°', 'tiltY', '绕元件的竖轴旋转（左右转），绕自身锚点，单位度');
      addPose('自转 °', 'spin', '绕元件自身法向自转，只改口径朝向、元件所在平面不变；回转体看不出变化');
      const tip = document.createElement('div'); tip.className = 'phint';
      const rev = o.type === 'sphericalLens' || (typeof Optics !== 'undefined' && Optics.REV_TYPES && Optics.REV_TYPES[o.type]);
      tip.textContent = (rev
        ? '这是回转体：绕自身对称轴转出来的曲面，自转与形状无关。'
        : '平面类元件沿面外法向扫掠成面，倾角与自转都会改变它在 3D 里的朝向。')
        + (is3dView() ? '' : ' 这些参数在 2D 画布上看不到效果，切到 3D 才能看见。');
      panel.appendChild(tip);
    }

    // ---- 光学参数 ----
    // 常调的深度、间距和偏移紧随统计，几何和姿态参数仍可在下方编辑。
    const opticalPanel=bladeBoard && document.createDocumentFragment ? document.createDocumentFragment() : panel;
    const fields = SCHEMA[o.type] || [];
    const visible = fields.filter(f =>
      !(f.k === 'endWidth' && o.shape !== 'trapezoid') &&
      !(o.type === 'lcdSource' && f.k === 'polHand' && o.polarization !== 'circular') &&
      !(o.type === 'lcdSource' && f.k === 'polAngle' && !['s', 'p', 'linear'].includes(o.polarization)) &&
      !(f.csvOnly && !o.customBrightness) &&
      !(f.angularOnly && o.angleModel!=='custom') &&
      !(f.realisticOnly && !state.settings.polRealistic) &&
      !(f.metalOnly && ((o.refIndex || 0) > 1)) &&
      f.t !== 'readonly');
    if (visible.length) {
      const g = document.createElement('div'); g.className = 'pgroup'; g.textContent = '光学参数'; opticalPanel.appendChild(g);
      for (const f of visible) {
        const row = document.createElement('div'); row.className = 'prow';
        const lab = document.createElement('label'); lab.textContent = f.k === 'peak' && o.realTransmission ? '样片透过倍率' : f.label;
        if (f.tip) lab.title = f.tip;
        row.appendChild(lab);
        let errEl = null;
        if (f.t === 'bool') {
          const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!o[f.k];
          if (f.k === 'realTransmission' || f.k === 'glassPath') { cb.id = f.k; lab.htmlFor = f.k; }
          if (o.locked) cb.disabled = true;
          cb.onchange = () => { o[f.k] = cb.checked; pushHistory('opt:' + f.k); renderProps(); render(); };
          row.appendChild(cb);
        } else if (f.t === 'csv') {
          const inp = document.createElement('input'); inp.type = 'text'; inp.value = (o[f.k] || []).join(',');
          if (o.locked) inp.disabled = true;
          inp.onchange = () => { o[f.k] = inp.value.split(',').map(Number); pushHistory('opt:' + f.k); render(); };
          row.appendChild(inp);
        } else if (f.t === 'text') {
          const inp = document.createElement('input'); inp.type = 'text'; inp.value = o[f.k] || '';
          if (o.locked) inp.disabled = true;
          inp.oninput = () => { o[f.k] = inp.value; pushHistory('opt:' + f.k); render(); };
          row.appendChild(inp);
        } else if (f.t === 'code') {
          // 方程：独占一行，等宽字体
          row.className = 'prow pcol';
          const inp = document.createElement('input'); inp.type = 'text'; inp.className = 'numin codein';
          inp.value = o[f.k] ?? '';
          if (o.locked) inp.disabled = true;
          inp.title = f.tip || '可写 x 的表达式，如 0.5*sqrt(1-x^2)';
          inp.oninput = () => {
            o[f.k] = inp.value;
            pushHistory('opt:' + f.k);
            render();
            // 立刻回读采样错误，让用户知道公式能不能用
            if (f.validate) f.validate(o);
          };
          row.appendChild(inp);
          if (f.validate) f.validate(o);
        } else if (f.t === 'select') {
          const sel = document.createElement('select');
          for (const opt of (f.options || [])) {
            const op = document.createElement('option');
            op.value = opt.v; op.textContent = opt.label;
            if ((o[f.k] ?? opt.v) === opt.v) op.selected = true;
            sel.appendChild(op);
          }
          sel.value = o[f.k] ?? (f.options && f.options[0] && f.options[0].v);
          if (f.k==='angleModel') { sel.id='lcdAngleModel'; lab.htmlFor=sel.id; }
          if (o.locked) sel.disabled = true;
          sel.onchange = () => {
            o[f.k] = sel.value; pushHistory('opt:' + f.k);
            if (PANEL_TYPES.includes(o.type)) renderProps();
            render();
          };
          row.appendChild(sel);
        } else {
          const mul = f.rad ? Math.PI / 180 : 1;
          const es = exprSrc(o, f.k);
          const inp = document.createElement('input'); inp.type = 'text'; inp.className = 'numin';
          inp.value = (es !== null) ? es : fmtNum((typeof o[f.k] === 'number' ? o[f.k] : 0) / mul);
          if (es !== null) inp.classList.add('is-expr');
          if (o.locked) inp.disabled = true;
          inp.title = '可直接填数字，也可写公式，如 50*2、sqrt(2)、2*pi';
          errEl = document.createElement('div');
          errEl.className = 'errbox'; errEl.style.display = 'none';
          inp.oninput = () => {
            const limit = (bladeBoard || PANEL_TYPES.includes(o.type)) ? v =>
              Math.max(f.min ?? -Infinity, Math.min(f.max ?? Infinity, f.integer ? Math.round(v) : v)) : null;
            const ok = applyNumInput(o, f.k, inp.value, mul, limit);
            inp.classList.toggle('bad', !ok);
            inp.classList.toggle('is-expr', exprSrc(o, f.k) !== null);
            errEl.style.display = ok ? 'none' : 'block';
            errEl.textContent = ok ? '' : errText(o, f.k);
            if (ok) { pushHistory('opt:' + f.k); render(); }
          };
          if (bladeBoard) { inp.id='lv-'+f.k; lab.htmlFor=inp.id; }
          if (f.angularOnly) { inp.id='lcd-'+f.k; lab.htmlFor=inp.id; }
          if (bladeBoard || PANEL_TYPES.includes(o.type)) inp.onchange = () => {
            if (exprSrc(o, f.k) === null && !o.error) inp.value = fmtNum(o[f.k]);
          };
          row.appendChild(inp);
        }
        opticalPanel.appendChild(row);
        if (errEl) opticalPanel.appendChild(errEl);
      }
    }

    if (opticalPanel!==panel) panel.insertBefore(opticalPanel,panel.querySelector('.pgroup'));
    if (PANEL_TYPES.includes(o.type)) panelHelp(panel, o);

    // ---- 参数曲线分段（paramMirror / paramGlass）----
    if (o.type === 'paramMirror' || o.type === 'paramGlass') {
      renderParamPieces(panel, o);
    }

    /* 正交百叶：说清三件事 —— 判定用的是「深宽比」、方位角转了哪一层、
       以及 2D 是投影而不是真实截面。具体角度不写成固定文本：编辑器里的数值改了
       面板不会重建，写死的数字会过期；画布上悬停/选中时标的 ±x° 是每次重绘实时算的。 */
    if (state.settings.polRealistic && ['louver', 'louver1', 'waveplate'].includes(o.type)) {
      const tip = document.createElement('div');
      tip.className = 'phint';
      tip.textContent = o.type === 'waveplate'
        ? '零级单轴波片近似。相位差为设计波长下的正入射值，实际延迟还取决于光线波长、入射角和方位。用光线探测器查看逐条延迟。'
        : o.glassPath
          ? '两外表面按空气与玻璃计算折射和透射。每次撞铝壁都更新功率和偏振。忽略外表面回光，正交板按薄板近似，忽略板内出口横移。'
          : '按未折射的方向计算反射次数，壁前介质 n 只影响铝层反射。光先进入玻璃时请开启「玻璃光路」。';
      panel.appendChild(tip);
    }
    if (o.type === 'louver') {
      const tip = document.createElement('div');
      tip.className = 'phint';
      tip.textContent = '每层的有效反射深度填「单层厚度」，不要填整板或保护玻璃总厚。入射角、入射位置和厚度与间距之比共同决定反射次数。第二层接收第一层的横移。'
        + '两层均奇次反射形成主像，仅一层奇次产生鬼像，双偶回到原方向，也可能经过多次反射。两层排条分别以 p1 和板中心为基准。方位 45° 时，沿其中一族管壁传播的中心光无法在该层反射。'
        + '整屏还包含其他方向，侧视亮度依赖实际几何、眼距和口径。板端标的是侧视零反射窗口半角。';
      panel.appendChild(tip);
    }

    /* 单层百叶：两个角度各自控制什么、哪个在 2D 里看不见，必须在这里讲清，
       否则用户调了 azimuth 发现画面没动静会以为是 bug。 */
    if (o.type === 'louver1') {
      const tip = document.createElement('div');
      tip.className = 'phint';
      tip.textContent = '间距指相邻反光面之间的垂直距离。叶片从板面法线向排条方向偏转，正反入射共用同一排叶片。'
        + '倾角为 0° 时，方位 90° 的叶片平行于侧视光路。叶片倾斜时光线也可能从入口折返。'
        + '排条偏移以 p1 为基准，0.5 表示平移半格。用光线探测器查看剖面和反射次数。';
      panel.appendChild(tip);
    }

    // 探测器读数（每次 render 后自动刷新）
    if (o.type === 'detector') {
      const g = document.createElement('div'); g.className = 'pgroup'; g.textContent = '读数'; panel.appendChild(g);
      const ro = document.createElement('div');
      ro.className = 'hint'; ro.id = 'detReadout'; ro.style.lineHeight = '1.75';
      panel.appendChild(ro);
      detReadoutEl = ro;
    }

    // 曲率元件的推导量提示（半径 / 焦距不是独立参数，改拱高即变）
    if (o.type === 'arcMirror' && o.p1 && o.p2) {
      const fr = O.arcFrame(o);
      const note = document.createElement('div');
      note.className = 'hint';
      note.style.marginTop = '6px';
      note.textContent = `圆弧半径 R = ${fr.R.toFixed(1)} px，拱高 ${fr.h.toFixed(1)} px（均由三点推导）`;
      panel.appendChild(note);
    } else if (o.type === 'parabolicMirror' && o.p1 && o.p2) {
      const fr = O.parabolaFrame(o);
      const F = O.vec.add(fr.V, O.vec.mul(fr.axis, fr.f));
      const note = document.createElement('div');
      note.className = 'hint';
      note.style.marginTop = '6px';
      note.textContent = `焦距 f = ${fr.f.toFixed(1)} px，拱高 ${fr.h.toFixed(1)} px（焦点 ${F.x.toFixed(0)}, ${F.y.toFixed(0)}）`;
      panel.appendChild(note);
    } else if (o.type === 'mirror' && state.settings.polRealistic && ((o.refIndex || 0) <= 1)) {
      const mn = o.metalN != null ? o.metalN : 0.96, mk = o.metalK != null ? o.metalK : 6.69;
      const note = document.createElement('div');
      note.className = 'hint';
      note.style.marginTop = '6px';
      note.textContent = `现实增强已开启：金属镜按复折射率 N = ${fmtNum(mn)} + ${fmtNum(mk)}i 的菲涅耳反射计算，`
        + 'rs、rp 随入射角变化且带相位差 —— 斜入射时 s/p 分量不再等幅，圆偏振反射后会变成椭圆；'
        + '取消勾选则回到理想金属镜（rs=1、rp=−1，手性必翻）。';
      panel.appendChild(note);
    }

    const del = document.createElement('button'); del.className = 'del'; del.textContent = '删除元件 (Del)';
    del.onclick = () => deleteSelection();
    panel.appendChild(del);
    fillDetectorReadout();
  }

  // 多选面板：显示数量，提供复制 / 删除
  function renderMultiProps(panel) {
    const n = state.selection.length;
    const title = document.createElement('div'); title.className = 'ptitle';
    title.textContent = `已选中 ${n} 个元件`;
    panel.appendChild(title);

    const counts = {};
    for (const o of state.selection) {
      const lb = (TYPES[o.type] || {}).label || o.type;
      counts[lb] = (counts[lb] || 0) + 1;
    }
    const list = document.createElement('div'); list.className = 'hint';
    list.innerHTML = Object.keys(counts).map(k => `· ${k} ×${counts[k]}`).join('<br>');
    panel.appendChild(list);

    const info = document.createElement('p'); info.className = 'hint';
    info.innerHTML = '拖动其中任意元件可<b>整体移动</b>；<code>Ctrl+C/V</code> 复制粘贴，<code>Ctrl+D</code> 原位复制。';
    panel.appendChild(info);

    const mk = (text, cls, fn) => {
      const b = document.createElement('button'); b.className = 'btn ' + (cls || '');
      b.textContent = text; b.onclick = fn; panel.appendChild(b); return b;
    };
    mk('复制选中 (Ctrl+D)', '', () => duplicateSelection());
    mk('删除选中 (Del)', 'danger', () => deleteSelection());
  }

  function deleteSelection() {
    if (!state.selection.length) return;
    state.objects = state.objects.filter(o => !isSelected(o));
    pushHistory();
    state.hover = null;
    setSelection([]);
    render();
  }

  /* ============================ 工具栏（按原版分类） ============================ */
  function setTool(t) {
    state.tool = t;
    // 定端点时让出整个画布，防止展开的对照图截获第二次点击。
    const dock = document.getElementById('lcdDock');
    if (dock) dock.hidden = PANEL_TYPES.includes(t);
    state.hover = null;
    document.querySelectorAll('.tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
    canvas.style.cursor = t === 'select' ? 'default' : (t === 'rayProbe' ? 'pointer' : 'crosshair');
    if (t === 'rayProbe') setSelection([]);   // 探测光线时不保留元件选区/手柄
    else if (state.raySel) { state.raySel = null; renderRayPanel(); }   // 离开探测器时收起面板
    updateHint();
  }

  function buildToolbar() {
    const bar = document.getElementById('tools');
    bar.innerHTML = '';
    // 选择工具
    const sel = document.createElement('button');
    sel.className = 'tool'; sel.dataset.tool = 'select'; sel.textContent = '选择/拖动';
    sel.onclick = () => { setTool('select'); state.pending = null; };
    bar.appendChild(sel);

    // 光线探测器：点画布上一条光线，右侧列出它的信息与经过的全部元件
    const probe = document.createElement('button');
    probe.className = 'tool'; probe.dataset.tool = 'rayProbe';
    probe.innerHTML = '<span class="ic">◎</span><span>光线探测器</span>';
    probe.title = '点击一条光线查看它的路径、偏振与经过的全部元件';
    probe.onclick = () => { setTool('rayProbe'); state.pending = null; };
    bar.appendChild(probe);

    for (const [cat, catName] of CATS) {
      const items = Object.keys(TYPES).filter(k => TYPES[k].cat === cat);
      if (!items.length) continue;
      const head = document.createElement('div'); head.className = 'cat'; head.textContent = catName;
      bar.appendChild(head);

      const more = items.filter(k => TYPES[k].more).map(k => ({ k, def: TYPES[k] }));
      const main = items.filter(k => !TYPES[k].more).map(k => ({ k, def: TYPES[k] }));
      for (const { k, def } of main) bar.appendChild(toolBtn(k, def));
      if (more.length) {
        const div = document.createElement('div'); div.className = 'divider'; bar.appendChild(div);
        const moreBtn = document.createElement('button'); moreBtn.className = 'tool more-toggle'; moreBtn.textContent = '更多 ▾';
        const moreWrap = document.createElement('div'); moreWrap.className = 'more-wrap'; moreWrap.style.display = 'none';
        for (const { k, def } of more) moreWrap.appendChild(toolBtn(k, def));
        moreBtn.onclick = () => { moreWrap.style.display = moreWrap.style.display === 'none' ? 'block' : 'none'; moreBtn.textContent = moreWrap.style.display === 'none' ? '更多 ▾' : '更多 ▴'; };
        bar.appendChild(moreBtn);
        bar.appendChild(moreWrap);
      }
    }
  }

  function toolBtn(k, def) {
    const b = document.createElement('button');
    b.className = 'tool'; b.dataset.tool = k;
    b.innerHTML = `<span class="ic">${def.icon || ''}</span><span>${def.label}</span>`;
    b.title = def.label;
    b.onclick = () => {
      state.pending = null;
      if (is3dView() && !PANEL_TYPES.includes(k)) setView('2d');
      setTool(k);
    };
    return b;
  }

  /* ============================ 全局控件 ============================ */
  /* ---------------- 观察者（observer 模式） ---------------- */
  function defaultObserver() {
    return { x: state.cam.x + (W * 0.55) / state.cam.scale, y: state.cam.y, r: 30 };
  }
  function ensureObserver() {
    if (!state.settings.observer) state.settings.observer = defaultObserver();
    return state.settings.observer;
  }
  function setViewMode(mode) {
    const valid = ['rays', 'extended', 'images', 'observer'];
    state.settings.mode = valid.indexOf(mode) >= 0 ? mode : 'rays';
    if (state.settings.mode === 'observer') ensureObserver();
    syncViewControls();
    render();
  }
  function syncViewControls() {
    const sel = document.getElementById('viewMode');
    if (sel) sel.value = state.settings.mode || 'rays';
    const dens = activeDensity();
    const rEl = document.getElementById('rayDensity'), rv = document.getElementById('rdv');
    if (rEl) rEl.value = dens;
    if (rv) rv.textContent = dens.toFixed(2);
    const box = document.getElementById('obsBox');
    const on = (state.settings.mode || 'rays') === 'observer';
    if (box) box.style.display = on ? '' : 'none';
    const ob = state.settings.observer;
    if (ob) {
      const x = document.getElementById('obsX'), y = document.getElementById('obsY'), r = document.getElementById('obsR');
      if (x) x.value = Math.round(ob.x);
      if (y) y.value = Math.round(ob.y);
      if (r) r.value = Math.round(ob.r);
    }
  }
  function applyObserverInput() {
    const ob = ensureObserver();
    const num = (id, dflt) => {
      const el = document.getElementById(id);
      if (!el) return dflt;
      const v = parseFloat(el.value);
      return isFinite(v) ? v : dflt;
    };
    ob.x = num('obsX', ob.x);
    ob.y = num('obsY', ob.y);
    ob.r = Math.max(4, num('obsR', ob.r));
    render();
  }

  /* ---------------- 主题 ---------------- */
  function applyTheme(name, opts) {
    const key = THEMES[name] ? name : 'dark';
    state.settings.theme = key;
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('data-theme', key);
    }
    const sel = document.getElementById && document.getElementById('themeSel');
    if (sel) sel.value = key;
    // 主题变了，浅色/深色下波长色要重新压暗，必须整幅重画
    if (!opts || opts.render !== false) render();
  }

  function setCorrectBrightness(on) {
    state.settings.correctBrightness = !!on;
    syncColorControls();
    render();
  }

  function setColorMode(mode) {
    const valid = ['linear', 'linearRGB', 'reinhard', 'colorizedIntensity'];
    state.settings.colorMode = valid.indexOf(mode) >= 0 ? mode : 'linear';
    syncColorControls();
    render();
  }

  function syncColorControls() {
    const cb = document.getElementById('correctBrightness');
    if (cb) cb.checked = !!state.settings.correctBrightness;
    const ev = document.getElementById('rayExposure'), evRow = document.getElementById('rayExposureRow');
    if (evRow) evRow.style.display = state.settings.correctBrightness ? '' : 'none';
    if (ev) {
      ev.value = state.settings.rayExposure || 0;
      document.getElementById('rayEV').textContent = ev.value;
      ev.oninput = () => { state.settings.rayExposure = +ev.value; document.getElementById('rayEV').textContent = ev.value; render(); scheduleAutosave(); };
    }
    const row = document.getElementById('colorModeRow');
    if (row) row.style.display = state.settings.correctBrightness ? '' : 'none';
    const sel = document.getElementById('colorMode');
    if (sel) sel.value = state.settings.colorMode || 'linear';
    const sc = document.getElementById('simColors');
    if (sc) sc.checked = !!state.settings.simulateColors;
    const pc = document.getElementById('polColor');
    if (pc) pc.checked = !!state.settings.polColor;
    const pr = document.getElementById('polRealistic');
    if (pr) pr.checked = !!state.settings.polRealistic;
    const perSource = state.settings.simulateColors || (state.settings.polRealistic && state.settings.sourceWavelengths);
    const sourceRow = document.getElementById('sourceWaveRow');
    if (sourceRow) sourceRow.style.display = state.settings.polRealistic && !state.settings.simulateColors ? '' : 'none';
    const bySource = document.getElementById('sourceWavelengths');
    if (bySource) bySource.checked = !!state.settings.sourceWavelengths;
    const defWave = document.getElementById('defWave');
    if (defWave) defWave.disabled = !!perSource;
    const prn = document.getElementById('polRealNote');
    if (prn) {
      prn.style.display = state.settings.polRealistic ? '' : 'none';
      prn.textContent = state.settings.polRealistic
        ? '现实增强已开启。金属平面镜和百叶铝壁使用复数菲涅耳反射，波片延迟随波长和角度变化。'
          + (perSource ? '当前采用各光源的波长。' : '当前统一采用下方的默认波长。')
        : '';
    }
    const lg = document.getElementById('polLegendRow');
    if (lg) lg.style.display = state.settings.polColor ? '' : 'none';
  }

  function bindGlobals() {
    bindReflectionTools();
    const s = state.settings;
    document.getElementById('rayDensity').oninput = e => {
      const v = setActiveDensity(parseFloat(e.target.value));
      document.getElementById('rdv').textContent = v.toFixed(2);
      render();
    };
    document.getElementById('simColors').onchange = e => {
      s.simulateColors = e.target.checked;
      if (s.simulateColors) s.polColor = false;      // 一套颜色只能有一种语义
      syncColorControls(); render();
    };
    document.getElementById('polColor').onchange = e => {
      s.polColor = e.target.checked;
      if (s.polColor) s.simulateColors = false;
      syncColorControls(); render();
    };
    const bySource = document.getElementById('sourceWavelengths');
    if (bySource) bySource.onchange = e => {
      s.sourceWavelengths = !!e.target.checked;
      syncColorControls();
      render();
    };
    const prEl = document.getElementById('polRealistic');
    if (prEl) prEl.onchange = e => {
      s.polRealistic = !!e.target.checked;
      trace3Res = null;                 // 3D 追踪缓存里带着旧反射系数，必须作废
      syncColorControls();
      renderProps();                    // 平面镜、百叶与波片的增强参数随开关显隐
      render();
    };
    document.getElementById('defWave').oninput = e => { s.defaultWavelength = parseFloat(e.target.value); document.getElementById('dwv').textContent = s.defaultWavelength; render(); };
    // 截断用对数刻度，量纲是「相对出射亮度的比例」（与密度无关），所以每一格都有意义
    document.getElementById('cutoff').oninput = e => {
      s.cutoff = Math.pow(10, parseFloat(e.target.value));
      document.getElementById('cov').textContent = fmtCutoff(s.cutoff);
      document.getElementById('cov').title = cutoffHint(s.cutoff);
      render();
    };
    document.getElementById('showGrid').onchange = e => { s.showGrid = e.target.checked; render(); };
    const e3 = document.getElementById('emit3d');
    const match = document.getElementById('rayMatch3'), factor = document.getElementById('coneFactor');
    function emission(full) {
      s.emit3d = full;
      if (e3) e3.checked = full;
      if (!full) s.lcdView = 'all';
      state.raySel = null; trace3Res = null;
      render(); scheduleAutosave();
    }
    if (e3) e3.onchange = e => { const full = !!e.target.checked; endSlice(); emission(full); };
    if (match) match.onclick = () => {
      if (s.emit3d === false) { endSlice(); emission(true); return; }
      const V = window.View3D;
      restoreSpace = { cam:{ ...V.cam }, view:s.lcdView };
      V.setPreset('side');
      // z=0 中剖面和当前 2D 画布采用同一中心与像素比例。
      Object.assign(V.cam,{ tx:state.cam.x, ty:state.cam.y, tz:0,
        dist:Math.min(V.cam.maxDist, Math.max(V.cam.minDist,V.cam.fov/state.cam.scale)) });
      emission(false);
    };
    if (factor) factor.onchange = () => { s.coneFactor = Number(factor.value); state.raySel = null; render(); scheduleAutosave(); };
    const lcd = document.getElementById('lcdView');
    if (lcd) lcd.onchange = () => {
      if (lcd.value==='image') state.bounceFilter=state.directionFilter='all';
      s.lcdView = lcd.value; state.raySel = null; renderRayPanel(); render(); scheduleAutosave();
    };
    const thSel = document.getElementById('themeSel');
    if (thSel) thSel.onchange = e => applyTheme(e.target.value);
    const cbEl = document.getElementById('correctBrightness');
    if (cbEl) cbEl.onchange = e => setCorrectBrightness(e.target.checked);
    const cmEl = document.getElementById('colorMode');
    if (cmEl) cmEl.onchange = e => setColorMode(e.target.value);
    const vmSel = document.getElementById('viewMode');
    if (vmSel) vmSel.onchange = e => setViewMode(e.target.value);
    const cpSel = document.getElementById('camPreset');
    if (cpSel) cpSel.onchange = e => setCamPreset(e.target.value);
    for (const id of ['obsX', 'obsY', 'obsR']) {
      const el = document.getElementById(id);
      if (el) el.oninput = applyObserverInput;
    }

    document.getElementById('clearBtn').onclick = () => {
      if (!state.objects.length) return;
      state.objects = []; state.hover = null;
      pushHistory();
      setSelection([]); render();
    };
    document.getElementById('undoBtn').onclick = () => undo();
    document.getElementById('redoBtn').onclick = () => redo();
    const alignModes = [
      ['alignLeft', 'left'], ['alignHCenter', 'hcenter'], ['alignRight', 'right'],
      ['alignTop', 'top'], ['alignVCenter', 'vcenter'], ['alignBottom', 'bottom'],
    ];
    for (const [id, mode] of alignModes) {
      const b = document.getElementById(id);
      if (b) b.onclick = () => alignSelection(mode);
    }
    syncAlignButtons();
    const copyBtn = document.getElementById('copyBtn');
    if (copyBtn) copyBtn.onclick = () => duplicateSelection();
    document.getElementById('resetView').onclick = () => {
      state.cam = { x: -50, y: 0, scale: 1 };
      if (is3dView()) setCamPreset(state.objects.some(o => o.type === 'lcdSource') ? 'lcd' : 'iso');
      else render();
    };
    document.getElementById('saveBtn').onclick = saveScene;
    const ry = document.getElementById('restoreYes');
    if (ry) ry.onclick = acceptRestore;
    const rn = document.getElementById('restoreNo');
    if (rn) rn.onclick = discardRestore;
    document.getElementById('loadBtn').onclick = () => document.getElementById('fileInput').click();
    document.getElementById('fileInput').onchange = loadScene;
    document.getElementById('pngBtn').onclick = exportPNG;
    document.getElementById('demoBtn').onclick = loadDemo;
    const louverDemo = document.getElementById('louverDemoBtn');
    const singleDemo = document.getElementById('singleLouverDemoBtn');
    if (louverDemo) louverDemo.onclick = () => loadLouverDemo();
    if (singleDemo) singleDemo.onclick = () => loadLouverDemo(true);
    const lcdDemo = document.getElementById('lcdDemoBtn');
    if (lcdDemo) lcdDemo.onclick = loadLCDDemo;
    const eyeDemo = document.getElementById('openEyeDemoBtn');
    if (eyeDemo && eyeUI) eyeDemo.onclick = () => loadLCDDemo(true);
    const scanDemo = document.getElementById('scanDemoBtn');
    if (scanDemo && eyeUI?.scan) scanDemo.onclick = () => eyeUI.scan.demo();
    const cdBtn = document.getElementById('circDemoBtn');
    if (cdBtn) cdBtn.onclick = loadCircularDemo;
    const clcBtn = document.getElementById('clcDemoBtn');
    if (clcBtn) clcBtn.onclick = loadCLCDemo;
  }

  /* ============================ 自动保存 / 启动恢复 ============================
     每次 pushHistory（以及撤销/重做）之后 1s 节流把场景写进 localStorage；
     启动时若发现上次会话的存档，只给一行「恢复上次场景 / 重新开始」，**绝不自动覆盖**。
     用户没做出选择前暂停自动保存 —— 否则启动时的演示场景会在 1s 后把存档冲掉。
     file:// 或隐私模式下 localStorage 可能整个不可用，所有访问都必须能安全失败。 */
  const AUTOSAVE_KEY = 'ray-optics.autosave.v1';
  let autosaveReady = false;    // 启动基线的 pushHistory 不写盘
  let autosaveTimer = null;
  let autosaveNote = '';        // 存储不可用/超配额时显示在状态栏
  let pendingRestore = null;    // 非 null 期间暂停自动保存

  function localStore() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
      if (typeof localStorage !== 'undefined' && localStorage) return localStorage;
    } catch (e) { /* 隐私模式 / file:// 受限：访问 window.localStorage 本身就会抛 */ }
    return null;
  }

  // 比较场景是否就是当前演示场景：按键排序后再序列化，避免字段顺序差异造成误判
  function sceneKey(objects) {
    return JSON.stringify((objects || []).map((o) => {
      const d = JSON.parse(JSON.stringify(o)), out = {};
      for (const k of Object.keys(d).sort()) out[k] = d[k];
      return out;
    }));
  }

  function readAutosave() {
    const ls = localStore();
    if (!ls) return null;
    try {
      const raw = ls.getItem(AUTOSAVE_KEY);
      if (!raw) return null;
      const env = JSON.parse(raw);
      const data = typeof env.scene === 'string' ? JSON.parse(env.scene) : env.scene;
      if (!data || !Array.isArray(data.objects)) return null;
      return { data, savedAt: Number(env.savedAt) || 0 };
    } catch (e) { return null; }   // 存档损坏 / 版本不认识：当作没有，不打断启动
  }

  function writeAutosave() {
    if (autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; }
    const ls = localStore();
    if (!ls) { autosaveNote = '自动保存不可用'; return false; }
    try {
      // 场景 JSON 里含公式字符串，纯数据；参数曲线顶点多时可能顶到 5MB 配额
      ls.setItem(AUTOSAVE_KEY, JSON.stringify({ v: 1, savedAt: Date.now(), scene: serialize() }));
      autosaveNote = '';
      return true;
    } catch (e) {
      autosaveNote = '自动保存不可用（请手动保存 JSON）';
      return false;
    }
  }

  function scheduleAutosave() {
    if (!autosaveReady || pendingRestore || !localStore()) return;
    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      autosaveTimer = null;
      if (!pendingRestore) writeAutosave();
    }, 1000);
  }

  function flushAutosave() {
    if (autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; }
    if (!autosaveReady || pendingRestore) return false;
    return writeAutosave();
  }

  function hideRestoreBar() {
    const bar = document.getElementById('restoreBar');
    if (bar) bar.style.display = 'none';
  }
  function showRestoreBar(saved) {
    const bar = document.getElementById('restoreBar');
    if (!bar) return;
    const note = document.getElementById('restoreNote');
    let when = '上次会话';
    try {
      if (saved.savedAt) when = new Date(saved.savedAt).toLocaleString('zh-CN', { hour12: false });
    } catch (e) { /* 某些运行时没有完整 Intl，退回相对说法 */ }
    if (note) note.textContent = `检测到上次的场景（${(saved.data.objects || []).length} 个元件，保存于 ${when}）。当前是演示场景，未自动覆盖。`;
    bar.style.display = 'block';
  }

  // 启动流程末尾调用一次；测试也可以通过 __rayApp.autosave.checkStartup() 复现
  function checkAutosaveOnStartup() {
    const saved = readAutosave();
    if (!saved) { hideRestoreBar(); return false; }
    if (sceneKey(saved.data.objects) === sceneKey(state.objects)) {
      pendingRestore = null; hideRestoreBar(); return false;   // 存档就是演示场景，不打扰
    }
    pendingRestore = saved;
    showRestoreBar(saved);
    return true;
  }

  function acceptRestore() {
    if (!pendingRestore) return false;
    const data = pendingRestore.data;
    try {
      state.objects = (data.objects || []).map(o => rehydrate(o)).filter(Boolean);
      Object.assign(state.settings, { sourceWavelengths: false, coneFactor: 4, rayExposure: 0, lcdView: 'all', eyeActive: false, eye: null }, data.settings);
      restoreView();
      if (data.cam) state.cam = data.cam;
      state.hover = null; state.selection = []; state.selected = null;
      state.pending = null; state.drag = null; state.box = null;
      // 撤销栈不跨会话：恢复出来的这一帧就是新基线，否则 Ctrl+Z 会退回上个会话的演示场景
      history.stack = []; history.idx = -1; history.key = null;
      pendingRestore = null;
      hideRestoreBar();
      applyTheme(state.settings.theme || 'dark', { render: false });
      syncGlobals(); renderProps();
      pushHistory();
      render();
      writeAutosave();     // 立刻落盘，避免什么都没改就刷新时又弹一次
      return true;
    } catch (e) {
      if (typeof alert === 'function') alert('恢复失败: ' + e.message);
      discardRestore();
      return false;
    }
  }

  function discardRestore() {
    const ls = localStore();
    if (ls) { try { ls.removeItem(AUTOSAVE_KEY); } catch (e) { /* 只读存储 */ } }
    pendingRestore = null;
    hideRestoreBar();
    return true;
  }

  function serialize() {
    // “对照 2D 光扇”只临时改变观察方式。手动与自动保存都保留原空间采样设置。
    const settings = restoreSpace
      ? { ...state.settings, emit3d: true, lcdView: restoreSpace.view }
      : state.settings;
    return JSON.stringify({ objects: state.objects, settings, cam: state.cam }, null, 2);
  }
  function saveScene() {
    const blob = new Blob([serialize()], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = 'ray-optics-scene.json'; a.click();
    URL.revokeObjectURL(a.href);
  }
  function loadScene(e) {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const data = JSON.parse(r.result);
        // JSON 不保存函数：按 type 用 create() 重建，恢复 emit/intersect/interact 方法
        state.objects = (data.objects || []).map(o => rehydrate(o)).filter(Boolean);
        Object.assign(state.settings, { sourceWavelengths: false, coneFactor: 4, rayExposure: 0, lcdView: 'all', eyeActive: false, eye: null }, data.settings);
        restoreView();
        if (data.cam) state.cam = data.cam;
        state.hover = null; state.selection = []; state.selected = null;
        pushHistory();
        applyTheme(state.settings.theme || 'dark', { render: false });   // 面板配色跟着场景走
        syncGlobals(); renderProps(); render();
      } catch (err) { alert('载入失败: ' + err.message); }
    };
    r.readAsText(f);
    e.target.value = '';
  }
  function restoreView() {
    resetBounceFilter();
    restoreSpace = null;
    eyeUI?.hide();
    trace3Res = null;
    state.pending = null; state.raySel = null;
    const V = window.View3D;
    if (V) {
      V.enabled = is3dView();
      if (is3dView()) {
        if (state.objects.some(o => o.type === 'lcdSource')) V.setPreset('lcd');
        V.fit(state.objects);
      }
    }
    syncViewTabs();
  }

  function syncGlobals() {
    const dens = activeDensity();
    document.getElementById('rayDensity').value = dens;
    document.getElementById('rdv').textContent = dens.toFixed(2);
    document.getElementById('simColors').checked = state.settings.simulateColors;
    const pcEl = document.getElementById('polColor');
    if (pcEl) pcEl.checked = !!state.settings.polColor;
    const lgEl = document.getElementById('polLegendRow');
    if (lgEl) lgEl.style.display = state.settings.polColor ? '' : 'none';
    document.getElementById('defWave').value = state.settings.defaultWavelength;
    document.getElementById('dwv').textContent = state.settings.defaultWavelength;
    document.getElementById('cutoff').value = Math.log10(Math.max(1e-9, state.settings.cutoff));
    document.getElementById('cov').textContent = fmtCutoff(state.settings.cutoff);
    document.getElementById('cov').title = cutoffHint(state.settings.cutoff);
    updateCutoffNote();
    document.getElementById('showGrid').checked = state.settings.showGrid;
    const e3cb = document.getElementById('emit3d');
    if (e3cb) e3cb.checked = state.settings.emit3d !== false;
    const factor = document.getElementById('coneFactor');
    if (factor) factor.value = String(state.settings.coneFactor || 1);
    const thSel = document.getElementById('themeSel');
    if (thSel) thSel.value = state.settings.theme || 'dark';
    syncColorControls();
    syncViewControls();
    sync3dControls();
  }
  function exportPNG() {
    if (isEyeView() && eyeUI.scan?.active) return eyeUI.scan.savePNG();
    if (isEyeView() && !eyeUI.layout) return eyeUI.savePNG();
    const a = document.createElement('a'); a.href = canvas.toDataURL('image/png'); a.download = 'ray-optics.png'; a.click();
  }

  /* ============================ 默认演示场景 ============================ */
  function lcdDemoObjects(polar = false) {
    // 示例单位 mm。屏的局部宽度沿 Z，坐标 y 向下。窗口贴近正交百叶的出光面。
    const a = 37.7 * Math.PI / 180;
    const u = { x: Math.cos(a), y: Math.sin(a) }, n = { x: u.y, y: -u.x };
    const ends = (length, gap) => {
      const c = O.vec.add({ x: 0, y: 200 }, O.vec.mul(n, gap));
      const v = O.vec.mul(u, length / 2);
      return { p1: O.vec.sub(c, v), p2: O.vec.add(c, v) };
    };
    const parts = [
      TYPES.lcdSource.create({ ...ends(90, 0), panelWidth: 160, rows: 9, cols: 16,
        samples: 96, spread: 70, spreadH: 70, polarization: 's' }),
      TYPES.controlFilm.create({ ...ends(100, 1), panelWidth: 170, viewAngle: 48, axis: 90 }),
      TYPES.louver.create({ p1: { x: -160, y: 0 }, p2: { x: 380, y: 0 },
        thickness: 3, spacing: 0.3, azimuth: 45, wallMedium: 1.5 }),
      TYPES.windowFilm.create({ p1: { x: -160, y: -0.5 }, p2: { x: 380, y: -0.5 },
        panelWidth: 540, offsetU: 50.5627, offsetV: 0, shape: 'trapezoid',
        windowHeight: 176.08533, windowWidth: 278.1368, endWidth: 337.0683 }),
    ];
    if (polar) {
      // 与玻璃贴合方向有关。输入片平行于 LCD，输出两片平行于板，局部轴都从 p1→p2 起算。
      // 宽窗口按 500 mm、4 mm 瞳孔、左右 20° 眼位对整屏边界的并集留出余量。
      parts[1].enabled = false;
      Object.assign(parts[3], { windowHeight:182, offsetU:51, windowWidth:380, endWidth:500 });
      const parallel = y => ({ p1:{x:-160,y}, p2:{x:380,y} });
      parts.push(TYPES.waveplate.create({ ...ends(180,0.3), fastAxis:2, retard:90 }),
        TYPES.waveplate.create({ ...parallel(-1), fastAxis:-15, retard:180 }),
        TYPES.polarizer.create({ ...parallel(-1.5), axis:56, extinction:1e-4 }));
    }
    return parts;
  }

  // 复现双波片检偏实验。坐标保留原始精度，避免舍入移动微通道入口。
  function loadReflectionDemo(group='all', thickness=3, direction='all') {
    const source=TYPES.angleSource.create({x:-571.7142944335938,y:328.3285278320313,
      brightness:1,wavelength:550,polarization:'s',polAngle:0,polHand:'right',rot:142.3,spread:60,spreadH:60});
    const board=TYPES.louver.create({p1:{x:-632.7657745237511,y:-25.95888013190563},
      p2:{x:688.5542254762486,y:-25.95888013190563},thickness:thickness===.95 ? .95 : 3,
      spacing:.3,azimuth:45,wallMedium:1.5,glassPath:true});
    state.objects=[source,board,
      TYPES.waveplate.create({p1:{x:-581.9457745237513,y:255.9711198680943},
        p2:{x:-493.6157745237513,y:332.2011198680943},retard:90,fastAxis:45}),
      TYPES.waveplate.create({p1:{x:-632.7657745237514,y:-50.15888013190563},
        p2:{x:683.7142254762484,y:-50.15888013190563},retard:90,fastAxis:45}),
      TYPES.polarizer.create({p1:{x:-635.1857745237513,y:-84.03888013190563},
        p2:{x:739.3742254762485,y:-84.03888013190563},axis:0,extinction:1e-4})];
    for (const o of state.objects) o.name=uniqueName(o.type);
    Object.assign(state.settings,{mode:'rays',theme:'dark',view:'2d',observer:null,eyeActive:false,eye:null,
      emit3d:true,coneFactor:4,lcdView:'all',rayModeDensity:.1,imageModeDensity:1,simulateColors:false,
      polColor:true,polRealistic:true,sourceWavelengths:false,defaultWavelength:550,showGrid:true,
      correctBrightness:false,rayExposure:0,colorMode:'default',cutoff:1e-4,maxDepth:40,maxRays:20000});
    restoreView();
    state.hover=null; state.drag=null; state.box=null; state.box3=null;
    reflectionDemo=true;
    state.bounceFilter=bounceKeys.includes(group)?group:'all';
    state.directionFilter=directions.includes(direction)?direction:'all';
    state.cam={x:-37.79147825910297,y:-1.067398808663457,scale:.8264462809917357};
    applyTheme('dark',{render:false});
    setTool('select'); select(board);
    pushHistory(); syncGlobals(); setView('2d');
    // 等移动端的厚度栏和筛选条排版完成。给画布上方两个筛选行和操作提示留出空间，
    // 仅在取景时移动相机，保持焦点在提示下方，光源在底部状态条上方。
    const rect = canvas.parentElement?.getBoundingClientRect();
    const w = rect?.width || W, h = rect?.height || H;
    if (w > 0 && h > 0) {
      const focus = 2 * board.p1.y - source.y;
      const top = Math.min(208, .48 * h), bottom = h - Math.min(76, .19 * h);
      state.cam.scale = Math.min(state.cam.scale, w/1660, h/1000, (bottom - top) / (source.y - focus));
      state.cam.y = Math.min(state.cam.y, focus + (h/2 - top) / state.cam.scale);
      render({reuseRays:true});
    }
    const right=document.getElementById('right');
    if (right) right.scrollTop=0;
  }

  function reflectionLink() {
    const [name,query]=window.location?.hash?.split('?') || [];
    if (name!=='#reflection') return false;
    const params=new URLSearchParams(query || '');
    loadReflectionDemo(params.get('show'), Number(params.get('thickness')), params.get('image'));
    return true;
  }

  function loadLouverDemo(single=false) {
    resetBounceFilter();
    restoreSpace=null; eyeUI?.hide();
    const source=TYPES.angleSource.create({x:0,y:164,rot:180,spread:110,spreadH:60,polarization:'s'});
    const board=TYPES[single?'louver1':'louver'].create({p1:{x:-264,y:0},p2:{x:264,y:0},
      thickness:.95,spacing:.3,glassPath:true,wallMedium:1.5});
    state.objects=[source,board];
    for(const o of state.objects) o.name=uniqueName(o.type);
    state.cam={x:0,y:0,scale:1};
    Object.assign(state.settings,{mode:'rays',view:'2d',eyeActive:false,emit3d:true,coneFactor:4,
      polRealistic:true,simulateColors:false,polColor:true,correctBrightness:false,colorMode:'default',
      sourceWavelengths:true,defaultWavelength:550,rayModeDensity:.15,cutoff:1e-4,maxDepth:40,maxRays:80000});
    state.pending=null; state.hover=null; state.drag=null; trace3Res=null;
    setTool('select'); select(board);
    pushHistory(); syncGlobals(); setView('2d');
    const right=document.getElementById('right');
    if (right) right.scrollTop=0;
  }

  function loadLCDDemo(eyeMode = false, legacyScan = false, polar = false) {
    resetBounceFilter();
    const showEye = eyeMode === true && !!eyeUI;
    restoreSpace = null;
    eyeUI?.hide();
    state.objects = lcdDemoObjects(polar);
    if (showEye) {
      Object.assign(state.objects[0], { pattern: 'image', image: window.EyeUI.testChart(), spread: 120, spreadH: 120 });
      if (!legacyScan) {
        // 示例以 37.7° 主光线、n=1.5、p=0.3 mm 设计每层横移约一格。不是某款板的标称尺寸。
        state.objects[0].samples = 111;  // 144 点 × 111 方向，低于 16000 条初始光线预算
        Object.assign(state.objects[2], { thickness: 0.95, glassPath: true });
        state.objects[1].realTransmission = true;
      }
    }
    for (const o of state.objects) o.name = uniqueName(o.type);
    state.cam = { x: 90, y: 0, scale: 1 };
    Object.assign(state.settings, {
      mode: 'rays', emit3d: true, view: '3d', lcdView: legacyScan ? 'guide' : 'all', polRealistic: true,
      correctBrightness: !legacyScan, rayExposure: legacyScan ? 0 : 1.5, colorMode: legacyScan ? 'default' : 'reinhard',
      eyeActive: showEye, eye: showEye ? { ...window.EyeOptics.defaults(state.objects), compare: true, bare:polar } : null,
      simulateColors: false, polColor: false, sourceWavelengths: true,
      defaultWavelength: 550, cutoff: 1e-4, maxDepth: 40, maxRays: 80000,
    });
    state.pending = null; state.hover = null;
    setTool('select'); setSelection([]);
    trace3Res = null;
    if (window.View3D) window.View3D.setPreset('lcd');
    pushHistory(); syncGlobals(); setView(showEye ? 'eye' : '3d');
    const right = document.getElementById('right');
    if (right) right.scrollTop = 0;
  }

  // 预设载入前保持当前场景不动。使用所选眼位看图，扫描中心仍是原始中心眼位。
  function loadComparisonScene(kind, {point, minMain, metric, inspect}) {
    const P=window.EyePresets;
    const preset=P.scene(kind,window.EyeUI.testChart()), e=preset.settings.eye;
    Object.assign(e.scan,{minMain,metric});
    const position=window.EyeScan.grid(preset.objects,e,e.scan)[point];
    Object.assign(e,position.eye);
    eyeUI.hide();
    state.objects=preset.objects;
    state.cam=preset.cam;
    Object.assign(state.settings,preset.settings);
    state.drag=null; state.box=null; state.box3=null;
    restoreView();
    setTool('select'); setSelection([]);
    pushHistory(); syncGlobals(); renderProps(); render();
    eyeUI.scan.openPreset(kind,point,inspect);
  }

  function loadDemo() {
    state.objects = [
      TYPES.pointSource.create({ x: -260, y: 0, brightness: 1, wavelength: 550 }),
      TYPES.idealLens.create({ p1: { x: 0, y: -110 }, p2: { x: 0, y: 110 }, focalLength: 100 }),
      TYPES.mirror.create({ p1: { x: 220, y: -110 }, p2: { x: 220, y: 110 } }),
      TYPES.grating.create({ p1: { x: 0, y: 130 }, p2: { x: 0, y: 200 }, lineDensity: 1000 }),
    ];
    for (const o of state.objects) if (!o.name) o.name = uniqueName(o.type);
    state.cam = { x: -10, y: 0, scale: 1 };
    state.hover = null;
    pushHistory();
    setSelection([]); render();
  }

  /* 圆偏振演示：0° 线偏振 → λ/4 波片（快轴 45°，朝观察者倾斜）变左旋圆偏振
     → 左旋圆检偏器全通 → 探测器。选中圆检偏器把「透过旋向」切到右旋，
     光线立即消光、探测器功率归零，可直接验证左右旋鉴别。 */
  function loadCircularDemo() {
    state.objects = [
      TYPES.singleRay.create({
        p1: { x: -340, y: 0 }, p2: { x: -270, y: 0 },
        brightness: 1, wavelength: 550, polarization: 'linear', polAngle: 0,
      }),
      TYPES.polarizer.create({
        p1: { x: -230, y: -90 }, p2: { x: -230, y: 90 }, axis: 0, extinction: 0,
      }),
      TYPES.waveplate.create({
        p1: { x: -100, y: -90 }, p2: { x: -100, y: 90 }, retard: 90, fastAxis: 45,
      }),
      TYPES.circularPolarizer.create({
        p1: { x: 60, y: -90 }, p2: { x: 60, y: 90 }, hand: 'left', transmission: 1, extinction: 0,
      }),
      TYPES.detector.create({
        p1: { x: 210, y: -90 }, p2: { x: 210, y: 90 },
      }),
    ];
    for (const o of state.objects) if (!o.name) o.name = uniqueName(o.type);
    state.cam = { x: -50, y: 0, scale: 1 };
    state.settings.polColor = true;
    state.settings.simulateColors = false;
    state.hover = null;
    pushHistory();
    syncGlobals();
    setSelection([]); render();
  }

  /* CLC 反射示例：右旋圆偏振光斜入射右旋 CLC（λc=560 nm，带 525–595 nm），
     带内同旋向光几乎全反射且保持右旋（青绿 + ⟳）；把 CLC「螺旋旋向」切到左旋，
     或把光源波长调到带外（如 700 nm），反射即消失、光全部透射。 */
  function loadCLCDemo() {
    state.objects = [
      TYPES.singleRay.create({
        p1: { x: -320, y: -160 }, p2: { x: -240, y: -120 },
        brightness: 1, wavelength: 550, polarization: 'circular', polHand: 'right',
      }),
      TYPES.clcPolarizer.create({
        p1: { x: 0, y: -120 }, p2: { x: 0, y: 120 },
        hand: 'right', pitch: 350, nAvg: 1.6, dn: 0.2, turns: 10,
      }),
      TYPES.detector.create({
        p1: { x: -160, y: 20 }, p2: { x: -160, y: 140 },
      }),
    ];
    for (const o of state.objects) if (!o.name) o.name = uniqueName(o.type);
    state.cam = { x: -100, y: 0, scale: 1 };
    state.settings.polColor = true;
    state.settings.simulateColors = false;
    state.hover = null;
    pushHistory();
    syncGlobals();
    setSelection([]); render();
  }

  /* ============================ 调试接口 ============================ */
  // 便于浏览器控制台与自动化测试访问内部状态
  if (typeof window !== 'undefined') {
    window.__rayApp = {
      state, render, renderProps, select, setSelection, hitTest, s2w, w2s, addObject, TYPES, O,
      isSelected, duplicateSelection, copySelection, pasteClipboard, deleteSelection,
      undo, redo, history, objBounds, translateObj, cloneObjects, updateHistoryButtons, pushHistory,
      getHandles, applyHandle, bulgeHandlePos, setBulgeFromPoint, alignSelection, syncAlignButtons,
      uniqueName, rehydrate, applyNumInput, CATS, SCHEMA, SEG_TYPES,
      // 光线探测器
      rayHitAt, selectRay, clearRaySel, selectedRay, renderRayPanel, objLabel, polSummary, drawSelectedRay, setTool,
      setViewMode, ensureObserver, syncViewControls, imagePoints, applyObserverInput, syncGlobals,
      activeDensity, setActiveDensity, fmtCutoff, cutoffHint, updateCutoffNote, updateBudgetNote,
      autosave: {
        key: AUTOSAVE_KEY, read: readAutosave, write: writeAutosave, flush: flushAutosave,
        checkStartup: checkAutosaveOnStartup, restore: acceptRestore, discard: discardRestore,
        status: () => autosaveNote || 'ok', pending: () => !!pendingRestore,
      },
      applyTheme, setCorrectBrightness, setColorMode, syncColorControls,
      effectiveColorMode, rayRelCorrect, toneMapLightLayer, THEMES, lightLayerInfo,
      // 绘制形态（测试用：直接调单个元件的绘制分支）
      drawElement, halfPlaneQuad, rayPts, glassFillOf, gratingDash,
      drawHandArrow, drawRayHandArrow, loadDemo, loadCircularDemo, loadCLCDemo, loadLCDDemo, loadLouverDemo,
      loadReflectionDemo, setBounceFilter, setDirectionFilter, bounceGroup, matchesBounces, reflectionRoute,
      get louverAnalysis() { return bounceGroups?.analysis; },
      get lastResult() { return lastResult; },
      // 3D：视图切换与相机
      setView, is3dView, render3d, syncViewTabs, bindViewTabs,
      isEyeView, get eyeUI() { return eyeUI; }, serialize,
      setCamPreset, sync3dControls, syncPivot3,
      view3d: (typeof window !== 'undefined' ? window.View3D : null),
    };
  }

  /* ============================ 启动 ============================ */
  if (window.EyeUI) eyeUI = window.EyeUI.install({
    state, render, renderProps, select, objLabel, pushHistory, scheduleAutosave, loadLCDDemo,
  });
  buildToolbar();
  bindGlobals();
  bindViewTabs();
  applyTheme(state.settings.theme || 'dark', { render: false });   // 同步面板 CSS 变量
  syncGlobals();
  setTool('select');
  const comparison=eyeUI?.scan && window.EyeComparison?.install(loadComparisonScene);
  if (comparison?.start()) { /* 已直接进入指定的 621 点场景 */ }
  else if (window.location?.hash === '#scan-wide' && eyeUI?.scan) eyeUI.scan.demo(true);
  else if (window.location?.hash === '#scan' && eyeUI?.scan) eyeUI.scan.demo();
  else if (window.location?.hash === '#eye' && eyeUI) loadLCDDemo(true);
  else if (window.location?.hash === '#polar' && eyeUI) loadLCDDemo(true,false,true);
  else if (reflectionLink()) { /* 分享的双波片反射对比 */ }
  else if (window.location?.hash === '#louver') loadLouverDemo();
  else if (window.location?.hash === '#louver1') loadLouverDemo(true);
  else if (window.location?.hash === '#lcd') loadLCDDemo();
  else loadDemo();
  // 以演示场景作为撤销基线；这一步不写盘，防止把上次会话的存档冲掉
  history.stack = []; history.idx = -1; history.key = null;
  pushHistory();
  autosaveReady = true;
  checkAutosaveOnStartup();
  window.addEventListener('hashchange', reflectionLink);
  window.addEventListener('resize', resize);
  if (typeof ResizeObserver !== 'undefined' && canvas.parentElement) {
    // 预览面板/窗口尺寸变化时自动重排画布（避免初始 0 高度导致画面错位）
    new ResizeObserver(() => resize()).observe(canvas.parentElement);
  }
  resize();
  comparison?.showInitial();
})();
