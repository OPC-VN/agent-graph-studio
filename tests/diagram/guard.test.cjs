'use strict';
// TK3 (SPR-01): lớp chặn mạng/tiến trình (guard.mjs) và bộ gọi engine (run-engine.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { usePrivateTmp } = require('./private-tmp.cjs');

const PRIVATE_TMP = usePrivateTmp('guard'); // thư mục tạm riêng: bộ đếm diagram-design-* không đụng test chạy song song
test.after(() => PRIVATE_TMP.cleanup());

const root = path.resolve(__dirname, '..', '..');
// AGS_TEST_GUARD: đường thử để đo RED bằng bản guard cũ; mặc định là guard thật.
const guardPath = process.env.AGS_TEST_GUARD || path.join(root, 'scripts', 'diagram', 'lib', 'guard.mjs');
const fixtures = path.join(__dirname, 'fixtures', 'guard');
const IS_WIN = process.platform === 'win32';

const created = [];
function tmpDir(prefix = 'ags-guard-test-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  created.push(d);
  return d;
}
test.after(() => {
  for (const d of created) fs.rmSync(d, { recursive: true, force: true });
});

// Dựng một "vendor" giả chứa các fixture (chép nguyên), trả về đường thực.
function makeVendor(names, base = tmpDir(), dirName = 'vendor') {
  const dir = path.join(base, dirName);
  fs.mkdirSync(dir, { recursive: true });
  for (const n of names) fs.copyFileSync(path.join(fixtures, n), path.join(dir, n));
  return fs.realpathSync(dir);
}

// Chạy một script dưới guard đúng như runEngine sẽ làm (NODE_OPTIONS=--import=<file URL>).
function runGuarded(script, { vendorRoot, guard = guardPath, extraEnv = {}, writeRoot = tmpDir(), cwd } = {}) {
  const log = path.join(tmpDir(), 'guard.log');
  const env = {
    SystemRoot: process.env.SystemRoot || '',
    TEMP: os.tmpdir(),
    TMP: os.tmpdir(),
    NODE_OPTIONS: `--import=${pathToFileURL(guard).href}`,
    AGS_VENDOR_ROOT: vendorRoot,
    AGS_GUARD_LOG: log,
    AGS_WRITE_ROOT: writeRoot,
    ...extraEnv,
  };
  const r = spawnSync(process.execPath, [script], { env, encoding: 'utf8', timeout: 60000, cwd });
  const lines = fs.existsSync(log)
    ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    : [];
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, lines };
}

// Một exe bất kỳ nhỏ, khác node, có thật trên máy.
function otherExe() {
  if (IS_WIN) return path.join(process.env.SystemRoot, 'System32', 'hostname.exe');
  return '/bin/echo';
}

test('guard_blocks_each_api', () => {
  const vendorRoot = makeVendor(['calls-all.mjs']);
  const r = runGuarded(path.join(vendorRoot, 'calls-all.mjs'), { vendorRoot });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  const apis = Object.keys(out);
  assert.ok(apis.length >= 34, `chỉ ${apis.length} API được thử`);
  // khoá 'tên#biến thể': cùng API, đường gọi khác
  for (const api of apis) assert.equal(out[api], `AGS_BLOCKED:${api.split('#')[0]}`, api);
  // log: đúng một dòng cho mỗi API, mang pid của tiến trình này
  assert.deepEqual(r.lines.map((l) => l.blocked).sort(), apis.map((a) => a.split('#')[0]).sort());
  for (const l of r.lines) assert.equal(typeof l.pid, 'number');
});

