/* 临时截图脚本：单层百叶（两个角度的可视差别 / 3D 倾斜叶片） */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = __dirname;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(DIR, '_shots');

// 单层：blade=倾角（2D 可见），azimuth=方位（只影响 3D）
const mk = (o) => `
  var lv = T.louver1.create(Object.assign({ p1: { x: 0, y: -150 }, p2: { x: 0, y: 150 } }, ${JSON.stringify(o)}));
  var s = T.pointSource.create({ x: -200, y: 0, spread: 360, brightness: 1 });
  a.state.objects = [lv, s];
  a.state.settings.rayModeDensity = 0.25;
`;

const cases = {
  // 2D：倾角 0 时就是正交百叶的单层（垂直板面的梳齿）
  'BA_单层_2D_倾角0': `${mk({ blade: 0 })}
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 0.95 }; a.render();`,
  'BB_单层_2D_倾角25': `${mk({ blade: 25 })}
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 0.95 }; a.render();`,
  'BC_单层_2D_倾角-25': `${mk({ blade: -25 })}
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 0.95 }; a.render();`,
  // 2D 特写：看叶片本身的倾斜
  'BD_单层_2D特写_倾角30': `
    var lv = T.louver1.create({ p1: { x: 0, y: -70 }, p2: { x: 0, y: 70 }, blade: 30 });
    a.state.objects = [lv];
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 3.2 }; a.select(lv); a.render();`,
  // 3D：方位角把叶片从"沿板长"倒向"沿纵深"
  'BE_单层_3D_倾角0方位0': `
    var lv = T.louver1.create({ p1: { x: 0, y: -120 }, p2: { x: 0, y: 120 }, blade: 0, azimuth: 0 });
    a.state.objects = [lv];
    a.setView('3d'); a.view3d.fit([lv]);
    a.view3d.cam.yaw = -0.40; a.view3d.cam.pitch = 0.45; a.view3d.cam.dist = 500;
    a.render();`,
  'BF_单层_3D_倾角30方位0': `
    var lv = T.louver1.create({ p1: { x: 0, y: -120 }, p2: { x: 0, y: 120 }, blade: 30, azimuth: 0 });
    a.state.objects = [lv];
    a.setView('3d'); a.view3d.fit([lv]);
    a.view3d.cam.yaw = -0.40; a.view3d.cam.pitch = 0.45; a.view3d.cam.dist = 500;
    a.render();`,
  'BG_单层_3D_倾角0方位45': `
    var lv = T.louver1.create({ p1: { x: 0, y: -120 }, p2: { x: 0, y: 120 }, blade: 0, azimuth: 45 });
    a.state.objects = [lv];
    a.setView('3d'); a.view3d.fit([lv]);
    a.view3d.cam.yaw = -0.40; a.view3d.cam.pitch = 0.45; a.view3d.cam.dist = 500;
    a.render();`,
  'BH_单层_3D_倾角0方位90': `
    var lv = T.louver1.create({ p1: { x: 0, y: -120 }, p2: { x: 0, y: 120 }, blade: 0, azimuth: 90 });
    a.state.objects = [lv];
    a.setView('3d'); a.view3d.fit([lv]);
    a.view3d.cam.yaw = -0.40; a.view3d.cam.pitch = 0.45; a.view3d.cam.dist = 500;
    a.render();`,
  // 2D 选中：姿态标注 + 两侧对比（倾角把透光窗推到一侧）
  'BI_单层_2D_选中标注': `
    var lv = T.louver1.create({ p1: { x: 0, y: -140 }, p2: { x: 0, y: 140 }, blade: 20, azimuth: 30 });
    var s = T.pointSource.create({ x: -200, y: 0, spread: 360, brightness: 1 });
    a.state.objects = [lv, s];
    a.state.settings.rayModeDensity = 0.25;
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 1.4 }; a.select(lv); a.render();`,
};

const which = process.argv[2];
const src = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');
const list = which ? Object.keys(cases).filter(k => k.indexOf(which) === 0) : Object.keys(cases);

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
