'use strict';
// Tìm trình duyệt và chạy png.mjs dưới guard (agent-graph-studio:SPR-01, TK6, FR4.2, FR4.3).
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const engine = require('./run-engine.cjs'); // gọi qua engine.runEngine để test thay được

const PNG_SCRIPT = path.join(__dirname, 'png.mjs');
const PNG_TIMEOUT_MS = 120000;

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

// Đường cài cố định của Edge/Chrome. Không đọc PATH và không nạp mã vendor (mã đó chạy ngoài guard).
function fixedCandidates(env) {
  if (process.platform === 'win32') {
    const dirs = [env.ProgramFiles || 'C:\\Program Files', env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'];
    const out = [];
    for (const d of dirs) out.push(path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    for (const d of dirs) out.push(path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    if (env.LOCALAPPDATA) out.push(path.join(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    return out;
  }
  if (process.platform === 'darwin') {
    return ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  }
  return ['/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
}

// findBrowser(env = process.env) -> Promise<string|null>
// Thứ tự: AGS_BROWSER (đặt mà sai đường -> null, không lùi sang trình duyệt khác) -> Edge -> Chrome ở đường cố định.
// Chỉ kiểm tệp tồn tại, không chạy gì. Vẫn trả Promise để bên gọi không đổi.
async function findBrowser(env = process.env) {
  if (env.AGS_BROWSER) return path.isAbsolute(env.AGS_BROWSER) && isFile(env.AGS_BROWSER) ? env.AGS_BROWSER : null;
  for (const candidate of fixedCandidates(env)) if (isFile(candidate)) return candidate;
  return null;
}

// Diệt cả cây tiến trình theo pid; pid đã chết thì không làm gì. Windows: chỉ diệt khi pid còn là đúng exe trình duyệt
// (/FI IMAGENAME) để pid bị tái dùng không làm chết tiến trình lạ.
function killTree(pid, exe) {
  try { process.kill(pid, 0); } catch { return; }
  if (process.platform === 'win32') {
    const root = process.env.SystemRoot || 'C:\\Windows';
    const args = ['/PID', String(pid), '/T', '/F', '/FI', `IMAGENAME eq ${path.basename(exe)}`];
    spawnSync(path.join(root, 'System32', 'taskkill.exe'), args, { stdio: 'ignore', windowsHide: true });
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
  // Trình duyệt tự thoát khi close() chạy xong. Chỉ pid còn sống sau lượt (killTree kiểm sống; lượt lỗi hay quá hạn là ca chính)
  // mới bị diệt cây, để không còn mồ côi giữ khoá thư mục.
  for (const pid of pids) killTree(pid, exe);
  return { code: r.code, blocked: r.blocked || 0, stderr: r.stderr, report };
}

module.exports = { findBrowser, runPng };