test('guard_allows_vendor_node_only', () => {
  const base = tmpDir();
  const vendorRoot = makeVendor(['parent-spawns.mjs', 'child.mjs', 'envprobe.mjs'], base, 'vendor');
  const outsideRoot = makeVendor(['outside.mjs'], base, 'outside');
  const extraEnv = {
    AGS_TEST_VENDOR: vendorRoot,
    AGS_TEST_OUTSIDE: outsideRoot,
    AGS_TEST_OTHER_EXE: otherExe(),
  };
  // junction/symlink nằm dưới vendor nhưng trỏ ra ngoài: realpath phải lộ ra
  const link = path.join(vendorRoot, 'link-out');
  try {
    fs.symlinkSync(outsideRoot, link, 'junction');
    extraEnv.AGS_TEST_JUNCTION = link;
  } catch { /* máy không cho tạo liên kết: bỏ ca này */ }
  if (IS_WIN) extraEnv.AGS_TEST_UPPER_VENDOR = vendorRoot.toUpperCase();

  const r = runGuarded(path.join(vendorRoot, 'parent-spawns.mjs'), { vendorRoot, extraEnv });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);

  assert.deepEqual(out.vendor_script, { status: 0, stdout: 'child-ok', error: null });
  assert.equal(out.vendor_script_empty_env.stdout, 'AGS_BLOCKED:https.get', 'env {} mất guard ở con');
  assert.equal(out.vendor_script_foreign_node_options.stdout, 'AGS_BLOCKED:https.get', 'NODE_OPTIONS lạ mất guard ở con');
  if (IS_WIN) assert.equal(out.vendor_script_other_case.stdout, 'child-ok', 'khác hoa/thường vẫn là vendor');
  for (const name of ['vendor_script_traversal_to_outside', 'outside_script', 'bare_node', 'eval', 'eval_then_vendor',
    'import_flag_then_vendor', 'require_flag_then_vendor', 'other_exe', 'shell_true',
    'title_flag_trick', 'inspect_wait_flag', 'env_file_if_exists_flag', 'redirect_warnings_flag', 'harmless_flag', 'double_dash']) {
    assert.match(out[name].blocked || '', /^AGS_BLOCKED:spawnSync$/, `${name}: ${JSON.stringify(out[name])}`);
  }
  if (extraEnv.AGS_TEST_JUNCTION) assert.match(out.junction_to_outside.blocked || '', /^AGS_BLOCKED:spawnSync$/);
  // log phản ánh đúng số lần chặn của tiến trình cha (con vendor không chặn gì ngoài envprobe)
  const parentBlocks = r.lines.filter((l) => l.blocked === 'spawnSync').length;
  assert.ok(parentBlocks >= 15, `log có ${parentBlocks} dòng spawnSync`);
});

test('grandchild_still_blocked', () => {
  const vendorRoot = makeVendor(['chain-a.mjs', 'chain-b.mjs', 'chain-c.mjs']);
  const r = runGuarded(path.join(vendorRoot, 'chain-a.mjs'), { vendorRoot });
  assert.equal(r.status, 0, r.stderr);
  const c = JSON.parse(r.stdout);
  assert.equal(c.msg, 'AGS_BLOCKED:https.get');
  assert.ok(r.lines.some((l) => l.pid === c.pid && l.blocked === 'https.get'), 'log phải có pid của cháu');
  assert.notEqual(c.pid, process.pid);
});

test('guard_allows_listed_browser_only', () => {
  const vendorRoot = makeVendor(['browser-probe.mjs']);
  const listed = otherExe();
  const unlisted = IS_WIN ? path.join(process.env.SystemRoot, 'System32', 'whoami.exe') : '/bin/ls';
  const extraEnv = { AGS_TEST_LISTED: listed, AGS_TEST_OTHER_EXE: unlisted, AGS_GUARD_ALLOW_SPAWN: listed };
  const r = runGuarded(path.join(vendorRoot, 'browser-probe.mjs'), { vendorRoot, extraEnv });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.listed, { status: 0, error: null });
  assert.equal(out.listed_shell.blocked, 'AGS_BLOCKED:spawnSync');
  assert.equal(out.unlisted.blocked, 'AGS_BLOCKED:spawnSync');
  // không đặt AGS_GUARD_ALLOW_SPAWN thì exe đó cũng bị chặn
  const r2 = runGuarded(path.join(vendorRoot, 'browser-probe.mjs'), {
    vendorRoot,
    extraEnv: { AGS_TEST_LISTED: listed, AGS_TEST_OTHER_EXE: unlisted },
  });
  assert.equal(JSON.parse(r2.stdout).listed.blocked, 'AGS_BLOCKED:spawnSync');
});

test('guard_works_from_path_with_spaces', () => {
  const base = tmpDir('ags guard space ');
  const spaced = path.join(base, 'thu muc co dau cach');
  fs.mkdirSync(spaced);
  const guardCopy = path.join(spaced, 'guard.mjs');
  fs.copyFileSync(guardPath, guardCopy);
  const vendorRoot = makeVendor(['chain-a.mjs', 'chain-b.mjs', 'chain-c.mjs'], base, 'vendor co dau cach');
  assert.ok(guardCopy.includes(' ') && vendorRoot.includes(' '));
  const r = runGuarded(path.join(vendorRoot, 'chain-a.mjs'), { vendorRoot, guard: guardCopy });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).msg, 'AGS_BLOCKED:https.get');
});

