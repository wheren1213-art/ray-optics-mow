/* 每个后台线程只保留一个场景，逐眼位返回统计量，不传输图像。 */
'use strict';
if (!self.EyeScan) importScripts('optics.js?v=channels2', 'eye.js?v=channels1', 'scan.js?v=621');
let plan, begin;
self.onmessage = function ({ data }) {
  try {
    if (data.scene) {
      const { scene, anchor, opt } = data;
      scene.objects = scene.objects.map(o => Object.assign(self.Optics.TYPES[o.type].create(o), o));
      plan = self.EyeScan.plan(scene, anchor, opt);
      begin = self.EyeScan.evaluator(scene, plan);
      self.postMessage({ ready: true });
      return;
    }
    const i = data.i, job = begin(plan.positions[i]);
    job.step();
    const cell = job.result;
    self.postMessage({ i, cell }, [cell.energy.buffer, cell.tile.buffer, cell.gates.buffer, cell.hits.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message || String(error) });
  }
};
