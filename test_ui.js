/* 交互桩：在 Node 里真实执行 app.js，模拟鼠标/键盘验证 撤销·框选·多选移动·复制 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* ---------------- 极简 DOM ---------------- */
function noop() { }

function MockEl(tag) {
  this.tag = (tag || 'div').toLowerCase();
  this.children = [];
  this.style = {};
  this.dataset = {};
  this.classList = {
    _s: new Set(),
    add: (c) => this.classList._s.add(c),
    remove: (c) => this.classList._s.delete(c),
    toggle: (c, on) => { if (on) this.classList._s.add(c); else this.classList._s.delete(c); },
    contains: (c) => this.classList._s.has(c),
  };
  this._text = '';
  this._html = '';
  this._listeners = {};
  this.width = 800; this.height = 600;
  this.value = ''; this.checked = false; this.disabled = false;
  this.type = ''; this.step = ''; this.min = ''; this.max = ''; this.title = '';
}
MockEl.prototype.appendChild = function (c) { this.children.push(c); return c; };
Object.defineProperty(MockEl.prototype, 'innerHTML', {
  get() { return this._html; },
  set(v) { this._html = v; this.children = []; this._text = String(v).replace(/<[^>]*>/g, ''); },
});
Object.defineProperty(MockEl.prototype, 'textContent', {
  get() { return this._text; },
  set(v) { this._text = String(v); this._html = ''; this.children = []; },
});
MockEl.prototype.addEventListener = function (t, fn) { (this._listeners[t] = this._listeners[t] || []).push(fn); };
MockEl.prototype.removeEventListener = noop;
// 离屏 canvas 的 2d 上下文桩：光层需要 createImageData / putImageData / drawImage
function makeCtx2d() {
  const t = { calls: { putImageData: 0, drawImage: 0 } };
  return new Proxy(t, {
    get(tt, k) {
      if (k in tt) return tt[k];
      if (k === 'createImageData') return (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
      if (k === 'putImageData') return () => { tt.calls.putImageData++; };
      if (k === 'drawImage') return () => { tt.calls.drawImage++; };
      return noop;
    },
    set(tt, k, v) { tt[k] = v; return true; },
  });
}
MockEl.prototype.getContext = function () {
  if (!this._ctx) this._ctx = makeCtx2d();
  return this._ctx;
};
MockEl.prototype.getBoundingClientRect = function () {
  if (this._rect) return this._rect;
  return { left: 0, top: 0, width: this.width || 800, height: this.height || 600 };
};

/* 主画布 2d 上下文：可录制模式。
   平时 __rec = false，所有绘制调用都是空操作（渲染开销可忽略）；
   测「元件形态」时打开 __rec，就能逐条断言到底画了几笔、线宽/虚线/填充是什么。
   save/restore 必须真的维护状态栈，否则 globalAlpha、lineWidth 会串。 */
function makeRecCtx() {
  const t = {
    __rec: false, __ops: [], __dash: [], __stack: [],
    lineWidth: 1, strokeStyle: '#000', fillStyle: '#000',
    font: '10px x', globalAlpha: 1, globalCompositeOperation: 'source-over',
    textAlign: 'start', textBaseline: 'alphabetic', lineCap: 'butt', lineJoin: 'miter',
    canvas: { width: 800, height: 600 },
    push(op) { if (t.__rec) t.__ops.push(op); },
    save() {
      t.__stack.push({
        lineWidth: t.lineWidth, strokeStyle: t.strokeStyle, fillStyle: t.fillStyle,
        globalAlpha: t.globalAlpha, gco: t.globalCompositeOperation, dash: t.__dash.slice(),
        font: t.font, ta: t.textAlign, tb: t.textBaseline, lc: t.lineCap, lj: t.lineJoin,
      });
    },
    restore() {
      const s = t.__stack.pop(); if (!s) return;
      t.lineWidth = s.lineWidth; t.strokeStyle = s.strokeStyle; t.fillStyle = s.fillStyle;
      t.globalAlpha = s.globalAlpha; t.globalCompositeOperation = s.gco; t.__dash = s.dash;
      t.font = s.font; t.textAlign = s.ta; t.textBaseline = s.tb; t.lineCap = s.lc; t.lineJoin = s.lj;
    },
    beginPath() { t.push({ op: 'begin' }); },
    moveTo(x, y) { t.push({ op: 'moveTo', x, y }); },
    lineTo(x, y) { t.push({ op: 'lineTo', x, y }); },
    closePath() { t.push({ op: 'close' }); },
    arc(cx, cy, r, a0, a1, ccw) { t.push({ op: 'arc', cx, cy, r, a0, a1, ccw: !!ccw }); },
    rect(x, y, w, h) { t.push({ op: 'rect', x, y, w, h }); },
    stroke() { t.push({ op: 'stroke', w: t.lineWidth, style: t.strokeStyle, dash: t.__dash.slice(), alpha: t.globalAlpha }); },
    fill() { t.push({ op: 'fill', style: t.fillStyle, alpha: t.globalAlpha }); },
    fillRect(x, y, w, h) { t.push({ op: 'fillRect', x, y, w, h, style: t.fillStyle }); },
    strokeRect(x, y, w, h) { t.push({ op: 'strokeRect', x, y, w, h }); },
    setLineDash(d) { t.__dash = (d || []).slice(); },
    getLineDash() { return t.__dash.slice(); },
    measureText(s) {
      const str = String(s == null ? '' : s);
      return {
        width: str.length * 6, actualBoundingBoxLeft: 0, actualBoundingBoxRight: str.length * 6,
        actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 2,
        fontBoundingBoxAscent: 10, fontBoundingBoxDescent: 2,
      };
    },
    fillText(s, x, y) { t.push({ op: 'text', s: String(s), x, y }); },
    clearRect() { }, setTransform() { }, translate() { }, rotate() { }, scale() { },
    drawImage() { }, putImageData() { },
    createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; },
  };
  return new Proxy(t, {
    get(o, k) { return (k in o) ? o[k] : noop; },
    set(o, k, v) { o[k] = v; return true; },
  });
}

const parent = new MockEl('div');
parent._rect = { left: 0, top: 0, width: 800, height: 600 };
parent.clientWidth = 800; parent.clientHeight = 600;

const canvas = new MockEl('canvas');
canvas.parentElement = parent;
const ctx2d = makeRecCtx();
canvas.getContext = () => ctx2d;
canvas._rect = { left: 0, top: 0, width: 800, height: 600 };

const byId = {};
for (const id of ['hint', 'stat', 'props', 'rayPanel', 'tools', 'rayDensity', 'rdv', 'simColors', 'defWave', 'dwv',
  'cutoff', 'cov', 'covNote', 'budgetNote', 'showGrid', 'clearBtn', 'undoBtn', 'redoBtn', 'copyBtn', 'resetView',
  'alignLeft', 'alignHCenter', 'alignRight', 'alignTop', 'alignVCenter', 'alignBottom',
  'saveBtn', 'loadBtn', 'fileInput', 'pngBtn', 'demoBtn', 'circDemoBtn', 'clcDemoBtn',
  'lcdDemoBtn', 'lcdDock', 'lcdView', 'lcdCounts', 'lcdElements', 'lcdCoverage',
  'restoreBar', 'restoreNote', 'restoreYes', 'restoreNo',
  'viewMode', 'obsBox', 'obsX', 'obsY', 'obsR', 'emit3d', 'emit3dRow',
  'themeSel', 'correctBrightness', 'colorMode', 'colorModeRow', 'polColor', 'polLegendRow',
  'polRealistic', 'polRealNote', 'sourceWaveRow', 'sourceWavelengths']) {
  byId[id] = new MockEl('div');
}
byId['canvas'] = canvas;
byId['rayDensity'].value = '0.2';
byId['defWave'].value = '550';
byId['cutoff'].value = '-4';   // 对数刻度：10^-4（相对出射亮度）

const docListeners = {};
const documentEl = {
  _attrs: {},
  setAttribute(k, v) { this._attrs[k] = String(v); },
  getAttribute(k) { return this._attrs[k] === undefined ? null : this._attrs[k]; },
};
const document = {
  documentElement: documentEl,
  getElementById: (id) => byId[id] || null,
  createElement: (t) => new MockEl(t),
  querySelectorAll: () => [],
  addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
  body: new MockEl('body'),
};

/* 内存版 localStorage：可切换 _fail 模拟配额耗尽 / 隐私模式 */
function makeStorage() {
  const m = new Map();
  return {
    _m: m, _fail: false,
    getItem(k) { return m.has(String(k)) ? m.get(String(k)) : null; },
    setItem(k, v) { if (this._fail) throw new Error('QuotaExceededError'); m.set(String(k), String(v)); },
    removeItem(k) { m.delete(String(k)); },
    clear() { m.clear(); },
    key(i) { const ks = Array.from(m.keys()); return i < ks.length ? ks[i] : null; },
    get length() { return m.size; },
  };
}
const storage = makeStorage();

const winListeners = {};
const windowObj = {
  devicePixelRatio: 1,
  innerWidth: 1400, innerHeight: 800,
  localStorage: storage,
  addEventListener: (t, fn) => { (winListeners[t] = winListeners[t] || []).push(fn); },
  removeEventListener: noop,
  requestAnimationFrame: (f) => setTimeout(f, 0),
};

const sandbox = {
  document, window: windowObj, localStorage: storage, console,
  requestAnimationFrame: windowObj.requestAnimationFrame,
  setTimeout, clearTimeout, Math, JSON, Date, Number, parseFloat, parseInt, isFinite, isNaN,
  alert: (m) => console.log('[alert]', m),
};
sandbox.global = sandbox;
vm.createContext(sandbox);

