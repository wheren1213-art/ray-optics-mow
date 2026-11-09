// 检测使用说明.html 在不同窗口宽度下是否横向溢出
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = __dirname;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const raw = fs.readFileSync(path.join(DIR, '使用说明.html'), 'utf8');

const probe = [
  '<script>window.addEventListener("load",function(){setTimeout(function(){',
  'document.title="SW:"+document.documentElement.scrollWidth+"|CW:"+document.documentElement.clientWidth+"|H:"+document.body.scrollHeight;',
  '},300);});<\/script></body>',
].join('');

const tmp = path.join(DIR, '_tm_ovf.html');
fs.writeFileSync(tmp, raw.replace('</body>', probe), 'utf8');

for (const w of [1600, 1440, 1280, 1100]) {
  const out = execFileSync(EDGE, [
    '--headless=new', '--disable-gpu', '--no-sandbox',
    '--window-size=' + w + ',900', '--virtual-time-budget=3000',
    '--dump-dom', 'file:///' + tmp.replace(/\\/g, '/'),
  ], { encoding: 'utf8', maxBuffer: 1e8 });
  const m = out.match(/<title>([^<]*)<\/title>/);
  console.log(w, m ? m[1] : 'NO TITLE');
}
fs.unlinkSync(tmp);
