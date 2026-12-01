// Lớp chặn mạng/tiến trình cho engine Archify (agent-graph-studio:SPR-01, TK3, FR7.2).
// Nạp bằng NODE_OPTIONS=--import=<file URL của tệp này> ở MỌI tiến trình node của engine.
// Biến môi trường đọc một lần lúc nạp:
//   AGS_VENDOR_ROOT       thư mục vendor; node con chỉ được chạy script nằm dưới đây (thiếu -> chặn mọi spawn)
//   AGS_GUARD_LOG         tệp nhật ký chung, mỗi lần chặn nối một dòng {"pid":..,"blocked":"<api>"}
//   AGS_GUARD_ALLOW_SPAWN exe trình duyệt duy nhất được spawn (chỉ png.mjs đặt)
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

const FLAG = Symbol.for('agent-graph-studio.guard');
if (!globalThis[FLAG]) {
  globalThis[FLAG] = true;
  install();
}

function install() {
  // Giữ bản gốc của fs trước khi vá bất cứ thứ gì: log phải ghi được kể cả khi tiến trình bị kill ngay sau.
  const appendFileSync = fs.appendFileSync.bind(fs);
  const realpathNative = fs.realpathSync.native.bind(fs.realpathSync);

  const GUARD_OPTION = `--import=${import.meta.url}`;
  const ENV_VENDOR = process.env.AGS_VENDOR_ROOT;
  const ENV_LOG = process.env.AGS_GUARD_LOG;
  const ENV_ALLOW = process.env.AGS_GUARD_ALLOW_SPAWN;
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
      if (ENV_LOG) appendFileSync(ENV_LOG, `${JSON.stringify({ pid: process.pid, blocked: api })}\n`);
    } catch { /* không ghi được log thì vẫn phải chặn */ }
    throw new Error(`AGS_BLOCKED:${api}`);
  }
  const deny = (api) => function agsBlocked() { return blocked(api); };

  // ---- spawn ----
  // Cờ node có thể chạy mã ngoài script (eval, preload, loader...) -> chặn thẳng.
  const DANGEROUS_FLAG = /^(-e|-p|-pe|-r|-i|-c|--eval|--print|--require|--import|--loader|--experimental-loader|--input-type|--interactive|--check|--run|--test|--watch|--inspect|--inspect-brk|--env-file)(=|$)/;

  function checkNodeArgs(api, args, cwd) {
    let i = 0;
    for (; i < args.length; i++) {
      const a = String(args[i]);
      if (a === '--') { i++; break; }
      if (!a.startsWith('-')) break;
      if (DANGEROUS_FLAG.test(a)) blocked(api);
    }
    if (args[i] === undefined || !VENDOR_ROOT) blocked(api);
    const script = tryCanon(path.resolve(cwd || process.cwd(), String(args[i])));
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
    return env;
  }
  function guardedPairs(pairs) {
    if (!Array.isArray(pairs)) return pairs;
    const own = new Set(['NODE_OPTIONS', 'AGS_VENDOR_ROOT', 'AGS_GUARD_LOG', 'AGS_GUARD_ALLOW_SPAWN']);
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

  // Để binding ESM có tên (`import { spawn } from 'node:child_process'`) nhận bản vá.
  nodeModule.syncBuiltinESMExports();
}
