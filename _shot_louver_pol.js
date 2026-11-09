/* 临时截图脚本：单层百叶（方位 45°）的偏振行为 + 检偏器能否选出 P/S */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = __dirname;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(DIR, '_shots');

// 公共搭台：P 光斜射向单层百叶，上方一片检偏器（axis=null 表示不装）
const setup = (az, axis, tag) => `
    var src = T.angleSource.create({ x: -420, y: 330, rot: 135, spread: 30, brightness: 1, wavelength: 532 });
    src.polarization = 'p'; src.polAngle = 0;
    var lv = T.louver1.create({ p1: { x: -520, y: 0 }, p2: { x: 520, y: 0 }, thickness: 3, spacing: 0.3, blade: 0, azimuth: ${az} });
    var objs = [src, lv];
    ${axis === null ? '' : `objs.push(T.polarizer.create({ p1: { x: -760, y: -230 }, p2: { x: 760, y: -230 }, axis: ${axis}, extinction: 1e-5 }));`}
    a.state.objects = objs;
    a.state.settings.rayModeDensity = 0.4;
    a.state.settings.polColor = true;
    a.state.settings.simulateColors = false;
    a.syncGlobals();
    a.setView('2d'); a.state.cam = { x: 0, y: 20, scale: 0.62 };
    a.select(src); a.render();`;

const cases = {
  'PA_方位0_无检偏': setup(0, null),
  'PB_方位0_检偏90': setup(0, 90),
  'PC_方位45_无检偏': setup(45, null),
  'PD_方位45_检偏0': setup(45, 0),
  'PE_方位45_检偏90': setup(45, 90),
  'PF_3D_方位45_弹到纵深': `
    var src = T.angleSource.create({ x: -420, y: 330, rot: 135, spread: 26, brightness: 1, wavelength: 532 });
    src.polarization = 'p'; src.polAngle = 0;
    var lv = T.louver1.create({ p1: { x: -420, y: 0 }, p2: { x: 420, y: 0 }, thickness: 3, spacing: 0.3, blade: 0, azimuth: 45 });
    a.state.objects = [src, lv];
    a.state.settings.rayModeDensity = 0.3;
    a.state.settings.polColor = true;
    a.state.settings.simulateColors = false;
    a.syncGlobals();
    a.setView('3d'); a.view3d.fit([src, lv]);
    a.view3d.cam.yaw = 0.62; a.view3d.cam.pitch = 0.28; a.view3d.cam.dist = 1500;
    a.select(lv); a.render();`,
};

const which = process.argv[2];
const html = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');
const list = which ? Object.keys(cases).filter(k => k.indexOf(which) === 0) : Object.keys(cases);

fs.mkdirSync(OUT, { recursive: true });
for (const name of list) {
  const inject = `
<script>
(function(){
  var a = window.__rayApp, T = window.Optics.TYPES;
  try { ${cases[name]}
  } catch (e) { document.title = 'ERR ' + e.message; console.error(e); }
})();
</script>
</body>`;
  const tmp = path.join(DIR, '_tmp_' + name + '.html');
  fs.writeFileSync(tmp, html.replace('</body>', inject), 'utf8');
  const png = path.join(OUT, name + '.png');
  execFileSync(EDGE, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    '--window-size=1400,820', '--virtual-time-budget=6000',
    '--screenshot=' + png.replace(/\//g, '\\'), 'file:///' + tmp.replace(/\\/g, '/'),
  ], { stdio: 'ignore' });
  fs.unlinkSync(tmp);
  console.log('shot', name);
}
