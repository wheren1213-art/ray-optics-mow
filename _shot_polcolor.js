/* 临时截图脚本：偏振着色（P 红 / S 蓝 / 色轮）+ 光源偏振标记 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = __dirname;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(DIR, '_shots');

const cases = {
  // 三种偏振光源并排：P(红) / 45°(绿) / S(蓝)，看色轮是否正确
  'QA_偏振着色_三光源': `
    var s1 = T.angleSource.create({ x: -330, y: -140, rot: 90, spread: 10, brightness: 1, polarization: 'p' });
    var s2 = T.angleSource.create({ x: -330, y: 0, rot: 90, spread: 10, brightness: 1, polarization: 'linear', polAngle: 45 });
    var s3 = T.angleSource.create({ x: -330, y: 140, rot: 90, spread: 10, brightness: 1, polarization: 's' });
    a.state.objects = [s1, s2, s3];
    a.state.settings.rayModeDensity = 0.25;
    a.state.settings.polColor = true;
    a.syncGlobals();
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 1.05 }; a.render();`,

  // 自然光 → 偏振片 → 半波片：颜色从灰（非偏振）→ 红（P）→ 红/蓝按快轴转
  'QB_偏振着色_偏振片与波片': `
    var src = T.angleSource.create({ x: -340, y: 0, rot: 90, spread: 14, brightness: 1 });
    var p1 = T.polarizer.create({ p1: { x: -170, y: -110 }, p2: { x: -170, y: 110 }, axis: 0 });
    var w = T.waveplate.create({ p1: { x: -20, y: -110 }, p2: { x: -20, y: 110 }, retard: 180, fastAxis: 45 });
    var p2 = T.polarizer.create({ p1: { x: 130, y: -110 }, p2: { x: 130, y: 110 }, axis: 90 });
    a.state.objects = [p1, w, p2, src];
    a.state.settings.rayModeDensity = 0.3;
    a.state.settings.polColor = true;
    a.syncGlobals();
    a.setView('2d'); a.state.cam = { x: -20, y: 0, scale: 1.15 }; a.render();`,

  // 光源上的偏振标记：p / linear45 / s / 圆偏振
  'QC_偏振着色_光源标记': `
    var s1 = T.angleSource.create({ x: -180, y: -120, rot: 90, spread: 6, polarization: 'p' });
    var s2 = T.angleSource.create({ x: -180, y: -20, rot: 90, spread: 6, polarization: 'linear', polAngle: 30 });
    var s3 = T.angleSource.create({ x: -180, y: 80, rot: 90, spread: 6, polarization: 's' });
    var s4 = T.angleSource.create({ x: -180, y: 170, rot: 90, spread: 6, polarization: 'circular', polHand: 'left' });
    a.state.objects = [s1, s2, s3, s4];
    a.state.settings.rayModeDensity = 0.2;
    a.state.settings.polColor = true;
    a.syncGlobals();
    a.setView('2d'); a.state.cam = { x: -120, y: 20, scale: 2.1 }; a.render();`,

  // 3D 下也按偏振上色
  'QD_偏振着色_3D': `
    var src = T.angleSource.create({ x: -300, y: 0, rot: 90, spread: 16, brightness: 1, polarization: 'linear', polAngle: 45 });
    var p1 = T.polarizer.create({ p1: { x: -110, y: -110 }, p2: { x: -110, y: 110 }, axis: 90 });
    var det = T.detector.create({ p1: { x: 120, y: -110 }, p2: { x: 120, y: 110 } });
    a.state.objects = [p1, det, src];
    a.state.settings.rayModeDensity = 0.3;
    a.state.settings.polColor = true;
    a.syncGlobals();
    a.setView('3d'); a.view3d.fit([p1, det, src]);
    a.view3d.cam.yaw = -0.45; a.view3d.cam.pitch = 0.4; a.view3d.cam.dist = 560;
    a.select(det); a.render();`,

  // 选中光源 → 面板里的偏振设置（偏振 / 偏振角 / 旋向）
  'QF_偏振着色_光源面板': `
    var src = T.angleSource.create({ x: -120, y: 0, rot: 90, spread: 12, brightness: 1, polarization: 'linear', polAngle: 30 });
    var pol = T.polarizer.create({ p1: { x: 60, y: -110 }, p2: { x: 60, y: 110 }, axis: 90 });
    a.state.objects = [pol, src];
    a.state.settings.rayModeDensity = 0.2;
    a.state.settings.polColor = true;
    a.syncGlobals();
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 1.6 }; a.select(src); a.render();`,

  // 角度扫描：−60 / −30 / 0 / 30 / 60 / 90，验证 ±θ 同色、色带只到蓝
  'QK_偏振着色_角度扫描': `
    var angs = [-60, -30, 0, 30, 60, 90];
    var objs = [];
    for (var i = 0; i < angs.length; i++) {
      objs.push(T.angleSource.create({
        x: -300, y: -300 + i * 120, rot: 90, spread: 7, brightness: 1,
        polarization: 'linear', polAngle: angs[i],
      }));
    }
    a.state.objects = objs;
    a.state.settings.rayModeDensity = 0.14;
    a.state.settings.polColor = true;
    a.syncGlobals();
    a.setView('2d'); a.state.cam = { x: -90, y: 0, scale: 0.98 }; a.render();`,

  // 中间态：自然光 → 偏振片(0°)=红 → 半波片把偏振转到 30/45/75° → 紫红 / 紫 / 蓝紫
  'QL_偏振着色_中间态紫': `
    var objs = [];
    var angs = [30, 45, 75];
    for (var i = 0; i < angs.length; i++) {
      var y = -230 + i * 230;
      objs.push(T.angleSource.create({ x: -330, y: y, rot: 90, spread: 9, brightness: 1 }));
      objs.push(T.polarizer.create({ p1: { x: -150, y: y - 100 }, p2: { x: -150, y: y + 100 }, axis: 0 }));
      objs.push(T.waveplate.create({ p1: { x: 30, y: y - 100 }, p2: { x: 30, y: y + 100 }, retard: 180, fastAxis: angs[i] / 2 }));
    }
    a.state.objects = objs;
    a.state.settings.rayModeDensity = 0.16;
    a.state.settings.polColor = true;
    a.syncGlobals();
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 0.92 }; a.render();`,

  // 正确亮度 + 偏振着色共存
  'QE_偏振着色_正确亮度': `
    var s1 = T.angleSource.create({ x: -330, y: -100, rot: 90, spread: 10, brightness: 1, polarization: 'p' });
    var s2 = T.angleSource.create({ x: -330, y: 100, rot: 90, spread: 10, brightness: 1, polarization: 's' });
    a.state.objects = [s1, s2];
    a.state.settings.rayModeDensity = 0.25;
    a.state.settings.polColor = true;
    a.state.settings.correctBrightness = true;
    a.state.settings.colorMode = 'reinhard';
    a.syncGlobals();
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 1.05 }; a.render();`,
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