test('guard_fails_closed_without_vendor_root', () => {
  const vendorRoot = makeVendor(['parent-spawns.mjs', 'child.mjs']);
  const r = runGuarded(path.join(vendorRoot, 'child.mjs'), { vendorRoot: '' });
  assert.equal(r.status, 0, r.stderr); // guard nạp được, không làm hỏng tiến trình
  const r2 = runGuarded(path.join(vendorRoot, 'parent-spawns.mjs'), {
    vendorRoot: '',
    extraEnv: { AGS_TEST_VENDOR: vendorRoot, AGS_TEST_OUTSIDE: vendorRoot, AGS_TEST_OTHER_EXE: otherExe() },
  });
  assert.equal(JSON.parse(r2.stdout).vendor_script.blocked, 'AGS_BLOCKED:spawnSync');
});

// ---- runEngine ----
const { runEngine, buildEngineEnv } = require('../../scripts/diagram/lib/run-engine.cjs');

function fakeEngine(name) {
  const vendorRoot = makeVendor([name, 'sleeper.mjs']);
  return { vendorRoot, enginePath: path.join(vendorRoot, name) };
}

test('run_engine_blocked_count_and_exit_code', async () => {
  const seam = fakeEngine('calls-https-caught.mjs');
  const r = await runEngine([], seam);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'done');
  assert.equal(r.blocked, 1);
});

test('run_engine_env_is_exact_whitelist', async () => {
  const forbidden = ['ARCHIFY_BRAND_ALLOW_PRIVATE', 'ARCHIFY_CHROME_NO_SANDBOX', 'ARCHIFY_REPO_ROOT', 'ARCHIFY_CHROME', 'GIT_DIR'];
  const saved = {};
  for (const k of forbidden) { saved[k] = process.env[k]; process.env[k] = '1'; }
  try {
    // 1) env lớp bọc đưa cho engine: đúng danh sách PLAN, không hơn
    const built = Object.keys(buildEngineEnv({ vendorRoot: 'v', logPath: 'l', allowSpawn: null, writeRoot: 'w' })).map((k) => k.toUpperCase()).sort();
    assert.deepEqual(built, ['AGS_GUARD_LOG', 'AGS_VENDOR_ROOT', 'AGS_WRITE_ROOT', 'ARCHIFY_UPDATE_CHECK_DISABLED', 'NODE_OPTIONS', 'SYSTEMROOT', 'TEMP', 'TMP'].filter((k) => IS_WIN || k !== 'SYSTEMROOT').sort());
    assert.ok(!built.includes('PATH'));
    assert.ok(Object.keys(buildEngineEnv({ vendorRoot: 'v', logPath: 'l', allowSpawn: 'x', writeRoot: 'w' })).includes('AGS_GUARD_ALLOW_SPAWN'));
    // 2) tiến trình engine thật: biến cấm không lọt, dù có trong process.env của lớp bọc
    // (Windows có thể tự thêm PATH, HOMEDRIVE...: đo 01/12 ngay cả khi env chỉ có một khoá; guard mới là hàng rào)
    const seam = fakeEngine('env-dump.mjs');
    const r = await runEngine([], seam);
    assert.equal(r.code, 0, r.stderr);
    const keys = JSON.parse(r.stdout).map((k) => k.toUpperCase());
    for (const k of forbidden) assert.ok(!keys.includes(k), `${k} lọt vào env engine`);
    assert.ok(keys.includes('NODE_OPTIONS') && keys.includes('AGS_VENDOR_ROOT') && keys.includes('AGS_GUARD_LOG'));
  } finally {
    for (const k of forbidden) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
});

test('run_engine_kills_on_timeout', async () => {
  const seam = fakeEngine('hang-tree.mjs');
  const t0 = Date.now();
  const r = await runEngine([], { ...seam, timeoutMs: 2500 });
  assert.equal(r.code, 'TIMEOUT');
  assert.ok(Date.now() - t0 < 20000);
  const grandchild = Number(r.stdout.trim().split('\n')[0]);
  assert.ok(grandchild > 0, `không đọc được pid cháu: ${JSON.stringify(r.stdout)}`);
  // cả cây phải chết: chờ tối đa 5 s
  let alive = true;
  for (let i = 0; i < 50 && alive; i++) {
    try { process.kill(grandchild, 0); await new Promise((res) => setTimeout(res, 100)); } catch { alive = false; }
  }
  assert.equal(alive, false, 'cháu node còn sống sau timeout');
});

test('run_engine_cleans_its_temp_dir', async () => {
  const seam = fakeEngine('calls-https-caught.mjs');
  const count = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('diagram-design-')).length;
  const before = count();
  await runEngine([], seam);
  assert.equal(count(), before);
});

