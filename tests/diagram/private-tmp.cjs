'use strict';
// Thư mục tạm riêng cho MỘT tệp test (agent-graph-studio:SPR-01, TK5, phán quyết RF3 của TK4).
// Đặt TEMP/TMP/TMPDIR trước mọi lời gọi os.tmpdir(), nên các tệp test chạy song song không thấy thư mục tạm của nhau.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function usePrivateTmp(tag) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ags-test-${tag}-`));
  process.env.TEMP = dir;
  process.env.TMP = dir;
  process.env.TMPDIR = dir;
  return {
    dir,
    cleanup() { fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

module.exports = { usePrivateTmp };
