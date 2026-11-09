/* 临时截图脚本：角度光源的上下/左右张角（椭圆锥）+ 两点放置预览 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = __dirname;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(DIR, '_shots');

const cases = {
  // 3D：正圆锥（60/60）
  'SA_3D_正圆锥_60_60': `
    var src = T.angleSource.create({ x: -260, y: 0, rot: 90, spread: 60, spreadH: 60 });
    a.state.objects = [src];
    a.state.settings.rayModeDensity = 0.35;
    a.syncGlobals();
    a.setView('3d'); a.view3d.fit([src]);
    a.view3d.cam.yaw = -0.35; a.view3d.cam.pitch = 0.35; a.view3d.cam.dist = 620;
    a.select(src); a.render();`,

  // 3D：椭圆锥（上下 60°、左右 20°），纵深方向明显收窄
  'SB_3D_椭圆锥_60_20': `
    var src = T.angleSource.create({ x: -260, y: 0, rot: 90, spread: 60, spreadH: 20 });
    a.state.objects = [src];
    a.state.settings.rayModeDensity = 0.35;
    a.syncGlobals();
    a.setView('3d'); a.view3d.fit([src]);
    a.view3d.cam.yaw = -0.35; a.view3d.cam.pitch = 0.35; a.view3d.cam.dist = 620;
    a.select(src); a.render();`,

  // 3D：扁盘锥（上下 30°、左右 90°）
  'SC_3D_扁盘锥_30_90': `
    var src = T.angleSource.create({ x: -260, y: 0, rot: 90, spread: 30, spreadH: 90 });
    a.state.objects = [src];
    a.state.settings.rayModeDensity = 0.35;
    a.syncGlobals();
    a.setView('3d'); a.view3d.fit([src]);
    a.view3d.cam.yaw = -0.35; a.view3d.cam.pitch = 0.35; a.view3d.cam.dist = 620;
    a.select(src); a.render();`,

  // 2D：面板里两行张角（选中角度光源）
  'SD_2D_面板两行张角': `
    var src = T.angleSource.create({ x: -60, y: 0, rot: 90, spread: 60, spreadH: 20 });
    a.state.objects = [src];
    a.state.settings.rayModeDensity = 0.2;
    a.syncGlobals();
    a.setView('2d'); a.state.cam = { x: 60, y: 0, scale: 1.1 };
    a.select(src); a.render();`,

  // 2D：放置预览（第一下已点，朝向跟鼠标，虚线给出张角边界）
  'SE_2D_放置预览': `
    a.state.objects = [];
    a.state.tool = 'angleSource';
    a.addObject('angleSource', { x: -160, y: 0 });
    a.state.pending.obj.rot = 35;
    a.state.cam = { x: 0, y: 0, scale: 1.0 };
    a.render();`,

  // 俯视：只看纵深方向张开多大（上下张角在这个视角被压扁）
  'SF_俯视_60_60': `
    var src = T.angleSource.create({ x: -260, y: 0, rot: 90, spread: 60, spreadH: 60 });
    a.state.objects = [src];
    a.state.settings.rayModeDensity = 0.3;
    a.syncGlobals();
    a.setView('3d'); a.view3d.fit([src]);
    a.view3d.cam.yaw = 0; a.view3d.cam.pitch = 1.45; a.view3d.cam.dist = 560;
    a.select(src); a.render();`,

  'SG_俯视_60_20': `
    var src = T.angleSource.create({ x: -260, y: 0, rot: 90, spread: 60, spreadH: 20 });
    a.state.objects = [src];
    a.state.settings.rayModeDensity = 0.3;
    a.syncGlobals();
    a.setView('3d'); a.view3d.fit([src]);
    a.view3d.cam.yaw = 0; a.view3d.cam.pitch = 1.45; a.view3d.cam.dist = 560;
    a.select(src); a.render();`,

  // 侧视：只看上下张角（左右张角在这个视角完全看不见），两档应当一模一样
  'SH_侧视_60_20': `
    var src = T.angleSource.create({ x: -260, y: 0, rot: 90, spread: 60, spreadH: 20 });
    a.state.objects = [src];
    a.state.settings.rayModeDensity = 0.3;
    a.syncGlobals();
    a.setView('3d'); a.view3d.fit([src]);
    a.view3d.cam.yaw = 0; a.view3d.cam.pitch = 0; a.view3d.cam.dist = 560;
    a.select(src); a.render();`,

  // 3D 场景：椭圆锥打到理想透镜 + 探测器上，确认纵深方向的光也在正常作用
  'SI_3D_场景_60_30': `
    var src = T.angleSource.create({ x: -300, y: 0, rot: 90, spread: 40, spreadH: 30 });
    var lens = T.idealLens.create({ p1: { x: 0, y: -110 }, p2: { x: 0, y: 110 }, focalLength: 110 });
    var det = T.detector.create({ p1: { x: 220, y: -110 }, p2: { x: 220, y: 110 } });
    a.state.objects = [lens, det, src];
    a.state.settings.rayModeDensity = 0.3;
    a.syncGlobals();
    a.setView('3d'); a.view3d.fit([lens, det, src]);
    a.view3d.cam.yaw = 0.5; a.view3d.cam.pitch = 0.42; a.view3d.cam.dist = 900;
    a.select(src); a.render();`,
};

const which = process.argv[2];
const src = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');
const list = which ? Object.keys(cases).filter(k => k.indexOf(which) === 0) : Object.keys(cases);

fs.mkdirSync(OUT, { recursive: true });
for (const name of list) {
  const code = cases[name];
  if (!code) { console.log('no such case', name); continue; }
  const inject = `
<script>
(function(){
  var a = window.__rayApp, T = window.Optics.TYPES;
  try { ${code} } catch (e) { document.title = 'ERR ' + e.message; console.error(e); }
})();
</script>
</body>`;
  const tmp = path.join(DIR, '_tmp_' + name + '.html');
  fs.writeFileSync(tmp, src.replace('</body>', inject), 'utf8');
  const png = path.join(OUT, name + '.png');
  execFileSync(EDGE, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    '--window-size=1400,820', '--virtual-time-budget=6000',
    '--screenshot=' + png.replace(/\//g, '\\'), 'file:///' + tmp.replace(/\\/g, '/'),
  ], { stdio: 'ignore' });
  fs.unlinkSync(tmp);
  console.log('shot', name);
}