/* ---------------- 载入引擎与界面 ---------------- */
const Optics = require('./optics.js');
sandbox.window.Optics = Optics;
vm.runInContext(fs.readFileSync(path.join(__dirname, 'optics.js'), 'utf8'), sandbox, { filename: 'optics.js' });
sandbox.window.Optics = sandbox.Optics || sandbox.window.Optics;
vm.runInContext(fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8'), sandbox, { filename: 'app.js' });

const app = sandbox.window.__rayApp;
if (!app) { console.error('FAIL: __rayApp 未创建'); process.exit(1); }
const st = app.state;

/* ---------------- 事件派发 ---------------- */
function fire(el, type, ev) {
  const ls = (el === canvas ? canvas._listeners : (el === windowObj ? winListeners : (el._listeners || {}))[type]) || [];
  for (const fn of ls) fn(Object.assign({ preventDefault: noop, target: el, button: 0, shiftKey: false, ctrlKey: false }, ev));
}
function fireWindow(type, ev) {
  (winListeners[type] || []).forEach(fn => fn(Object.assign({ preventDefault: noop, target: windowObj, button: 0, shiftKey: false, ctrlKey: false }, ev)));
}
function fireCanvas(type, ev) {
  (canvas._listeners[type] || []).forEach(fn => fn(Object.assign({ preventDefault: noop, target: canvas, button: 0, shiftKey: false, ctrlKey: false }, ev)));
}

function at(world) { const s = app.w2s(world); return { clientX: s.x, clientY: s.y }; }
function drag(fromWorld, toWorld, opts = {}) {
  fireCanvas('mousedown', Object.assign(at(fromWorld), opts));
  fireWindow('mousemove', Object.assign(at(toWorld), opts));
  fireWindow('mouseup', Object.assign(at(toWorld), opts));
}

let pass = 0, fail = 0;
function check(name, ok, info) {
  if (ok) { pass++; console.log('  PASS', name); }
  else { fail++; console.log('  FAIL', name, info === undefined ? '' : '→ ' + info); }
}

console.log('===== 交互验证 =====');

function OptsCreate(t, p) { return Optics.TYPES[t].create(p); }
function resetScene(list) {
  st.objects = list;
  app.history.stack = []; app.history.idx = -1; app.history.key = null;
  app.pushHistory();
  app.setSelection([]); app.render();
}

/* 0. 基线 */
const n0 = st.objects.length;
check('启动成功，演示场景有元件', n0 === 4, 'n=' + n0);
check('撤销按钮初始禁用', byId['undoBtn'].disabled === true, 'disabled=' + byId['undoBtn'].disabled);

/* 1. 添加元件 → 撤销 → 重做 */
app.addObject('pointSource', { x: -200, y: 120 });
const n1 = st.objects.length;
check('添加元件', n1 === n0 + 1, 'n=' + n1);
check('添加后可撤销', byId['undoBtn'].disabled === false);
app.undo();
check('撤销后回到原数量', st.objects.length === n0, 'n=' + st.objects.length);
app.redo();
check('重做后恢复添加', st.objects.length === n1, 'n=' + st.objects.length);

/* 2. 框选 */
resetScene([
  OptsCreate('mirror', { p1: { x: -300, y: -60 }, p2: { x: -300, y: 60 } }),
  OptsCreate('mirror', { p1: { x: -200, y: -60 }, p2: { x: -200, y: 60 } }),
  OptsCreate('mirror', { p1: { x: 300, y: -60 }, p2: { x: 300, y: 60 } }),
]);

drag({ x: -350, y: -100 }, { x: -150, y: 100 });
check('框选选中左侧 2 个元件', st.selection.length === 2, 'n=' + st.selection.length);
check('框选后多选面板生效', st.selected === null && st.selection.length === 2);

/* 3. 整体移动 */
const before = st.selection.map(o => ({ x: o.p1.x, y: o.p1.y }));
drag({ x: -300, y: 0 }, { x: -280, y: 20 });
const after = st.selection.map(o => ({ x: o.p1.x, y: o.p1.y }));
check('拖动其中一个可整体移动（都 +20,+20）',
  after.every((p, i) => Math.abs(p.x - before[i].x - 20) < 1e-6 && Math.abs(p.y - before[i].y - 20) < 1e-6),
  JSON.stringify(after));
check('未选中的元件不动', Math.abs(st.objects[2].p1.x - 300) < 1e-9, 'x=' + st.objects[2].p1.x);

/* 4. 撤销移动 */
app.undo();
const undone = st.objects.map(o => o.p1.x).sort((a, b) => a - b);
check('撤销后坐标复原', Math.abs(undone[0] + 300) < 1e-6 && Math.abs(undone[1] + 200) < 1e-6, undone.join(','));

/* 5. 复制：复制出的自动选中，且能一起移动 */
app.setSelection([st.objects[0], st.objects[1]]);
const nBefore = st.objects.length;
const baseX = st.selection.map(o => o.p1.x);
app.duplicateSelection();
check('复制后元件数翻倍', st.objects.length === nBefore + 2, 'n=' + st.objects.length);
check('复制出的自动被选中', st.selection.length === 2, 'sel=' + st.selection.length);
const copyX = st.selection.map(o => o.p1.x);
check('副本在原件基础上偏移 24', copyX.every((x, i) => Math.abs(x - baseX[i] - 24) < 1e-6), copyX.join(','));
const cBefore = st.selection.map(o => o.p1.x);
drag({ x: st.selection[0].p1.x, y: 0 }, { x: st.selection[0].p1.x + 10, y: 0 });
check('副本可一起移动', st.selection.every((o, i) => Math.abs(o.p1.x - cBefore[i] - 10) < 1e-6),
  st.selection.map(o => o.p1.x).join(','));

/* 6. 删除 + 撤销删除 */
const nDel = st.objects.length;
app.deleteSelection();
check('删除选中', st.objects.length === nDel - 2, 'n=' + st.objects.length);
app.undo();
check('撤销删除恢复', st.objects.length === nDel, 'n=' + st.objects.length);

/* 7. 快捷键 */
fireWindow('keydown', { key: 'a', ctrlKey: true });
check('Ctrl+A 全选', st.selection.length === st.objects.length, 'sel=' + st.selection.length);
fireWindow('keydown', { key: 'd', ctrlKey: true });
check('Ctrl+D 复制全选', st.objects.length === nDel * 2, 'n=' + st.objects.length);
fireWindow('keydown', { key: 'z', ctrlKey: true });
check('Ctrl+Z 撤销复制', st.objects.length === nDel, 'n=' + st.objects.length);

/* 8. Shift 点击加减选 */
resetScene([OptsCreate('mirror', { p1: { x: -300, y: -60 }, p2: { x: -300, y: 60 } }),
  OptsCreate('mirror', { p1: { x: 300, y: -60 }, p2: { x: 300, y: 60 } })]);
fireCanvas('mousedown', at({ x: -300, y: 0 })); fireWindow('mouseup', {});
check('点击选中 1 个', st.selection.length === 1, 'sel=' + st.selection.length);
fireCanvas('mousedown', Object.assign(at({ x: 300, y: 0 }), { shiftKey: true })); fireWindow('mouseup', {});
check('Shift+点击 加选', st.selection.length === 2, 'sel=' + st.selection.length);

/* 9. 平移不再影响选区（中键） */
const camX = st.cam.x;
fireCanvas('mousedown', Object.assign(at({ x: 0, y: 200 }), { button: 1 }));
fireWindow('mousemove', at({ x: 40, y: 200 }));
fireWindow('mouseup', {});
check('中键拖动平移视图', Math.abs(st.cam.x - (camX - 40)) < 1e-6, 'camX=' + st.cam.x);
check('平移不改变选区', st.selection.length === 2, 'sel=' + st.selection.length);

/* 9b. 曲线类三段式放置：先两端点、再曲率 */
resetScene([]);
st.tool = 'parabolicMirror';
fireCanvas('mousedown', at({ x: -100, y: -100 }));
check('第一击进入放置', !!st.pending && st.pending.stage === 1);
fireCanvas('mousemove', at({ x: -100, y: 100 }));
fireCanvas('mousedown', at({ x: -100, y: 100 }));
const pend = st.pending;
check('第二击定下两端点', !!pend && pend.stage === 2
  && Math.abs(pend.obj.p2.y - 100) < 1e-6 && Math.abs(pend.obj.p1.y + 100) < 1e-6,
  pend ? ('p1=' + JSON.stringify(pend.obj.p1) + ' p2=' + JSON.stringify(pend.obj.p2)) : 'no pending');
fireCanvas('mousemove', at({ x: -40, y: 0 }));
check('拖动鼠标设定曲率', Math.abs(st.pending.obj.bulge + 60) < 1.5, 'bulge=' + (st.pending && st.pending.obj.bulge));
fireCanvas('mousedown', at({ x: -40, y: 0 }));
check('第三击提交元件', st.objects.length === 1 && st.pending === null,
  'n=' + st.objects.length + ' pending=' + st.pending);
const placedPm = st.objects[0];
const frPlaced = Optics.parabolaFrame(placedPm);
const pts64 = Optics.parabolaPoints(placedPm, 64);
const dA = Math.min(Optics.vec.dist(pts64[0], placedPm.p1), Optics.vec.dist(pts64[0], placedPm.p2));
const dB = Math.min(Optics.vec.dist(pts64[pts64.length - 1], placedPm.p1), Optics.vec.dist(pts64[pts64.length - 1], placedPm.p2));
check('端点即口径（采样首末点落在 p1/p2 上）', dA < 1e-6 && dB < 1e-6, 'dA=' + dA + ' dB=' + dB);
check('拱高推出焦距 f=L²/(16h)', Math.abs(frPlaced.f - 200 * 200 / (16 * 60)) < 1e-6, 'f=' + frPlaced.f);
st.tool = 'select';

/* 9c. 圆弧镜：与抛物面镜完全同一套「两端点 + 曲率」操作 */
resetScene([]);
st.tool = 'arcMirror';
fireCanvas('mousedown', at({ x: -100, y: -80 }));
check('圆弧镜第一击进入放置', !!st.pending && st.pending.stage === 1);
fireCanvas('mousemove', at({ x: -100, y: 80 }));
fireCanvas('mousedown', at({ x: -100, y: 80 }));
check('圆弧镜第二击定下两端点', !!st.pending && st.pending.stage === 2
  && Math.abs(st.pending.obj.p1.y + 80) < 1e-6 && Math.abs(st.pending.obj.p2.y - 80) < 1e-6,
  st.pending ? JSON.stringify(st.pending.obj.p1) + ' / ' + JSON.stringify(st.pending.obj.p2) : 'no pending');
fireCanvas('mousemove', at({ x: -160, y: 0 }));     // 弦中点 (-100,0) 左侧 60 → 拱高 60
check('圆弧镜拖动鼠标设定曲率', Math.abs(st.pending.obj.bulge - 60) < 1.5, 'bulge=' + (st.pending && st.pending.obj.bulge));
fireCanvas('mousedown', at({ x: -160, y: 0 }));
st.tool = 'select';
const placedArc = st.objects[0];
check('圆弧镜第三击提交元件', st.objects.length === 1 && placedArc && placedArc.type === 'arcMirror',
  'n=' + st.objects.length + ' type=' + (placedArc && placedArc.type));

const afr = Optics.arcFrame(placedArc);
check('圆弧镜两端点与弧顶在同一圆上',
  Math.abs(Optics.vec.dist(afr.C, afr.A) - Optics.vec.dist(afr.C, afr.P)) < 1e-6
  && Math.abs(Optics.vec.dist(afr.C, afr.B) - Optics.vec.dist(afr.C, afr.P)) < 1e-6,
  'CA=' + Optics.vec.dist(afr.C, afr.A).toFixed(6));
check('圆弧半径 R = L²/(8|h|)+|h|/2', Math.abs(afr.R - (160 * 160 / (8 * 60) + 30)) < 1e-6, 'R=' + afr.R);
check('端点即口径（采样首末点落在 p1/p2 上）',
  Optics.vec.dist(Optics.arcPoints(placedArc, 64)[0], placedArc.p1) < 1e-6
  && Optics.vec.dist(Optics.arcPoints(placedArc, 64)[64], placedArc.p2) < 1e-6);

const arcHit = placedArc.intersect({ x: 300, y: 0 }, { x: -1, y: 0 });
check('射线命中弧顶（作用位置＝显示位置）',
  !!arcHit && Optics.vec.dist(arcHit.point, { x: -160, y: 0 }) < 0.5,
  arcHit ? `${arcHit.point.x.toFixed(3)},${arcHit.point.y.toFixed(3)}` : 'null');
check('超出两端点不参与作用', placedArc.intersect({ x: 300, y: 100 }, { x: -1, y: 0 }) === null);

// 傍轴平行光应会聚到 R/2（球面镜近轴焦点，位于凹面一侧）
const toC = Optics.vec.norm(Optics.vec.sub(afr.C, afr.P));
const Fpara = Optics.vec.add(afr.P, Optics.vec.mul(toC, afr.R / 2));
let focusDev = 0;
for (const yy of [-6, 0, 6]) {
  const hh = placedArc.intersect({ x: 400, y: yy }, { x: -1, y: 0 });
  if (!hh) { focusDev = 1e9; break; }
  const nd = placedArc.interact({ origin: { x: 400, y: yy }, dir: { x: -1, y: 0 }, points: [], wavelength: 550, brightness: 1, depth: 0 }, hh)[0].dir;
  const w = Optics.vec.sub(Fpara, hh.point);
  focusDev = Math.max(focusDev, Math.abs(w.x * nd.y - w.y * nd.x));
}
check('傍轴平行光会聚到 R/2（球面镜焦点）', focusDev < 0.5, 'dev=' + focusDev.toFixed(4));

// 曲率空心圆：位置＝弧顶，拖动即改拱高
app.setSelection([placedArc]); app.render();
const arcHs = app.getHandles(placedArc).filter(h => h.k === 'bulge');
check('圆弧镜出现曲率空心圆手柄', arcHs.length === 1, 'n=' + arcHs.length);
check('手柄位于弧顶', !!arcHs[0] && Optics.vec.dist(arcHs[0].p, { x: -160, y: 0 }) < 1e-6,
  arcHs[0] ? `${arcHs[0].p.x},${arcHs[0].p.y}` : 'null');
drag({ x: -160, y: 0 }, { x: -120, y: 0 });
check('拖动空心圆改变圆弧曲率', Math.abs(placedArc.bulge - 20) < 1e-6, 'bulge=' + placedArc.bulge);
app.undo();
check('圆弧曲率拖动可撤销', Math.abs(st.objects[0].bulge - 60) < 1e-6, 'bulge=' + st.objects[0].bulge);

/* 9d. 角度光源：两击放置（第一下位置、第二下朝向）+ 上下/左右两个张角 */
const keepArc = st.objects[0];          // 本段结束后要还回去，后面还有圆弧镜的面板断言
resetScene([]);
st.tool = 'angleSource';
fireCanvas('mousedown', at({ x: -100, y: 0 }));
check('角度光源第一击只定位置，不提交',
  !!st.pending && st.pending.stage === 1 && st.objects.length === 0,
  'pending=' + !!st.pending + ' n=' + st.objects.length);
fireCanvas('mousemove', at({ x: -40, y: 0 }));       // 鼠标在右侧 → 朝右（rot=90）
check('第二下之前朝向跟鼠标预览', !!st.pending && Math.abs(st.pending.obj.rot - 90) < 1e-6,
  'rot=' + (st.pending && st.pending.obj.rot));
fireCanvas('mousedown', at({ x: -40, y: 0 }));
const placedAS = st.objects[0];
check('第二击提交角度光源', st.objects.length === 1 && st.pending === null
  && placedAS && placedAS.type === 'angleSource',
  'n=' + st.objects.length + ' type=' + (placedAS && placedAS.type));
check('光源落在第一击的位置', !!placedAS && Math.abs(placedAS.x + 100) < 1e-6 && Math.abs(placedAS.y) < 1e-6,
  placedAS ? `${placedAS.x},${placedAS.y}` : 'null');
check('朝向由第二击决定（指向 +x ⇒ 90°）', !!placedAS && Math.abs(placedAS.rot - 90) < 0.1,
  'rot=' + (placedAS && placedAS.rot));
check('角度光源默认张角 60° / 60°', !!placedAS && placedAS.spread === 60 && placedAS.spreadH === 60,
  placedAS ? placedAS.spread + '/' + placedAS.spreadH : 'null');
st.tool = 'select';
app.setSelection([placedAS]); app.renderProps();
{
  const labels = walkLabels(byId['props']);
  check('面板: 角度光源有「上下张角」与「左右张角」两行',
    labels.indexOf('上下张角(°)') >= 0 && labels.indexOf('左右张角(°)') >= 0, labels.join('|'));
}
resetScene([keepArc]); app.setSelection([keepArc]); app.render();

/* 9e. Shift 横平竖直放置：按位移主轴把第二点吸附到水平/竖直 */
resetScene([]);
st.tool = 'mirror'; app.render();
check('放置提示写明 Shift 横平竖直', /Shift/.test(byId['hint'].innerHTML) && /横平竖直/.test(byId['hint'].innerHTML),
  byId['hint'].innerHTML);
st.tool = 'pointSource'; app.render();
check('点放置不提示 Shift（无效操作不误导）', !/横平竖直/.test(byId['hint'].innerHTML), byId['hint'].innerHTML);
st.tool = 'mirror'; app.render();
fireCanvas('mousedown', at({ x: -100, y: -20 }));
fireCanvas('mousemove', Object.assign(at({ x: 120, y: 30 }), { shiftKey: true }));
check('Shift 预览即吸附为水平', !!st.pending && Math.abs(st.pending.obj.p2.y + 20) < 1e-6
  && Math.abs(st.pending.obj.p2.x - 120) < 1e-6,
  st.pending ? JSON.stringify(st.pending.obj.p2) : 'no pending');
fireCanvas('mousedown', Object.assign(at({ x: 120, y: 30 }), { shiftKey: true }));
check('Shift 两击放置水平镜', st.objects.length === 1 && Math.abs(st.objects[0].p2.y + 20) < 1e-6,
  st.objects[0] ? JSON.stringify(st.objects[0].p2) : 'none');
st.tool = 'select';

resetScene([]);
st.tool = 'mirror';
fireCanvas('mousedown', at({ x: -100, y: -20 }));
fireCanvas('mousedown', Object.assign(at({ x: -95, y: 100 }), { shiftKey: true }));
check('Shift 按竖直主轴吸附', st.objects.length === 1 && Math.abs(st.objects[0].p2.x + 100) < 1e-6,
  st.objects[0] ? JSON.stringify(st.objects[0].p2) : 'none');
st.tool = 'select';

resetScene([]);
st.tool = 'mirror';
fireCanvas('mousedown', at({ x: -100, y: -20 }));
fireCanvas('mousedown', at({ x: 120, y: 30 }));
check('不按 Shift 保持自由放置', st.objects.length === 1
  && Math.abs(st.objects[0].p2.x - 120) < 1e-6 && Math.abs(st.objects[0].p2.y - 30) < 1e-6,
  st.objects[0] ? JSON.stringify(st.objects[0].p2) : 'none');
st.tool = 'select';

resetScene([]);
st.tool = 'parabolicMirror';
fireCanvas('mousedown', at({ x: -100, y: -100 }));
fireCanvas('mousemove', Object.assign(at({ x: 80, y: -92 }), { shiftKey: true }));
check('曲线 Shift 预览端点水平', !!st.pending && Math.abs(st.pending.obj.p2.y + 100) < 1e-6,
  st.pending ? JSON.stringify(st.pending.obj.p2) : 'no pending');
fireCanvas('mousedown', Object.assign(at({ x: 80, y: -92 }), { shiftKey: true }));
check('曲线 Shift 第二击端点水平', !!st.pending && st.pending.stage === 2
  && Math.abs(st.pending.obj.p2.y + 100) < 1e-6,
  st.pending ? JSON.stringify(st.pending.obj.p2) : 'no pending');
fireWindow('keydown', { key: 'Escape' });
st.tool = 'select';

resetScene([]);
st.tool = 'angleSource';
fireCanvas('mousedown', at({ x: -100, y: 0 }));
fireCanvas('mousemove', Object.assign(at({ x: 200, y: 10 }), { shiftKey: true }));
check('角度光源 Shift 朝向预览水平向右', !!st.pending && Math.abs(st.pending.obj.rot - 90) < 1e-6,
  'rot=' + (st.pending && st.pending.obj.rot));
fireCanvas('mousedown', Object.assign(at({ x: 200, y: 10 }), { shiftKey: true }));
check('角度光源 Shift 提交为 90°', st.objects.length === 1 && Math.abs(st.objects[0].rot - 90) < 1e-6,
  'rot=' + (st.objects[0] && st.objects[0].rot));
st.tool = 'select';

resetScene([]);
st.tool = 'angleSource';
fireCanvas('mousedown', at({ x: -100, y: 0 }));
fireCanvas('mousedown', Object.assign(at({ x: -105, y: 100 }), { shiftKey: true }));
check('角度光源 Shift 提交为竖直向下 0°', st.objects.length === 1 && Math.abs(st.objects[0].rot) < 1e-6,
  'rot=' + (st.objects[0] && st.objects[0].rot));
st.tool = 'select';

resetScene([]);
st.tool = 'protractor';
fireCanvas('mousedown', at({ x: 0, y: 0 }));
fireCanvas('mousemove', Object.assign(at({ x: 80, y: 10 }), { shiftKey: true }));
check('量角器 Shift 零点预览水平', !!st.pending && Math.abs(st.pending.obj.p2.y) < 1e-6,
  st.pending ? JSON.stringify(st.pending.obj.p2) : 'no pending');
fireCanvas('mousedown', Object.assign(at({ x: 80, y: 10 }), { shiftKey: true }));
check('量角器 Shift 提交零点水平', st.objects.length === 1 && Math.abs(st.objects[0].p2.y) < 1e-6,
  st.objects[0] ? JSON.stringify(st.objects[0].p2) : 'none');
st.tool = 'select';

resetScene([keepArc]); app.setSelection([keepArc]); app.render();

/* 9f. 多选对齐：以选区外接框为基准，锁定元件只作参考 */
const vmirror = (x, y0, y1, locked) => {
  const o = OptsCreate('mirror', { p1: { x, y: y0 }, p2: { x, y: y1 } });
  if (locked) o.locked = true;
  return o;
};
const makeAligned = () => [vmirror(0, 0, 100), vmirror(50, 20, 80), vmirror(20, -30, 30)];
const bbOf = o => app.objBounds(o);

resetScene(makeAligned()); app.setSelection(st.objects.slice());
check('多选时对齐按钮启用', !byId['alignLeft'].disabled && !byId['alignVCenter'].disabled,
  'left=' + byId['alignLeft'].disabled);
check('单选时对齐按钮禁用', (app.setSelection([st.objects[0]]), byId['alignLeft'].disabled === true
  && byId['alignBottom'].disabled === true));

function alignCase(id, label, want) {
  resetScene(makeAligned()); app.setSelection(st.objects.slice());
  byId[id].onclick();
  check(label, st.objects.every(o => Math.abs(want(bbOf(o))) < 1e-6),
    st.objects.map(o => JSON.stringify(bbOf(o))).join(' '));
}
alignCase('alignLeft', '左对齐：左边缘对齐到选区最左侧', b => b.minx - 0);
alignCase('alignRight', '右对齐：右边缘对齐到选区最右侧', b => b.maxx - 50);
alignCase('alignTop', '顶对齐：上边缘对齐到选区最上方', b => b.miny + 30);
alignCase('alignBottom', '底对齐：下边缘对齐到选区最下方', b => b.maxy - 100);
alignCase('alignHCenter', '左右居中：各元件中心 x 对齐到选区中心', b => (b.minx + b.maxx) / 2 - 25);
alignCase('alignVCenter', '上下居中：各元件中心 y 对齐到选区中心', b => (b.miny + b.maxy) / 2 - 35);

resetScene(makeAligned()); app.setSelection(st.objects.slice());
byId['alignLeft'].onclick();
app.undo();
check('对齐可一步撤销', Math.abs(st.objects[1].p1.x - 50) < 1e-6 && Math.abs(st.objects[2].p1.x - 20) < 1e-6,
  st.objects.map(o => o.p1.x).join(','));
check('撤销后选区清空且对齐按钮禁用', st.selection.length === 0 && byId['alignLeft'].disabled === true);

{
  const locked = vmirror(-40, 0, 100, true);
  const free = vmirror(60, 20, 80);
  resetScene([locked, free]); app.setSelection([locked, free]);
  check('含锁定元件时对齐按钮仍可用', byId['alignLeft'].disabled === false);
  byId['alignLeft'].onclick();
  check('锁定元件不移动', Math.abs(locked.p1.x + 40) < 1e-6 && Math.abs(locked.p2.x + 40) < 1e-6,
    locked.p1.x + ',' + locked.p2.x);
  check('可移动元件对齐到锁定元件左边缘', Math.abs(free.p1.x + 40) < 1e-6, 'x=' + free.p1.x);
}
resetScene([keepArc]); app.setSelection([keepArc]); app.render();

/* 9g. Shift 正交移动：拖元件本体与定位标都按主轴吸附 */
{
  const mkM = (x1, y1, x2, y2) => OptsCreate('mirror', {
    p1: { x: x1, y: y1 }, p2: { x: x2, y: y2 },
  });
  const dragSel = (from, to, opts = {}) => {
    fireCanvas('mousedown', Object.assign(at(from), opts));
    fireWindow('mousemove', Object.assign(at(to), opts));
    fireWindow('mouseup', Object.assign(at(to), opts));
  };

  // 单选元件上按住 Shift 按下 = 正交拖动
  resetScene([mkM(0, 0, 0, 100)]); app.setSelection(st.objects.slice()); app.render();
  dragSel({ x: 0, y: 50 }, { x: 60, y: 70 }, { shiftKey: true });
  check('Shift 拖元件：主轴为水平时只改 x',
    Math.abs(st.objects[0].p1.x - 60) < 1e-6 && Math.abs(st.objects[0].p1.y) < 1e-6,
    JSON.stringify(st.objects[0].p1));

  resetScene([mkM(0, 0, 0, 100)]); app.setSelection(st.objects.slice()); app.render();
  dragSel({ x: 0, y: 50 }, { x: 20, y: 150 }, { shiftKey: true });
  check('Shift 拖元件：主轴为竖直时只改 y',
    Math.abs(st.objects[0].p1.x) < 1e-6 && Math.abs(st.objects[0].p1.y - 100) < 1e-6,
    JSON.stringify(st.objects[0].p1));

  // 拖动途中按 Shift 也生效
  resetScene([mkM(0, 0, 0, 100)]); app.setSelection(st.objects.slice()); app.render();
  fireCanvas('mousedown', at({ x: 0, y: 50 }));
  fireWindow('mousemove', Object.assign(at({ x: 40, y: 40 }), { shiftKey: true }));
  fireWindow('mouseup', at({ x: 40, y: 40 }));
  check('拖动途中按 Shift 立即吸附到水平',
    Math.abs(st.objects[0].p1.x - 40) < 1e-6 && Math.abs(st.objects[0].p1.y) < 1e-6,
    JSON.stringify(st.objects[0].p1));

  // 无 Shift 保持自由
  resetScene([mkM(0, 0, 0, 100)]); app.setSelection(st.objects.slice()); app.render();
  dragSel({ x: 0, y: 50 }, { x: 60, y: 70 });
  check('不按 Shift 元件自由移动',
    Math.abs(st.objects[0].p1.x - 60) < 1e-6 && Math.abs(st.objects[0].p1.y - 20) < 1e-6,
    JSON.stringify(st.objects[0].p1));

  // 多选时 Shift 点击仍是减选，不能被当成拖动
  {
    const a = mkM(-60, -40, -60, 40), b = mkM(60, -40, 60, 40);
    resetScene([a, b]); app.setSelection([a, b]); app.render();
    fireCanvas('mousedown', Object.assign(at({ x: -60, y: 0 }), { shiftKey: true }));
    fireWindow('mouseup', at({ x: -60, y: 0 }));
    check('多选时 Shift 点击仍是减选，不被当成拖动',
      st.selection.length === 1 && st.selection[0] === b, 'n=' + st.selection.length);
  }

  // 端点手柄：以自身原位置为锚，只沿一个方向移动，不靠到另一端坐标
  resetScene([mkM(0, 0, 80, 30)]); app.setSelection(st.objects.slice()); app.render();
  dragSel({ x: 80, y: 30 }, { x: 150, y: 25 }, { shiftKey: true });
  check('Shift 拖 p2 手柄在原 y 上水平移动，不贴到 p1 的 y',
    Math.abs(st.objects[0].p2.x - 150) < 1e-6 && Math.abs(st.objects[0].p2.y - 30) < 1e-6
    && Math.abs(st.objects[0].p1.y) < 1e-6,
    JSON.stringify(st.objects[0].p2));

  // 鼠标落在手柄命中容差内（非精确点），锚仍取手柄原位置，不产生漂移
  resetScene([mkM(0, 0, 80, 30)]); app.setSelection(st.objects.slice()); app.render();
  dragSel({ x: 85, y: 32 }, { x: 150, y: 25 }, { shiftKey: true });
  check('Shift 拖手柄：容差内落点不造成 y 漂移',
    Math.abs(st.objects[0].p2.y - 30) < 1e-6, 'y=' + st.objects[0].p2.y);

  resetScene([mkM(0, 0, 80, 30)]); app.setSelection(st.objects.slice()); app.render();
  dragSel({ x: 0, y: 0 }, { x: 10, y: 120 }, { shiftKey: true });
  check('Shift 拖 p1 手柄在原 x 上竖直移动，不贴到 p2 的 x',
    Math.abs(st.objects[0].p1.x) < 1e-6 && Math.abs(st.objects[0].p1.y - 120) < 1e-6
    && Math.abs(st.objects[0].p2.x - 80) < 1e-6,
    JSON.stringify(st.objects[0].p1));

  // 点位手柄：以按下点为锚做横平竖直移动
  {
    const src = OptsCreate('pointSource', { x: 0, y: 0, rot: 0, spread: 60 });
    resetScene([src]); app.setSelection([src]); app.render();
    dragSel({ x: 0, y: 0 }, { x: 100, y: 20 }, { shiftKey: true });
    check('Shift 拖点光源定位标只改 x',
      Math.abs(src.x - 100) < 1e-6 && Math.abs(src.y) < 1e-6, src.x + ',' + src.y);
  }

  // 旋转手柄：吸附到四个正交方向
  {
    const src = OptsCreate('angleSource', { x: 0, y: 0, rot: 0, spread: 60, spreadH: 60 });
    resetScene([src]); app.setSelection([src]); app.render();
    const rotHandle = () => app.getHandles(src).find(h => h.k === 'rotate').p;
    dragSel(rotHandle(), { x: 60, y: 20 }, { shiftKey: true });
    check('Shift 拖旋转手柄锁到 90°', Math.abs(src.rot - 90) < 1e-6, 'rot=' + src.rot);
    dragSel(rotHandle(), { x: 10, y: -80 }, { shiftKey: true });
    check('Shift 拖旋转手柄锁到 180°', Math.abs(src.rot - 180) < 1e-6, 'rot=' + src.rot);
  }

  // 手柄无 Shift 自由
  resetScene([mkM(0, 0, 80, 30)]); app.setSelection(st.objects.slice()); app.render();
  dragSel({ x: 80, y: 30 }, { x: 150, y: 25 });
  check('不按 Shift 端点手柄自由移动',
    Math.abs(st.objects[0].p2.x - 150) < 1e-6 && Math.abs(st.objects[0].p2.y - 25) < 1e-6,
    JSON.stringify(st.objects[0].p2));

  // 提示与撤销
  resetScene([mkM(0, 0, 0, 100)]); app.setSelection(st.objects.slice()); app.render();
  check('选中提示写明 Shift 横平竖直移动', /Shift/.test(byId['hint'].innerHTML)
    && /横平竖直/.test(byId['hint'].innerHTML), byId['hint'].innerHTML);
  dragSel({ x: 0, y: 50 }, { x: 60, y: 70 }, { shiftKey: true });
  app.undo();
  check('Shift 正交移动可一步撤销',
    Math.abs(st.objects[0].p1.x) < 1e-6 && Math.abs(st.objects[0].p1.y) < 1e-6,
    JSON.stringify(st.objects[0].p1));
}
resetScene([keepArc]); app.setSelection([keepArc]); app.render();

// 属性面板：曲率可编辑
app.setSelection([st.objects[0]]); app.render();
const arcLabels = [];
(function walk(el) { if (!el) return; if (el.tag === 'label') arcLabels.push(el._text); (el.children || []).forEach(walk); })(byId['props']);
check('圆弧镜属性面板可改第三点（弧顶）',
  ['弧顶 x', '弧顶 y'].every(k => arcLabels.indexOf(k) >= 0), arcLabels.join('|'));
check('圆弧镜属性面板可改两端点坐标',
  ['p1.x', 'p1.y', 'p2.x', 'p2.y'].every(k => arcLabels.indexOf(k) >= 0), arcLabels.join('|'));

// 改弧顶 x 应当移动弧顶（第三点是唯一真相）
{
  const apexIn = (function () {
    for (const row of (byId['props'].children || [])) {
      const k = row.children || [];
      if (k.length >= 2 && k[0].tag === 'label' && k[0].textContent === '弧顶 x') return k[1];
    }
    return null;
  })();
  check('弧顶 x 输入框存在', !!apexIn);
  apexIn.value = '-140'; apexIn.oninput();
  check('改弧顶坐标写回 p3', Math.abs(st.objects[0].p3.x + 140) < 1e-6, 'p3.x=' + st.objects[0].p3.x);
  check('改弧顶后拱高随之更新',
    Math.abs(Optics.arcFrame(st.objects[0]).h - 40) < 1e-6,
    'h=' + Optics.arcFrame(st.objects[0]).h);
  app.undo();
}

/* 9d. 拖主体平移 / 深拱圆弧 */
const arcObj2 = st.objects[0];
const onArc = Optics.arcPoints(arcObj2, 64)[16];
const bx = arcObj2.p1.x, by = arcObj2.p1.y;
drag(onArc, { x: onArc.x + 20, y: onArc.y + 10 });
check('拖动圆弧镜主体可整体移动',
  Math.abs(arcObj2.p1.x - bx - 20) < 1e-6 && Math.abs(arcObj2.p1.y - by - 10) < 1e-6
  && Math.abs(arcObj2.p2.x - bx - 20) < 1e-6,
  `p1=${arcObj2.p1.x},${arcObj2.p1.y}`);


/* 深拱圆弧（|拱高| > 半弦长，弧超过 180°）仍与绘制一致 */
const deepArc = OptsCreate('arcMirror', { p1: { x: -100, y: -60 }, p2: { x: -100, y: 60 }, bulge: 90 });
const dfr = Optics.arcFrame(deepArc);
check('深拱圆弧半径 R = L²/(8|h|)+|h|/2', Math.abs(dfr.R - (120 * 120 / (8 * 90) + 45)) < 1e-6, 'R=' + dfr.R);
const deepHit = deepArc.intersect({ x: 300, y: 0 }, { x: -1, y: 0 });
check('深拱圆弧命中点＝画出的弧顶',
  !!deepHit && Optics.vec.dist(deepHit.point, Optics.arcPoints(deepArc, 64)[32]) < 0.5,
  deepHit ? `${deepHit.point.x.toFixed(3)},${deepHit.point.y.toFixed(3)}` : 'null');


/* 10. 抛物面镜：两端点定口径、拱高定曲率；命中范围与绘制一致 + 反射聚焦 */
resetScene([OptsCreate('parabolicMirror', { p1: { x: -100, y: -60 }, p2: { x: -100, y: 60 }, bulge: 60 })]);
app.setSelection([st.objects[0]]); app.render();
const pm = st.objects[0];
const inHit = pm.intersect({ x: 300, y: 50 }, { x: -1, y: 0 });
const outHit = pm.intersect({ x: 300, y: 90 }, { x: -1, y: 0 });
check('两端点以内命中', !!inHit);
check('两端点以外不命中（与绘制范围一致）', outHit === null);

const fr = Optics.parabolaFrame(pm);
const Fp = Optics.vec.add(fr.V, Optics.vec.mul(fr.axis, fr.f));
let maxDev = 0, backwards = 0;
for (const yy of [-55, -30, 0, 30, 55]) {
  const h = pm.intersect({ x: 400, y: yy }, { x: -1, y: 0 });
  if (!h) { maxDev = 1e9; break; }
  const nd = pm.interact({ origin: { x: 400, y: yy }, dir: { x: -1, y: 0 }, points: [], wavelength: 550, brightness: 1, depth: 0 }, h)[0].dir;
  const w = Optics.vec.sub(Fp, h.point);
  maxDev = Math.max(maxDev, Math.abs(w.x * nd.y - w.y * nd.x));
  // 反射光必须离开镜面（与朝向入射侧的法线同向）；若为负说明方向被取反、表现为穿透
  if (Optics.vec.dot(nd, h.normal) <= 0) backwards++;
}
check('平行光精确会聚到焦点', maxDev < 1e-6, 'dev=' + maxDev.toFixed(8));
check('反射光不再穿过镜面（真正反射）', backwards === 0, '穿透=' + backwards);
check('拱高改变 → 焦距随之改变',
  Math.abs(Optics.parabolaFrame(OptsCreate('parabolicMirror', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, bulge: 20 })).f - 125) < 1e-6);

/* 10a. 曲率控制点（空心圆）可直接拖动改变曲率 */
const pmH = OptsCreate('parabolicMirror', { p1: { x: -100, y: -60 }, p2: { x: -100, y: 60 }, bulge: 60 });
resetScene([pmH]);
app.setSelection([pmH]); app.render();
const bulgeHs = app.getHandles(pmH).filter(h => h.k === 'bulge');
check('抛物面镜出现曲率控制点手柄', bulgeHs.length === 1, 'n=' + bulgeHs.length);
const frH = Optics.parabolaFrame(pmH);
const Fh = Optics.vec.add(frH.V, Optics.vec.mul(frH.axis, frH.f));
check('控制点位置＝焦点', Optics.vec.dist(bulgeHs[0].p, Fh) < 1e-9,
  Optics.vec.dist(bulgeHs[0].p, Fh).toFixed(9));
const bulge0 = pmH.bulge, f0 = Optics.parabolaFrame(pmH).f;
// 沿光轴把焦点往外拖 → 镜面变平（拱高变小）、焦距变大，且焦点应跟手
const target = { x: Fh.x + 120, y: Fh.y };
drag(Fh, target);
const f1 = Optics.parabolaFrame(pmH).f;
check('拖动曲率点改变拱高', Math.abs(pmH.bulge - bulge0) > 1e-3,
  `${bulge0.toFixed(2)} → ${pmH.bulge.toFixed(2)}`);
check('拖平镜面 → 焦距变大', f1 > f0, `${f0.toFixed(2)} → ${f1.toFixed(2)}`);
check('拖动中焦点跟手（误差 < 0.5px）', Optics.vec.dist(app.bulgeHandlePos(pmH), target) < 0.5,
  Optics.vec.dist(app.bulgeHandlePos(pmH), target).toFixed(4));
app.undo();
check('曲率拖动可撤销', Math.abs(st.objects[0].bulge - bulge0) < 1e-6,
  'bulge=' + st.objects[0].bulge);

// 曲线类：拱顶手柄，拖动量＝到弦的有符号垂距
const cmH = OptsCreate('curveMirror', { p1: { x: -100, y: -80 }, p2: { x: 100, y: -80 }, bulge: 40 });
resetScene([cmH]);
app.setSelection([cmH]); app.render();
const cHandle = app.bulgeHandlePos(cmH);
check('曲线镜出现拱顶控制点', !!cHandle && Optics.vec.dist(cHandle, { x: 0, y: -40 }) < 1e-9,
  cHandle ? `${cHandle.x},${cHandle.y}` : 'null');
drag(cHandle, { x: -40, y: -120 });
check('曲线镜拖动控制点改变拱高', Math.abs(cmH.bulge - (-40)) < 1e-6, 'bulge=' + cmH.bulge);

/* 10b. 角度光源：中心朝向 + 上下张角（2D 只认这一个） */
const asrc = OptsCreate('angleSource', { x: 0, y: 0, rot: 90, spread: 60 });
const seeds = asrc.emit({ rayDensity: 0.02, defaultWavelength: 550, simulateColors: false });
const angOf = (d) => Math.atan2(d.x, d.y) * 180 / Math.PI;
check('角度光源按上下张角展开（2D）', Math.abs(angOf(seeds[seeds.length - 1].dir) - angOf(seeds[0].dir) - 60) < 1e-6);
check('角度光源按中心朝向居中', Math.abs((angOf(seeds[0].dir) + angOf(seeds[seeds.length - 1].dir)) / 2 - 90) < 1e-6);

/* 11. 29 种元件渲染回归（选中 / 悬停 / 放置 / 多选） */
let rerr = 0;
const all = Object.keys(Optics.TYPES);
for (const k of all) {
  try {
    const o = Optics.TYPES[k].create();
    resetScene([o]);
    app.setSelection([o]); app.render();
    st.hover = o; app.render();
    st.hover = null; st.selection = []; st.selected = null; app.render();
    st.pending = { obj: o, type: k }; app.render(); st.pending = null;
    app.setSelection([o, o]); app.render();       // 多选面板分支
  } catch (e) { rerr++; console.log('   渲染异常 @', k, '→', e.message); }
}
check(`全部 ${all.length} 种元件渲染无异常`, rerr === 0, 'err=' + rerr);

/* 13. 偏振：光源属性面板下拉 + 探测器读数 */
function walkAll(el, out = []) {
  for (const c of (el.children || [])) { out.push(c); walkAll(c, out); }
  return out;
}
{
  const psrc = OptsCreate('pointSource', { x: -200, y: 0, brightness: 1 });
  resetScene([psrc]);
  app.setSelection([psrc]); app.render();
  const selPol = walkAll(byId['props']).find(e => e.tag === 'select');
  check('点光源属性面板出现偏振下拉', !!selPol && selPol.children.length === 5,
    selPol ? ('options=' + selPol.children.length) : '未找到 select');
  check('偏振默认值 = unpolarized', !!selPol && selPol.value === 'unpolarized', selPol && selPol.value);

  // 切换成 s 偏振：应写回对象并可撤销
  if (selPol) { selPol.value = 's'; selPol.onchange(); }
  check('切换偏振写回对象', psrc.polarization === 's', psrc.polarization);
  app.undo();
  const back = st.objects[0];
  check('切换偏振可撤销', back && back.polarization === 'unpolarized', back && back.polarization);
}

