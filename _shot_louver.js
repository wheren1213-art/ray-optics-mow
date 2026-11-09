/* 临时截图脚本：正交百叶板（2D 透光锥 / 3D 双层 / 属性面板） */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = __dirname;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(DIR, '_shots');

// 现在的模型是「微通道光波导」：光反射若干次后从背面出去、方向取镜像。
// 默认 3 / 0.3 → 0 次反射窗 ±5.7°；越大角度撞得越多、越暗。
const IMG = `
  var lv = T.louver.create({ p1: { x: 0, y: -150 }, p2: { x: 0, y: 150 } });
  var s = T.pointSource.create({ x: -200, y: 0, spread: 360, brightness: 1 });
  a.state.objects = [lv, s];
  a.state.settings.rayModeDensity = 0.25;
`;

const cases = {
  'AA_百叶_板后成实像': `${IMG}
    a.state.settings.mode = 'rays';
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 0.95 }; a.render();`,
  'AB_百叶_2D选中': `${IMG}
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 0.95 };
    a.select(lv); a.render();`,
  'AC_百叶_3D': `${IMG}
    a.state.settings.mode = 'rays';
    a.setView('3d'); a.view3d.fit(a.state.objects);
    a.view3d.cam.yaw = -0.50; a.view3d.cam.pitch = 0.28; a.view3d.cam.dist = 620;
    a.render();`,
  'AD_百叶_3D特写': `
    var lv = T.louver.create({ p1: { x: 0, y: -120 }, p2: { x: 0, y: 120 } });
    a.state.objects = [lv];
    a.setView('3d'); a.view3d.fit([lv]);
    a.view3d.cam.yaw = -0.35; a.view3d.cam.pitch = 0.52; a.view3d.cam.dist = 470;
    a.render();`,
  // 成像模式：引擎自己认出板后那个实像点（虚线框标的黄点）
  'AE_百叶_成像模式实像点': `${IMG}
    a.state.settings.mode = 'images'; a.state.settings.imageModeDensity = 1;
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 0.95 }; a.render();`,
  // 三条不同角度的单光线：3° 直穿、20° / 60° 出射变镜像（方向被翻到另一侧）
  'AF_百叶_出射方向变镜像': `
    var lv = T.louver.create({ p1: { x: 0, y: -150 }, p2: { x: 0, y: 150 } });
    function rayAt(aDeg, y0) {
      var a = aDeg * Math.PI / 180;
      var sx = -170, sy = y0 - 170 * Math.tan(a);
      return T.singleRay.create({ p1: { x: sx, y: sy },
        p2: { x: sx + Math.cos(a) * 10, y: sy + Math.sin(a) * 10 }, brightness: 1 });
    }
    a.state.objects = [lv, rayAt(0, -120), rayAt(5, -40), rayAt(15, 40), rayAt(30, 120)];
    a.state.settings.rayModeDensity = 0.25;
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 0.95 }; a.render();`,
  'AG_百叶_2D默认参数特写': `
    var lv = T.louver.create({ p1: { x: 0, y: -70 }, p2: { x: 0, y: 70 } });
    a.state.objects = [lv];
    a.setView('2d'); a.state.cam = { x: 0, y: 0, scale: 3.4 }; a.render();`,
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
  console.log('shot', name, fs.existsSync(png) ? 'ok' : 'missing');
}
