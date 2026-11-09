/* 临时截图脚本：偏振（偏振片 / 波片 / 检偏器 / 布儒斯特角） */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = __dirname;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(DIR, '_shots');

// 一条水平光束（角度光源，rot=90° 朝 +x），从 x0 出发
const beam = (x0, spread) => `
  var src = T.angleSource.create({ x: ${x0}, y: 0, rot: 90, spread: ${spread}, brightness: 1 });`;

const cases = {
  // 自然光 → 偏振片(0°) → 探测器：透射光变成纯 p（面内）
  'PA_偏振_自然光过偏振片': `${beam(-330, 16)}
    var p1 = T.polarizer.create({ p1: { x: -140, y: -120 }, p2: { x: -140, y: 120 }, axis: 0 });
    var det = T.detector.create({ p1: { x: 120, y: -120 }, p2: { x: 120, y: 120 } });
    a.state.objects = [p1, det, src];
    a.state.settings.rayModeDensity = 0.3;
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 1.15 }; a.select(det); a.render();`,

  // 两片正交偏振片：交叉消光，探测器几乎收不到东西
  'PB_偏振_正交双片消光': `${beam(-330, 16)}
    var p1 = T.polarizer.create({ p1: { x: -140, y: -120 }, p2: { x: -140, y: 120 }, axis: 0 });
    var p2 = T.polarizer.create({ p1: { x: -40, y: -120 }, p2: { x: -40, y: 120 }, axis: 90 });
    var det = T.detector.create({ p1: { x: 120, y: -120 }, p2: { x: 120, y: 120 } });
    a.state.objects = [p1, p2, det, src];
    a.state.settings.rayModeDensity = 0.3;
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 1.15 }; a.select(det); a.render();`,

  // 在交叉消光里插一片半波片（快轴 45°）：光又出来了 —— 偏振被转了 90°
  'PC_偏振_半波片插入交叉消光': `${beam(-330, 16)}
    var p1 = T.polarizer.create({ p1: { x: -180, y: -120 }, p2: { x: -180, y: 120 }, axis: 0 });
    var w = T.waveplate.create({ p1: { x: -90, y: -120 }, p2: { x: -90, y: 120 }, retard: 180, fastAxis: 45 });
    var p2 = T.polarizer.create({ p1: { x: 0, y: -120 }, p2: { x: 0, y: 120 }, axis: 90 });
    var det = T.detector.create({ p1: { x: 120, y: -120 }, p2: { x: 120, y: 120 } });
    a.state.objects = [p1, w, p2, det, src];
    a.state.settings.rayModeDensity = 0.3;
    a.setView('2d'); a.state.cam = { x: -30, y: 0, scale: 1.1 }; a.select(det); a.render();`,

  // 介质镜布儒斯特角：反射光纯 s（垂直纸面）。入射角必须精确 56.31° = atan(1.5)
  'PD_偏振_布儒斯特角介质镜': `
    var m = T.mirror.create({ p1: { x: -210, y: 80 }, p2: { x: 110, y: 80 }, refIndex: 1.5 });
    var src = T.angleSource.create({ x: -180, y: -20, rot: 56.31, spread: 5, brightness: 1 });
    var det = T.detector.create({ p1: { x: 66, y: -124 }, p2: { x: 176, y: 42 } });
    a.state.objects = [m, det, src];
    a.state.settings.rayModeDensity = 0.6;
    a.setView('2d'); a.state.cam = { x: -30, y: 0, scale: 1.05 }; a.select(det); a.render();`,

  // 元件画法特写：偏振片（斜杠栅格）+ 波片（双线）
  'PE_偏振_元件画法特写': `
    var p1 = T.polarizer.create({ p1: { x: -60, y: -90 }, p2: { x: -60, y: 90 }, axis: 30 });
    var w = T.waveplate.create({ p1: { x: 50, y: -90 }, p2: { x: 50, y: 90 }, retard: 90, fastAxis: 45 });
    var p2 = T.polarizer.create({ p1: { x: 150, y: -90 }, p2: { x: 150, y: 90 }, axis: 90 });
    a.state.objects = [p1, w, p2];
    a.setView('2d'); a.state.cam = { x: 40, y: 0, scale: 2.6 };
    a.select(p1); a.render();`,

  // 3D：偏振片与波片是薄平面
  'PF_偏振_3D': `
    var p1 = T.polarizer.create({ p1: { x: -80, y: -110 }, p2: { x: -80, y: 110 }, axis: 0 });
    var w = T.waveplate.create({ p1: { x: 40, y: -110 }, p2: { x: 40, y: 110 }, retard: 180, fastAxis: 45 });
    var det = T.detector.create({ p1: { x: 160, y: -110 }, p2: { x: 160, y: 110 } });
    var src = T.angleSource.create({ x: -230, y: 0, rot: 90, spread: 14, brightness: 1 });
    a.state.objects = [p1, w, det, src];
    a.state.settings.rayModeDensity = 0.3;
    a.setView('3d'); a.view3d.fit([p1, w, det]);
    a.view3d.cam.yaw = -0.5; a.view3d.cam.pitch = 0.42; a.view3d.cam.dist = 520;
    a.select(det); a.render();`,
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