/* 13b. 探测器面板读数 */
{
  const src = OptsCreate('singleRay', { p1: { x: -200, y: 0 }, p2: { x: -100, y: 0 }, brightness: 1, polarization: 's' });
  const det = OptsCreate('detector', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } });
  resetScene([src, det]);
  app.setSelection([det]); app.render();
  const ro = byId['props'].children.find(e => e.id === 'detReadout');
  check('探测器属性面板出现读数区', !!ro);
  const txt = ro ? (ro.innerHTML || ro.textContent || '') : '';
  check('探测器读数包含 F⊥ 与命中数', txt.indexOf('F⊥') >= 0 && txt.indexOf('命中光线') >= 0, txt.slice(0, 60));
  check('探测器读数 s 分量 = 1（s 偏振光源）', /F⊥（s 分量）= 1\.0000/.test(txt), txt);
}


/* 14. 对象模型：自动命名 / 改名 / 锁定 */
function rowInput(label) {
  for (const row of (byId['props'].children || [])) {
    const kids = row.children || [];
    if (kids.length >= 2 && kids[0].tag === 'label' && kids[0].textContent === label) return kids[1];
  }
  return null;
}
{
  st.objects = [];
  app.addObject('pointSource', { x: -200, y: 0 });
  const ps = st.objects[0];
  check('新建元件自动命名', ps.name === '点光源 1', ps.name);
  app.addObject('pointSource', { x: -120, y: 0 });
  check('同名元件自动编号', st.objects[1].name === '点光源 2', st.objects[1].name);

  app.setSelection([ps]); app.render();
  const ni = rowInput('名称');
  check('属性面板出现名称输入', !!ni && ni.value === '点光源 1', ni && ni.value);
  ni.value = '光源 A'; ni.oninput();
  check('改名写回对象', ps.name === '光源 A', ps.name);
  app.undo();
  check('改名可撤销', st.objects[0].name === '点光源 1', 'name=' + st.objects[0].name + ' idx=' + app.history.idx + '/' + app.history.stack.length);
}

/* 14b. 锁定：不能拖、不能改参数、不给手柄 */
{
  const m = OptsCreate('mirror', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } });
  resetScene([m]);
  app.setSelection([m]); app.render();
  const lk = rowInput('锁定');
  check('属性面板出现锁定开关', !!lk && lk.type === 'checkbox');
  lk.checked = true; lk.onchange();

  const x0 = m.p1.x;
  app.translateObj(m, 40, 0);
  check('锁定后拖动无效', m.p1.x === x0, 'x=' + m.p1.x);
  check('锁定后不显示手柄', app.getHandles(m).length === 0, 'n=' + app.getHandles(m).length);
  const gx = rowInput('p1.x');
  check('锁定后几何输入框禁用', !!gx && gx.disabled === true);
  check('锁定状态可撤销', (function () { app.undo(); return st.objects[0].locked !== true; })());
}

/* 14c. 公式输入 */
{
  const lens = OptsCreate('idealLens', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 });
  resetScene([lens]);
  app.setSelection([lens]); app.render();
  const fi = rowInput('焦距 f');
  check('光学参数出现焦距输入', !!fi);
  fi.value = '50*2'; fi.oninput();
  check('公式写入后数值生效（100）', lens.focalLength === 100, 'f=' + lens.focalLength);
  check('公式被记录到 _expr', lens._expr && lens._expr.focalLength === '50*2', JSON.stringify(lens._expr));
  check('公式输入框标记为公式态', fi.classList.contains('is-expr'));

  fi.value = '100+2'; fi.oninput();
  check('改公式立即重算（102）', lens.focalLength === 102, 'f=' + lens.focalLength);

  fi.value = '100*'; fi.oninput();
  check('非法公式记录 error', !!lens.error, lens.error);
  check('非法公式输入框标红', fi.classList.contains('bad'));
  const eb = (byId['props'].children || []).filter(e => e.className === 'errbox' && e.style.display === 'block')[0];
  check('非法公式给出内联提示', !!eb && /表达式意外结束/.test(eb.textContent), eb && eb.textContent);
  check('非法公式不破坏原值', lens.focalLength === 102, 'f=' + lens.focalLength);

  fi.value = '200'; fi.oninput();
  check('填回纯数字清除 error', !lens.error && lens.focalLength === 200, 'f=' + lens.focalLength);
  check('纯数字会清掉公式记录', !lens._expr || !lens._expr.focalLength, JSON.stringify(lens._expr));
}

/* 14d. 复制品保留公式但换名、不带锁定 */
{
  const lens = OptsCreate('idealLens', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 });
  lens.name = '主透镜'; lens.locked = true; lens._expr = { focalLength: 'F' };
  resetScene([lens]);
  const copies = app.cloneObjects([lens], 30, 0);
  check('复制品保留公式', copies[0]._expr && copies[0]._expr.focalLength === 'F', JSON.stringify(copies[0]._expr));
  check('复制品不带锁定', copies[0].locked !== true);
  check('复制品重新命名', copies[0].name !== '主透镜', copies[0].name);
}

/* 14e. 载入快照恢复名称/锁定/公式 */
{
  const src = OptsCreate('mirror', { p1: { x: 0, y: -50 }, p2: { x: 0, y: 50 } });
  src.name = '反射体'; src.locked = true; src._expr = { 'p1.y': '-(H)' };
  const back = app.rehydrate(JSON.parse(JSON.stringify(src)));
  check('快照恢复名称/锁定/公式',
    back.name === '反射体' && back.locked === true && back._expr['p1.y'] === '-(H)',
    JSON.stringify({ n: back.name, l: back.locked, e: back._expr }));
}

/* ================= 批次 1：新元件与改造元件 ================= */
function walkLabels(root) {
  const out = [];
  (function w(el) {
    if (!el) return;
    if (el.tag === 'label' && el.textContent) out.push(el.textContent);
    (el.children || []).forEach(w);
  })(root);
  return out;
}
function panelInput(label) {
  let found = null;
  (function w(el) {
    if (!el || found) return;
    const c = el.children || [];
    if (c.length >= 2 && c[0].tag === 'label' && c[0].textContent === label
      && (c[1].tag === 'input' || c[1].tag === 'select')) found = c[1];
    c.forEach(w);
  })(byId['props']);
  return found;
}
function panelButton(text) {
  let found = null;
  (function w(el) {
    if (!el || found) return;
    if (el.tag === 'button' && el.textContent === text) found = el;
    (el.children || []).forEach(w);
  })(byId['props']);
  return found;
}

/* 15a. 球面透镜：真球面轮廓、可放置、可编辑、真的会聚 */
{
  resetScene([]);
  st.tool = 'sphericalLens';
  fireCanvas('mousedown', at({ x: -30, y: 0 }));
  fireCanvas('mousemove', at({ x: 30, y: 0 }));
  fireCanvas('mousedown', at({ x: 30, y: 0 }));
  check('球面透镜: 两击放置成功', st.objects.length === 1 && st.pending === null,
    'n=' + st.objects.length);
  let lens = st.objects[0];
  app.select(lens);
  check('球面透镜: 生成 6 点轮廓（两条球面弧）',
    !!lens.verts && lens.verts.length === 6 && lens.verts.filter(v => v.arc).length === 2,
    lens.verts ? 'n=' + lens.verts.length : 'null');

  const labels = walkLabels(byId['props']);
  check('球面透镜: 面板有 R1/R2/半口径/折射率',
    ['前表面 R1', '后表面 R2', '半口径', '折射率 n'].every(k => labels.indexOf(k) >= 0), labels.join('|'));

  const halfIn = panelInput('半口径');
  halfIn.value = '60'; halfIn.oninput();
  check('球面透镜: 改半口径后轮廓随之变高',
    Math.abs(Math.abs(lens.verts[0].y) - 60) < 1e-6, 'y=' + lens.verts[0].y);
  app.undo();
  lens = st.objects[0];                       // undo 会重建对象，旧引用作废

  // 命中必须落在画出来的球面上
  const hit = lens.intersect({ x: -300, y: 20 }, { x: 1, y: 0 });
  check('球面透镜: 命中点在球面弧上', !!hit && Math.abs(Optics.vec.dist(hit.point, { x: 70, y: 0 }) - 100) < 1e-6,
    hit ? 'R=' + Optics.vec.dist(hit.point, { x: 70, y: 0 }).toFixed(6) : 'null');

  // 光线真的向轴收拢
  {
    const src = OptsCreate('singleRay', { p1: { x: -300, y: 20 }, p2: { x: -260, y: 20 } });
    const res = Optics.trace({
      objects: [src, lens],
      settings: { cutoff: 1e-3, maxDepth: 20, maxRays: 4000, defaultWavelength: 550, simulateColors: false, far: 6000 },
    });
    const r = res.rays.filter(x => x.brightness > 0.5)[0];
    const a = r.points[r.points.length - 2], b = r.points[r.points.length - 1];
    check('球面透镜: 出射光向轴收拢（不是发散）', b.y < a.y, 'dy=' + (b.y - a.y).toFixed(4));
  }

  // 拖动主体：前后顶点一起平移
  app.select(lens);
  drag({ x: 0, y: 0 }, { x: 40, y: 10 });
  check('球面透镜: 拖主体前后顶点一起移动',
    Math.abs(lens.p1.x - 10) < 1e-6 && Math.abs(lens.p2.x - 70) < 1e-6 && Math.abs(lens.p1.y - 10) < 1e-6,
    JSON.stringify([lens.p1, lens.p2]));

  // 焦距定义：改 f 反推 R
  app.select(lens);
  const byF = panelInput('定义方式');
  byF.value = 'F'; byF.onchange();
  const fIn = panelInput('焦距 f');
  fIn.value = '150'; fIn.oninput();
  check('球面透镜: 焦距定义反推曲率半径 R=2(n-1)f',
    Math.abs(lens.r1 - 150) < 1e-6 && Math.abs(lens.r2 + 150) < 1e-6,
    'r1=' + lens.r1 + ' r2=' + lens.r2);

  // 保存 → 载入仍能生成轮廓（JSON 不存函数，必须重建）
  const back = app.rehydrate(JSON.parse(JSON.stringify(lens)));
  Optics.syncDerivedGeometry([back]);
  check('球面透镜: 保存载入后轮廓可重建', !!back.verts && back.verts.length === 6);
}

/* 15b. 方程型自定义镜/玻璃：y=f(x) 真的参与光学 */
{
  resetScene([]);
  const cm = OptsCreate('customMirror', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, eqn: '0.5*sqrt(1-x^2)' });
  app.select(cm);
  const labels = walkLabels(byId['props']);
  check('自定义镜: 面板出现方程输入 y=f(x)', labels.indexOf('方程 y = f(x)') >= 0, labels.join('|'));
  const eqIn = panelInput('方程 y = f(x)');
  check('自定义镜: 方程输入为等宽整行', !!eqIn && eqIn.className.indexOf('codein') >= 0, eqIn && eqIn.className);

  eqIn.value = '0.5*sqrt(1-x^2'; eqIn.oninput();
  app.render();
  check('自定义镜: 非法方程不崩且记录错误', !!cm._curveError, String(cm._curveError));

  eqIn.value = '0.5*sqrt(1-x^2)'; eqIn.oninput();
  app.render();
  check('自定义镜: 改回合法方程后错误清除', !cm._curveError, String(cm._curveError));
  // 命中点必须落在采样曲线上（显示＝作用）
  {
    const pts = Optics.fnCurvePoints(cm);
    const hit = cm.intersect({ x: -300, y: 0 }, { x: 1, y: 0 });
    const dSeg = (p, a, b) => {
      const ex = b.x - a.x, ey = b.y - a.y;
      const L2 = ex * ex + ey * ey;
      const t = L2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / L2));
      return Math.hypot(p.x - (a.x + t * ex), p.y - (a.y + t * ey));
    };
    let best = 1e9;
    for (let i = 0; i < pts.length - 1; i++) best = Math.min(best, dSeg(hit.point, pts[i], pts[i + 1]));
    check('自定义镜: 命中点落在方程曲线上', !!hit && best < 1e-6, 'dev=' + best.toExponential(2));
  }
}

/* 15c. 参数曲线镜：分段编辑 */
{
  resetScene([]);
  const pm = OptsCreate('paramMirror', { origin: { x: 0, y: 0 } });
  app.select(pm);
  const labels = walkLabels(byId['props']);
  check('参数镜: 面板出现 x(t)/y(t) 分段编辑',
    labels.indexOf('x(t) =') >= 0 && labels.indexOf('y(t) =') >= 0, labels.join('|'));
  const r0 = Math.max(...Optics.paramCurvePoints(pm).map(p => Optics.vec.dist(p, pm.origin)));
  const xIn = panelInput('x(t) =');
  xIn.value = '100*cos(t)'; xIn.oninput();
  const r1 = Math.max(...Optics.paramCurvePoints(pm).map(p => Optics.vec.dist(p, pm.origin)));
  check('参数镜: 改 x(t) 后曲线半径随之变化', Math.abs(r0 - 50) < 1e-6 && Math.abs(r1 - 100) < 1e-6,
    'r0=' + r0.toFixed(2) + ' r1=' + r1.toFixed(2));

  const add = panelButton('+ 添加分段');
  check('参数镜: 有添加分段按钮', !!add);
  add.onclick();
  check('参数镜: 添加分段后 pieces=2', pm.pieces.length === 2, 'n=' + pm.pieces.length);
  check('参数镜: 多分段可删除', !!panelButton('删除'));
}

/* 15d. 玻璃块支持圆弧边：显示＝作用 */
{
  resetScene([]);
  // D 形：右侧直边，左侧是一整条向左凸的弧（verts[0] 是弧中点）
  const gb = OptsCreate('glassBlock', {
    verts: [{ x: -140, y: 0, arc: true }, { x: 60, y: -60 }, { x: 60, y: 60 }],
  });
  const segs = Optics.buildPathSegments(gb.verts);
  check('弧边玻璃块: 生成 1 直线 + 1 圆弧', segs.filter(s => s.kind === 'line').length === 1
    && segs.filter(s => s.kind === 'arc').length === 1, 'segs=' + segs.length);
  const hit = gb.intersect({ x: -300, y: 0 }, { x: 1, y: 0 });
  const arcSeg = segs.filter(s => s.kind === 'arc')[0];
  check('弧边玻璃块: 命中在圆弧上',
    !!hit && Math.abs(Optics.vec.dist(hit.point, arcSeg.center) - arcSeg.R) < 1e-6,
    hit ? 'dR=' + (Optics.vec.dist(hit.point, arcSeg.center) - arcSeg.R).toExponential(2) : 'null');
  app.render();
  check('弧边玻璃块: 渲染不抛异常', true);
}

/* 15e. 标注类元件：标尺 / 量角器 / 文本 / 箭头 / 画笔 */
{
  const cases = [
    ['ruler', ['刻度间距(px)', '显示刻度数字']],
    ['protractor', ['刻度间隔(°)', '显示度数']],
    ['textLabel', ['文本', '字号', '字体', '对齐', '旋转(°)']],
    ['lineArrow', ['前端箭头', '后端箭头', '箭头大小']],
    ['drawing', ['线宽']],
  ];
  for (const [type, keys] of cases) {
    resetScene([]);
    const o = OptsCreate(type, {});
    resetScene([o]);
    app.select(o);
    const labels = walkLabels(byId['props']);
    check(type + ': 属性面板字段齐全', keys.every(k => labels.indexOf(k) >= 0),
      keys.filter(k => labels.indexOf(k) < 0).join(','));
    let ok = true;
    try { app.render(); app.select(o); app.render(); } catch (e) { ok = false; }
    check(type + ': 渲染不抛异常', ok);
  }

  // 画笔：按下 → 拖动 → 抬起，形成一笔并提交
  resetScene([]);
  st.tool = 'drawing';
  fireCanvas('mousedown', at({ x: -100, y: 0 }));
  for (let i = 1; i <= 6; i++) fireCanvas('mousemove', at({ x: -100 + i * 10, y: i * 2 }));
  fireWindow('mouseup', {});
  check('画笔: 拖出一笔后提交元件', st.objects.length === 1 && st.objects[0].type === 'drawing',
    'n=' + st.objects.length);
  const pen = st.objects[0];
  check('画笔: 笔迹记录了多个点', pen.strokes[0].length >= 5, 'pts=' + pen.strokes[0].length);
  // 拖动笔迹平移
  app.select(pen);
  const p0 = { x: pen.strokes[0][0].x, y: pen.strokes[0][0].y };
  drag({ x: pen.strokes[0][0].x, y: pen.strokes[0][0].y }, { x: p0.x + 30, y: p0.y + 5 });
  check('画笔: 拖主体整笔平移',
    Math.abs(pen.strokes[0][0].x - p0.x - 30) < 1e-6 && Math.abs(pen.strokes[0][0].y - p0.y - 5) < 1e-6,
    JSON.stringify(pen.strokes[0][0]));

  // 标尺/文本拖动覆盖
  {
    resetScene([]);
    const tb = OptsCreate('textLabel', { x: 0, y: 0, text: 'A' });
    resetScene([tb]);
    app.select(tb);
    drag({ x: 0, y: 0 }, { x: 25, y: -15 });
    check('文本: 拖主体可移动', Math.abs(tb.x - 25) < 1e-6 && Math.abs(tb.y + 15) < 1e-6,
      tb.x + ',' + tb.y);
  }
}

/* 15f. 全部元件类型冒烟：生成 → 选中 → 渲染 */
{
  const bad = [];
  for (const type of Object.keys(Optics.TYPES)) {
    try {
      const o = OptsCreate(type, {});
      resetScene([o]);
      app.select(o);
      app.render();
    } catch (e) { bad.push(type + ':' + e.message); }
  }
  check('全部 ' + Object.keys(Optics.TYPES).length + ' 种元件生成+选中+渲染无异常',
    bad.length === 0, bad.join(' | '));
}


/* ================= 批次 2：视图与成像 ================= */
/* 16a. 视图模式切换 */
{
  // 点光源 + 理想透镜（u=200, f=100 → 实像 v=200）
  resetScene([
    OptsCreate('pointSource', { x: -200, y: 0, spread: 30, rot: 90 }),
    OptsCreate('idealLens', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 }),
  ]);
  check('视图: 默认是光线模式', st.settings.mode === 'rays', st.settings.mode);
  check('视图: 下拉框默认选中 rays', byId['viewMode'].value === 'rays', byId['viewMode'].value);

  const setMode = (m) => { byId['viewMode'].value = m; byId['viewMode'].onchange({ target: byId['viewMode'] }); };

  let ok = true;
  for (const m of ['extended', 'images', 'observer', 'rays']) {
    try { setMode(m); } catch (e) { ok = false; }
    if (st.settings.mode !== m) ok = false;
  }
  check('视图: 四种模式都能切换且渲染不抛异常', ok, st.settings.mode);

  // images 模式：像点必须在 v=200
  setMode('images');
  const pts = app.imagePoints();
  const real = pts.filter(p => p.type === 'realImage');
  check('视图: images 模式算出实像点', real.length > 20
    && real.every(p => Math.abs(p.x - 200) < 1 && Math.abs(p.y) < 1),
    'n=' + real.length + ' x=' + (pts[0] ? pts[0].x.toFixed(2) : 'none'));

  // 观察者模式：自动创建瞳孔、显示参数框
  setMode('observer');
  check('视图: observer 模式自动创建瞳孔',
    !!st.settings.observer && st.settings.observer.r > 0, JSON.stringify(st.settings.observer));
  check('视图: observer 模式显示观察者参数框', byId['obsBox'].style.display === '');
  setMode('rays');
  check('视图: 回到光线模式隐藏观察者参数框', byId['obsBox'].style.display === 'none');
}

/* 16b. 观察者交互：拖动瞳孔 / 改半径 / 面板输入 */
{
  resetScene([
    OptsCreate('pointSource', { x: -200, y: 0, spread: 30, rot: 90 }),
    OptsCreate('idealLens', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 }),
  ]);
  byId['viewMode'].value = 'observer';
  byId['viewMode'].onchange({ target: byId['viewMode'] });
  const ob = st.settings.observer;
  ob.x = 300; ob.y = 0; ob.r = 30;
  app.syncViewControls(); app.render();

  // 拖圆心
  drag({ x: 300, y: 0 }, { x: 320, y: 40 });
  check('观察者: 拖蓝圆移动瞳孔', Math.abs(ob.x - 320) < 1e-6 && Math.abs(ob.y - 40) < 1e-6,
    ob.x + ',' + ob.y);

  // 拖半径手柄（圆右端红方块）
  drag({ x: ob.x + ob.r, y: ob.y }, { x: ob.x + 70, y: ob.y });
  check('观察者: 拖红方块改瞳孔半径', Math.abs(ob.r - 70) < 1e-6, 'r=' + ob.r);

  // 面板输入
  byId['obsX'].value = '150'; byId['obsX'].oninput();
  byId['obsY'].value = '-25'; byId['obsY'].oninput();
  byId['obsR'].value = '44'; byId['obsR'].oninput();
  check('观察者: 面板可改坐标与半径',
    ob.x === 150 && ob.y === -25 && Math.abs(ob.r - 44) < 1e-9,
    JSON.stringify(ob));

  // 半径下限
  byId['obsR'].value = '0'; byId['obsR'].oninput();
  check('观察者: 半径有下限（不会变成 0）', ob.r >= 4, 'r=' + ob.r);

  // 观察者在光路上时能看到东西
  ob.x = 300; ob.y = 0; ob.r = 30;
  app.render();
  const traced = Optics.trace({ objects: st.objects, settings: st.settings, scope: st.scope });
  const seen = Optics.computeObserved(traced, ob, { pixelTol: 5 });
  check('观察者: 光路经过瞳孔时能看到光', seen.seen.length > 0, 'n=' + seen.seen.length);
}

/* 16c. 视图模式与观察者随场景保存 / 载入 */
{
  const src = OptsCreate('mirror', { p1: { x: 0, y: -50 }, p2: { x: 0, y: 50 } });
  resetScene([src]);
  st.settings.mode = 'observer';
  st.settings.observer = { x: 123, y: -45, r: 33 };
  const json = JSON.parse(JSON.stringify({ objects: st.objects, settings: st.settings }));
  const back = { objects: json.objects.map(d => app.rehydrate(d)), settings: json.settings };
  check('视图: 存档保留模式与观察者',
    back.settings.mode === 'observer' && back.settings.observer.x === 123 && back.settings.observer.r === 33,
    JSON.stringify(back.settings.observer));
  st.settings.mode = 'rays'; st.settings.observer = null;
}


/* 16d. 双密度：光线模式与成像模式各记一份，滑块跟着模式走 */
{
  resetScene([
    OptsCreate('pointSource', { x: -200, y: 0, spread: 30, rot: 90 }),
    OptsCreate('idealLens', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 }),
  ]);
  const setMode = (m) => { byId['viewMode'].value = m; byId['viewMode'].onchange({ target: byId['viewMode'] }); };
  app.syncGlobals();          // 复位后要把滑块同步到当前模式

  check('密度: 光线模式默认 0.10', Math.abs(app.activeDensity() - 0.1) < 1e-9, String(app.activeDensity()));
  check('密度: 滑块显示当前模式的密度', Math.abs(parseFloat(byId['rayDensity'].value) - 0.1) < 1e-9,
    byId['rayDensity'].value);

  setMode('images');
  check('密度: 成像模式默认 1.00', Math.abs(app.activeDensity() - 1) < 1e-9, String(app.activeDensity()));
  check('密度: 切到成像模式滑块自动跟随', Math.abs(parseFloat(byId['rayDensity'].value) - 1) < 1e-9,
    byId['rayDensity'].value);

  // 滑块只改「当前模式」那一份
  byId['rayDensity'].value = '0.5'; byId['rayDensity'].oninput({ target: byId['rayDensity'] });
  check('密度: 改滑块只影响成像模式', Math.abs(st.settings.imageModeDensity - 0.5) < 1e-9
    && Math.abs(st.settings.rayModeDensity - 0.1) < 1e-9,
    JSON.stringify([st.settings.rayModeDensity, st.settings.imageModeDensity]));

  setMode('rays');
  check('密度: 回到光线模式仍是 0.10', Math.abs(app.activeDensity() - 0.1) < 1e-9, String(app.activeDensity()));

  // 复原成像模式密度，后面的射线数比较基于默认值
  setMode('images'); app.setActiveDensity(1);

  // 成像模式的射线数必须明显多于光线模式（否则像点画不实）
  setMode('images');
  const nImage = require('./optics.js').trace({ objects: st.objects, settings: st.settings, scope: st.scope }).rays.length;
  setMode('rays');
  const nRay = require('./optics.js').trace({ objects: st.objects, settings: st.settings, scope: st.scope }).rays.length;
  check('密度: 成像模式射线数远多于光线模式', nImage > nRay * 5, nRay + ' -> ' + nImage);

  // 截断是「相对出射亮度」的比例：默认 1e-4 = 衰减到万分之一才丢，滑块落在量程中段
  check('密度: 默认截断为 1e-4（相对亮度）', Math.abs(st.settings.cutoff - 1e-4) < 1e-15, String(st.settings.cutoff));
  check('密度: 截断滑块显示 1e-4', byId['cov'].textContent === '1e-4', byId['cov'].textContent);
  const cval = parseFloat(byId['cutoff'].value);
  check('密度: 滑块落在量程中段（不贴左端）', cval > -7 && cval < -1 && Math.abs(cval + 4) < 0.05, String(cval));
  const note = (byId['covNote'] && byId['covNote'].textContent) || '';
  check('密度: 截断行有说明文字（写明当前截断了几条）', note.length > 0, JSON.stringify(note));
  // 演示场景是理想透镜 + 理想镜，没有衰减：必须老实说「没有更弱的杂光」，
  // 而不是让用户以为滑块坏了（旧实现在右端会把整幅画面打空）
  check('密度: 无损场景下说明写明没有可截断的杂光', note.indexOf('没有更弱的杂光') >= 0, JSON.stringify(note));
}


