/* 默认参数下 45° / 0° 的 2D 成像对照（看点源在板后的像） */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = __dirname;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(DIR, '_shots');
const src = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');

const cases = {
  BG_默认参数_az45_点源: `
    var lv = T.louver.create({ p1: { x: 0, y: -60 }, p2: { x: 0, y: 60 }, azimuth: 45 });
    var s = T.pointSource.create({ x: -160, y: 0, spread: 360, brightness: 1 });
    a.state.objects = [lv, s];
    a.state.settings.rayModeDensity = 0.35;
    a.setView('2d'); a.state.cam = { x: 40, y: 0, scale: 1.9 }; a.render();`,
  BH_默认参数_az0_点源: `
    var lv = T.louver.create({ p1: { x: 0, y: -60 }, p2: { x: 0, y: 60 }, azimuth: 0 });
    var s = T.pointSource.create({ x: -160, y: 0, spread: 360, brightness: 1 });
    a.state.objects = [lv, s];
    a.state.settings.rayModeDensity = 0.35;
    a.setView('2d'); a.state.cam = { x: 40, y: 0, scale: 1.9 }; a.render();`,
};

const which = process.argv[2];
const list = which ? Object.keys(cases).filter((k) => k.indexOf(which) === 0) : Object.keys(cases);
for (const name of list) {
  const inject = `
<script>
window.addEventListener('load', function () {
  var a = window.__rayApp, T = window.Optics.TYPES;
  try { ${cases[name]} } catch (e) { document.title = 'ERR ' + e.message; console.error(e); }
});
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
  console.log('shot', name, fs.existsSync(png) ? fs.statSync(png).size : 'missing');
}
