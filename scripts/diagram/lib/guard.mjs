// Lớp chặn mạng/tiến trình cho engine Archify (agent-graph-studio:SPR-01, TK3, FR7.2).
// Nạp bằng NODE_OPTIONS=--import=<file URL của tệp này> ở MỌI tiến trình node của engine.
// Biến môi trường đọc một lần lúc nạp:
//   AGS_VENDOR_ROOT       thư mục vendor; node con chỉ được chạy script nằm dưới đây (thiếu -> chặn mọi spawn)
//   AGS_GUARD_LOG         tệp nhật ký chung, mỗi lần chặn nối một dòng {"pid":..,"blocked":"<api>"}
//   AGS_GUARD_ALLOW_SPAWN exe trình duyệt duy nhất được spawn (chỉ png.mjs đặt)
//   AGS_WRITE_ROOT        thư mục duy nhất được ghi/xoá/đổi tên (thiếu -> chặn mọi ghi); ném AGS_BLOCKED:fs-write
// Vi phạm -> ném Error('AGS_BLOCKED:<api>').
import fs from 'node:fs';
import path from 'node:path';
import nodeModule from 'node:module';
import cp from 'node:child_process';
import net from 'node:net';
import tls from 'node:tls';
import http from 'node:http';
import https from 'node:https';
import http2 from 'node:http2';
import dgram from 'node:dgram';
import dns from 'node:dns';
import workerThreads from 'node:worker_threads';
import inspector from 'node:inspector';
import inspectorPromises from 'node:inspector/promises';
import { fileURLToPath } from 'node:url';
import v8 from 'node:v8';
import traceEvents from 'node:trace_events';
import crypto from 'node:crypto';

const FLAG = Symbol.for('agent-graph-studio.guard');
if (!globalThis[FLAG]) {
  globalThis[FLAG] = true;
  // Prototype của FileHandle thật (lấy trước khi vá): chỉ vật có đúng prototype này được coi là «không phải đường».
  const probe = await fs.promises.open(process.execPath, 'r');
  const fileHandleProto = Object.getPrototypeOf(probe);
  await probe.close();
  install(fileHandleProto);
}