/* ================= 批次 3：主题 / 正确亮度 / 色调映射 ================= */
/* 17a. 主题切换 */
{
  resetScene([
    OptsCreate('pointSource', { x: -200, y: 0, spread: 30, rot: 90 }),
    OptsCreate('idealLens', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 }),
  ]);
  check('主题: 默认深色', st.settings.theme === 'dark', st.settings.theme);
  check('主题: 启动时把 data-theme 写到 html 上', documentEl.getAttribute('data-theme') === 'dark',
    String(documentEl.getAttribute('data-theme')));
  check('主题: 两套主题都有完整的语义色键',
    (() => {
      const keys = Object.keys(app.THEMES.dark);
      return keys.every(k => app.THEMES.light[k] !== undefined);
    })(), Object.keys(app.THEMES.dark).length + ' 个键');

  byId['themeSel'].value = 'light';
  byId['themeSel'].onchange({ target: byId['themeSel'] });
  check('主题: 切到浅色', st.settings.theme === 'light', st.settings.theme);
  check('主题: html 的 data-theme 跟着变', documentEl.getAttribute('data-theme') === 'light',
    String(documentEl.getAttribute('data-theme')));
  check('主题: 浅色背景确实是浅色（亮度 > 0.9）',
    (() => {
      const hex = app.THEMES.light.canvasBg.replace('#', '');
      const r = parseInt(hex.slice(0, 2), 16) / 255;
      return r > 0.9;
    })(), app.THEMES.light.canvasBg);

  // 非法主题名回落到深色，不崩
  app.applyTheme('nope');
  check('主题: 非法名字回落到深色', st.settings.theme === 'dark', st.settings.theme);
}

/* 17b. 主题影响画布配色（同一个元件在两种主题下颜色不同） */
{
  resetScene([OptsCreate('mirror', { p1: { x: 0, y: -80 }, p2: { x: 0, y: 80 } })]);
  const darkMirror = app.THEMES.dark.mirror;
  const lightMirror = app.THEMES.light.mirror;
  check('主题: 深浅两套的镜面色不同', darkMirror !== lightMirror, darkMirror + ' / ' + lightMirror);
  check('主题: 浅色主题的镜面更深（白底上要能看见）',
    parseInt(lightMirror.slice(1, 3), 16) < parseInt(darkMirror.slice(1, 3), 16),
    lightMirror + ' vs ' + darkMirror);
  // 主题色表里的光线色也必须有 colorScale 保护（浅底压暗）
  check('主题: 浅色主题带 colorScale < 1（波长色压暗）',
    app.THEMES.light.colorScale < 1 && app.THEMES.dark.colorScale === 1,
    app.THEMES.light.colorScale + ' / ' + app.THEMES.dark.colorScale);
  app.applyTheme('dark');
}

/* 17c. 正确亮度开关与颜色叠加模式 */
{
  resetScene([OptsCreate('pointSource', { x: -200, y: 0, spread: 30, rot: 90 })]);
  check('正确亮度: 默认关闭', st.settings.correctBrightness === false);
  check('正确亮度: 关闭时生效模式是 default', app.effectiveColorMode() === 'default', app.effectiveColorMode());
  check('正确亮度: 关闭时颜色叠加行隐藏', byId['colorModeRow'].style.display === 'none',
    String(byId['colorModeRow'].style.display));

  byId['correctBrightness'].checked = true;
  byId['correctBrightness'].onchange({ target: byId['correctBrightness'] });
  check('正确亮度: 开启后生效模式变成 linear', app.effectiveColorMode() === 'linear', app.effectiveColorMode());
  check('正确亮度: 开启后显示颜色叠加行', byId['colorModeRow'].style.display === '');

  let ok = true;
  for (const m of ['linearRGB', 'reinhard', 'colorizedIntensity', 'linear']) {
    try { byId['colorMode'].value = m; byId['colorMode'].onchange({ target: byId['colorMode'] }); } catch (e) { ok = false; }
    if (app.effectiveColorMode() !== m) ok = false;
  }
  check('正确亮度: 四种颜色叠加模式都能切换', ok, app.effectiveColorMode());

  // 非法值回落到 linear
  app.setColorMode('bogus');
  check('正确亮度: 非法叠加模式回落到 linear', st.settings.colorMode === 'linear', st.settings.colorMode);

  // 关掉后不残留
  byId['correctBrightness'].checked = false;
  byId['correctBrightness'].onchange({ target: byId['correctBrightness'] });
  check('正确亮度: 关掉后回到 default', app.effectiveColorMode() === 'default');
}

/* 17d. 浮点光层：真的往里写了东西，而且包围盒合理 */
{
  resetScene([
    OptsCreate('pointSource', { x: -200, y: 0, spread: 40, rot: 90 }),
    OptsCreate('idealLens', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 }),
  ]);
  app.setCorrectBrightness(true);
  const info = app.lightLayerInfo();
  check('光层: 缓冲尺寸等于画布 CSS 尺寸', info.w === 800 && info.h === 600, info.w + 'x' + info.h);
  check('光层: 这一帧写进了像素（lit=true）', info.lit === true, JSON.stringify(info.box));
  check('光层: 包围盒在画布范围内',
    info.box.x0 >= 0 && info.box.y0 >= 0 && info.box.x1 < info.w && info.box.y1 < info.h,
    JSON.stringify(info.box));
  check('光层: 包围盒不是整个画布（说明是按实际写过的像素算的）',
    (info.box.x1 - info.box.x0 + 1) * (info.box.y1 - info.box.y0 + 1) < info.w * info.h,
    ((info.box.x1 - info.box.x0 + 1) * (info.box.y1 - info.box.y0 + 1)) + ' / ' + (info.w * info.h));

  // 没有光源时不该有光
  resetScene([]);
  const empty = app.lightLayerInfo();
  check('光层: 空场景不写任何像素', empty.lit === false, JSON.stringify(empty.box));
  app.setCorrectBrightness(false);
}

/* 17e. 核心承诺：正确亮度下改变射线密度，总光量不变 */
{
  const O = Optics;
  const objs = [
    OptsCreate('pointSource', { x: -200, y: 0, spread: 40, rot: 90, brightness: 1 }),
    OptsCreate('idealLens', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, focalLength: 100 }),
  ];
  const totalAt = (density) => {
    const settings = Object.assign({}, st.settings, { rayDensity: density });
    const res = O.trace({ objects: objs.map(o => app.rehydrate(JSON.parse(JSON.stringify(o)))), settings, scope: st.scope });
    let sum = 0;
    for (const r of res.rays) sum += Math.max(0, Math.min(512, (r.brightness || 0) * 500));
    return { sum, n: res.rays.length };
  };
  const a = totalAt(0.1);
  const b = totalAt(0.5);
  const c = totalAt(1);
  check('正确亮度: 密度变大时单条变暗、条数变多',
    a.n < b.n && b.n < c.n && (a.sum / a.n) > (c.sum / c.n),
    a.n + '/' + (a.sum / a.n).toFixed(2) + ' → ' + c.n + '/' + (c.sum / c.n).toFixed(2));
  // 总光量（Σ 单条强度）必须守恒：这是「正确亮度」的核心承诺
  const r1 = a.sum / c.sum;
  check('正确亮度: 总光量不随密度漂移（比值 1±5%）', Math.abs(r1 - 1) < 0.05,
    'Σ0.1=' + a.sum.toFixed(1) + ' Σ1.0=' + c.sum.toFixed(1) + ' 比值=' + r1.toFixed(3));
}

/* 17f. 主题与正确亮度随场景存档 */
{
  resetScene([OptsCreate('mirror', { p1: { x: 0, y: -50 }, p2: { x: 0, y: 50 } })]);
  app.applyTheme('light');
  app.setCorrectBrightness(true);
  app.setColorMode('reinhard');
  const json = JSON.parse(JSON.stringify({ objects: st.objects, settings: st.settings }));
  check('存档: 保留主题', json.settings.theme === 'light', json.settings.theme);
  check('存档: 保留正确亮度与叠加模式',
    json.settings.correctBrightness === true && json.settings.colorMode === 'reinhard',
    JSON.stringify([json.settings.correctBrightness, json.settings.colorMode]));

  // 载入后要重新套用主题（面板 CSS 变量不能留在旧主题）
  Object.assign(st.settings, { theme: 'dark', correctBrightness: false, colorMode: 'linear' });
  app.applyTheme(st.settings.theme, { render: false });
  check('存档: 换回深色后 data-theme 同步', documentEl.getAttribute('data-theme') === 'dark');
  app.syncGlobals();
  check('存档: syncGlobals 把界面控件同步回深色', byId['themeSel'].value === 'dark', byId['themeSel'].value);
}

/* ================= 18. 3D 视图（view3d.js） ================= */
{
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'view3d.js'), 'utf8'), sandbox, { filename: 'view3d.js' });
  const V = sandbox.window.View3D;
  const OT = sandbox.window.Optics.TYPES;
  check('3D 视图: View3D 已挂到 window', !!(V && V.render && V.project && V.fit));

  /* 18.1 相机是刚体：旋转 + 平移不改两点距离 */
  {
    V.resetCam();
    V.cam.yaw = 0.7; V.cam.pitch = -0.33; V.cam.tx = 120; V.cam.ty = -40; V.cam.tz = 60;
    const a = V.toCam({ x: 10, y: 20, z: 30 }), b = V.toCam({ x: -80, y: 55, z: -15 });
    const d3 = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    const d0 = Math.hypot(-90, 35, -45);
    check('3D 相机: 变换保持距离（刚体）', Math.abs(d3 - d0) < 1e-9, 'd=' + d3.toFixed(9) + ' vs ' + d0.toFixed(9));
  }

  /* 18.2 相机目标点投影到画布正中 */
  {
    V.resetCam();
    V.cam.tx = 33; V.cam.ty = -21; V.cam.tz = 8;
    const q = V.project({ x: 33, y: -21, z: 8 }, 1000, 700);
    check('3D 相机: 目标点落在画布中心', !!q && Math.abs(q.x - 500) < 1e-9 && Math.abs(q.y - 350) < 1e-9,
      q ? q.x.toFixed(3) + ',' + q.y.toFixed(3) : 'null');
  }

  /* 18.3 自动取景：场景中心投影到画面中心，且整体落在画布内 */
  {
    const objs = [
      OT.arcMirror.create({ p1: { x: -200, y: -140 }, p2: { x: -200, y: 140 }, bulge: 40 }),
      OT.glassBlock.create({ verts: [{ x: 60, y: -90 }, { x: 220, y: -90 }, { x: 220, y: 90 }, { x: 60, y: 90 }] }),
    ];
    V.fit(objs);
    const q = V.project({ x: V.cam.tx, y: V.cam.ty, z: V.cam.tz }, 1000, 700);
    check('3D 取景: 场景中心落在画面中心', !!q && Math.abs(q.x - 500) < 1e-6 && Math.abs(q.y - 350) < 1e-6);
    let inside = true;
    for (const o of objs) {
      const w = V.wireOf(o);
      const lines = w.lines || w.meridians || [];
      for (const line of lines) for (const p of line) {
        const s = V.project(p, 1000, 700);
        if (!s || s.x < -60 || s.x > 1060 || s.y < -60 || s.y > 760) inside = false;
      }
    }
    check('3D 取景: 全部几何都在画布内（含边距）', inside);
  }

  /* 18.4 近平面裁剪：射向无穷远的光线不能整段消失 */
  {
    V.resetCam();
    V.cam.yaw = 0; V.cam.pitch = 0; V.cam.tx = 0; V.cam.ty = 0; V.cam.tz = 0;
    const e = V.segEnds({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1000 });
    check('3D 裁剪: 远端超出近平面的线段仍返回两个端点', !!e && e.length === 2);
    if (e) {
      check('3D 裁剪: 远端被裁到近平面处（z=dist-30）', Math.abs(e[1].z - (V.cam.dist - 30)) < 1e-6,
        'z=' + e[1].z.toFixed(3));
      check('3D 裁剪: 近端保持不动', e[0].z === 0 && e[0].x === 0);
      check('3D 裁剪: 裁剪后两端都可投影', !!V.project(e[0], 1000, 700) && !!V.project(e[1], 1000, 700));
    }
    check('3D 裁剪: 整段都在近平面之后 → null',
      V.segEnds({ x: 0, y: 0, z: 2000 }, { x: 0, y: 0, z: 3000 }) === null);
  }

  /* 18.5 线框类型：曲面走回转，闭合区域走扫掠，光源走点标记 */
  {
    const am = OT.arcMirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, bulge: 30 });
    const wa = V.wireOf(am);
    check('3D 线框: 圆弧镜走回转（kind=rev、6 条子午线）',
      !!wa && wa.kind === 'rev' && Array.isArray(wa.meridians) && wa.meridians.length === 6);
    const gb = OT.glassBlock.create({ verts: [{ x: -50, y: -50 }, { x: 50, y: -50 }, { x: 50, y: 50 }, { x: -50, y: 50 }] });
    const wg = V.wireOf(gb);
    check('3D 线框: 玻璃块走扫掠（前后两个面 + 侧棱）',
      !!wg && wg.kind === 'sweep' && Array.isArray(wg.front) && Array.isArray(wg.back));
    const src = OT.pointSource.create({ x: 0, y: 0, rot: 90, spread: 20 });
    check('3D 线框: 光源画成点标记', V.wireOf(src).kind === 'point');
  }

  /* 18.6 视图切换 + 渲染不抛异常 */
  {
    resetScene([OptsCreate('mirror', { p1: { x: 40, y: -100 }, p2: { x: 40, y: 100 } })]);
    let threw = null;
    try { app.setView('3d'); app.render(); } catch (e) { threw = e; }
    check('3D 切换: 切到 3D 后渲染不抛异常', !threw, threw ? threw.message : '');
    check('3D 切换: settings.view 记为 3d', st.settings.view === '3d', String(st.settings.view));
    check('3D 切换: View3D.enabled 同步为 true', V.enabled === true);

    let threw2 = null;
    try { app.setView('2d'); app.render(); } catch (e) { threw2 = e; }
    check('3D 切换: 切回 2D 渲染不抛异常', !threw2, threw2 ? threw2.message : '');
    check('3D 切换: 切回 2D 后 View3D.enabled 为 false', V.enabled === false);
  }

  /* 18.7 按键分工：右键旋转 / 中键平移 / 左键交给拾取 */
  {
    V.resetCam(); V.enabled = true;

    check('3D 交互: 左键不再被相机接管（交给点选/框选）',
      V.onDown({ button: 0 }, { x: 100, y: 100 }) === false);

    const yaw0 = V.cam.yaw, pitch0 = V.cam.pitch;
    check('3D 交互: 右键按下被接管',
      V.onDown({ button: 2 }, { x: 100, y: 100 }) === true && V.dragMode() === 'orbit');
    V.onMove({}, { x: 160, y: 130 });
    V.onUp();
    check('3D 交互: 右键拖动改变偏航/俯仰',
      Math.abs(V.cam.yaw - yaw0) > 0.1 && Math.abs(V.cam.pitch - pitch0) > 0.1,
      'yaw ' + yaw0.toFixed(3) + '→' + V.cam.yaw.toFixed(3));

    V.resetCam();
    const tx0 = V.cam.tx, ty0 = V.cam.ty, yaw1 = V.cam.yaw, pitch1 = V.cam.pitch;
    check('3D 交互: 中键按下被接管为平移',
      V.onDown({ button: 1 }, { x: 100, y: 100 }) === true && V.dragMode() === 'pan');
    V.onMove({}, { x: 200, y: 100 });
    V.onUp();
    check('3D 交互: 中键拖动是平移（目标点移动）', Math.abs(V.cam.tx - tx0) > 1,
      'tx ' + tx0.toFixed(2) + '→' + V.cam.tx.toFixed(2));
    check('3D 交互: 平移不改相机朝向', V.cam.yaw === yaw1 && V.cam.pitch === pitch1,
      'yaw ' + V.cam.yaw.toFixed(4) + ' pitch ' + V.cam.pitch.toFixed(4));

    // 没有中键的鼠标：空格 + 左键
    const tx1 = V.cam.tx;
    V.onDown({ button: 0 }, { x: 100, y: 100 }, { space: true });
    check('3D 交互: 空格 + 左键也是平移', V.dragMode() === 'pan');
    V.onMove({}, { x: 40, y: 100 });
    V.onUp();
    check('3D 交互: 空格 + 左键确实挪了视图', Math.abs(V.cam.tx - tx1) > 1);

    const d0 = V.cam.dist;
    V.onWheel({ deltaY: -1 });
    check('3D 交互: 滚轮放大', V.cam.dist < d0, d0.toFixed(1) + '→' + V.cam.dist.toFixed(1));
    V.onWheel({ deltaY: 1 });
    check('3D 交互: 滚轮可缩回', Math.abs(V.cam.dist - d0) < 1e-6);

    V.enabled = false;
    check('3D 交互: 非 3D 视图不接管拖动', V.onDown({ button: 2 }, { x: 10, y: 10 }) === false);
    V.resetCam(); V.enabled = true;
  }

  /* 18.7b 绕「选中的元件」旋转：pivot 在屏幕上必须纹丝不动，目标点被带着转 */
  {
    V.resetCam(); V.enabled = true;
    V.cam.tx = 200; V.cam.ty = 0; V.cam.tz = 0;      // 目标点故意偏离 pivot
    V.setPivot({ x: 0, y: 0, z: 0 });
    const vp = V.viewport;
    const Wv = vp.W || 800, Hv = vp.H || 600;
    const before = V.project({ x: 0, y: 0, z: 0 }, Wv, Hv);
    const yawA = V.cam.yaw;
    V.orbitStep(0.6, 0.2);
    const after = V.project({ x: 0, y: 0, z: 0 }, Wv, Hv);
    const shift = (before && after) ? Math.hypot(after.x - before.x, after.y - before.y) : 1e9;
    check('3D 旋转中心: 绕 pivot 旋转后该点在屏幕上不动', shift < 0.5,
      'pivot 位移 ' + shift.toExponential(2) + 'px');
    check('3D 旋转中心: 旋转确实发生了（朝向变了）', Math.abs(V.cam.yaw - yawA) > 0.5);
    check('3D 旋转中心: 目标点被带着绕 pivot 转（绕的不是目标点）',
      Math.abs(V.cam.tx - 200) > 1, 'tx 200→' + V.cam.tx.toFixed(1));

    /* 平移只挪视图，pivot 锚在元件上不动 —— 平移之后再转，转的仍是那个元件
       （pivot 若跟着视图漂移，转的就会变成画面外某个看不见的点）。 */
    const px0 = V.getPivot().x, tz0 = V.cam.tx;
    V.onDown({ button: 1 }, { x: 100, y: 100 });
    V.onMove({}, { x: 180, y: 100 });
    V.onUp();
    check('3D 旋转中心: 平移只挪视图，pivot 仍锚在元件中心',
      Math.abs(V.cam.tx - tz0) > 1 && Math.abs(V.getPivot().x - px0) < 1e-9,
      'tx ' + tz0.toFixed(1) + '→' + V.cam.tx.toFixed(1) + ' / pivot ' + V.getPivot().x.toFixed(1));

    V.setPivot(null);
    check('3D 旋转中心: 取消 pivot 后退回绕目标点转',
      Math.abs(V.getPivot().x - V.cam.tx) < 1e-9 && Math.abs(V.getPivot().z - V.cam.tz) < 1e-9);
    V.resetCam();
  }

  /* 18.7c 3D 拾取：点选 / 框选 / 与当前相机一致 */
  {
    const mirror = OptsCreate('mirror', { p1: { x: 40, y: -100 }, p2: { x: 40, y: 100 } });
    const lens = OptsCreate('idealLens', { p1: { x: -160, y: -90 }, p2: { x: -160, y: 90 }, focalLength: 120 });
    resetScene([mirror, lens]);
    app.setView('3d'); app.render();
    V.enabled = true;

    const vp = V.viewport, Wv = vp.W, Hv = vp.H;
    const q = V.project({ x: 40, y: 0, z: 0 }, Wv, Hv);
    check('3D 拾取: 点在镜面投影上命中该镜', V.pickAt({ x: q.x, y: q.y }, 10) === mirror);
    check('3D 拾取: 空白处不命中任何元件',
      V.pickAt({ x: 5, y: 5 }, 10) === null, String(V.pickAt({ x: 5, y: 5 }, 10)));
    const ql = V.project({ x: -160, y: 0, z: 0 }, Wv, Hv);
    check('3D 拾取: 点在透镜投影上命中透镜', V.pickAt({ x: ql.x, y: ql.y }, 10) === lens);

    // 框选：把两个元件一起框进去
    const boxAll = { a: { x: ql.x - 60, y: Math.min(q.y, ql.y) - 60 }, b: { x: q.x + 60, y: Math.max(q.y, ql.y) + 60 } };
    const picked = V.boxPick(boxAll);
    check('3D 框选: 框住两个元件时都选中',
      picked.length === 2 && picked.indexOf(mirror) >= 0 && picked.indexOf(lens) >= 0,
      '命中 ' + picked.length);
    const boxTiny = { a: { x: 2, y: 2 }, b: { x: 6, y: 6 } };
    check('3D 框选: 空框不选中任何东西', V.boxPick(boxTiny).length === 0);

    // app 层：左键点选 + 自动把旋转中心移到该元件
    fireCanvas('mousedown', { clientX: q.x, clientY: q.y, button: 0 });
    fireWindow('mouseup', { clientX: q.x, clientY: q.y, button: 0 });
    check('3D 点选: 左键点击选中镜', st.selection.length === 1 && st.selection[0] === mirror,
      '选区 ' + st.selection.length);
    const piv = V.getPivot();
    check('3D 点选: 旋转中心自动变成该元件的中心',
      Math.abs(piv.x - 40) < 1e-6 && Math.abs(piv.y) < 1e-6,
      'pivot ' + piv.x.toFixed(2) + ',' + piv.y.toFixed(2));

    // 改了元件坐标（面板输入 / 2D 拖动 / 撤销）后，旋转中心要跟着走
    mirror.p1 = { x: 40, y: 60 }; mirror.p2 = { x: 40, y: 260 };
    app.render();
    check('3D 旋转中心: 元件挪位置后中心跟着挪',
      Math.abs(V.getPivot().y - 160) < 1e-6, 'pivot.y=' + V.getPivot().y.toFixed(2));
    mirror.p1 = { x: 40, y: -100 }; mirror.p2 = { x: 40, y: 100 };
    app.render();

    // 左键从空白角落拖到对角：框选两个
    const c0 = { x: 4, y: 4 }, c1 = { x: Wv - 4, y: Hv - 4 };
    fireCanvas('mousedown', { clientX: c0.x, clientY: c0.y, button: 0 });
    fireWindow('mousemove', { clientX: c1.x, clientY: c1.y });
    check('3D 框选: 拖动过程中有屏幕框', !!st.box3,
      'box3=' + JSON.stringify(st.box3) + ' sel=' + st.selection.length);
    fireWindow('mouseup', { clientX: c1.x, clientY: c1.y });
    check('3D 框选: 松开后两个元件都在选区里', st.selection.length === 2,
      '选区 ' + st.selection.length);
    check('3D 框选: 框选结束后框清除', st.box3 === null);

    // 点空白 = 清空选区，旋转中心交回目标点
    fireCanvas('mousedown', { clientX: 4, clientY: 4, button: 0 });
    fireWindow('mouseup', { clientX: 4, clientY: 4 });
    check('3D 点选: 点空白清空选区', st.selection.length === 0);
    check('3D 点选: 清空选区后旋转中心回到目标点',
      Math.abs(V.getPivot().x - V.cam.tx) < 1e-9, V.getPivot().x.toFixed(2) + ' vs ' + V.cam.tx.toFixed(2));

    app.setView('2d'); app.render();
    check('3D 点选: 切回 2D 后 pivot 复位', V.getPivot() && Math.abs(V.getPivot().x - V.cam.tx) < 1e-9);
  }

  /* 18.8 3D 渲染路径：切到 3D 后光线来自 trace3（z=0 场景与 2D 结果一致由引擎测试覆盖，
         这里只验「渲染确实跑完整条 3D 管线」，不重复引擎断言） */
  {
    resetScene([
      OptsCreate('pointSource', { x: -300, y: -30, rot: 90, spread: 24, brightness: 1 }),
      OptsCreate('idealLens', { p1: { x: -40, y: -120 }, p2: { x: -40, y: 120 }, focalLength: 160 }),
    ]);
    app.setView('2d'); app.render();
    let ok = true;
    try {
      app.setView('3d'); app.render();
      app.state.settings.mode = 'images'; app.render();     // 成像模式在 3D 下也不能崩
      app.state.settings.mode = 'rays';
      app.applyTheme('light'); app.render();                // 浅色主题 + 3D
      app.applyTheme('dark'); app.render();
    } catch (e) { ok = false; }
    check('3D 渲染: 成像模式 / 浅色主题下渲染均不抛异常', ok);
    check('3D 渲染: 切回 2D 后仍能正常渲染', (() => {
      try { app.setView('2d'); app.render(); return true; } catch (e) { return false; }
    })());
  }

  /* 18.9 「侧视」= 2D：预设 side 下投影必须与 2D 画布逐点重合
         （2D 定位规则：屏幕 = 中心 + 坐标 × scale，且 y 轴朝下） */
  {
    V.resetCam();
    check('3D 侧视: 预设 side 存在', V.setPreset('side') === true);
    check('3D 侧视: side = 正对 2D 平面（yaw=0、pitch=0）',
      Math.abs(V.cam.yaw) < 1e-12 && Math.abs(V.cam.pitch) < 1e-12,
      'yaw=' + V.cam.yaw + ' pitch=' + V.cam.pitch);
    V.cam.tx = 0; V.cam.ty = 0; V.cam.tz = 0;
    const s = V.cam.fov / V.cam.dist;
    const q = V.project({ x: 100, y: -50, z: 0 }, 1000, 700);
    check('3D 侧视: 屏幕 x = 中心 + x·scale',
      !!q && Math.abs(q.x - (500 + 100 * s)) < 1e-9, q ? (q.x - 500).toFixed(6) + ' vs ' + (100 * s).toFixed(6) : 'null');
    check('3D 侧视: 屏幕 y = 中心 + y·scale（y 朝下，与 2D 一致）',
      !!q && Math.abs(q.y - (350 + (-50) * s)) < 1e-9, q ? (q.y - 350).toFixed(6) + ' vs ' + (-50 * s).toFixed(6) : 'null');
    const qz = V.project({ x: 0, y: 0, z: 200 }, 1000, 700);
    check('3D 侧视: 纵深 z 不改变屏幕位置（正对着看）',
      !!qz && Math.abs(qz.x - 500) < 1e-9 && Math.abs(qz.y - 350) < 1e-9);
    check('3D 侧视: 纵深 z 只改深度（越近越浅）', !!qz && qz.depth < V.cam.dist + 1e-9);
  }

  /* 18.10 转盘相机不产生 roll：竖直方向在相机坐标里只贡献 y/z，永不贡献 x。
         这就是「拖动时 Z 轴不跟着倾斜」的数学表述（透视下离轴竖线仍会收拢，
         那属于正常的透视，不是 roll；roll 会把整幅画面转歪）。 */
  {
    let worst = 0, worstAt = '', grew = true;
    for (const yaw of [-2.2, -0.6, 0, 0.9, 2.6]) {
      for (const pitch of [-1.2, -0.4, 0, 0.35, 1.3]) {
        V.cam.yaw = yaw; V.cam.pitch = pitch;
        V.cam.tx = 0; V.cam.ty = 0; V.cam.tz = 0;
        const P = { x: 30, y: -20, z: 40 };
        const c0 = V.toCam(P), c1 = V.toCam({ x: P.x, y: P.y + 90, z: P.z });
        const dx = Math.abs(c1.x - c0.x);
        if (dx > worst) { worst = dx; worstAt = yaw + ',' + pitch; }
        if (!(Math.abs(c1.y - c0.y) > 1)) grew = false;
      }
    }
    check('3D 竖直轴: 竖直方向在任何偏航/俯仰下都不产生横向分量（无 roll）',
      worst < 1e-9, '最大横移 ' + worst.toExponential(2) + ' @ ' + worstAt);
    check('3D 竖直轴: 竖直位移确实只沿屏幕竖直方向移动', grew);
    // 过画面中心的那条竖线必须严格竖直：屏幕上 x 恒定
    V.cam.yaw = 0.9; V.cam.pitch = 0.5; V.cam.tx = 0; V.cam.ty = 0; V.cam.tz = 0;
    const p0 = V.project({ x: 0, y: 0, z: 0 }, 1000, 700);
    const p1 = V.project({ x: 0, y: 120, z: 0 }, 1000, 700);
    check('3D 竖直轴: 过画面中心的竖线严格竖直',
      !!p0 && !!p1 && Math.abs(p1.x - p0.x) < 1e-9, p1 && p0 ? (p1.x - p0.x).toExponential(2) : 'null');
  }

  /* 18.11 3D 下无效控件置灰（只读视图，但把「去哪儿看」写在 title 里） */
  {
    app.setView('3d');
    check('3D 置灰: 视图模式下拉在 3D 下禁用', byId['viewMode'].disabled === true);
    check('3D 置灰: 禁用项带原因说明', typeof byId['viewMode'].title === 'string' && byId['viewMode'].title.length > 4,
      byId['viewMode'].title);
    check('3D 画面也能使用正确亮度与颜色叠加',
      byId['correctBrightness'].disabled === false && byId['colorMode'].disabled === false);
    app.setView('2d');
    check('3D 置灰: 切回 2D 后全部恢复可用',
      byId['viewMode'].disabled === false && byId['correctBrightness'].disabled === false &&
      byId['colorMode'].disabled === false);
    check('3D 置灰: 切回 2D 后清除提示文本', byId['viewMode'].title === '');
  }

  /* 18.12 「3D 光源」开关：只在 3D 出现，改了要重新追踪 */
  {
    app.setView('2d');
    check('3D 光源开关: 2D 下隐藏', byId['emit3dRow'].style.display === 'none');
    app.setView('3d');
    check('3D 光源开关: 3D 下显示', byId['emit3dRow'].style.display === '');
    check('3D 光源开关: 默认开启', app.state.settings.emit3d !== false);
    byId['emit3d'].checked = false;
    let threw = null;
    try { byId['emit3d'].onchange({ target: byId['emit3d'] }); } catch (e) { threw = e; }
    check('3D 光源开关: 关掉后设置生效且可重绘', !threw && app.state.settings.emit3d === false,
      threw ? threw.message : String(app.state.settings.emit3d));
    byId['emit3d'].checked = true;
    byId['emit3d'].onchange({ target: byId['emit3d'] });
    check('3D 光源开关: 可再打开', app.state.settings.emit3d === true);
    app.setView('2d');
  }

  /* 18.13 属性面板的「3D 纵深 / 姿态」在 2D / 3D 下都要能找到 */
  {
    const groups = () => byId['props'].children.filter((c) => c.textContent === '3D 纵深 / 姿态');
    app.setView('2d');
    app.select(app.state.objects[0]);
    app.renderProps();
    check('3D 面板: 2D 视图下也能看到「3D 纵深 / 姿态」组', groups().length === 1);
    app.setView('3d');
    app.renderProps();
    check('3D 面板: 3D 视图下同样在', groups().length === 1);
    // 四个输入框（纵深 z / 倾角 X / 倾角 Y / 自转）都在
    const labels = byId['props'].children
      .filter((c) => c.className === 'prow')
      .map((r) => (r.children[0] ? r.children[0].textContent : ''));
    check('3D 面板: 四个 3D 属性齐全',
      ['纵深 z', '倾角 X°', '倾角 Y°', '自转 °'].every((l) => labels.indexOf(l) >= 0),
      labels.filter((l) => /纵深|倾角|自转/.test(l)).join(' / '));
    app.setView('2d');
  }
}

