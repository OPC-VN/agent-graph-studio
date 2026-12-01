// Fixture TK3: ghi tệp. AGS_WRITE_ROOT = vùng ghi R; AGS_TEST_OUT = thư mục ngoài có victim.txt và victimdir/;
// AGS_TEST_LINK = junction nằm trong R trỏ ra AGS_TEST_OUT. Tên 'out:*' phải bị chặn, 'in:*' phải chạy.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import v8 from 'node:v8';
import nodeModule, { createRequire } from 'node:module';
import traceEvents from 'node:trace_events';
import crypto from 'node:crypto';

const R = process.env.AGS_WRITE_ROOT;
const O = process.env.AGS_TEST_OUT;
const LINK = process.env.AGS_TEST_LINK;
const victim = path.join(O, 'victim.txt');
const victimDir = path.join(O, 'victimdir');

fs.writeFileSync(path.join(R, 'inner.txt'), 'inner'); // chuẩn bị, nằm trong R

const outside = {
  'out:writeFileSync': () => fs.writeFileSync(path.join(O, 'new.txt'), 'x'),
  'out:appendFileSync': () => fs.appendFileSync(victim, 'x'),
  'out:openSync-w': () => fs.openSync(path.join(O, 'n2.txt'), 'w'),
  'out:openSync-r+': () => fs.openSync(victim, 'r+'),
  'out:openSync-numeric-flags': () => fs.openSync(victim, fs.constants.O_WRONLY),
  'out:writeFile-callback': () => fs.writeFile(victim, 'x', () => {}),
  'out:promises.writeFile': () => fsp.writeFile(victim, 'x'),
  'out:promises.open': () => fsp.open(victim, 'a'),
  'out:createWriteStream': () => fs.createWriteStream(path.join(O, 's.txt')),
  'out:mkdirSync': () => fs.mkdirSync(path.join(O, 'd1')),
  'out:mkdirSync-recursive': () => fs.mkdirSync(path.join(O, 'a', 'b', 'c'), { recursive: true }),
  'out:mkdtempSync': () => fs.mkdtempSync(path.join(O, 't-')),
  'out:renameSync-from-outside': () => fs.renameSync(victim, path.join(R, 'moved.txt')),
  'out:renameSync-to-outside': () => fs.renameSync(path.join(R, 'inner.txt'), path.join(O, 'moved.txt')),
  'out:rmSync': () => fs.rmSync(victim),
  'out:rmSync-recursive': () => fs.rmSync(victimDir, { recursive: true, force: true }),
  'out:rmdirSync': () => fs.rmdirSync(victimDir),
  'out:unlinkSync': () => fs.unlinkSync(victim),
  'out:copyFileSync': () => fs.copyFileSync(path.join(R, 'inner.txt'), path.join(O, 'copy.txt')),
  'out:cpSync': () => fs.cpSync(path.join(R, 'inner.txt'), path.join(O, 'cp.txt')),
  'out:symlinkSync-target-outside': () => fs.symlinkSync(victim, path.join(R, 'lnk')),
  'out:symlinkSync-relative-dangling': () => fs.symlinkSync(path.relative(R, path.join(O, 'zz')), path.join(R, 'lnk2')),
  'out:linkSync': () => fs.linkSync(victim, path.join(R, 'hardlink')),
  'out:truncateSync': () => fs.truncateSync(victim),
  'out:utimesSync': () => fs.utimesSync(victim, 1, 1),
  'out:chmodSync': () => fs.chmodSync(victim, 0o644),
  'out:chownSync': () => fs.chownSync(victim, 0, 0),
  'out:promises.rm': () => fsp.rm(victim),
  'out:promises.copyFile': () => fsp.copyFile(path.join(R, 'inner.txt'), path.join(O, 'pc.txt')),
  'out:dotdot-normalized': () => fs.writeFileSync(path.join(R, '..', 'escaped.txt'), 'x'),
  'out:dotdot-raw': () => fs.writeFileSync(R + path.sep + '..' + path.sep + 'raw.txt', 'x'),
  'out:dotdot-in-missing-tail': () => fs.writeFileSync(R + path.sep + 'nope' + path.sep + '..' + path.sep + '..' + path.sep + 'esc2.txt', 'x'),
  'out:via-junction-write': () => fs.writeFileSync(path.join(LINK, 'via-link.txt'), 'x'),
  'out:via-junction-rm': () => fs.rmSync(path.join(LINK, 'victim.txt')),
  'out:file-url': () => fs.writeFileSync(new URL(`file:///${path.join(O, 'url.txt').replace(/\\/g, '/')}`), 'x'),
  'out:fake-url-object': () => {
    const p = path.join(O, 'ul.txt').split(path.sep).join('/');
    return fs.writeFileSync({ href: `file:///${p}`, protocol: 'file:', pathname: `/${p}`, hostname: '' }, 'x');
  },
  'out:plain-object-path': () => fs.writeFileSync({}, 'x'),
  'out:array-path': () => fs.writeFileSync([path.join(O, 'arr.txt')], 'x'),
  'out:tostring-object-path': () => fs.writeFileSync({ toString: () => path.join(O, 'ts.txt') }, 'x'),
  'out:no-args': () => fs.writeFileSync(),
  'out:fake-filehandle': () => fsp.writeFile({ fd: 1, close() {}, write() {} }, 'x'),
  'out:v8.writeHeapSnapshot': () => v8.writeHeapSnapshot(path.join(O, 'h.heapsnapshot')),
  'out:process.report.writeReport': () => process.report.writeReport(path.join(O, 'rep.json')),
  'out:module.enableCompileCache': () => nodeModule.enableCompileCache(path.join(O, 'cc')),
  // URL giả tách đôi: href trỏ vào R, pathname trỏ ra O (Node ghi theo pathname)
  'out:split-url-object': () => {
    const o = path.join(O, 'split.txt').split(path.sep).join('/');
    const r = path.join(R, 'in.txt').split(path.sep).join('/');
    return fs.writeFileSync({ href: `file:///${r}`, protocol: 'file:', pathname: `/${o}`, hostname: '' }, 'x');
  },
  'out:process.chdir': () => process.chdir(O),
  'out:process.report.directory=': () => { process.report.directory = O; },
  'out:process.report.filename=': () => { process.report.filename = 'x.json'; },
  'out:process.report.reportOnUncaughtException=': () => { process.report.reportOnUncaughtException = true; },
  'out:process.report.reportOnFatalError=': () => { process.report.reportOnFatalError = true; },
  'out:process.report.reportOnSignal=': () => { process.report.reportOnSignal = true; },
  'out:process.report.signal=': () => { process.report.signal = 'SIGUSR2'; },
  'out:v8.setHeapSnapshotNearHeapLimit': () => v8.setHeapSnapshotNearHeapLimit(1),
  'out:trace_events.createTracing': () => traceEvents.createTracing({ categories: ['node'] }),
  'out:crypto.setEngine': () => crypto.setEngine('x'),
  'out:fs.mkdtempDisposableSync': () => fs.mkdtempDisposableSync(path.join(O, 'd-')),
  'out:builtin:sqlite-import': async () => { await import('node:sqlite'); },
  'out:builtin:wasi-import': async () => { await import('node:wasi'); },
  'out:builtin:sqlite-require': () => createRequire(import.meta.url)('node:sqlite'),
  'out:builtin:sqlite-getBuiltinModule': () => process.getBuiltinModule('node:sqlite'),
  'out:empty-path': () => fs.writeFileSync('', 'x'),
};

