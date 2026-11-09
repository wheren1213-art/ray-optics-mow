// 对 使用说明.html 分段截图：隐藏侧栏/顶栏，用 transform 把目标章节顶到视口
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = __dirname;
const SRC = path.join(DIR, '使用说明.html');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const shots = [
  ['elements', 'elements'],
  ['glass', 'glass'],
  ['polar', 'polar'],
  ['polcolor', 'polcolor'],
  ['d2d3d', 'd2d3d'],
  ['faq', 'faq'],
];

const raw = fs.readFileSync(SRC, 'utf8');
for (const [anchor, name] of shots) {
  const inject = `
<style>#topbar{display:none!important}nav{display:none!important}#wrap{display:block!important}
main{max-width:1020px;margin:0 auto;padding-top:0!important}</style>
<script>
window.addEventListener('load', function(){
  var el = document.getElementById('${anchor}');
  if (el) {
    var y = el.getBoundingClientRect().top + window.scrollY - 24;
    document.querySelector('main').style.transform = 'translateY(' + (-y) + 'px)';
  }
  document.body.style.overflow = 'hidden';
});
</script>
</body>`;
  const tmp = path.join(DIR, '_tmp_manual_' + name + '.html');
  fs.writeFileSync(tmp, raw.replace('</body>', inject), 'utf8');
  const out = path.join(DIR, '_shots', 'man_' + name + '.png');
  execFileSync(EDGE, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    '--window-size=1440,1000', '--virtual-time-budget=4500',
    '--screenshot=' + out.replace(/\//g, '\\'),
    'file:///' + tmp.replace(/\\/g, '/'),
  ], { stdio: 'ignore' });
  console.log(name, fs.statSync(out).size);
  fs.unlinkSync(tmp);
}