/* ==================== 19. 元件绘制形态（对齐原版 draw） ==================== */
/* 这一组直接调单个元件的绘制分支，用可录制的 2d 上下文数"画了几笔"，
   把「表现方式」这件事钉死：线宽、虚线、填充/描边、点标记的个数与大小。 */
{
  function paint(obj, sel, hov) {
    ctx2d.__ops.length = 0;
    ctx2d.__rec = true;
    ctx2d.lineWidth = 1; ctx2d.globalAlpha = 1;
    ctx2d.globalCompositeOperation = 'source-over';
    ctx2d.__dash = [];
    app.drawElement(obj, !!sel, !!hov);
    ctx2d.__rec = false;
    return ctx2d.__ops.slice();
  }
  const ops = (o, sel, hov) => paint(o, sel, hov);
  const count = (list, op) => list.filter((x) => x.op === op).length;
  const strokes = (list) => list.filter((x) => x.op === 'stroke');

  // 单光线：两个方点，中间不连线
  {
    const o = OptsCreate('singleRay', { p1: { x: -60, y: 0 }, p2: { x: 20, y: 0 } });
    const L = ops(o);
    check('形态·单光线: 两个方点（5px + 3px），不画连线',
      count(L, 'fillRect') === 2 && count(L, 'stroke') === 0
      && L.filter((x) => x.op === 'fillRect').map((x) => x.w).sort().join(',') === '3,5',
      L.filter((x) => x.op === 'fillRect').map((x) => x.w).join(','));
  }
  // 点光源 / 角度光源：都只有一个方点（原版没有扇形指示器）
  {
    const p = OptsCreate('pointSource', { x: 0, y: 0 });
    check('形态·点光源: 单个 5px 方点', count(ops(p), 'fillRect') === 1 && count(ops(p), 'stroke') === 0);
    const a = OptsCreate('angleSource', { x: 0, y: 0, rot: 0, spread: 30 });
    const LA = ops(a);
    check('形态·角度光源: 发光点 + 方向点（无扇形）',
      count(LA, 'fillRect') === 2 && count(LA, 'stroke') === 0,
      'fill=' + count(LA, 'fillRect') + ' stroke=' + count(LA, 'stroke'));
  }
  // 光束：4px 发光条 + 2px 灰色外壳
  {
    const b = OptsCreate('beam', { p1: { x: -50, y: -40 }, p2: { x: -50, y: 40 } });
    const sw = strokes(ops(b)).map((x) => x.w);
    check('形态·光束: 4px 发光条 + 2px 外壳', sw.join(',') === '4,2', sw.join(','));
  }
  // 镜：全部 1px，圆弧/抛物面不再画端点刻度与圆心辅助线
  {
    const m = OptsCreate('mirror', { p1: { x: 0, y: -50 }, p2: { x: 0, y: 50 } });
    check('形态·平面镜: 1px 单线', strokes(ops(m)).map((x) => x.w).join(',') === '1');
    const arc = OptsCreate('arcMirror', { p1: { x: 0, y: -50 }, p2: { x: 0, y: 50 }, p3: { x: -20, y: 0 } });
    const LA = ops(arc);
    check('形态·圆弧镜: 只画弧（无刻度/无圆心圆）',
      count(LA, 'stroke') === 1 && count(LA, 'arc') === 0 && count(LA, 'fillRect') === 0
      && count(LA, 'lineTo') >= 20,
      'stroke=' + count(LA, 'stroke') + ' fillRect=' + count(LA, 'fillRect'));
    const par = OptsCreate('parabolicMirror', { p1: { x: 0, y: -50 }, p2: { x: 0, y: 50 }, p3: { x: -20, y: 0 } });
    const LP = ops(par);
    check('形态·抛物面镜: 只画抛物线，未悬停时不点焦点',
      count(LP, 'stroke') === 1 && count(LP, 'fillRect') === 0);
  }
  // 理想透镜/镜：4px/1px 主线 + 中点短刻 + 两个实心三角
  {
    const lens = OptsCreate('idealLens', { p1: { x: 0, y: -80 }, p2: { x: 0, y: 80 }, focalLength: 100 });
    const L = ops(lens);
    const sw = strokes(L).map((x) => x.w);
    check('形态·理想透镜: 4px 主线 + 1px 中点刻', sw[0] === 4 && sw[1] === 1, sw.join(','));
    check('形态·理想透镜: 两端各一个实心三角箭头', count(L, 'fill') === 2, 'fill=' + count(L, 'fill'));
    check('形态·理想透镜: 线宽不透明度随焦距变化（f=100 → alpha 0.5）',
      Math.abs(strokes(L)[0].alpha - 0.5) < 1e-9, strokes(L)[0].alpha);
    const mir = OptsCreate('idealMirror', { p1: { x: 0, y: -80 }, p2: { x: 0, y: 80 }, focalLength: 100 });
    const LM = ops(mir);
    check('形态·理想镜: 1px 主线 + 中点刻 + 两个三角',
      strokes(LM).map((x) => x.w).join(',') === '1,1' && count(LM, 'fill') === 2,
      strokes(LM).map((x) => x.w).join(',') + ' fill=' + count(LM, 'fill'));
  }
  // 平面玻璃：一次填充、不描边；填充区必须在材料的 +nL 侧且不自交
  {
    const o = OptsCreate('planeInterface', { p1: { x: 40, y: -200 }, p2: { x: 40, y: 200 } });
    const L = ops(o);
    check('形态·平面玻璃: 只填充不描边（不是两个三角形）',
      count(L, 'fill') === 1 && count(L, 'stroke') === 0,
      'fill=' + count(L, 'fill') + ' stroke=' + count(L, 'stroke'));
    const q = app.halfPlaneQuad(o);
    const t = { x: 0, y: 1 };
    const nL = { x: -t.y, y: t.x };
    const side = q.map((p) => (p.x - o.p1.x) * nL.x + (p.y - o.p1.y) * nL.y);
    check('形态·平面玻璃: 填充四边形的四个角都在材料侧（+nL）或边界上',
      side.every((v) => v >= -1e-9), side.map((v) => v.toFixed(1)).join(','));
    const a = q[0], b = q[1], c = q[2], d = q[3];
    const cross = (o1, o2, o3) => (o2.x - o1.x) * (o3.y - o1.y) - (o2.y - o1.y) * (o3.x - o1.x);
    const s1 = cross(a, b, c), s2 = cross(a, b, d), s3 = cross(c, d, a), s4 = cross(c, d, b);
    check('形态·平面玻璃: 四边形不自交（没有蝴蝶结）',
      (s1 * s2 > 0) || (s3 * s4 > 0), [s1, s2, s3, s4].map((v) => v.toExponential(1)).join(','));
  }
  // 玻璃：只填充；圆形玻璃有圆心点；折射率越大填充越稠
  {
    const g = OptsCreate('glassBlock', {});
    check('形态·玻璃块: 只填充不描边',
      count(ops(g), 'fill') === 1 && count(ops(g), 'stroke') === 0);
    const sph = OptsCreate('sphericalLens', { p1: { x: -10, y: 0 }, p2: { x: 10, y: 0 }, height: 60, r1: 120, r2: -120 });
    Optics.syncDerivedGeometry([sph]);
    const LS = ops(sph);
    check('形态·球面透镜: 只填充不描边（无轴线）',
      count(LS, 'fill') === 1 && count(LS, 'stroke') === 0);
    const cg = OptsCreate('circleGlass', { center: { x: 0, y: 0 }, radius: 50, refIndex: 1.5 });
    const LC = ops(cg);
    check('形态·圆形玻璃: 填充 + 圆心点',
      count(LC, 'fill') === 1 && count(LC, 'fillRect') === 1 && count(LC, 'stroke') === 0);
    const a15 = app.glassFillOf({ refIndex: 1.5 }), a20 = app.glassFillOf({ refIndex: 2 });
    const alpha = (s) => parseFloat(s.split(',')[3]);
    check('形态·玻璃填充: 折射率越大越稠', alpha(a20) > alpha(a15),
      a15 + ' vs ' + a20);
  }
  // 阻挡：3px；圆形阻挡只描边 + 圆心点
  {
    const b = OptsCreate('blocker', { p1: { x: 0, y: -50 }, p2: { x: 0, y: 50 } });
    check('形态·阻挡: 3px', strokes(ops(b)).map((x) => x.w).join(',') === '3');
    const cb = OptsCreate('circleBlocker', { center: { x: 0, y: 0 }, radius: 40 });
    const L = ops(cb);
    check('形态·圆形阻挡: 只描边（3px）+ 圆心点，不填充',
      count(L, 'fill') === 0 && count(L, 'fillRect') === 1 && strokes(L)[0].w === 3);
    const ap = OptsCreate('aperture', { p1: { x: 0, y: -50 }, p2: { x: 0, y: 50 }, gap: 0.4 });
    check('形态·光阑: 两段 3px', strokes(ops(ap)).map((x) => x.w).join(',') === '3,3');
  }
  // 光栅：2px 虚线（占空比由缝宽比决定）
  {
    const gr = OptsCreate('grating', { p1: { x: 0, y: -50 }, p2: { x: 0, y: 50 }, slitRatio: 0.5 });
    const L = strokes(ops(gr));
    check('形态·光栅: 2px 虚线', L.length === 1 && L[0].w === 2 && L[0].dash.join(',') === '2,2',
      L.length ? L[0].w + ' / ' + L[0].dash.join(',') : '无');
    const g2 = OptsCreate('grating', { p1: { x: 0, y: -50 }, p2: { x: 0, y: 50 }, slitRatio: 0.8 });
    const L2 = strokes(ops(g2));
    check('形态·光栅: 缝宽比越大暗线越长', L2[0].dash[0] < L[0].dash[0] && L2[0].dash[1] > L[0].dash[1],
      L2[0].dash.join(','));
  }
  // 探测器：5px 间隔虚线
  {
    const d = OptsCreate('detector', { p1: { x: 0, y: -50 }, p2: { x: 0, y: 50 } });
    const L = strokes(ops(d));
    check('形态·探测器: 1px 虚线，间隔 5', L.length >= 1 && L[0].w === 1 && L[0].dash.join(',') === '5,5',
      L.length ? L[0].w + ' / ' + L[0].dash.join(',') : '无');
  }
  // 标尺 / 量角器：一根主线 + 一段刻度、无内圈
  {
    const r = OptsCreate('ruler', { p1: { x: -60, y: 0 }, p2: { x: 60, y: 0 }, scaleInterval: 10 });
    const L = ops(r);
    check('形态·标尺: 主线与刻度合在一次 stroke 里', count(L, 'stroke') === 1 && count(L, 'moveTo') >= 13,
      'stroke=' + count(L, 'stroke') + ' moveTo=' + count(L, 'moveTo'));
    const pr = OptsCreate('protractor', { p1: { x: 0, y: 0 }, p2: { x: 0, y: 100 }, step: 1 });
    const LP = ops(pr);
    check('形态·量角器: 只有一圈外弧（无内圈）',
      count(LP, 'arc') === 1 && count(LP, 'stroke') === 1 && count(LP, 'fillRect') === 1,
      'arc=' + count(LP, 'arc') + ' stroke=' + count(LP, 'stroke') + ' rect=' + count(LP, 'fillRect'));
  }
  // 箭头：一条线 + 两道 30° 短线
  {
    const la = OptsCreate('lineArrow', { p1: { x: -60, y: 0 }, p2: { x: 60, y: 0 }, arrow: true });
    const L = ops(la);
    check('形态·箭头: 主线 + 一个箭头（各一次 stroke）', count(L, 'stroke') === 2, count(L, 'stroke'));
  }
  // 正交百叶：板体只填充 + 三层线条（两条板面 / 正交层虚线 / 一层梳齿）
  {
    const o = OptsCreate('louver', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } });
    const L = ops(o);
    check('形态·正交百叶: 板体填充 1 次、描边 3 次',
      count(L, 'fill') === 1 && count(L, 'stroke') === 3,
      'fill=' + count(L, 'fill') + ' stroke=' + count(L, 'stroke'));
    const dashed = strokes(L).filter((x) => x.dash.length > 0);
    check('形态·正交百叶: 正交层用虚线（侧视里它只能是一条线）',
      dashed.length === 1 && dashed[0].dash.join(',') === '5,4',
      dashed.map((d) => d.dash.join(',')).join(' | '));
    const wide = OptsCreate('louver', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, spacing: 20 });
    const narrow = OptsCreate('louver', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, spacing: 2 });
    const n1 = count(ops(wide), 'lineTo'), n2 = count(ops(narrow), 'lineTo');
    check('形态·正交百叶: 间距越小梳齿越密', n2 > n1, n1 + ' → ' + n2);
    const txt = ops(o, true).filter((x) => x.op === 'text').map((x) => x.s);
    // 默认 3 / 0.3 / 方位 45° → atan(0.3/(3·cos45°)) = 8.05° → 标签写 ±8°；
    // 方位 0° 时是 atan(0.1) = 5.7° → ±6°。标签必须跟着方位角走。
    check('形态·正交百叶: 选中时标出透光半角（默认方位45 → ±8°）',
      txt.some((v) => /^±8° \/ 方位 45°$/.test(v)), txt.join('|'));
    const az0 = OptsCreate('louver', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, azimuth: 0 });
    const txt0 = ops(az0, true).filter((x) => x.op === 'text').map((x) => x.s);
    check('形态·正交百叶: 方位 0° 时半角回到 ±6°，且不再标方位',
      txt0.some((v) => /^±6°$/.test(v)), txt0.join('|'));
  }

  // 逃逸光线：画到视口之外，不再中途断掉
  {
    const pts = [{ x: 0, y: 0 }, { x: 6000, y: 0 }];
    const ray = { points: pts, escaped: true, brightness: 1 };
    const ext = app.rayPts(ray);
    const end = app.w2s(ext[ext.length - 1]);
    check('形态·逃逸光线: 终点被延长到画布之外', ext.length === 2 && end.x > 800,
      'endX=' + end.x.toFixed(0));
    const inner = { points: [{ x: 0, y: 0 }, { x: 20, y: 0 }], escaped: false };
    check('形态·普通光线: 折线不被改写', app.rayPts(inner)[1].x === 20);
    st.cam.scale = 0.05;   // 缩到极小也必须出画
    const end2 = app.w2s(app.rayPts(ray)[1]);
    st.cam.scale = 1;
    check('形态·逃逸光线: 缩小到 0.05 仍盖满视口', end2.x > 800, 'endX=' + end2.x.toFixed(0));
  }
}

/* ==================== 20. 正交百叶板：面板参数 ==================== */
{
  const lv = OptsCreate('louver', { p1: { x: 0, y: -150 }, p2: { x: 0, y: 150 } });
  lv.name = '正交百叶 1';
  st.objects = [lv];
  app.setView('2d');
  app.setSelection([lv]);
  app.render();

  const labels = walkLabels(byId['props']);
  check('百叶面板: 三个参数齐全（平板尺寸 / 单层厚度 / 反光条间距）',
    ['平板尺寸', '单层厚度', '反光条间距'].every((k) => labels.indexOf(k) >= 0), labels.join('|'));

  const sizeIn = rowInput('平板尺寸');
  check('百叶面板: 平板尺寸默认等于 p1→p2 的长度', !!sizeIn && String(sizeIn.value) === '300', sizeIn && sizeIn.value);
  sizeIn.value = '400'; sizeIn.oninput();
  check('百叶面板: 改平板尺寸 → 两端以板中心对称伸缩',
    Math.abs(Optics.vec.dist(lv.p1, lv.p2) - 400) < 1e-6
    && Math.abs((lv.p1.y + lv.p2.y) / 2) < 1e-6 && Math.abs((lv.p1.x + lv.p2.x) / 2) < 1e-6,
    'L=' + Optics.vec.dist(lv.p1, lv.p2).toFixed(2) + ' c=' + lv.p1.y + ',' + lv.p2.y);
  sizeIn.value = '300'; sizeIn.oninput();
  check('百叶面板: 尺寸可以改回（无损往返）',
    Math.abs(Optics.vec.dist(lv.p1, lv.p2) - 300) < 1e-6, Optics.vec.dist(lv.p1, lv.p2).toFixed(2));

  app.setSelection([lv]); app.render();
  const thIn = rowInput('单层厚度');
  check('百叶面板: 单层厚度默认 3', !!thIn && String(thIn.value) === '3', thIn && thIn.value);
  thIn.value = '4'; thIn.oninput();
  check('百叶面板: 改厚度写回对象', Math.abs(lv.thickness - 4) < 1e-9, lv.thickness);
  check('百叶面板: 厚度变大 → 透光半角变窄',
    Optics.louverHalfAngle(lv) < 0.3,
    (Optics.louverHalfAngle(lv) * 180 / Math.PI).toFixed(1) + '°');

  // 两个参数都能写公式（与其它数值字段一致）
  app.setSelection([lv]); app.render();
  const spIn = rowInput('反光条间距');
  spIn.value = '2*0.4'; spIn.oninput();
  check('百叶面板: 间距支持公式（2*0.4 → 0.8）', Math.abs(lv.spacing - 0.8) < 1e-9, lv.spacing);

  // 命中：点在板体上要能选中，点旁边不中
  app.setSelection([]);
  check('百叶命中: 点在板体上算命中',
    app.hitTest(lv, { x: 2, y: 0 }) === true);
  check('百叶命中: 离开板体不命中',
    app.hitTest(lv, { x: 60, y: 0 }) === false);

  // 3D：线框是"扫掠矩形 + 两组正交百叶"
  app.setView('3d');
  app.render();
  const V = sandbox.window.View3D;
  const w = V.wireOf(lv);
  check('百叶 3D: 线框带两组正交百叶（不是普通扫掠面）',
    !!w && w.kind === 'louver' && !!w.slats && !!w.slats2
      && w.slats.length >= 12 && w.slats.length % 4 === 0
      && w.slats2.length >= 12 && w.slats2.length % 4 === 0,
    w ? w.kind + ' / ' + (w.slats ? w.slats.length : 0) + '+' + (w.slats2 ? w.slats2.length : 0) : 'null');
  // 板沿 y、深入 z、法向 x。方位角把两族的排布方向绕板面法线转过 ψ，
  // 所以不能再要求「整根条的 y 相同」；改为按几何关系验：
  //   ① 每条边要么是纯厚度边（沿法向 x、板面内零位移），要么是纯面内边（x 不变）；
  //   ② 同族所有面内边互相平行，两族的那个方向互相垂直。
  const inPlaneDir = (slats) => {
    let best = null, bestLen = 0;
    let ok = true;
    for (const [p, q] of slats) {
      const dx = q.x - p.x, dy = q.y - p.y, dz = (q.z || 0) - (p.z || 0);
      if (Math.abs(dx) > 1e-9) {                       // 有沿法向的分量
        if (Math.abs(dy) > 1e-9 || Math.abs(dz) > 1e-9) { ok = false; break; }  // 只能是纯厚度边
      } else {                                        // 面内边：记下方向
        const L = Math.hypot(dy, dz);
        if (L > bestLen) { bestLen = L; best = { y: dy / L, z: dz / L }; }
      }
    }
    return { ok: ok && !!best, dir: best };
  };
  const g1 = inPlaneDir(w.slats), g2 = inPlaneDir(w.slats2);
  const orth = g1.dir && g2.dir
    && Math.abs(g1.dir.y * g2.dir.y + g1.dir.z * g2.dir.z) < 1e-9;
  // 条必须"垂直板面"：每族都得有沿法向 x 的厚度边
  const l1thick = w.slats.some((s) => Math.abs(s[0].x - s[1].x) > 1e-9);
  const l2thick = w.slats2.some((s) => Math.abs(s[0].x - s[1].x) > 1e-9);
  check('百叶 3D: 两层条互相垂直且各自垂直板面',
    g1.ok && g2.ok && orth && l1thick && l2thick,
    [g1.ok, g2.ok, orth, l1thick, l2thick].join(' / ')
      + ' ψ=' + (w.psi * 180 / Math.PI).toFixed(0) + '°');
  // 方位角必须真的转：ψ=45° 时两族的排布方向各与板长成 45°，而不是 0/90
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  check('百叶 3D: 方位角真的转到 45°（两族对称斜跨板面）',
    g1.dir && near(Math.abs(g1.dir.y), Math.SQRT1_2, 1e-9)
      && near(Math.abs(g2.dir.y), Math.SQRT1_2, 1e-9),
    g1.dir ? (g1.dir.y.toFixed(3) + ' / ' + g2.dir.y.toFixed(3)) : 'null');
  /* 斜着排的条必须**裁在板面矩形里**：方位 45° 时每条是矩形的对角线弦，
     端点会顶到板边上，但绝不能伸到板外去 —— 伸出去就成了「比板还大的百叶」。
     板面 = y∈[-100,100] × z∈[-half, half]，法向是 x。 */
  let outCount = 0, maxOut = 0;
  const HL = Math.hypot(lv.p2.x - lv.p1.x, lv.p2.y - lv.p1.y) / 2;
  const cy = (lv.p1.y + lv.p2.y) / 2;
  for (const s of w.slats.concat(w.slats2)) {
    for (const p of s) {
      const over = Math.max(0, Math.abs(p.y - cy) - HL, Math.abs(p.z || 0) - w.half);
      if (over > 1e-6) { outCount++; maxOut = Math.max(maxOut, over); }
    }
  }
  check('百叶 3D: 斜排的条裁在板面矩形内（不伸出板外）',
    outCount === 0, outCount + ' 个端点越界，最大越界 ' + maxOut.toExponential(2));
  // 方位 0° 时两族的方向必须回到「沿板长」与「沿纵深」（谁对谁不重要，两者都要出现）
  const w0 = V.wireOf(OptsCreate('louver', { p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, azimuth: 0 }));
  const g10 = inPlaneDir(w0.slats), g20 = inPlaneDir(w0.slats2);
  const alongLen = (g) => g.dir && near(Math.abs(g.dir.z), 0, 1e-9) && near(Math.abs(g.dir.y), 1, 1e-9);
  const alongDep = (g) => g.dir && near(Math.abs(g.dir.y), 0, 1e-9) && near(Math.abs(g.dir.z), 1, 1e-9);
  check('百叶 3D: 方位 0° 时一族沿板长、一族沿纵深（正交对齐）',
    (alongLen(g10) && alongDep(g20)) || (alongDep(g10) && alongLen(g20)),
    g10.dir ? (g10.dir.y.toFixed(2) + '/' + g10.dir.z.toFixed(2) + ' · '
      + g20.dir.y.toFixed(2) + '/' + g20.dir.z.toFixed(2)) : 'null');

  // 方位 45°、边长 300、间距 150 时两层各有三片，不得为显示效果多加一片。
  const wWide = V.wireOf(OptsCreate('louver', { p1: { x: 0, y: -150 }, p2: { x: 0, y: 150 }, thickness: 3, spacing: 150 }));
  const wFine = V.wireOf(OptsCreate('louver', { p1: { x: 0, y: -150 }, p2: { x: 0, y: 150 }, thickness: 3, spacing: 0.3 }));
  check('百叶 3D: 间距越密，示意条越多（密度跟参数走，且封顶 12）',
    wWide.finCount === 3 && wWide.finCount2 === 3 && wFine.finCount === 12 && wFine.finCount2 === 12,
    wWide.finCount + ' → ' + wFine.finCount);
  app.setView('2d');
}

