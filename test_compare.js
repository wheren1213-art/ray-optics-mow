/* node test_compare.js。每个眼位都与原生扫描判定逐项核对，另抽取边界和中心重新积分。 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {inflateSync} = require('node:zlib');
const P = require('./compare/presets.js');
const A = require('./scan.js');
const {READINGS_621: records} = require('./compare/readings.js');

const expected = {
  polar: [[385,170,85],[385,170,85],[385,170,85]],
  film:  [[393,190,85],[374,190,85],[0,0,0]],
};
for (const kind of P.ids) {
  const p=P.plan(kind), record=records[kind], s=P.scene(kind);
  assert.equal(p.positions.length,621);
  assert.equal(p.n,576);
  assert.equal(p.current,kind==='polar'?2:3);
  assert.equal(!!p.opt.bare,kind==='polar');
  assert.equal(p.opt.pattern,'white');
  assert.equal(s.objects[3].offsetU,57.5);
  assert.deepEqual(p.positions.map(a=>[a.dx,a.dy]),P.plan('film').positions.map(a=>[a.dx,a.dy]));
  assert.equal(p.positions[P.center].dx,0);
  assert.equal(p.positions[P.center].dy,0);
  assert.notEqual(s.objects[0],P.scene(kind).objects[0]);

  const bin=fs.readFileSync(path.join(__dirname,'compare',kind+'.bin'));
  assert.equal(createHash('sha256').update(bin).digest('hex'),record.sha256);
  const b=inflateSync(bin);
  assert.throws(()=>P.unpack(kind,new ArrayBuffer(32)),/长度/);
  p.cells=P.unpack(kind,b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));
  for (const [j,minMain] of [0,40,60].entries()) {
    const overview=P.overview(kind,record,minMain);
    const actual=A.summary(p,p.current,{...p.opt,minMain},true);
    for (const k of ['count','complete','inside','rect','edges','mask','uncertain']) assert.deepEqual(overview[k],actual[k]);
    assert.deepEqual([overview.count,overview.rect?.w??0,overview.rect?.h??0],expected[kind][j]);
    for (const [i,v] of actual.values.entries()) {
      const {straight,map,...metrics}=v;
      assert.deepEqual(overview.values[i],metrics,kind+' point '+i+' at '+minMain);
    }
  }
  const begin=A.evaluator(s,p);
  for (const i of [0,P.center,P.center+9,P.size-1]) {
    const job=begin(p.positions[i]);
    assert.equal(job.step(),true);
    assert.deepEqual(job.result,p.cells[i],kind+' full precision point '+i);
  }
  console.log(kind,'all 621 points match at 3 thresholds and 4 full-precision probes');
}
console.log('PASS 1242 eyes, 3726 decisions, 8 complete integrations');
