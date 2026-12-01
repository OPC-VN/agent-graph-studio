'use strict';
// Tìm trình duyệt và chạy png.mjs dưới guard (agent-graph-studio:SPR-01, TK6, FR4.2, FR4.3).
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const engine = require('./run-engine.cjs'); // gọi qua engine.runEngine để test thay được

const PNG_SCRIPT = path.join(__dirname, 'png.mjs');
const VISUAL_CHECK = path.join(__dirname, '..', '..', '..', 'vendor', 'archify', 'archify', 'bin', 'visual-check.mjs');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PNG_TIMEOUT_MS = 120000;

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// findBrowser(env = process.env) -> Promise<string|null>
// Thứ tự: AGS_BROWSER (đặt mà sai đường -> null, không lùi sang trình duyệt khác) -> Edge -> Chrome -> findChrome() của Archify
// (hàm ESM nên kết quả là Promise). Chỉ kiểm tệp tồn tại, không chạy gì.
async function findBrowser(env = process.env) {
  if (env.AGS_BROWSER) return path.isAbsolute(env.AGS_BROWSER) && isFile(env.AGS_BROWSER) ? env.AGS_BROWSER : null;
  if (process.platform === 'win32') {
    for (const candidate of [EDGE, CHROME]) if (isFile(candidate)) return candidate;
  }
  const { findChrome } = await import(pathToFileURL(VISUAL_CHECK).href);
  const found = findChrome({ env });
  return found && isFile(found) ? found : null;
}

// Diệt cả cây tiến trình theo pid; pid đã chết thì không làm gì.
function killTree(pid) {
  try { process.kill(pid, 0); } catch { return; }
  if (process.platform === 'win32') {
    const root = process.env.SystemRoot || 'C:\\Windows';
    spawnSync(path.join(root, 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* đã chết */ } }
  }
}

// Một lượt png.mjs qua runEngine (guard bật, allowSpawn = exe): mở `html` (bấm nút, dò __pwned) rồi chụp `svg` ra `png`.
// Trả { code, blocked, stderr, report }; report = dòng JSON kết quả của stdout (hoặc null).
async function runPng({ exe, html, svg, png, theme, scale, cwd }) {
  const r = await engine.runEngine([html, png, theme, String(scale), svg], {
    cwd, allowSpawn: exe, enginePath: PNG_SCRIPT, timeoutMs: PNG_TIMEOUT_MS,
  });
  let report = null;
  const pids = [];
  for (const line of String(r.stdout || '').split('\n')) {
    try {
      const j = JSON.parse(line);
      if (j && j.ok !== undefined) report = j;
      if (j && Number.isInteger(j.browser_pid)) pids.push(j.browser_pid);
    } catch { /* dòng khác */ }
  }
  // png.mjs có thể thoát (kể cả vì close() ném) khi trình duyệt còn sống: diệt cây theo pid đã báo, không để mồ côi giữ khoá thư mục.
  for (const pid of pids) killTree(pid);
  return { code: r.code, blocked: r.blocked || 0, stderr: r.stderr, report };
}

module.exports = { findBrowser, runPng };