/* ==================== 21. 单层百叶：形态 / 面板 / 命中 / 3D 倾斜叶片 ==================== */
{
  const paint = (obj, sel, hov) => {
    ctx2d.__ops.length = 0;
    ctx2d.__rec = true;
    ctx2d.lineWidth = 1; ctx2d.globalAlpha = 1;
    ctx2d.globalCompositeOperation = 'source-over';
    ctx2d.__dash = [];
    app.drawElement(obj, !!sel, !!hov);
    ctx2d.__rec = false;
    return ctx2d.__ops.slice();
  };
  const count = (list, op) => list.filter((x) => x.op === op).length;
  // 每段线 = 前一个 moveTo + 一个 lineTo；返回 { dx, dy } 便于判断倾斜
  const segs = (list) => {
    const out = [];
    for (let i = 1; i < list.length; i++) {
      if (list[i].op === 'lineTo' && list[i - 1].op === 'moveTo') {
        out.push({ dx: list[i].x - list[i - 1].x, dy: list[i].y - list[i - 1].y });
      }
    }
    return out;
  };
  const L1 = (o = {}) => OptsCreate('louver1', Object.assign({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } }, o));

  // 板体只填充 + 两条板面 + 一组梳齿
  {
    const L = paint(L1());
    check('形态·单层百叶: 板体填充 1 次、描边 2 次（两条板面 + 一组叶片）',
      count(L, 'fill') === 1 && count(L, 'stroke') === 2,
      'fill=' + count(L, 'fill') + ' stroke=' + count(L, 'stroke'));
  }
  // 倾角 0：叶片垂直板面 → 叶片只沿板厚方向伸，没有沿板长的偏移（dy≈0）
  // 前 5 段是板体（3 条边）+ 两条板面，第 6 段起才是叶片
  {
    const s0 = segs(paint(L1())).slice(5);
    check('形态·单层百叶: 倾角0 时叶片垂直板面', s0.length > 4 && s0.every((s) => Math.abs(s.dy) < 1e-9),
      s0.length + ' 段 / ' + s0.map((s) => s.dy.toFixed(2)).join(','));
  }
  // 倾角 30：叶片整组倒向一侧（沿板长 dy 同号且明显不为 0）
  {
    const sPos = segs(paint(L1({ blade: 30 }))).slice(5);
    const sNeg = segs(paint(L1({ blade: -30 }))).slice(5);
    const allPos = sPos.length > 4 && sPos.every((s) => s.dy > 1) && sNeg.every((s) => s.dy < -1);
    check('形态·单层百叶: 倾角把叶片画成斜的，且正负对称',
      allPos && Math.abs(Math.abs(sPos[0].dy) - Math.abs(sNeg[0].dy)) < 1e-9,
      sPos[0].dy.toFixed(1) + ' / ' + sNeg[0].dy.toFixed(1));
  }
  // 间距越小 → 梳齿越密
  {
    const nWide = count(paint(L1({ spacing: 20 })), 'lineTo');
    const nFine = count(paint(L1({ spacing: 2 })), 'lineTo');
    check('形态·单层百叶: 间距越小叶片越密', nFine > nWide, nWide + ' → ' + nFine);
  }
  // 方位 90：叶片沿纵深排，侧视里等于没有梳齿（板体 3 + 两条板面 2 = 5 条 lineTo），选中时给出说明
  {
    const L = paint(L1({ azimuth: 90 }), true);
    const txt = L.filter((x) => x.op === 'text').map((x) => x.s).join('|');
    check('形态·单层百叶: 方位90 时侧视不画叶片（并注明沿纵深）',
      count(L, 'lineTo') === 5 && /沿纵深/.test(txt), 'lineTo=' + count(L, 'lineTo') + ' txt=' + txt);
  }
  // 选中标注：倾角 + 方位
  {
    const txt = paint(L1({ blade: 20, azimuth: 30 }), true).filter((x) => x.op === 'text').map((x) => x.s);
    check('形态·单层百叶: 选中时标出倾角与方位',
      txt.some((v) => /叶片 20°/.test(v)) && txt.some((v) => /方位 30°/.test(v)), txt.join('|'));
  }

  // ---- 面板 ----
  const lv = L1({ p1: { x: 0, y: -150 }, p2: { x: 0, y: 150 } });
  lv.name = '单层百叶 1';
  st.objects = [lv];
  app.setView('2d');
  app.setSelection([lv]);
  app.render();
  const labels = walkLabels(byId['props']);
  check('单层百叶面板: 五个参数齐全',
    ['平板尺寸', '单层厚度', '反光条间距', '叶片倾角(°)', '叶片方位(°)'].every((k) => labels.indexOf(k) >= 0),
    labels.join('|'));

  const sizeIn = rowInput('平板尺寸');
  check('单层百叶面板: 平板尺寸默认等于 p1→p2 的长度', !!sizeIn && String(sizeIn.value) === '300', sizeIn && sizeIn.value);
  sizeIn.value = '360'; sizeIn.oninput();
  check('单层百叶面板: 改平板尺寸 → 两端以板中心对称伸缩',
    Math.abs(Optics.vec.dist(lv.p1, lv.p2) - 360) < 1e-6 && Math.abs((lv.p1.y + lv.p2.y) / 2) < 1e-6,
    Optics.vec.dist(lv.p1, lv.p2).toFixed(2));

  app.setSelection([lv]); app.render();
  const blIn = rowInput('叶片倾角(°)');
  check('单层百叶面板: 叶片倾角默认 0', !!blIn && String(blIn.value) === '0', blIn && blIn.value);
  blIn.value = '10+10'; blIn.oninput();
  check('单层百叶面板: 叶片倾角写回且支持公式（10+10 → 20）',
    Math.abs(lv.blade - 20) < 1e-9, lv.blade);

  app.setSelection([lv]); app.render();
  const azIn = rowInput('叶片方位(°)');
  azIn.value = '-45'; azIn.oninput();
  check('单层百叶面板: 叶片方位写回（含负值）', Math.abs(lv.azimuth + 45) < 1e-9, lv.azimuth);
  app.undo();
  // 撤销会用 rehydrate 重建对象，旧引用不再代表栈顶状态，必须读新的
  check('单层百叶面板: 改叶片方位可撤销', Math.abs(st.objects[0].azimuth) < 1e-9, String(st.objects[0].azimuth));

  // 命中
  app.setSelection([]);
  check('单层百叶命中: 点在板体上算命中', app.hitTest(lv, { x: 2, y: 0 }) === true);
  check('单层百叶命中: 离开板体不命中', app.hitTest(lv, { x: 60, y: 0 }) === false);

  // ---- 3D 线框：一层叶片，且叶片真的按角度倾斜 ----
  app.setView('3d');
  app.render();
  const V = sandbox.window.View3D;
  const w0 = V.wireOf(L1({ blade: 0 }));
  check('单层百叶 3D: 线框是一层叶片（不是普通扫掠面）',
    !!w0 && w0.kind === 'louver' && w0.slats.length >= 12 && w0.slats.length % 4 === 0
      && Array.isArray(w0.slats2) && w0.slats2.length === 0,
    w0 ? w0.kind + ' / ' + (w0.slats ? w0.slats.length : 0) : 'null');

  // 倾角 0：叶片只在「板厚(x)」与「纵深/板长」两个方向上伸，没有斜边
  const oblique = (w) => w.slats.some((s) => {
    const dx = Math.abs(s[0].x - s[1].x), dy = Math.abs(s[0].y - s[1].y), dz = Math.abs((s[0].z || 0) - (s[1].z || 0));
    return (dx > 1e-6 && (dy > 1e-6 || dz > 1e-6));
  });
  const w30 = V.wireOf(L1({ blade: 30 }));
  const corners=w30.slats.flat();
  check('单层百叶 3D: 线框厚度等于一层，正倾角朝 p2，坐标不超出板面',
    Math.abs(Math.max(...corners.map(p=>p.x))-Math.min(...corners.map(p=>p.x))-3)<1e-8
    && corners.every(p=>Math.abs(p.y)<=150+1e-9 && Math.abs(p.z||0)<=150+1e-9)
    && w30.slats.every(([a,b])=>Math.abs(b.x-a.x)<1e-9 || Math.abs((b.y-a.y)/(b.x-a.x)-Math.tan(Math.PI/6))<1e-8));
  check('单层百叶 3D: 倾角让叶片在 3D 里真的斜了',
    !oblique(w0) && oblique(w30), oblique(w0) + ' → ' + oblique(w30));

  // 方位 0 / 90：叶片展宽方向从「纵深」换成「板长」
  const hasEdge = (w, axis) => w.slats.some((s) => {
    const dx = Math.abs(s[0].x - s[1].x), dy = Math.abs(s[0].y - s[1].y), dz = Math.abs((s[0].z || 0) - (s[1].z || 0));
    return axis === 'z' ? (dz > 1e-6 && dx < 1e-9) : (dy > 1e-6 && dx < 1e-9);
  });
  const wAz0 = V.wireOf(L1({ azimuth: 0 }));
  const wAz90 = V.wireOf(L1({ azimuth: 90 }));
  check('单层百叶 3D: 方位角把叶片展宽从纵深转到板长',
    hasEdge(wAz0, 'z') && !hasEdge(wAz0, 'y') && hasEdge(wAz90, 'y') && !hasEdge(wAz90, 'z'),
    'az0 z/y=' + hasEdge(wAz0, 'z') + '/' + hasEdge(wAz0, 'y') + '  az90 z/y=' + hasEdge(wAz90, 'z') + '/' + hasEdge(wAz90, 'y'));
  app.setView('2d');
}