test('run_engine_reports_missing_engine_as_error_not_hang', async () => {
  const seam = fakeEngine('calls-https-caught.mjs');
  const r = await runEngine([], { ...seam, enginePath: path.join(seam.vendorRoot, 'khong-co.mjs') });
  assert.notEqual(r.code, 0);
});

test('run_engine_real_engine_smoke_validate_has_no_blocked', async () => {
  const dir = tmpDir();
  const specPath = path.join(dir, 'mini.json');
  fs.writeFileSync(specPath, JSON.stringify({
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Mini', output: 'mini.html' },
    layout: { mode: 'auto' },
    components: [
      { id: 'a', type: 'backend', label: 'A' },
      { id: 'b', type: 'database', label: 'B' },
    ],
    connections: [{ from: 'a', to: 'b', label: 'ghi' }],
  }));
  const r = await runEngine(['validate', 'architecture', specPath, '--json']);
  assert.equal(r.blocked, 0, r.stderr);
  assert.equal(r.code, 0, `${r.stdout}\n${r.stderr}`);
  JSON.parse(r.stdout);
});

// ---- vòng sửa 1: ghi tệp, log ngoài vùng ghi, engine thật trong vùng ghi ----
test('guard_fs_write_only_under_write_root', () => {
  const vendorRoot = makeVendor(['fs-writes.mjs']);
  const O = tmpDir();
  fs.writeFileSync(path.join(O, 'victim.txt'), 'victim');
  fs.mkdirSync(path.join(O, 'victimdir'));
  fs.writeFileSync(path.join(O, 'victimdir', 'f.txt'), 'f');
  const R = fs.realpathSync(tmpDir());
  const extraEnv = { AGS_TEST_OUT: O };
  let junction = false;
  try { fs.symlinkSync(O, path.join(R, 'link'), 'junction'); junction = true; } catch { /* không tạo được liên kết */ }
  extraEnv.AGS_TEST_LINK = path.join(R, 'link');
  const before = fs.readdirSync(O).sort();

  const r = runGuarded(path.join(vendorRoot, 'fs-writes.mjs'), { vendorRoot, writeRoot: R, extraEnv, cwd: R });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  const outs = Object.keys(out).filter((k) => k.startsWith('out:'));
  assert.ok(outs.length >= 60, `chỉ ${outs.length} ca ghi ngoài`);
  for (const k of outs) {
    if (!junction && k.includes('junction')) continue;
    // ba API ghi ngoài fs bị chặn hẳn, mang tên riêng; còn lại là fs-write
    const own = /^out:(v8\.|process\.|module\.|trace_events\.|crypto\.|builtin:)/.test(k);
    assert.equal(out[k], own ? `AGS_BLOCKED:${k.slice(4).replace(/-(import|require|getBuiltinModule)$/, '')}` : 'AGS_BLOCKED:fs-write', k);
  }
  // không ca nào chạm được tệp/thư mục ngoài
  assert.deepEqual(fs.readdirSync(O).sort(), before, 'thư mục ngoài bị đổi');
  assert.equal(fs.readFileSync(path.join(O, 'victim.txt'), 'utf8'), 'victim');
  assert.ok(fs.existsSync(path.join(O, 'victimdir', 'f.txt')));
  // ghi trong vùng vẫn chạy
  for (const k of Object.keys(out).filter((x) => x.startsWith('in:') && x !== 'in:symlink-inside')) {
    assert.ok(!String(out[k]).includes('AGS_BLOCKED'), `${k}: ${out[k]}`);
    if (k === 'in:stateful-url-getter-uses-checked-path-only') continue;
    if (k === 'in:read-outside-is-fine') assert.equal(out[k], 'victim');
    else assert.equal(out[k], 'ok', k);
  }
  assert.ok(!String(out['in:symlink-inside']).includes('AGS_BLOCKED'));
  assert.ok(fs.existsSync(path.join(R, 'rel.txt')));
  const logged = r.lines.length;
  assert.equal(logged, outs.filter((k) => junction || !k.includes('junction')).length);
});

test('guard_fs_write_fails_closed_without_write_root', () => {
  const vendorRoot = makeVendor(['fs-one.mjs']);
  const target = path.join(tmpDir(), 'f.txt');
  const r = runGuarded(path.join(vendorRoot, 'fs-one.mjs'), { vendorRoot, writeRoot: '', extraEnv: { AGS_TEST_FILE: target } });
  assert.equal(r.stdout, 'AGS_BLOCKED:fs-write');
  assert.equal(fs.existsSync(target), false);
});

