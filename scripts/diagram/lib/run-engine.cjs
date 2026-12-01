'use strict';
// Bộ gọi engine Archify dưới lớp chặn guard.mjs (agent-graph-studio:SPR-01, TK3, FR7.2).
// Mọi lần chạy engine của lớp bọc đi qua runEngine; lớp bọc này KHÔNG nạp guard (nó cần taskkill/spawn).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const GUARD_PATH = path.join(__dirname, 'guard.mjs');
const DEFAULT_VENDOR_ROOT = path.join(REPO_ROOT, 'vendor');
const DEFAULT_ENGINE = path.join(DEFAULT_VENDOR_ROOT, 'archify', 'archify', 'bin', 'archify.mjs');

// Env truyền cho engine: đúng danh sách của PLAN (không PATH, không ARCHIFY_REPO_ROOT, không biến nào khác).
// TEMP/TMP = <writeRoot>/tmp: thư mục tạm của engine nằm trong vùng ghi duy nhất (AGS_WRITE_ROOT).
function buildEngineEnv({ vendorRoot, logPath, allowSpawn, writeRoot }) {
  const tmp = path.join(writeRoot, 'tmp');
  const env = {
    ARCHIFY_UPDATE_CHECK_DISABLED: '1',
    TEMP: tmp,
    TMP: tmp,
    NODE_OPTIONS: `--import=${pathToFileURL(GUARD_PATH).href}`,
    AGS_VENDOR_ROOT: vendorRoot,
    AGS_GUARD_LOG: logPath,
    AGS_WRITE_ROOT: writeRoot,
  };
  if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
  if (allowSpawn) env.AGS_GUARD_ALLOW_SPAWN = allowSpawn;
  return env;
}

// Diệt cả cây tiến trình (Windows: taskkill /T /F từ tiến trình lớp bọc).
function killTree(pid, child) {
  if (process.platform === 'win32') {
    const root = process.env.SystemRoot || 'C:\\Windows';
    spawnSync(path.join(root, 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    try { process.kill(-pid, 'SIGKILL'); } catch { /* ignore */ }
  }
  try { child.kill('SIGKILL'); } catch { /* đã chết */ }
}

// runEngine(args, { timeoutMs, allowSpawn, cwd, enginePath, vendorRoot })
// cwd (tuỳ chọn, phải có sẵn) = cwd của engine VÀ vùng ghi duy nhất; engine chỉ ghi được dưới đó.
// enginePath: mặc định engine Archify; png.mjs (TK6) truyền đường của nó. vendorRoot chỉ là đường thử cho test.
// -> { code: number | 'TIMEOUT' | 'SPAWN_ERROR' | 'SIGNAL:<tên>', stdout, stderr, blocked }
async function runEngine(args, opts = {}) {
  const {
    timeoutMs = 120000,
    allowSpawn = null,
    cwd = null,
    enginePath = DEFAULT_ENGINE,
    vendorRoot = DEFAULT_VENDOR_ROOT,
  } = opts;
  // P (do runEngine tạo, xoá ở finally) chứa: log guard (ngoài vùng ghi của engine) và, nếu bên gọi
  // không đưa cwd, thư mục lượt chạy R = P/run (cwd của engine + vùng ghi duy nhất AGS_WRITE_ROOT).
  const holder = fs.mkdtempSync(path.join(os.tmpdir(), 'diagram-design-'));
  const logPath = path.join(holder, 'guard.log');
  let writeRoot;
  if (cwd) {
    writeRoot = fs.realpathSync(cwd);
  } else {
    writeRoot = path.join(holder, 'run');
    fs.mkdirSync(writeRoot);
  }
  const engineTmp = path.join(writeRoot, 'tmp');
  const createdTmp = !fs.existsSync(engineTmp);
  fs.mkdirSync(engineTmp, { recursive: true });
  try {
    const result = await new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let settled = false;
      const finish = (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      };
      const child = spawn(process.execPath, [enginePath, ...args], {
        cwd: writeRoot,
        env: buildEngineEnv({ vendorRoot, logPath, allowSpawn, writeRoot }),
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
      });
      child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
      child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
      child.on('error', (e) => { stderr += `${e.message}\n`; finish('SPAWN_ERROR'); });
      child.on('close', (code, signal) => {
        if (timedOut) finish('TIMEOUT');
        else finish(code !== null ? code : `SIGNAL:${signal}`);
      });
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child.pid, child);
      }, timeoutMs);
    });
    let logged = 0;
    try {
      logged = fs.readFileSync(logPath, 'utf8').split('\n').filter((l) => l.trim()).length;
    } catch { /* không có log = không chặn lần nào */ }
    // Đếm thêm chuỗi AGS_BLOCKED trong stderr; lấy số lớn hơn (một lần chặn có thể hiện ở cả hai nơi).
    const inStderr = (result.stderr.match(/AGS_BLOCKED/g) || []).length;
    return { ...result, blocked: Math.max(logged, inStderr) };
  } finally {
    if (cwd && createdTmp) fs.rmSync(engineTmp, { recursive: true, force: true });
    fs.rmSync(holder, { recursive: true, force: true });
  }
}

module.exports = { runEngine, buildEngineEnv };