/* 22. 偏振：偏振片 / 波片 / 检偏器（读数、面板、绘制形态、分类） */
{
  const paint = (obj, sel, hov) => {
    ctx2d.__ops.length = 0;
    ctx2d.__rec = true;
    ctx2d.lineWidth = 1; ctx2d.globalAlpha = 1;
    ctx2d.globalCompositeOperation = 'source-over';
    ctx2d.__dash = [];
    app.drawElement(obj, !!sel, !!hov);
    ctx2d.__rec = false;
    return ctx2d.__ops.slice();
  };
  const count = (list, op) => list.filter((x) => x.op === op).length;
  const P1 = (o = {}) => OptsCreate('polarizer', Object.assign({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } }, o));
  const W1 = (o = {}) => OptsCreate('waveplate', Object.assign({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } }, o));

  /* ---- 分类：偏振片与波片要在「偏振」栏目里，不能混进"其他" ---- */
  {
    const cats = app.CATS.map((c) => c[1]);
    const inCat = (t) => app.CATS.find((c) => c[0] === Optics.TYPES[t].cat);
    check('偏振: 分类表里多了「偏振」一栏，且偏振片/波片都归在它下面',
      cats.indexOf('偏振') >= 0 && inCat('polarizer') && inCat('polarizer')[1] === '偏振'
      && inCat('waveplate') && inCat('waveplate')[1] === '偏振',
      cats.join('|'));
    check('偏振: 偏振片与波片都是线段型元件（可放置、可命中）',
      app.SEG_TYPES.indexOf('polarizer') >= 0 && app.SEG_TYPES.indexOf('waveplate') >= 0,
      app.SEG_TYPES.join(','));
  }

  /* ---- 绘制形态 ---- */
  {
    const L = paint(P1());
    check('形态·偏振片: 一条主划线 + 一组 45° 斜纹（两笔 stroke）', count(L, 'stroke') === 2,
      'stroke=' + count(L, 'stroke') + ' lineTo=' + count(L, 'lineTo'));
    const txt = paint(P1({ axis: 90 }), true).filter((x) => x.op === 'text').map((x) => x.s).join('|');
    check('形态·偏振片: 选中时标出透光轴角度，并注明是否垂直纸面',
      /轴 90°/.test(txt) && /⊥纸面/.test(txt), txt);
    const txt0 = paint(P1({ axis: 0 }), true).filter((x) => x.op === 'text').map((x) => x.s).join('|');
    check('形态·偏振片: 轴 0° 时不标"⊥纸面"', /轴 0°/.test(txt0) && !/⊥纸面/.test(txt0), txt0);
  }
  {
    const L = paint(W1());
    check('形态·波片: 一条主划线 + 两条快轴平行线（两笔 stroke）', count(L, 'stroke') === 2,
      'stroke=' + count(L, 'stroke'));
    const t180 = paint(W1({ retard: 180 }), true).filter((x) => x.op === 'text').map((x) => x.s).join('|');
    const t90 = paint(W1({ retard: 90 }), true).filter((x) => x.op === 'text').map((x) => x.s).join('|');
    check('形态·波片: 相位差 180/90 分别标成 λ/2 与 λ/4', /λ\/2/.test(t180) && /λ\/4/.test(t90), t180 + ' || ' + t90);
    const tOut = paint(W1({ retard: 90, fastAxis: 45 }), true).filter((x) => x.op === 'text').map((x) => x.s).join('|');
    const tIn = paint(W1({ retard: 90, fastAxis: -45 }), true).filter((x) => x.op === 'text').map((x) => x.s).join('|');
    const tFlat = paint(W1({ retard: 90, fastAxis: 0 }), true).filter((x) => x.op === 'text').map((x) => x.s).join('|');
    check('形态·波片: 快轴斜出纸面时标注朝外/朝里（45° 朝外、−45° 朝里、0° 不标）',
      /快轴 45°（朝外）/.test(tOut) && /快轴 -45°（朝里）/.test(tIn) && /快轴 0°/.test(tFlat) && !/朝外|朝里/.test(tFlat),
      tOut + ' || ' + tIn + ' || ' + tFlat);
  }
  {
    const smR = app.polSummary([1, 0, 0, -1]), smL = app.polSummary([1, 0, 0, 1]);
    check('旋向文案: 右旋 S3<0、左旋 S3>0（与色相一致）',
      /右旋圆偏振/.test(smR.text) && /左旋圆偏振/.test(smL.text)
      && smR.rgb.join() === '0,214,170' && smL.rgb.join() === '255,178,34',
      smR.text + ' | ' + smL.text);
  }

  /* ---- 面板 ---- */
  resetScene([P1({ p1: { x: 0, y: -150 }, p2: { x: 0, y: 150 } })]);
  const pol = st.objects[0];
  app.setSelection([pol]); app.render();
  {
    const labels = walkLabels(byId['props']);
    check('偏振片面板: 透光轴与漏光比两个参数都在',
      labels.indexOf('透光轴(°)') >= 0 && labels.indexOf('漏光比') >= 0, labels.join('|'));
    const ax = rowInput('透光轴(°)');
    check('偏振片面板: 透光轴默认 0°', !!ax && String(ax.value) === '0', ax && ax.value);
    ax.value = '15+30'; ax.oninput();
    check('偏振片面板: 透光轴写回且支持公式（15+30 → 45）',
      Math.abs(pol.axis - 45) < 1e-9, String(pol.axis));
    app.setSelection([st.objects[0]]); app.render();
    const ex = rowInput('漏光比');
    ex.value = '0'; ex.oninput();
    check('偏振片面板: 漏光比写回 0（理想偏振片）', Math.abs(st.objects[0].extinction) < 1e-12, String(st.objects[0].extinction));
    app.undo();
    check('偏振片面板: 改漏光比可撤销', Math.abs(st.objects[0].extinction - 1e-4) < 1e-12, String(st.objects[0].extinction));
  }

  resetScene([W1({ p1: { x: 0, y: -150 }, p2: { x: 0, y: 150 } })]);
  app.setSelection([st.objects[0]]); app.render();
  {
    const labels = walkLabels(byId['props']);
    check('波片面板: 相位差与快轴两个参数都在',
      labels.indexOf('相位差(°)') >= 0 && labels.indexOf('快轴(°)') >= 0, labels.join('|'));
    const r = rowInput('相位差(°)');
    check('波片面板: 相位差默认 180（半波片）', !!r && String(r.value) === '180', r && r.value);
    r.value = '90'; r.oninput();
    check('波片面板: 改相位差写回', Math.abs(st.objects[0].retard - 90) < 1e-9, String(st.objects[0].retard));
    app.setSelection([st.objects[0]]); app.render();
    const f = rowInput('快轴(°)');
    f.value = '-45'; f.oninput();
    check('波片面板: 快轴写回（含负值）', Math.abs(st.objects[0].fastAxis + 45) < 1e-9, String(st.objects[0].fastAxis));
  }

  // 光源面板：偏振角 / 旋向
  resetScene([OptsCreate('pointSource', { x: -200, y: 0 })]);
  app.setSelection([st.objects[0]]); app.render();
  {
    const labels = walkLabels(byId['props']);
    check('光源面板: 偏振下拉之外还有偏振角与旋向',
      labels.indexOf('偏振') >= 0 && labels.indexOf('偏振角(°)') >= 0 && labels.indexOf('旋向') >= 0,
      labels.join('|'));
    const sel = rowInput('偏振');
    check('光源面板: 偏振下拉有五档（自然光/线偏振/圆偏振/s/p）',
      !!sel && sel.children.length === 5, sel ? 'options=' + sel.children.length : '未找到');
  }

  /* ---- 探测器检偏：面板 + 读数 ---- */
  {
    const det = OptsCreate('detector', { p1: { x: 120, y: -100 }, p2: { x: 120, y: 100 } });
    const src = OptsCreate('singleRay', { p1: { x: -200, y: 0 }, p2: { x: -150, y: 0 }, polarization: 'p', brightness: 1 });
    resetScene([det, src]);
    app.setSelection([det]); app.render();
    const labels = walkLabels(byId['props']);
    check('探测器面板: 出现了「装检偏器」与「检偏轴(°)」',
      labels.indexOf('装检偏器') >= 0 && labels.indexOf('检偏轴(°)') >= 0, labels.join('|'));

    // 读数容器（面板每次重建都会换一个新节点，必须重新找）
    const findReadout = () => (function find(el) {
      if (!el) return null;
      if (el.id === 'detReadout') return el;
      for (const c of (el.children || [])) { const f = find(c); if (f) return f; }
      return null;
    })(byId['props']);

    // 先看"没装检偏器"时的读数（不勾选），再勾上
    const ro = findReadout();
    check('探测器读数: 面板里有读数容器', !!ro, ro ? 'ok' : '未找到');
    check('探测器读数: 不装检偏器时没有「透过检偏器」这一行',
      !!ro && !/透过检偏器/.test(String(ro.innerHTML)),
      ro ? String(ro.innerHTML).replace(/<[^>]+>/g, ' ').slice(0, 80) : '未找到');

    const on = rowInput('装检偏器');
    on.checked = true; on.onchange && on.onchange();
    check('探测器面板: 勾上装检偏器写回对象', st.objects[0].analyzerOn === true, String(st.objects[0].analyzerOn));

    app.setSelection([st.objects[0]]); app.render();
    const ax = rowInput('检偏轴(°)');
    ax.value = '60'; ax.oninput();
    app.setSelection([st.objects[0]]); app.render();
    const ro2 = findReadout();
    const html = String(ro2 ? ro2.innerHTML : '');
    check('探测器读数: 显示偏振方位、DoP 与「透过检偏器」',
      /偏振方位/.test(html) && /DoP/.test(html) && /透过检偏器/.test(html),
      html.replace(/<[^>]+>/g, ' ').slice(0, 120));

    // 检偏轴 60° 时透过功率应是 0.25（p 入射），读数里要有这个数
    check('探测器读数: 检偏轴 60° 时透过功率读数 = 0.25',
      /透过检偏器[\s\S]{0,60}0\.25/.test(html), html.replace(/<[^>]+>/g, ' ').slice(-60));
  }

  /* ---- 命中 ---- */
  {
    const pol = P1();
    app.setSelection([]);
    check('偏振片命中: 点在板体上算命中', app.hitTest(pol, { x: 1, y: 20 }) === true);
    check('偏振片命中: 离开板体不命中', app.hitTest(pol, { x: 40, y: 20 }) === false);
  }

  /* ---- 3D 下探测器读数不能是 0（命中记录的 obj 是代理壳，必须脱壳反查） ---- */
  {
    const pol3 = P1({ p1: { x: 0, y: -120 }, p2: { x: 0, y: 120 }, axis: 0, extinction: 0 });
    const det3 = OptsCreate('detector', { p1: { x: 140, y: -120 }, p2: { x: 140, y: 120 } });
    const s3 = OptsCreate('singleRay', { p1: { x: -200, y: 0 }, p2: { x: -150, y: 0 }, polarization: 'unpolarized' });
    resetScene([pol3, det3, s3]);
    const readP = () => {
      const el = (function find(n) {
        if (!n) return null;
        if (n.id === 'detReadout') return n;
        for (const c of (n.children || [])) { const f = find(c); if (f) return f; }
        return null;
      })(byId['props']);
      return el ? String(el.innerHTML).replace(/<[^>]+>/g, ' ') : '';
    };
    app.setView('2d');
    app.setSelection([det3]); app.render();
    const t2 = readP();
    app.setView('3d');
    app.setSelection([det3]); app.render();
    const t3 = readP();
    const num = (t) => { const m = /总功率 P =\s*([0-9.]+)/.exec(t); return m ? parseFloat(m[1]) : NaN; };
    check('偏振 3D: 探测器读数非零（3D 命中记录按元件反查）',
      num(t3) > 0.01, '2D=' + num(t2) + ' 3D=' + num(t3));
    check('偏振 3D: 探测器功率与 2D 一致（0.5）',
      Math.abs(num(t2) - num(t3)) < 1e-3 && Math.abs(num(t3) - 0.5) < 1e-3, num(t2) + ' / ' + num(t3));
    app.setView('2d'); app.render();
  }

  /* ---- 分类改动后不能把其它元件挤掉：总数与各类归属 ---- */
  {
    const T = app.TYPES;
    const names = Object.keys(T);
  check('元件总数 = 40（含 LCD、控光膜和开窗遮光膜）', names.length === 40, String(names.length));
    check('偏振: 新类型都带 UI 元数据（cat/placement/icon/label）',
      ['polarizer', 'waveplate', 'circularPolarizer'].every((t) => T[t].cat && T[t].placement && T[t].icon && T[t].label),
      ['polarizer', 'waveplate', 'circularPolarizer'].map((t) => T[t].cat + '/' + T[t].placement).join(' '));
  }

  /* ---- 偏振着色：开关、与波长着色互斥、画布上真的逐段换色 ---- */
  {
    const T = app.TYPES;
    const s = app.state.settings;
    app.setCorrectBrightness(false);
    const src = T.singleRay.create({ p1: { x: -300, y: 0 }, p2: { x: -200, y: 0 }, brightness: 1 });
    const pol = T.polarizer.create({ p1: { x: -100, y: -100 }, p2: { x: -100, y: 100 }, axis: 0, extinction: 0 });
    const w = T.waveplate.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 }, retard: 180, fastAxis: 45 });
    app.state.objects = [pol, w, src];
    s.rayModeDensity = 0.2; s.polColor = true;
    app.syncGlobals();

    const strokes = () => {
      ctx2d.__ops.length = 0; ctx2d.__rec = true; app.render(); ctx2d.__rec = false;
      return ctx2d.__ops.filter((o) => o.op === 'stroke').map((o) => String(o.style));
    };
    const st = strokes();
    check('偏振着色: 画布上出现红光段（偏振片后 = P）',
      st.some((c) => /rgba\(255,0,0[,)]/.test(c)), st.filter((c) => /rgba\(255,0,0/.test(c))[0] || '无');
    check('偏振着色: 画布上出现蓝光段（半波片后 = S）',
      st.some((c) => /rgba\(0,0,255[,)]/.test(c)), st.filter((c) => /rgba\(0,0,255/.test(c))[0] || '无');
    check('偏振着色: 入射段仍是中性灰（自然光 p/s 各半 → 稀释成灰）',
      st.some((c) => /rgba\(168,168,168[,)]/.test(c)),
      st.filter((c) => /rgba\(1[0-9][0-9],1[0-9][0-9],1[0-9][0-9]/.test(c))[0] || '无');

    s.polColor = false; app.syncGlobals();
    const st2 = strokes();
    check('偏振着色: 关掉后回到主题单色（不再有红/蓝段）',
      !st2.some((c) => /rgba\(255,0,0[,)]/.test(c)) && !st2.some((c) => /rgba\(0,0,255[,)]/.test(c)),
      String(st2.length) + ' 笔');

    // 互斥：开一个自动关另一个，图例跟着显隐
    s.simulateColors = true; s.polColor = false;
    byId['polColor'].checked = true;
    byId['polColor'].onchange({ target: { checked: true } });
    check('偏振着色: 与「按波长着色」互斥（开偏振自动关波长）',
      s.polColor === true && s.simulateColors === false, 'pol=' + s.polColor + ' wave=' + s.simulateColors);
    check('偏振着色: 打开后图例条出现', byId['polLegendRow'].style.display === '', String(byId['polLegendRow'].style.display));
    byId['polColor'].onchange({ target: { checked: false } });
    check('偏振着色: 关掉后图例条隐藏', byId['polLegendRow'].style.display === 'none', String(byId['polLegendRow'].style.display));
    s.polColor = false; s.simulateColors = false; app.syncGlobals(); app.render();
  }

  /* ---- 光源偏振标记：p / s / 圆偏振画出来的图元不一样 ---- */
  {
    const T = app.TYPES;
    const draw = (obj) => {
      ctx2d.__ops.length = 0; ctx2d.__rec = true;
      app.drawElement(obj, false, false);
      ctx2d.__rec = false;
      return ctx2d.__ops.slice();      // 必须拷贝：__ops 是同一个数组，下一次调用会被清空
    };
    const p = draw(T.angleSource.create({ x: 0, y: 0, rot: 90, spread: 10, polarization: 'p' }));
    const sq = draw(T.angleSource.create({ x: 0, y: 0, rot: 90, spread: 10, polarization: 's' }));
    const ci = draw(T.angleSource.create({ x: 0, y: 0, rot: 90, spread: 10, polarization: 'circular' }));
    const un = draw(T.angleSource.create({ x: 0, y: 0, rot: 90, spread: 10 }));
    check('光源偏振标记: P 画出方向线（有 stroke，且是红色）',
      p.some((o) => o.op === 'stroke' && /rgb\(255,0,0\)/.test(String(o.style))),
      String((p.find((o) => o.op === 'stroke') || {}).style));
    check('光源偏振标记: S 没有方向线、只有一个实心点',
      !sq.some((o) => o.op === 'stroke' && /rgb\(0,0,255\)/.test(String(o.style))) &&
      sq.some((o) => o.op === 'fill' && /rgb\(0,0,255\)/.test(String(o.style))),
      String(sq.filter((o) => /rgb\(0,0,255\)/.test(String(o.style))).length) + ' 笔');
    check('光源偏振标记: 圆偏振画成圆弧箭头',
      ci.some((o) => o.op === 'arc'), String(ci.filter((o) => o.op === 'arc').length) + ' 段弧');
    check('光源偏振标记: 非偏振光源不画标记',
      un.filter((o) => /rgb\(178,169,169\)/.test(String(o.style))).length === 0,
      String(un.length) + ' 笔');
  }
}

/* 23. 光线预算打满：状态栏上方必须出现告警，预算恢复后要自动收起 */
{
  if (app.is3dView && app.is3dView()) app.setView('2d');
  byId['demoBtn'].onclick();          // 回到含点光源的演示场景，保证 20 条预算一定打满
  const el = byId['budgetNote'];
  const had = Object.prototype.hasOwnProperty.call(st.settings, 'maxRays');
  const old = st.settings.maxRays;
  st.settings.maxRays = 20;
  app.render();
  const probe = app.O.trace({ objects: st.objects, settings: st.settings });
  check('预算提示: 打满 20 条时告警出现且写明还剩多少分支',
    el.style.display === 'block' && /预算/.test(el.textContent) && /深层分支/.test(el.textContent),
    `display=${el.style.display} text=${el.textContent} probe=${probe.rayCount}/${probe.truncated} view3d=${app.is3dView()}`);
  check('预算提示: 文案带上本次生效的上限', /20 条/.test(el.textContent), el.textContent);
  if (had) st.settings.maxRays = old; else delete st.settings.maxRays;
  app.render();
  check('预算提示: 预算充足后告警收起且文字清空',
    el.style.display === 'none' && el.textContent === '', `display=${el.style.display} text=${el.textContent}`);

  // 引擎与界面解耦：直接喂一份带 truncated 的结果也要能正确显示 / 收起
  app.updateBudgetNote({ truncated: 17, budget: 500 });
  check('预算提示: 引擎回报 17 条未追分支时显示 500 条上限',
    el.style.display === 'block' && /17 条/.test(el.textContent) && /500 条/.test(el.textContent), el.textContent);
  app.updateBudgetNote({ truncated: 0, budget: 500 });
  check('预算提示: truncated=0 时不残留上一条告警', el.style.display === 'none');
}

/* 24. 自动保存（localStorage 节流）与启动恢复 */
{
  const A = app.autosave;
  const bar = byId['restoreBar'];
  const rawSaved = () => storage.getItem(A.key);
  const readScene = () => JSON.parse(JSON.parse(rawSaved()).scene);

  A.discard();
  check('自动保存: 启动时没有存档，不弹恢复条',
    rawSaved() === null && bar.style.display === 'none' && A.pending() === false);

  // 重置撤销栈，让「撤销后存档回退」这条断言不受前面几十组测试影响
  app.history.stack = []; app.history.idx = -1; app.history.key = null;
  app.pushHistory();
  A.flush();
  const base = st.objects.length;

  const probe = app.TYPES.mirror.create({ p1: { x: 30, y: -50 }, p2: { x: 30, y: 50 } });
  probe.name = 'AUTOSAVE-PROBE';
  const rawBeforeAdd = rawSaved();
  st.objects.push(probe);
  app.pushHistory();
  check('自动保存: pushHistory 只排节流任务，不立即写盘', rawSaved() === rawBeforeAdd);
  check('自动保存: flush 写入带版本与时间戳的存档',
    A.flush() === true && (() => {
      const env = JSON.parse(rawSaved());
      return env.v === 1 && env.savedAt > 0 && /AUTOSAVE-PROBE/.test(env.scene);
    })());
  const d1 = readScene();
  check('自动保存: 存档含 objects / settings / cam 三段',
    Array.isArray(d1.objects) && d1.objects.length === base + 1 && !!d1.settings && !!d1.cam);

  app.undo();
  A.flush();
  check('自动保存: 撤销后存档同步回退（不会刷新又冒出撤销前的元件）',
    readScene().objects.length === base && !/AUTOSAVE-PROBE/.test(rawSaved()),
    '存档元件数=' + readScene().objects.length);

  // 模拟「上次会话留下的存档」：与当前场景不同，且当前是演示/测试场景
  const lastScene = JSON.stringify({
    objects: [{ type: 'pointSource', x: 42, y: 17, brightness: 1, wavelength: 550, name: 'RESTORED' }],
    settings: { theme: 'dark', cutoff: 1e-4 }, cam: { x: 0, y: 0, scale: 1 },
  });
  storage.setItem(A.key, JSON.stringify({ v: 1, savedAt: Date.now(), scene: lastScene }));
  const beforeCount = st.objects.length;
  check('启动恢复: 检测到不同场景时弹出恢复条，且绝不自动覆盖当前场景',
    A.checkStartup() === true && bar.style.display === 'block' && A.pending() === true && st.objects.length === beforeCount,
    `display=${bar.style.display} 元件=${st.objects.length}`);
  check('启动恢复: 提示写清元件数与「未自动覆盖」',
    /检测到上次的场景/.test(byId['restoreNote'].textContent) && /1 个元件/.test(byId['restoreNote'].textContent)
    && /未自动覆盖/.test(byId['restoreNote'].textContent), byId['restoreNote'].textContent);

  const snapshotRaw = rawSaved();
  app.pushHistory();
  check('启动恢复: 用户没选择前暂停自动保存，存档不被当前场景冲掉',
    A.flush() === false && rawSaved() === snapshotRaw);

  byId['restoreYes'].onclick();
  check('启动恢复: 点「恢复上次场景」后按 type 重建（函数也回来了）',
    st.objects.length === 1 && st.objects[0].name === 'RESTORED' && typeof st.objects[0].emit === 'function',
    '元件=' + st.objects.map(o => o.name).join(','));
  check('启动恢复: 恢复后收起提示并立刻落盘',
    bar.style.display === 'none' && A.pending() === false && /RESTORED/.test(rawSaved()));

  storage.setItem(A.key, JSON.stringify({
    v: 1, savedAt: Date.now(),
    scene: JSON.stringify({ objects: [
      { type: 'pointSource', x: 1, y: 2, name: 'OLD-A' }, { type: 'pointSource', x: 3, y: 4, name: 'OLD-B' },
    ], settings: {}, cam: { x: 0, y: 0, scale: 1 } }),
  }));
  A.checkStartup();
  byId['restoreNo'].onclick();
  check('启动恢复: 点「重新开始」放弃存档并收起提示',
    rawSaved() === null && bar.style.display === 'none' && A.pending() === false);

  // localStorage 配额/隐私模式降级
  storage._fail = true;
  check('自动保存: 存储抛错时安全降级（不崩、返回 false）', A.write() === false);
  app.render();
  check('自动保存: 降级原因显示在状态栏',
    /自动保存不可用/.test(byId['stat'].textContent) && A.status() !== 'ok', byId['stat'].textContent);
  storage._fail = false;
  A.write(); app.render();
  check('自动保存: 存储恢复后提示消失',
    A.status() === 'ok' && !/自动保存不可用/.test(byId['stat'].textContent));
  A.discard();
}

/* ==================== 圆偏振片 / 左右旋色相与箭头 / 演示场景 ==================== */
{
  const st = app.state;
  const rec = (fn) => {
    ctx2d.__ops.length = 0;
    ctx2d.__rec = true;
    ctx2d.lineWidth = 1; ctx2d.globalAlpha = 1;
    ctx2d.globalCompositeOperation = 'source-over';
    ctx2d.__dash = [];
    fn();
    ctx2d.__rec = false;
    return ctx2d.__ops.slice();
  };
  const findReadout = () => (function find(n) {
    if (!n) return null;
    if (n.id === 'detReadout') return n;
    for (const c of (n.children || [])) { const f = find(c); if (f) return f; }
    return null;
  })(byId['props']);
  const detPower = () => {
    const t = findReadout() ? (findReadout().innerHTML || findReadout().textContent || '') : '';
    const m = /总功率 P =\s*<b>([0-9.]+)<\/b>/.exec(t);
    return m ? parseFloat(m[1]) : NaN;
  };

  const cpR = app.TYPES.circularPolarizer.create({ p1: { x: 0, y: -80 }, p2: { x: 0, y: 80 }, hand: 'right' });
  const cpL = app.TYPES.circularPolarizer.create({ p1: { x: 0, y: -80 }, p2: { x: 0, y: 80 }, hand: 'left' });
  const oR = rec(() => app.drawElement(cpR, true, false));
  const oL = rec(() => app.drawElement(cpL, true, false));
  const arcR = oR.filter((x) => x.op === 'arc')[0];
  const arcL = oL.filter((x) => x.op === 'arc')[0];
  check('圆偏振片: 本体画旋向圆弧箭头（右旋顺时针、左旋逆时针）',
    !!arcR && !!arcL && arcR.ccw === false && arcL.ccw === true,
    `right=${arcR && arcR.ccw} left=${arcL && arcL.ccw}`);

  const A = app.w2s({ x: -100, y: 0 }), B = app.w2s({ x: 100, y: 0 });
  const aR = rec(() => app.drawRayHandArrow(A, B, [1, 0, 0, -1], 1));   // 右旋 S3<0
  const aL = rec(() => app.drawRayHandArrow(A, B, [1, 0, 0, 1], 1));    // 左旋 S3>0
  const aLin = rec(() => app.drawRayHandArrow(A, B, [1, 1, 0, 0], 1));
  check('旋向箭头: 右旋顺时针、左旋逆时针、线偏振不画',
    aR.some((x) => x.op === 'arc' && x.ccw === false) &&
    aL.some((x) => x.op === 'arc' && x.ccw === true) &&
    !aLin.some((x) => x.op === 'arc'),
    `r=${aR.filter((x) => x.op === 'arc').length} l=${aL.filter((x) => x.op === 'arc').length}`);

  const schema = app.SCHEMA.circularPolarizer || [];
  check('圆偏振片: 属性面板含透过旋向/透过率/漏光比',
    ['hand', 'transmission', 'extinction'].every((k) => schema.some((f) => f.k === k)),
    schema.map((f) => f.k).join(','));

  byId['circDemoBtn'].onclick();
  const cp = st.objects.find((o) => o.type === 'circularPolarizer');
  const det = st.objects.find((o) => o.type === 'detector');
  check('圆偏振示例: 一键载入起偏→¼波片→圆检偏→探测器，并打开偏振着色',
    st.objects.length === 5 && !!cp && !!det && cp.hand === 'left' &&
    st.objects.some((o) => o.type === 'waveplate' && o.retard === 90 && o.fastAxis === 45) &&
    st.settings.polColor === true,
    `元件=${st.objects.length} 圆检偏=${cp && cp.hand} 着色=${st.settings.polColor}`);

  const passOps = rec(() => { app.setSelection([det]); app.render(); });
  const hasCircArrow = (list, ccw) => list.some((x, i) => x.op === 'arc' && x.r === 5.5 && x.ccw === ccw);
  const hasAmber = passOps.some((x) => x.op === 'stroke' && /255,178,34/.test(x.style));
  check('圆偏振示例: 同旋向全通（P=1），琥珀光线带左旋箭头',
    Math.abs(detPower() - 1) < 1e-3 && hasCircArrow(passOps, true) && hasAmber,
    `P=${detPower()} 箭头=${passOps.filter((x) => x.op === 'arc' && x.r === 5.5).length} 琥珀=${hasAmber}`);

  cp.hand = 'right';
  app.pushHistory();
  const blockOps = rec(() => { app.setSelection([det]); app.render(); });
  check('圆偏振示例: 切到反旋向即消光（P=0），检偏器前仍为左旋圆偏振',
    Math.abs(detPower()) < 1e-3 && hasCircArrow(blockOps, true) &&
    blockOps.some((x) => x.op === 'stroke' && /255,178,34/.test(x.style)),
    `P=${detPower()} 箭头=${blockOps.filter((x) => x.op === 'arc' && x.r === 5.5).length}`);

  /* ---- CLC 圆偏振片：绘制、属性面板、反射示例 ---- */
  const clcR = app.TYPES.clcPolarizer.create({ p1: { x: 0, y: -80 }, p2: { x: 0, y: 80 }, hand: 'right' });
  const clcL = app.TYPES.clcPolarizer.create({ p1: { x: 0, y: -80 }, p2: { x: 0, y: 80 }, hand: 'left' });
  const cOpsR = rec(() => app.drawElement(clcR, true, false));
  const cOpsL = rec(() => app.drawElement(clcL, true, false));
  const cArcR = cOpsR.filter((x) => x.op === 'arc')[0];
  const cArcL = cOpsL.filter((x) => x.op === 'arc')[0];
  check('CLC 元件: 本体画旋向箭头（右旋顺时针、左旋逆时针）',
    !!cArcR && !!cArcL && cArcR.ccw === false && cArcL.ccw === true,
    `right=${cArcR && cArcR.ccw} left=${cArcL && cArcL.ccw}`);

  const clcSchema = app.SCHEMA.clcPolarizer || [];
  check('CLC 元件: 属性面板含旋向/螺距/折射率/双折射/螺距数',
    ['hand', 'pitch', 'nAvg', 'dn', 'turns'].every((k) => clcSchema.some((f) => f.k === k)),
    clcSchema.map((f) => f.k).join(','));

  byId['clcDemoBtn'].onclick();
  const clc = st.objects.find((o) => o.type === 'clcPolarizer');
  const clcDet = st.objects.find((o) => o.type === 'detector');
  check('CLC 示例: 一键载入右旋光源→右旋 CLC→反射探测器',
    st.objects.length === 3 && !!clc && !!clcDet && clc.hand === 'right' &&
    st.settings.polColor === true,
    `元件=${st.objects.length} 旋向=${clc && clc.hand}`);

  app.setSelection([clcDet]);
  app.render();
  check('CLC 示例: 带内同旋向光几乎全反射（P≈1），仍为右旋青绿',
    detPower() > 0.99 && detPower() <= 1.001,
    `P=${detPower()}`);

  clc.hand = 'left';
  app.pushHistory();
  app.render();
  check('CLC 示例: 切到反旋向螺旋即无反射（P=0）',
    Math.abs(detPower()) < 1e-3,
    `P=${detPower()}`);

  clc.hand = 'right';
  st.settings.defaultWavelength = 700;
  app.syncGlobals();
  app.render();
  check('CLC 示例: 波长移到反射带外即全透无反射（P=0）',
    Math.abs(detPower()) < 1e-3,
    `P=${detPower()}`);

  byId['demoBtn'].onclick();
}

/* 25. 光线探测器：点选光线 → 高亮 + 右侧列出经过的全部元件 */
{
  if (app.is3dView && app.is3dView()) app.setView('2d');
  byId['circDemoBtn'].onclick();       // 0° 线偏振 → 偏振片 → λ/4 波片 → 圆检偏器 → 探测器
  const rp = byId['rayPanel'];
  const rec = (fn) => {
    ctx2d.__ops.length = 0;
    ctx2d.__rec = true;
    ctx2d.lineWidth = 1; ctx2d.globalAlpha = 1;
    ctx2d.globalCompositeOperation = 'source-over';
    ctx2d.__dash = [];
    fn();
    ctx2d.__rec = false;
    return ctx2d.__ops.slice();
  };
  const probeBtn = byId['tools'].children.find((b) => b.dataset.tool === 'rayProbe');
  check('光线探测器: 工具栏有「光线探测器」按钮', !!probeBtn);
  probeBtn.onclick();
  check('光线探测器: 进入工具后提示点击光线', st.tool === 'rayProbe'
    && /点击画布上的一条光线/.test(byId['hint'].innerHTML), byId['hint'].innerHTML);

  // 点第一段光线上的一点（光源 -340,0 → 偏振片 -230,0 之间）
  fireCanvas('mousedown', at({ x: -280, y: 0 }));
  const r0 = app.selectedRay();
  check('光线探测器: 点中光线后记录选区且面板出现', !!r0 && !!st.raySel && rp.style.display === 'block',
    `raySel=${JSON.stringify(st.raySel)} display=${rp.style.display}`);
  const html0 = String(rp.innerHTML);
  check('光线探测器: 面板重点列出「经过的元件」并带数量', /经过的元件/.test(html0) && /共 4 个/.test(html0),
    html0.slice(0, 120));
  const names = ['polarizer', 'waveplate', 'circularPolarizer', 'detector']
    .map((t) => app.objLabel(st.objects.find((o) => o.type === t)));
  let lastPos = -1, inOrder = true;
  for (const nm of names) {
    const pos = html0.indexOf(nm);
    if (pos < 0 || pos < lastPos) inOrder = false;
    lastPos = pos;
  }
  check('光线探测器: 面板按顺序列出全部 4 个元件', inOrder, names.join(' → '));
  check('光线探测器: 面板含命中点/入射亮度/入射偏振/光线信息',
    /命中点/.test(html0) && /入射亮度/.test(html0) && /入射偏振/.test(html0)
    && /出射亮度/.test(html0) && /末态偏振/.test(html0) && /波长/.test(html0));
  check('光线探测器: 提示栏同步显示经过的元件链',
    names.every((nm) => byId['hint'].innerHTML.indexOf(nm) >= 0) && /经过 4 个元件/.test(byId['hint'].innerHTML),
    byId['hint'].innerHTML);

  // 高亮：选中光线画粗高亮 + 每个命中点编号
  const ops = rec(() => app.render());
  const thick = ops.filter((x) => x.op === 'stroke' && x.w >= 7);
  const nums = ops.filter((x) => x.op === 'text' && ['1', '2', '3', '4'].indexOf(x.s) >= 0);
  check('光线探测器: 选中光线加粗高亮并在命中点标编号', thick.length >= 1 && nums.length === 4,
    `粗线=${thick.length} 编号=${nums.length}`);

  // 点元件卡片 → 选中该元件并退出探测器
  const evTarget = { dataset: { ev: '1' }, parentNode: rp };
  rp.onclick({ target: evTarget });
  check('光线探测器: 点元件卡片选中对应元件',
    st.tool === 'select' && st.selected === st.objects.find((o) => o.type === 'waveplate')
    && st.raySel === null && rp.style.display === 'none',
    `tool=${st.tool} sel=${st.selected && st.selected.type} raySel=${st.raySel}`);

  // 回到探测器，再点空白处清除
  probeBtn.onclick();
  fireCanvas('mousedown', at({ x: -280, y: 0 }));
  check('光线探测器: 再次点中光线', !!app.selectedRay());
  fireCanvas('mousedown', { clientX: 780, clientY: 580, button: 0 });
  check('光线探测器: 点空白处取消选中并收起面板', st.raySel === null && rp.style.display === 'none',
    `raySel=${JSON.stringify(st.raySel)} display=${rp.style.display}`);

  // 场景变化后原选区失效
  fireCanvas('mousedown', at({ x: -280, y: 0 }));
  check('光线探测器: 场景变化前已选中', !!st.raySel);
  st.objects[0].p1.x -= 5; app.pushHistory();
  app.render();
  check('光线探测器: 场景变化后清空选区并收起面板', st.raySel === null && rp.style.display === 'none');

  // 无元件直射光线：events 为空
  st.objects = [app.TYPES.singleRay.create({ p1: { x: -200, y: 0 }, p2: { x: -120, y: 0 }, brightness: 1, wavelength: 550 })];
  app.pushHistory();
  app.setTool('rayProbe');
  app.render();
  fireCanvas('mousedown', at({ x: -160, y: 0 }));
  const rFree = app.selectedRay();
  check('光线探测器: 未经过元件的光线也能选中并提示 0 个元件',
    !!rFree && (rFree.events || []).length === 0 && /没有经过任何元件/.test(rp.innerHTML),
    `events=${rFree ? rFree.events.length : 'null'}`);

  byId['demoBtn'].onclick();
}

/* 26. 光线探测器在 3D 视图下同样可用 */
{
  const V = sandbox.window.View3D;
  const rp = byId['rayPanel'];
  const probeBtn = byId['tools'].children.find((b) => b.dataset.tool === 'rayProbe');
  const rec = (fn) => {
    ctx2d.__ops.length = 0;
    ctx2d.__rec = true;
    ctx2d.lineWidth = 1; ctx2d.globalAlpha = 1;
    ctx2d.globalCompositeOperation = 'source-over';
    ctx2d.__dash = [];
    fn();
    ctx2d.__rec = false;
    return ctx2d.__ops.slice();
  };
  byId['circDemoBtn'].onclick();
  app.setView('3d');
  probeBtn.onclick();
  app.render();
  check('3D 光线探测器: 进入工具后提示点击 3D 光线（不再提示仅 2D）',
    st.tool === 'rayProbe' && /点击 3D 画面中的一条光线/.test(byId['hint'].innerHTML)
    && !/暂不支持/.test(byId['hint'].innerHTML), byId['hint'].innerHTML);
  check('3D 光线探测器: View3D 暴露 rayLim 截断距离', typeof V.rayLim === 'number' && V.rayLim > 0,
    String(V.rayLim));

  const vp = V.viewport;
  const q = V.project({ x: -280, y: 0, z: 0 }, vp.W, vp.H);
  check('3D 光线探测器: 光线上的点可投影到屏幕', !!q && isFinite(q.x) && isFinite(q.y),
    q ? `${q.x.toFixed(1)},${q.y.toFixed(1)}` : 'null');
  fireCanvas('mousedown', { clientX: q.x, clientY: q.y, button: 0 });
  const r3 = app.selectedRay();
  check('3D 光线探测器: 点击 3D 光线后选中并弹出面板',
    !!r3 && !!st.raySel && rp.style.display === 'block' && /经过的元件/.test(rp.innerHTML),
    `raySel=${JSON.stringify(st.raySel)} display=${rp.style.display}`);
  const names = ['polarizer', 'waveplate', 'circularPolarizer', 'detector']
    .map((t) => app.objLabel(st.objects.find((o) => o.type === t)));
  check('3D 光线探测器: 面板按顺序列出 4 个元件且命中点带 z 坐标',
    names.every((nm) => rp.innerHTML.indexOf(nm) >= 0) && /共 4 个/.test(rp.innerHTML)
    && /命中点 <b>\([^)]*,[^)]*,[^)]*\)<\/b>/.test(rp.innerHTML),
    names.join(' → '));
  check('3D 光线探测器: 提示栏显示选中光线与元件链',
    /已选中/.test(byId['hint'].innerHTML) && names.every((nm) => byId['hint'].innerHTML.indexOf(nm) >= 0)
    && /右键拖/.test(byId['hint'].innerHTML), byId['hint'].innerHTML);

  const ops = rec(() => app.render());
  const thick = ops.filter((x) => x.op === 'stroke' && x.w >= 7);
  const nums = ops.filter((x) => x.op === 'text' && ['1', '2', '3', '4'].indexOf(x.s) >= 0);
  check('3D 光线探测器: 3D 高亮加粗并在命中点标编号', thick.length >= 1 && nums.length === 4,
    `粗线=${thick.length} 编号=${nums.length}`);

  // 空白处点击取消
  fireCanvas('mousedown', { clientX: 5, clientY: 595, button: 0 });
  check('3D 光线探测器: 点空白取消选中并收起面板', st.raySel === null && rp.style.display === 'none',
    `raySel=${JSON.stringify(st.raySel)} display=${rp.style.display}`);

  // 右键按下仍交给相机旋转，不误触选光线
  fireCanvas('mousedown', { clientX: q.x, clientY: q.y, button: 2 });
  check('3D 光线探测器: 右键仍为相机旋转（不选中光线）',
    V.dragMode() === 'orbit' && st.raySel === null, `drag=${V.dragMode()} raySel=${JSON.stringify(st.raySel)}`);
  V.onUp();

  app.setView('2d');
  byId['demoBtn'].onclick();
}

