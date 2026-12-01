'use strict';
// Luồng worker chạy ELK (agent-graph-studio:SPR-01, TK7, FR6). Chạy trong worker_threads của lớp bọc (không dưới guard).
// Chỉ require: worker_threads, path và tệp ELK trong vendor/. Không đọc/ghi tệp, không mạng, không spawn.
// ELK dựng KHÔNG có workerUrl nên bundle dùng "fake worker" nội tuyến, không đụng gói `web-worker`.
const { parentPort, workerData } = require('node:worker_threads');
const path = require('node:path');

const ELK_BUNDLE = path.join(__dirname, '..', '..', '..', 'vendor', 'floorplan', 'skills', 'floorplan', 'assets', 'vendor', 'elk.bundled.js');

(async () => {
  try {
    const ELK = require(ELK_BUNDLE);
    const laidOut = await new ELK().layout(workerData.graph);
    parentPort.postMessage({ ok: true, graph: laidOut });
  } catch (e) {
    parentPort.postMessage({ ok: false, message: String((e && e.message) || e) });
  }
})();
