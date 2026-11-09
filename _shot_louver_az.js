/* 临时截图脚本：正交百叶的「百叶方位角」（默认 45°）
   看三件事：2D 里两族梳齿的投影间距随方位角变、0° 时一族退化成中线、
   3D 里两族条真的绕板面法线转过 45°。 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = __dirname;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(DIR, '_shots');

const mk = (az, half) => `
  var lv = T.louver.create({ p1: { x: 0, y: -${half} }, p2: { x: 0, y: ${half} }, thickness: 12, spacing: 8${az == null ? '' : ', azimuth: ' + az} });
  a.state.objects = [lv];`;

const cases = {
  'BA_正交百叶_方位45_2D特写': `${mk(null, 70)}
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 3.4 };
    a.select(lv); a.render();`,
  'BB_正交百叶_方位0_2D特写': `${mk(0, 70)}
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 3.4 };
    a.select(lv); a.render();`,
  'BC_正交百叶_方位30_2D特写': `${mk(30, 70)}
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 3.4 };
    a.select(lv); a.render();`,
  'BD_正交百叶_方位45_3D特写': `${mk(null, 120)}
    a.setView('3d'); a.view3d.fit([a.state.objects[0]]);
    a.view3d.cam.yaw = Math.PI / 2; a.view3d.cam.pitch = 0.10; a.view3d.cam.dist = 560;
    a.render();`,
  'BE_正交百叶_方位0_3D特写': `${mk(0, 120)}
    a.setView('3d'); a.view3d.fit([a.state.objects[0]]);
    a.view3d.cam.yaw = Math.PI / 2; a.view3d.cam.pitch = 0.10; a.view3d.cam.dist = 560;
    a.render();`,
  'BF_正交百叶_方位45_板后实像': `${mk(null, 150)}
    var s = T.pointSource.create({ x: -200, y: 0, spread: 360, brightness: 1 });
    a.state.objects.push(s);
    a.state.settings.mode = 'rays'; a.state.settings.rayModeDensity = 0.25;
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 0.95 }; a.render();`,
};

const which = process.argv[2];
const src = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');
const list = which ? Object.keys(cases).filter((k) => k.indexOf(which) === 0) : Object.keys(cases);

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
  console.log('shot', name, fs.existsSync(png) ? 'ok' : 'missing');
}