/* 27. 现实增强：偏振显示区开关 + 平面镜属性里显示金属 n/k 与说明 */
{
  resetScene([
    app.TYPES.mirror.create({ p1: { x: 0, y: -100 }, p2: { x: 0, y: 100 } }),
    app.TYPES.singleRay.create({ p1: { x: -200, y: 0 }, p2: { x: -150, y: 0 }, brightness: 1, wavelength: 550, polarization: 'circular', polHand: 'right' }),
  ]);
  const m0 = st.objects[0];
  check('现实增强: 平面镜默认带金属 n/k（0.96 / 6.69）',
    Math.abs(m0.metalN - 0.96) < 1e-9 && Math.abs(m0.metalK - 6.69) < 1e-9,
    `${m0.metalN}/${m0.metalK}`);
  check('现实增强: 默认关闭', st.settings.polRealistic === false);
  app.setSelection([m0]); app.renderProps();
  const labels0 = walkLabels(byId['props']);
  check('现实增强: 关闭时平面镜属性不显示金属 n/k',
    labels0.indexOf('金属 n') < 0 && labels0.indexOf('金属 k') < 0, labels0.join('|'));

  const cb = byId['polRealistic'];
  cb.checked = true;
  cb.onchange({ target: { checked: true } });
  check('现实增强: 勾选后写入设置并显示开关说明',
    st.settings.polRealistic === true && byId['polRealNote'].style.display !== 'none'
    && /现实增强已开启/.test(byId['polRealNote'].textContent),
    `setting=${st.settings.polRealistic} display=${byId['polRealNote'].style.display}`);
  app.renderProps();
  const labels1 = walkLabels(byId['props']);
  check('现实增强: 勾选后平面镜属性出现金属 n / 金属 k',
    labels1.indexOf('金属 n') >= 0 && labels1.indexOf('金属 k') >= 0, labels1.join('|'));
  const hints = byId['props'].children.filter((c) => c.className === 'hint').map((c) => c.textContent).join(' ');
  check('现实增强: 平面镜属性说明写明复折射率、随角度变化与椭圆化',
    /复折射率/.test(hints) && /0\.96 \+ 6\.69i/.test(hints) && /椭圆/.test(hints) && /随入射角变化/.test(hints),
    hints);

  // 介质镜不受此开关影响：不显示金属 n/k，也没有金属镜说明
  m0.refIndex = 1.5;
  app.renderProps();
  const labelsD = walkLabels(byId['props']);
  const hintsD = byId['props'].children.filter((c) => c.className === 'hint').map((c) => c.textContent).join(' ');
  check('现实增强: 介质镜（refIndex>1）不显示金属 n/k 与金属镜说明',
    labelsD.indexOf('金属 n') < 0 && !/现实增强已开启/.test(hintsD), labelsD.join('|'));
  m0.refIndex = 0;

  cb.checked = false;
  cb.onchange({ target: { checked: false } });
  app.renderProps();
  const labels2 = walkLabels(byId['props']);
  check('现实增强: 取消勾选后金属 n/k 字段隐藏、说明收起',
    st.settings.polRealistic === false && labels2.indexOf('金属 n') < 0
    && byId['polRealNote'].style.display === 'none',
    `setting=${st.settings.polRealistic} labels=${labels2.join('|')}`);

  resetScene([]);
  byId['demoBtn'].onclick();
}

/* 28. 现实增强：两种百叶、波片与光线探测器 */
{
  const T = app.TYPES, settings = st.settings, cb = byId.polRealistic;
  const toggle = (value) => { cb.checked = value; cb.onchange({ target: cb }); };
  settings.simulateColors = false; settings.polColor = true; settings.defaultWavelength = 550;
  toggle(false);
  const q = T.waveplate.create({ retard: 90, fastAxis: 45 });
  resetScene([q]); app.select(q); app.renderProps();
  check('增强面板：旧场景波片默认沿慢轴，理想模式隐藏额外参数',
    q.designWavelength === 550 && q.plateIndex === 1.5 && q.opticAxis === 'slow' && !rowInput('设计波长(nm)'));
  toggle(true);
  const design = rowInput('设计波长(nm)'), index = rowInput('波片等效 n'), axis = rowInput('晶体光轴');
  check('增强面板：可调设计波长、介质折射率、晶体光轴', !!design && !!index && !!axis);
  if (design && index && axis) {
    design.value = '630'; design.oninput();
    index.value = '1.65'; index.oninput();
    axis.value = 'fast'; axis.onchange();
    const saved = app.rehydrate(JSON.parse(JSON.stringify(q)));
    check('增强面板：保存加载后保留波片参数',
      saved.designWavelength === 630 && saved.plateIndex === 1.65 && saved.opticAxis === 'fast');
  }
  for (const type of ['louver', 'louver1']) {
    const plate = T[type].create();
    resetScene([plate]); app.select(plate); app.renderProps();
    const medium = rowInput('壁前介质 n');
    check(type + '：铝壁入射介质默认 1.5', !!medium && Number(medium.value) === 1.5);
    if (medium) {
      medium.value = '1'; medium.oninput();
      check(type + '：可改成空气入射', app.rehydrate(JSON.parse(JSON.stringify(plate))).wallMedium === 1);
    }
    toggle(false);
    check(type + '：取消增强后隐藏介质参数', !rowInput('壁前介质 n'));
    toggle(true);
  }
  const src = T.singleRay.create({ p1: { x: -150, y: 0 }, p2: { x: -120, y: 0 }, wavelength: 450, polarization: 's' });
  resetScene([src, T.waveplate.create({ retard: 90, fastAxis: 45 })]);
  const pose = { z: 3, tiltX: -11, tiltY: 24, spin: 9 };
  const tilted = Object.assign(T.waveplate.create({ retard: 90, fastAxis: 45 }), pose);
  const reloaded = app.rehydrate(JSON.parse(JSON.stringify(tilted)));
  const through = o => app.O.trace({ objects: [src, o], settings, dim3: true }).rays[0].events[0]?.waveplate;
  const a = through(tilted), b = through(reloaded);
  check('增强面板：波片重载保留三维姿态、入射角与延迟', a?.angle > 1 && a.angle === b?.angle
    && a.retard === b.retard && Object.keys(pose).every(k => reloaded[k] === pose[k]));
  const sw = byId.sourceWavelengths;
  sw.checked = true; sw.onchange({ target: sw });
  app.selectRay(0);
  check('增强面板：偏振着色下单独选择光源波长，探测器显示 110° 延迟',
    settings.polColor && byId.defWave.disabled && /110\.000°/.test(byId.rayPanel.innerHTML));
  sw.checked = false; sw.onchange({ target: sw });
  check('增强面板：无损波片亮度不变时仍能更新探测器的延迟',
    !byId.defWave.disabled && /90\.000°/.test(byId.rayPanel.innerHTML));
  app.clearRaySel(false);
  resetScene([T.singleRay.create({ p1: { x: -0.5, y: Math.sqrt(3) }, p2: { x: 0.5, y: 0 }, polarization: 'circular' }),
    T.louver.create({ p1: { x: -10, y: 0 }, p2: { x: 10, y: 0 }, thickness: 2 * Math.sqrt(3), spacing: 1, azimuth: 0 })]);
  app.selectRay(0);
  check('增强面板：显示分层撞壁数、壁面角和逐次偏振', /反射 2 次/.test(byId.rayPanel.innerHTML)
    && /壁面入射 60\.00°/.test(byId.rayPanel.innerHTML) && /逐次反射后的偏振/.test(byId.rayPanel.innerHTML));
  check('百叶探测：区分本板出射和占原始光功率', /本板出射/.test(byId.rayPanel.innerHTML) &&
    /占源头/.test(byId.rayPanel.innerHTML));
  app.clearRaySel(false);
  const oldCut = settings.cutoff;
  settings.cutoff = .001;
  resetScene([src, T.polarizer.create({axis:0,extinction:.0001})]);
  app.selectRay(0);
  check('偏振片：截止前仍展示该片透过率', /本片透过 <b>0\.01%/.test(byId.rayPanel.innerHTML)
    && /低于追迹阈值/.test(byId.rayPanel.innerHTML) && /终止前亮度/.test(byId.rayPanel.innerHTML));
  settings.cutoff = oldCut;
  app.clearRaySel(false);
  toggle(false);
  settings.polColor = false;
  resetScene([]);
}

/* LCD、控光膜、开窗膜的放置、参数、读档、探测与三维视图 */
{
  const V = sandbox.window.View3D;
  const set = (label, value) => { const inp = rowInput(label); inp.value = String(value); inp.oninput(); };
  const types = ['lcdSource', 'controlFilm', 'windowFilm'];
  app.setView('2d');
  resetScene([]);
  for (let i = 0; i < types.length; i++) {
    const type = types[i], y = 120 - i * 50;
    const btn = byId.tools.children.find(b => b.dataset.tool === type);
    check(type + ' | 工具栏和线段编辑器已注册', !!btn && app.SEG_TYPES.includes(type));
    btn.onclick();
    fireCanvas('mousedown', at({ x: -50, y }));
    fireWindow('mousemove', at({ x: 50, y }));
    fireCanvas('mousedown', at({ x: 50, y }));
    const o = st.selected;
    check(type + ' | 两点放置、手柄和命中', o?.type === type && app.getHandles(o).length === 2 && app.hitTest(o, { x: 0, y }));
  }
  const [lcd, film, mask] = st.objects;
  app.select(lcd);
  set('屏高 U', 90); set('屏宽 V', 160); set('采样行数', 3); set('采样列数', 4);
  set('每点方向数', 5); set('上下张角(°)', 30); set('左右张角(°)', 40);
  check('LCD | 尺寸和发光采样可调整', Optics.vec.dist(lcd.p1, lcd.p2) === 90 && lcd.panelWidth === 160 &&
    Optics.emit3(lcd, st.settings).length === 60 && lcd.spread === 30 && lcd.spreadH === 40);
  app.select(film);
  set('全视角(°)', 56); set('偏角(°)', -5); set('控光方向(°)', 86); set('峰值透过率', 0.7);
  check('微百叶控光膜 | 可设置全视角、偏角、方向和峰值', film.viewAngle === 56 && film.bias === -5 && film.axis === 86 && film.peak === 0.7);
  app.select(mask);
  const shape = rowInput('窗口形状');
  check('开窗膜 | 矩形不显示第二宽度', !rowInput('另端宽 V'));
  shape.value = 'trapezoid'; shape.onchange();
  set('窗口宽 V', 86); set('另端宽 V', 117); set('窗口高 U', 52); set('中心偏移 U', -7); set('中心偏移 V', 11);
  check('开窗膜 | 梯形两端宽度和中心偏移可编辑', mask.windowWidth === 86 && mask.endWidth === 117 && mask.windowHeight === 52 &&
    mask.offsetU === -7 && mask.offsetV === 11);
  Object.assign(lcd, { image: { w: 1, h: 1, rgb: [0xff8030] }, pattern: 'image' });
  Object.assign(film, { z: 6, tiltX: -9, spin: 14 });
  const copy = JSON.parse(JSON.stringify(st.objects)).map(app.rehydrate);
  // 数值框校验成功后会写入临时的 error=null，读档时清除。持久参数与追迹输出必须一致。
  const saved = list => JSON.stringify(list, (k, v) => k === 'error' && v === null ? undefined : v);
  const signature = list => saved(Optics.trace3({ objects: list, settings: st.settings }).rays.map(r => [r.points, r.S, r.escaped]));
  check('三个新元件 | 读档保留本地像素、姿态和膜参数', saved(copy) === saved(st.objects) && signature(copy) === signature(st.objects) &&
    typeof copy[0].emit === 'function' && typeof copy[1].interact === 'function' && typeof copy[2].intersect === 'function');
  app.setView('3d');
  check('LCD | 整屏发光与板面轮廓', app.lastResult.lcd.emitted === 60 && V.wireOf(lcd).rim.length === 4 &&
    V.wireOf(mask).window.length === 4 && V.wireOf(film).stripes.length > 0);
  const probe = app.lastResult.rays.findIndex(r => r.events.some(e => e.film));
  app.selectRay(probe);
  check('薄膜 | 探测器显示膜透过率', probe >= 0 && byId.rayPanel.innerHTML.includes('透过率'));
  app.clearRaySel(false);
  const pt = { x: 13, y: -16 }, sp = V.project(pt, 800, 600);
  check('3D | 鼠标反投影返回放置点', Optics.vec.dist(V.onBasePlane(sp, 800, 600), pt) < 1e-7);
  byId.lcdView.value = 'image'; byId.lcdView.onchange();
  check('LCD | 仅看像点时探测器略过隐藏光线', st.settings.lcdView === 'image' && !app.rayHitAt({ x: 400, y: 300 }, 5000));
  byId.lcdDemoBtn.onclick();
  const result = app.lastResult;
  check('LCD 示例 | 切入整屏模式并保留四个独立元件', app.is3dView() && st.objects.map(o => o.type).join(',') === 'lcdSource,controlFilm,louver,windowFilm'
    && st.settings.polRealistic && st.settings.emit3d && st.settings.lcdView === 'all');
  check('LCD 示例 | 全屏命中、不截断、可分离未汇聚光', result.lcd.cells === 144 && result.lcd.lit === 144 &&
    result.lcd.focused > 0 && result.lcd.stray > 0 && result.truncated === 0 && byId.lcdCoverage.textContent.includes('144 / 144'));
  check('LCD 示例 | 绘图抽样和实际光路分离', result.rays.filter(r => Optics.lcdRayVisible(r, 'guide')).length <= 36 &&
    result.rays.filter(r => Optics.lcdRayVisible(r, 'focus')).length === result.lcd.focused &&
    result.rays.filter(r => Optics.lcdRayVisible(r, 'stray')).length === result.lcd.stray);
  app.setView('2d');
  check('LCD 示例 | 返回二维仅取中剖面并收起统计', !app.lastResult.lcd && byId.lcdDock.style.display === 'none');
}

// 双波片实景与整条光路筛选。按钮切组不得重算能量、改变历史或导出残缺场景。
{
  app.loadReflectionDemo();
  const [source, board, q1, q2, analyzer] = st.objects;
  check('反射对比 | 分享链接只带示例厚度与当前组', app.reflectionRoute('all', 3) === '#reflection' &&
    app.reflectionRoute('one', 3) === '#reflection?show=one' &&
    app.reflectionRoute('zero', .95) === '#reflection?show=zero&thickness=0.95' &&
    app.reflectionRoute('all', .95) === '#reflection?thickness=0.95' &&
    !app.reflectionRoute('all', 1.25) && !app.reflectionRoute('other', 3));
  const original = app.lastResult, saved = app.serialize(), cursor = app.history.idx;
  const visible = () => app.lastResult.rays.filter((r, i) => app.matchesBounces(i));
  const bounces = r => r.events.flatMap(e => e.louver?.layers || []).reduce((n, l) => n + l.count, 0);
  check('反射对比 | 原始角度光源、双波片、检偏轴', source.type === 'angleSource' && source.polarization === 's' &&
    source.rot === 142.3 && source.spread === 60 && source.wavelength === 550 && [q1, q2].every(q =>
      q.type === 'waveplate' && q.retard === 90 && q.fastAxis === 45) && analyzer.type === 'polarizer' && analyzer.axis === 0);
  check('反射对比 | 默认现实增强及玻璃，保留原始单层厚度与间距', st.settings.polRealistic &&
    board.type === 'louver' && board.glassPath && board.wallMedium === 1.5 && board.thickness === 3 && board.spacing === .3 &&
    board.azimuth === 45 && !app.is3dView() && st.bounceFilter === 'all' && original.rays.length === 50);
  for (const [group, expected] of [['zero', 0], ['one', 3], ['many', 47], ['all', 50]]) {
    app.setBounceFilter(group);
    const shown = visible();
    check('反射对比 | 3 mm ' + group + ' 只显示对应光路', shown.length === expected &&
      shown.every(r => group === 'all' || (group === 'many' ? bounces(r) >= 2 : bounces(r) === 1)), shown.length);
    if (group === 'zero') check('反射对比 | 空组不能拾取隐藏光路', !app.rayHitAt({ x: 400, y: 300 }, 10000));
  }
  check('反射对比 | 分组仅改显示，追迹、保存和撤销栈不变', app.lastResult === original &&
    app.serialize() === saved && app.history.idx === cursor);
  const one = original.rays.findIndex(r => bounces(r) === 1);
  app.setBounceFilter('one');
  app.selectRay(one);
  check('反射对比 | 允许探测本组', !!app.selectedRay());
  app.setBounceFilter('many');
  app.selectRay(one);
  check('反射对比 | 切组后清除高亮并禁止再选隐藏光路', !app.selectedRay());
  const event = (...counts) => ({ louver: { layers: counts.map(count => ({ count })) } });
  const group = (...events) => app.bounceGroup({ events });
  check('反射对比 | 绕开百叶和穿板零次分开计数', group({}) === 'bypass' && group(event(0, 0)) === 'zero');
  check('反射对比 | 累加各层和沿途各板次数', group(event(1, 0)) === 'one' && group(event(0, 2)) === 'many' &&
    group(event(1, 1)) === 'many' && group(event(1), {}, event(0, 1)) === 'many');
  app.loadReflectionDemo('zero', .95);
  check('反射对比 | 0.95 mm 对照能单独查看零次', visible().length === 6 && visible().every(r =>
    r.events.some(e => e.louver) && bounces(r) === 0) && st.objects[1].thickness === .95);
  const copy = JSON.parse(saved);
  copy.objects[1].thickness = .95;
  check('反射对比 | 两个版本只改厚度', JSON.stringify(copy) === JSON.stringify(JSON.parse(app.serialize())));
  app.setView('3d');
  check('反射对比 | 空间采样也只显示本组', app.is3dView() && app.lastResult.rays.length === 200 &&
    visible().length === 8 && visible().every(r => bounces(r) === 0));
  app.loadLouverDemo(true);
  check('反射对比 | 切到单层示例恢复全部光路', st.bounceFilter === 'all' && visible().length === 75);
}

// 两种筛选可同时使用。方向切换只改显示，光强始终相对次数组和全部透射光计算。
{
  const names = ['main','ghost','straight'];
  const close = (a,b) => Math.abs(a-b) < 1e-10;
  const visible = () => app.lastResult.rays.filter((r,i) => app.matchesBounces(i));
  const expected = {
    3:   {all:[19,18,13], zero:[0,0,0], one:[0,3,0], many:[19,15,13]},
    .95: {all:[23,15,12], zero:[0,0,6], one:[0,7,0], many:[23,8,6]}
  };
  for (const t of [3,.95]) {
    app.loadReflectionDemo('all', t);
    const {planes,analyzer} = app.louverAnalysis;
    const samples = planes.get(analyzer), trace = app.lastResult, json = app.serialize(), cursor = app.history.idx;
    for (const [key,counts] of Object.entries(expected[t])) {
      app.setBounceFilter(key);
      const sum = samples[key];
      for (const [n,kind] of names.entries()) {
        app.setDirectionFilter(kind);
        const shown = visible();
        const after = shown.reduce((v,r) => v + r.events.find(e=>e.obj.type==='polarizer').afterPower,0);
        check('透射分组 | '+t+' mm '+key+' × '+kind, shown.length===counts[n] && shown.length===sum[kind].hits &&
          shown.every(r => {
            const l = r.events.find(e=>e.louver).louver.layers;
            const flipped = (l[0].count%2) + (l[1].count%2);
            return flipped === 2-n;
          }) && close(after,sum[kind].after));
      }
      check('透射分组 | '+t+' mm '+key+' 片后总和', close(sum.after,names.reduce((s,k)=>s+sum[k].after,0)));
    }
    check('透射分组 | 分组不改能量、存档和历史', app.louverAnalysis.planes===planes && app.lastResult===trace &&
      json===app.serialize() && cursor===app.history.idx);
  }
  app.loadReflectionDemo('many',3,'ghost');
  const {all,many} = app.louverAnalysis.planes.get(st.objects[4]);
  const pct = (x,y) => (x*100/y).toFixed(2);
  check('透射分组 | 原始末片后能量占比', names.map(k=>pct(all[k].after,all.after)).join(',')==='43.68,27.31,29.01' &&
    names.map(k=>pct(many[k].after,many.after)).join(',')==='50.92,15.26,33.82' &&
    pct(many.ghost.after,all.after)==='13.09' && pct(many.ghost.after,many.ghost.before)==='43.05');
  check('透射分组 | 反射分配明细', many.pairs.get('1+1').hits===5 && many.pairs.get('1+2').direction==='ghost' &&
    many.pairs.get('2+2').direction==='straight' && !many.pairs.has('0+1'));
  check('透射分组 | 分享次数、方向和厚度，旧链接仍可用', visible().length===15 &&
    app.reflectionRoute('many',3,'ghost')==='#reflection?show=many&image=ghost' &&
    app.reflectionRoute('all',.95,'main')==='#reflection?thickness=0.95&image=main' &&
    app.reflectionRoute('all',3)==='#reflection' && !app.reflectionRoute('one',3,'other'));
  app.selectRay(many.pairs.get('1+2').index);
  check('透射分组 | 可探测符合条件的路径', !!app.selectedRay());
  app.setDirectionFilter('main');
  app.selectRay(many.pairs.get('1+2').index);
  check('透射分组 | 切组后清除选中，不可重选隐藏方向', !app.selectedRay() && visible().length===19);
  app.setBounceFilter('one');
  check('透射分组 | 单次反射没有主像，也不可拾取', !visible().length && !app.rayHitAt({x:400,y:300},10000));
  app.setBounceFilter('many');
  app.setView('3d');
  const full = app.louverAnalysis.planes.get(st.objects[4]);
  check('透射分组 | 完整 3D 空间发光', visible().length===43 && full.many.ghost.hits===108 &&
    pct(full.many.ghost.after,full.many.after)==='40.71');
  app.loadReflectionDemo();
  check('透射分组 | 重载恢复全部方向', st.directionFilter==='all' && visible().length===50);
}

// 另放无检偏探测器。按真实进出板方向的两个投影是否反号分类，不借用分组函数。
for (const thickness of [3,.95]) for (const dim3 of [false,true]) {
  app.loadReflectionDemo('all',thickness);
  if (dim3) app.setView('3d');
  const plane=app.louverAnalysis.planes.get(st.objects[4]);
  const meter=Optics.TYPES.detector.create({p1:{x:-4000,y:-85},p2:{x:4000,y:-85}});
  const result=Optics.trace({objects:[meter,...st.objects],settings:st.settings,dim3});
  const axes=d=>[d.x+(d.z??0),d.x-(d.z??0)]; // 方位 45°，两层分别沿 x+z 和 x-z
  const sums=[0,0,0], many=[0,0,0];
  for (const ray of result.rays) {
    const i=ray.events.findIndex(ev=>ev.obj.type==='louver');
    const [a,b,c]=ray.points.slice(i,i+3);
    const out=axes(Optics.vec.sub(c,b));
    const flips=axes(Optics.vec.sub(b,a)).filter((x,j)=>x*out[j]<0).length;
    const reading=ray.events.find(ev=>ev.obj===meter).brightness;
    sums[flips]+=reading;
    if (ray.events[i].louver.layers.reduce((n,l)=>n+l.count,0)>=2) many[flips]+=reading;
  }
  const energy=result.hits.reduce((n,h)=>n+h.s+h.p,0);
  check('末片后加探测器 | '+thickness+' mm '+(dim3?'3D':'2D')+' 方向和功率独立核对',
    result.hits.length===plane.all.hits && Math.abs(energy-plane.all.after)<1e-12 &&
    ['straight','ghost','main'].every((k,i)=>Math.abs(sums[i]-plane.all[k].after)<1e-12 &&
      Math.abs(many[i]-plane.many[k].after)<1e-12));
}
{
  app.loadLCDDemo();
  app.setDirectionFilter('main');
  const shown=()=>app.lastResult.rays.filter((r,i)=>app.matchesBounces(i));
  check('整屏分类 | 主像逐条通过像点核验', shown().length===app.lastResult.lcd.focused && shown().length>0 &&
    shown().every(r=>r.lcdPath==='focus'));
  const full=app.lastResult;
  st.includeStops=true;
  app.render();
  check('整屏分类 | 可查看被开窗膜挡住的路径，整屏计算不受影响',
    shown().some(r=>r.lcdPath==='blocked') && app.lastResult===full);
  app.loadReflectionDemo();
  check('整屏分类 | 切换示例恢复默认选择', !st.includeStops && st.directionFilter==='all');
}

console.log(`\n结果: ${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);