function install(fileHandleProto) {
  // Giữ bản gốc của fs trước khi vá bất cứ thứ gì: log phải ghi được kể cả khi tiến trình bị kill ngay sau.
  const writeSync = fs.writeSync.bind(fs);
  const realpathNative = fs.realpathSync.native.bind(fs.realpathSync);

  const GUARD_OPTION = `--import=${import.meta.url}`;
  const ENV_VENDOR = process.env.AGS_VENDOR_ROOT;
  const ENV_LOG = process.env.AGS_GUARD_LOG;
  const ENV_ALLOW = process.env.AGS_GUARD_ALLOW_SPAWN;
  const ENV_WRITE = process.env.AGS_WRITE_ROOT;
  // fd nhật ký mở trước khi vá fs: engine không ghi đè/xoá được tệp log qua fs (đã bị chặn).
  let LOG_FD = null;
  if (ENV_LOG) { try { LOG_FD = fs.openSync(ENV_LOG, 'a'); } catch { LOG_FD = null; } }
  const IS_WIN = process.platform === 'win32';

  // Đường thực; trên Windows chuẩn hoá chữ hoa/thường (hệ tệp không phân biệt).
  function canon(p) {
    const real = realpathNative(p);
    return IS_WIN ? real.toLowerCase() : real;
  }
  function tryCanon(p) {
    try { return canon(p); } catch { return null; }
  }
  function isUnder(rootDir, p) {
    const rel = path.relative(rootDir, p);
    return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
  }
  const VENDOR_ROOT = ENV_VENDOR ? tryCanon(ENV_VENDOR) : null;
  const ALLOW_EXE = ENV_ALLOW && path.isAbsolute(ENV_ALLOW) ? tryCanon(ENV_ALLOW) : null;
  const EXEC_PATH = tryCanon(process.execPath);

  function blocked(api) {
    try {
      if (LOG_FD !== null) writeSync(LOG_FD, `${JSON.stringify({ pid: process.pid, blocked: api })}\n`);
    } catch { /* không ghi được log thì vẫn phải chặn */ }
    throw new Error(`AGS_BLOCKED:${api}`);
  }
  const deny = (api) => function agsBlocked() { return blocked(api); };

  // ---- spawn ----
  // Vendor gọi node không kèm cờ (bin/archify.mjs runNode, svg-export.mjs): chỉ chấp nhận dạng [script, ...].
  // Mọi đối số bắt đầu bằng '-' đứng trước script (cờ có/không giá trị, '--') đều bị chặn.
  function checkNodeArgs(api, args, cwd) {
    if (args.length === 0 || String(args[0]).startsWith('-') || !VENDOR_ROOT) blocked(api);
    const script = tryCanon(path.resolve(cwd || process.cwd(), String(args[0])));
    if (!script || !isUnder(VENDOR_ROOT, script)) blocked(api);
  }

  // Trả 'node' (con node trong vendor) hoặc 'browser'; còn lại ném.
  function checkSpawn(api, file, args, cwd, shell) {
    if (shell || typeof file !== 'string' || !path.isAbsolute(file)) blocked(api);
    const exe = tryCanon(file);
    if (!exe) blocked(api);
    if (ALLOW_EXE && exe === ALLOW_EXE) return 'browser';
    if (exe !== EXEC_PATH) blocked(api);
    checkNodeArgs(api, args || [], cwd);
    return 'node';
  }

  function setEnvKey(env, key, value) {
    for (const k of Object.keys(env)) if (k.toUpperCase() === key) delete env[k];
    if (value !== undefined) env[key] = value;
  }
  // Env cho node con: luôn mang lại guard dù bên gọi truyền env khác hay rỗng.
  function guardedEnv(base) {
    const env = { ...(base ?? process.env) };
    setEnvKey(env, 'NODE_OPTIONS', GUARD_OPTION);
    setEnvKey(env, 'AGS_VENDOR_ROOT', ENV_VENDOR);
    setEnvKey(env, 'AGS_GUARD_LOG', ENV_LOG);
    setEnvKey(env, 'AGS_GUARD_ALLOW_SPAWN', ENV_ALLOW);
    setEnvKey(env, 'AGS_WRITE_ROOT', ENV_WRITE);
    return env;
  }
  function guardedPairs(pairs) {
    if (!Array.isArray(pairs)) return pairs;
    const own = new Set(['NODE_OPTIONS', 'AGS_VENDOR_ROOT', 'AGS_GUARD_LOG', 'AGS_GUARD_ALLOW_SPAWN', 'AGS_WRITE_ROOT']);
    const kept = pairs.filter((p) => !own.has(String(p).split('=')[0].toUpperCase()));
    const add = guardedEnv({});
    for (const [k, v] of Object.entries(add)) kept.push(`${k}=${v}`);
    return kept;
  }

  // (file, [args], [options], ...rest) -> các phần
  function parseCall(a) {
    let i = 1;
    let args = [];
    if (Array.isArray(a[i])) args = a[i++];
    else if (a[i] === null) i++;
    let options = {};
    if (a[i] !== null && typeof a[i] === 'object') options = a[i++];
    return { file: a[0], args, options, rest: a.slice(i) };
  }

  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
    const orig = cp[name];
    cp[name] = function agsSpawn(...a) {
      const { file, args, options, rest } = parseCall(a);
      const kind = checkSpawn(name, file, args, options.cwd, options.shell);
      const opts = kind === 'node' ? { ...options, env: guardedEnv(options.env) } : options;
      return orig.call(this, file, args, opts, ...rest);
    };
  }
  const origFork = cp.fork;
  cp.fork = function agsFork(...a) {
    const { file: modulePath, args, options, rest } = parseCall(a);
    const execPath = options.execPath ?? process.execPath;
    checkSpawn('fork', execPath, [...(options.execArgv ?? []), String(modulePath), ...args], options.cwd, false);
    return origFork.call(this, modulePath, args, { ...options, env: guardedEnv(options.env) }, ...rest);
  };
  cp.exec = deny('exec');
  cp.execSync = deny('execSync');

  // Lưới đỡ: mọi đường async (kể cả `new ChildProcess().spawn`) đều qua đây.
  const origChildSpawn = cp.ChildProcess.prototype.spawn;
  cp.ChildProcess.prototype.spawn = function agsChildSpawn(options) {
    const kind = checkSpawn('ChildProcess.spawn', options.file, (options.args || []).slice(1), options.cwd, false);
    if (kind === 'node') options.envPairs = guardedPairs(options.envPairs);
    return origChildSpawn.call(this, options);
  };

  // ---- mạng ----
  net.connect = deny('net.connect');
  net.createConnection = deny('net.createConnection');
  net.Socket.prototype.connect = deny('net.Socket.connect');
  net.Server.prototype.listen = deny('net.Server.listen');
  tls.connect = deny('tls.connect');
  http2.connect = deny('http2.connect');
  dgram.createSocket = deny('dgram.createSocket');
  http.request = deny('http.request');
  http.get = deny('http.get');
  https.request = deny('https.request');
  https.get = deny('https.get');
  // `new http.ClientRequest` đi qua Agent.createConnection (đã chụp net.createConnection lúc nạp).
  http.Agent.prototype.createConnection = deny('http.Agent.createConnection');
  https.Agent.prototype.createConnection = deny('https.Agent.createConnection');

  const DNS_FN = /^(lookup|lookupService|reverse|resolve\w*)$/;
  function patchDns(target, label) {
    for (const key of Object.getOwnPropertyNames(target)) {
      if (!DNS_FN.test(key)) continue;
      const desc = Object.getOwnPropertyDescriptor(target, key);
      if (typeof desc.value === 'function') target[key] = deny(`${label}.${key}`);
    }
  }
  patchDns(dns, 'dns');
  patchDns(dns.promises, 'dns.promises');
  patchDns(dns.Resolver.prototype, 'dns.Resolver');
  patchDns(dns.promises.Resolver.prototype, 'dns.promises.Resolver');

  Object.defineProperty(globalThis, 'fetch', { value: deny('fetch'), writable: true, configurable: true, enumerable: false });
  class AgsBlockedWebSocket { constructor() { blocked('WebSocket'); } }
  Object.defineProperty(globalThis, 'WebSocket', { value: AgsBlockedWebSocket, writable: true, configurable: true, enumerable: false });

  // ---- thoát khỏi guard ngay trong tiến trình ----
  // Worker không nạp guard; inspector mở cổng loopback; process.binding/dlopen cho TCP/spawn thô; module.register cài hook mới.
  workerThreads.Worker = class AgsBlockedWorker { constructor() { blocked('worker_threads.Worker'); } };
  inspector.open = deny('inspector.open');
  inspectorPromises.open = deny('inspector.promises.open');
  process.binding = deny('process.binding');
  process._linkedBinding = deny('process._linkedBinding');
  process.dlopen = deny('process.dlopen');
  // API ghi tệp / đổi môi trường ngoài fs: chặn hẳn.
  v8.writeHeapSnapshot = deny('v8.writeHeapSnapshot');
  v8.setHeapSnapshotNearHeapLimit = deny('v8.setHeapSnapshotNearHeapLimit');
  process.report.writeReport = deny('process.report.writeReport');
  nodeModule.enableCompileCache = deny('module.enableCompileCache');
  traceEvents.createTracing = deny('trace_events.createTracing');
  process.chdir = deny('process.chdir');
  if (typeof crypto.setEngine === 'function') crypto.setEngine = deny('crypto.setEngine');
  // Cấu hình báo cáo lỗi của Node (thư mục, tên tệp, kích hoạt khi lỗi/tín hiệu): chỉ đọc, không đặt được.
  for (const key of ['directory', 'filename', 'signal', 'reportOnFatalError', 'reportOnSignal', 'reportOnUncaughtException']) {
    const desc = Object.getOwnPropertyDescriptor(process.report, key);
    if (desc && desc.set) Object.defineProperty(process.report, key, { ...desc, set: deny(`process.report.${key}=`) });
  }
  // UDP: lớp Socket dựng thẳng (không qua createSocket) chỉ mở cổng ở bind/send/connect.
  for (const m of ['bind', 'send', 'connect']) dgram.Socket.prototype[m] = deny(`dgram.Socket.${m}`);
  // Module dựng sẵn tự ghi tệp ngoài fs (sqlite tạo CSDL; wasi ghi qua preopens): chặn nạp bằng require, import và process.getBuiltinModule.
  const BANNED_BUILTINS = new Set(['sqlite', 'wasi']);
  const bareId = (id) => String(id).replace(/^node:/, '');
  if (typeof nodeModule.registerHooks === 'function') {
    nodeModule.registerHooks({
      resolve(specifier, context, nextResolve) {
        if (BANNED_BUILTINS.has(bareId(specifier))) blocked(`builtin:${bareId(specifier)}`);
        return nextResolve(specifier, context);
      },
    });
  }
  const origGetBuiltinModule = process.getBuiltinModule;
  process.getBuiltinModule = function agsGetBuiltinModule(id) {
    if (BANNED_BUILTINS.has(bareId(id))) blocked(`builtin:${bareId(id)}`);
    return origGetBuiltinModule.call(this, id);
  };
  nodeModule.register = deny('module.register');
  if (typeof nodeModule.registerHooks === 'function') nodeModule.registerHooks = deny('module.registerHooks');

  // ---- ghi tệp: chỉ dưới AGS_WRITE_ROOT ----
  const WRITE_ROOT = ENV_WRITE ? tryCanon(ENV_WRITE) : null;
  const WRITE_FLAGS = fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_TRUNC;
  function isWriteFlags(flags) {
    if (typeof flags === 'string') return /[wa+]/.test(flags);
    if (typeof flags === 'number') return (flags & WRITE_FLAGS) !== 0;
    return false;
  }
  // chuỗi đường | null (số fd hoặc FileHandle thật: không phải đường) | undefined (mọi thứ khác -> chặn, fail-closed).
  // Chỉ nhận URL thật (instanceof URL); vật giả có href/pathname bị chặn. Bên gọi thay đối số bằng chuỗi đã kiểm.
  function toPath(x) {
    if (typeof x === 'string') return x;
    if (Buffer.isBuffer(x)) return x.toString();
    if (Number.isInteger(x) && x >= 0) return null;
    if (x !== null && typeof x === 'object') {
      if (Object.getPrototypeOf(x) === fileHandleProto) return null;
      if (x instanceof URL) { try { return fileURLToPath(x); } catch { return undefined; } }
    }
    return undefined;
  }
  // Đường thực: phần tồn tại -> realpath; phần chưa có -> nối phần đuôi (không chấp nhận '..' trong phần đuôi).
  function resolveReal(raw, baseDir) {
    let cur = path.isAbsolute(raw) ? raw : `${baseDir || process.cwd()}${path.sep}${raw}`;
    const tail = [];
    for (;;) {
      const r = tryCanon(cur);
      if (r !== null) {
        const parts = tail.reverse().map((t) => (IS_WIN ? t.toLowerCase() : t));
        return parts.length ? path.join(r, ...parts) : r;
      }
      const parent = path.dirname(cur);
      const base = path.basename(cur);
      if (parent === cur || base === '..') return null;
      if (base !== '.' && base !== '') tail.push(base);
      cur = parent;
    }
  }
  function writableUnderRoot(p, baseDir) {
    const raw = toPath(p);
    if (raw === null) return true;
    if (raw === undefined || raw === '' || !WRITE_ROOT) return false;
    const real = resolveReal(raw, baseDir);
    return real !== null && (real === WRITE_ROOT || isUnder(WRITE_ROOT, real));
  }
  // extract(args) -> danh sách [chỉ số đối số là đường, 'linkdir'?]; 'linkdir' = tương đối so với thư mục chứa liên kết (symlink).
  const one = (i) => () => [[i]];
  const FS_WRITE = {
    writeFile: one(0), appendFile: one(0), mkdir: one(0), mkdtemp: one(0), mkdtempDisposable: one(0), rm: one(0), rmdir: one(0), unlink: one(0),
    truncate: one(0), utimes: one(0), lutimes: one(0), chmod: one(0), lchmod: one(0), chown: one(0), lchown: one(0),
    open: (a) => (isWriteFlags(typeof a[1] === 'function' ? 'r' : a[1] ?? 'r') ? [[0]] : []),
    createWriteStream: (a) => (a[1] && typeof a[1] === 'object' && a[1].fd !== undefined ? [] : [[0]]),
    rename: () => [[0], [1]],
    link: () => [[0], [1]],
    copyFile: one(1),
    cp: one(1),
    // đích symlink cũng phải nằm trong vùng, kẻo tạo liên kết treo rồi ghi xuyên ra ngoài
    symlink: () => [[1], [0, 'linkdir']],
  };
  function wrapWrite(target, name, extract) {
    const orig = target[name];
    if (typeof orig !== 'function') return;
    target[name] = function agsFsWrite(...a) {
      let linkDir;
      for (const [i, rel] of extract(a)) {
        const raw = toPath(a[i]);
        if (raw === null) continue;
        if (raw === undefined || raw === '' || !WRITE_ROOT) blocked('fs-write');
        if (!writableUnderRoot(raw, rel === 'linkdir' ? linkDir : undefined)) blocked('fs-write');
        if (i === 1 && extract === FS_WRITE.symlink) linkDir = path.dirname(path.resolve(raw));
        a[i] = raw; // dùng đúng chuỗi đã kiểm, không để vật có getter trả giá trị khác ở lần đọc sau
      }
      return orig.apply(this, a);
    };
  }
  for (const [name, extract] of Object.entries(FS_WRITE)) {
    wrapWrite(fs, name, extract);
    wrapWrite(fs, `${name}Sync`, extract);
    wrapWrite(fs.promises, name, extract);
  }

  // Để binding ESM có tên (`import { spawn } from 'node:child_process'`) nhận bản vá.
  nodeModule.syncBuiltinESMExports();
}
