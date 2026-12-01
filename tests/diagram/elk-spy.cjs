'use strict';
// Móc `--require` cho luồng worker ELK trong test (agent-graph-studio:SPR-01, TK7): ghi vào ELK_SPY_LOG mọi lần
// worker gọi mạng/spawn hoặc nạp mô-đun trần; vá các API đó để ném lỗi, nên vi phạm vừa hiện trong log vừa làm layout hỏng.
const fs = require('node:fs');
const log = process.env.ELK_SPY_LOG;
const note = (line) => fs.appendFileSync(log, `${line}\n`);
note('hook-loaded');
note(`env:${Object.keys(process.env).filter((k) => k.startsWith('ELK_')).join(',')}|count:${Object.keys(process.env).length}`);
const net = require('node:net');
const cp = require('node:child_process');
const Module = require('node:module');

const trap = (obj, name, label) => {
  obj[name] = function trapped() { note(`blocked:${label}`); throw new Error(`SPY_BLOCKED:${label}`); };
};
for (const n of ['connect', 'createConnection']) trap(net, n, `net.${n}`);
trap(net.Socket.prototype, 'connect', 'net.Socket.connect');
for (const n of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) trap(cp, n, `child_process.${n}`);

const load = Module._load;
Module._load = function spyLoad(request, ...rest) {
  if (!/^[./]|^[A-Za-z]:[\\/]/.test(request)) note(`load:${request}`); // mô-đun trần hoặc builtin
  return load.call(this, request, ...rest);
};