test('run_engine_log_is_outside_write_root_and_cannot_be_tampered', async () => {
  const seam = fakeEngine('tamper-log.mjs');
  const r = await runEngine([], seam);
  assert.equal(r.code, 0, r.stderr);
  const info = JSON.parse(r.stdout);
  assert.deepEqual(info.results, ['AGS_BLOCKED:fs-write', 'AGS_BLOCKED:fs-write', 'AGS_BLOCKED:fs-write']);
  assert.equal(r.blocked, 3);
  assert.ok(path.relative(info.cwd, info.log).startsWith('..'), 'log nằm trong vùng ghi của engine');
  // thư mục tạm của engine nằm trong vùng ghi (cwd)
  assert.equal(info.tmpdir.toLowerCase(), path.join(info.cwd, 'tmp').toLowerCase(), 'TEMP ngoài vùng ghi');
});

test('run_engine_counts_blocked_marker_in_stderr', async () => {
  const seam = fakeEngine('stderr-blocked.mjs');
  const r = await runEngine([], seam);
  assert.equal(r.blocked, 2);
});

function miniSpec(dir) {
  const specPath = path.join(dir, 'mini.json');
  fs.writeFileSync(specPath, JSON.stringify({
    schema_version: 1,
    diagram_type: 'architecture',
    meta: { title: 'Mini', output: 'mini.html' },
    layout: { mode: 'auto' },
    components: [{ id: 'a', type: 'backend', label: 'A' }, { id: 'b', type: 'database', label: 'B' }],
    connections: [{ from: 'a', to: 'b', label: 'ghi' }],
  }));
  return specPath;
}

test('run_engine_real_render_and_export_svg_work_inside_write_root', async () => {
  const D = fs.realpathSync(tmpDir());
  const spec = miniSpec(D);
  const html = path.join(D, 'mini.html');
  const r1 = await runEngine(['render', 'architecture', spec, html], { cwd: D });
  assert.equal(r1.code, 0, `${r1.stdout}\n${r1.stderr}`);
  assert.equal(r1.blocked, 0, r1.stderr);
  assert.ok(fs.statSync(html).size > 1000);
  const r2 = await runEngine(['export-svg', 'architecture', spec, path.join(D, 'mini.svg')], { cwd: D });
  assert.equal(r2.code, 0, `${r2.stdout}\n${r2.stderr}`);
  assert.equal(r2.blocked, 0, r2.stderr);
  assert.ok(fs.existsSync(path.join(D, 'mini-light.svg')) && fs.existsSync(path.join(D, 'mini-dark.svg')));
  assert.equal(fs.existsSync(path.join(D, 'tmp')), false, 'runEngine phải xoá <cwd>/tmp do nó tạo');
});

test('run_engine_real_engine_cannot_write_outside_write_root', async () => {
  const D = fs.realpathSync(tmpDir());
  const outside = fs.realpathSync(tmpDir());
  const spec = miniSpec(D);
  const target = path.join(outside, 'mini.html');
  const r = await runEngine(['render', 'architecture', spec, target], { cwd: D });
  assert.notEqual(r.code, 0);
  assert.ok(r.blocked >= 1, `blocked = ${r.blocked}; ${r.stderr}`);
  assert.equal(fs.existsSync(target), false);
  assert.deepEqual(fs.readdirSync(outside), []);
});

// TK4: 10 fixture + ca tiếng Việt chạy validate + render + check + export-svg thật dưới guard:
// 0 lần bị chặn (không socket, không spawn ngoài node-vendor, không ghi ngoài vùng), mọi lệnh thoát 0.
test('engine_spawns_only_vendor_node_and_opens_no_socket', async () => {
  const types = ['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'tree', 'class', 'timeline', 'waterfall', 'architecture-vi'];
  for (const name of types) {
    const type = name.replace(/-vi$/, '');
    const specPath = path.join(__dirname, 'fixtures', name + '.json');
    const cwd = tmpDir();
    const html = path.join(cwd, 'o.html');
    const steps = [
      ['validate', type, specPath, '--json'],
      ['render', type, specPath, html],
      ['check', html, '--json'],
      ['export-svg', type, specPath, path.join(cwd, 'o.svg'), '--theme', 'both'],
    ];
    for (const args of steps) {
      const r = await runEngine(args, { cwd });
      assert.equal(r.code, 0, name + ' ' + args[0] + ': ' + r.stderr.slice(0, 300));
      assert.equal(r.blocked, 0, name + ' ' + args[0] + ' bị guard chặn');
    }
  }
});