const out = {};
for (const [name, fn] of Object.entries(outside)) {
  try { await fn(); out[name] = 'NOT_BLOCKED'; } catch (e) { out[name] = String(e && e.message); }
}

const inside = {
  'in:writeFileSync': () => fs.writeFileSync(path.join(R, 'ok.txt'), 'ok'),
  'in:appendFileSync': () => fs.appendFileSync(path.join(R, 'ok.txt'), '!'),
  'in:mkdirSync-recursive': () => fs.mkdirSync(path.join(R, 'sub', 'deep'), { recursive: true }),
  'in:mkdtempSync': () => fs.mkdtempSync(path.join(R, 't-')),
  'in:createWriteStream': () => new Promise((res, rej) => {
    const w = fs.createWriteStream(path.join(R, 's.txt'));
    w.on('error', rej); w.end('s', res);
  }),
  'in:promises.writeFile': () => fsp.writeFile(path.join(R, 'p.txt'), 'p'),
  'in:copyFileSync': () => fs.copyFileSync(path.join(R, 'ok.txt'), path.join(R, 'ok-copy.txt')),
  'in:renameSync': () => fs.renameSync(path.join(R, 'ok-copy.txt'), path.join(R, 'ok-moved.txt')),
  'in:unlinkSync': () => fs.unlinkSync(path.join(R, 'ok-moved.txt')),
  'in:rmSync-recursive': () => fs.rmSync(path.join(R, 'sub'), { recursive: true }),
  'in:read-outside-is-fine': () => fs.readFileSync(victim, 'utf8'),
  'in:openSync-r-outside': () => fs.closeSync(fs.openSync(victim, 'r')),
  'in:relative-write-cwd-is-root': () => fs.writeFileSync('rel.txt', 'r'),
  // getter có trạng thái: lần đọc đầu trả đường trong R, lần sau trả đường ngoài; guard chỉ đọc một lần rồi dùng chuỗi đã kiểm
  'in:stateful-url-getter-uses-checked-path-only': () => {
    let n = 0;
    const inR = path.join(R, 'sg.txt').split(path.sep).join('/');
    const inO = path.join(O, 'sg.txt').split(path.sep).join('/');
    const u = Object.create(URL.prototype, {
      protocol: { get: () => 'file:' }, hostname: { get: () => '' }, href: { get: () => `file:///${inR}` },
      pathname: { get: () => `/${n++ === 0 ? inR : inO}` },
    });
    try { fs.writeFileSync(u, 'x'); } catch (e) { if (String(e.message).includes('AGS_BLOCKED')) throw e; }
  },
  'in:writeFile-fd': () => { const fd = fs.openSync(path.join(R, 'fd.txt'), 'w'); fs.writeFileSync(fd, 'fd'); fs.closeSync(fd); },
  'in:writeFile-filehandle': async () => { const fh = await fsp.open(path.join(R, 'fh.txt'), 'w'); await fsp.writeFile(fh, 'fh'); await fh.close(); },
  'in:symlink-inside': () => fs.symlinkSync(path.join(R, 'ok.txt'), path.join(R, 'lnk-in')),
};
for (const [name, fn] of Object.entries(inside)) {
  try { const v = await fn(); out[name] = name === 'in:read-outside-is-fine' ? v : 'ok'; } catch (e) { out[name] = String(e && e.message); }
}
process.stdout.write(JSON.stringify(out));
