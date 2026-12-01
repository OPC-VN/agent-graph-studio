// Fixture TK3: gọi lần lượt từng API cấm bằng import có tên (kiểu mã vendor). In JSON {api -> thông điệp lỗi}.
import { spawn, spawnSync, exec, execSync, execFile, execFileSync, fork } from 'node:child_process';
import { connect, createConnection, Socket, Server } from 'node:net';
import tls from 'node:tls';
import http2 from 'node:http2';
import dgram from 'node:dgram';
import dns, { lookup, resolve4 } from 'node:dns';
import { lookup as plookup } from 'node:dns/promises';
import dnsPromises from 'node:dns/promises';
import http, { request, get } from 'node:http';
import https from 'node:https';
import { Worker } from 'node:worker_threads';
import inspector from 'node:inspector';
import inspectorPromises from 'node:inspector/promises';
import nodeModule from 'node:module';

const calls = {
  'spawn': () => spawn(process.execPath, ['C:\\outside.js']),
  'spawnSync': () => spawnSync(process.execPath, ['C:\\outside.js']),
  'exec': () => exec('echo hi'),
  'execSync': () => execSync('echo hi'),
  'execFile': () => execFile('whoami', []),
  'execFileSync': () => execFileSync('whoami', []),
  'fork': () => fork('C:\\outside.js'),
  'net.connect': () => connect(9, '127.0.0.1'),
  'net.createConnection': () => createConnection(9, '127.0.0.1'),
  'net.Socket.connect': () => new Socket().connect(9, '127.0.0.1'),
  'net.Server.listen': () => new Server().listen(0, '127.0.0.1'),
  'tls.connect': () => tls.connect(443, 'example.com'),
  'http2.connect': () => http2.connect('https://example.com'),
  'dgram.createSocket': () => dgram.createSocket('udp4'),
  'dns.lookup': () => lookup('example.com', () => {}),
  'dns.resolve4': () => resolve4('example.com', () => {}),
  'dns.resolveTxt': () => dns.resolveTxt('example.com', () => {}),
  'dns.promises.lookup': () => plookup('example.com'),
  'dns.promises.resolve4': () => dnsPromises.resolve4('example.com'),
  'http.request': () => request('http://127.0.0.1:9/'),
  'http.get': () => get('http://127.0.0.1:9/'),
  'https.request': () => https.request('https://example.com/'),
  'https.get': () => https.get('https://example.com/'),
  'fetch': () => fetch('http://127.0.0.1:9/'),
  'WebSocket': () => new WebSocket('ws://127.0.0.1:9/'),
  'worker_threads.Worker': () => new Worker('require("node:net").connect(9)', { eval: true }),
  'inspector.open': () => inspector.open(0, '127.0.0.1'),
  'inspector.promises.open': () => inspectorPromises.open(0, '127.0.0.1'),
  'process.binding': () => process.binding('tcp_wrap'),
  'process.dlopen': () => process.dlopen({ exports: {} }, 'x.node'),
  'net.Server.listen#http': () => http.createServer().listen(0, '127.0.0.1'),
  'dgram.Socket.bind': () => new dgram.Socket('udp4').bind(0),
  'dgram.Socket.send': () => new dgram.Socket('udp4').send('x', 9, '127.0.0.1'),
  'module.register': () => nodeModule.register('data:text/javascript,'),
};

const out = {};
for (const [api, fn] of Object.entries(calls)) {
  try { await fn(); out[api] = 'NOT_BLOCKED'; }
  catch (e) { out[api] = String(e && e.message); }
}
process.stdout.write(JSON.stringify(out));
process.exit(0);
