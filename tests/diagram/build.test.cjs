'use strict';
// agent-graph-studio:SPR-01, TK4 — lệnh build và export --format svg cho 10 loại (FR1.1-FR1.3, FR3.1, SC1, SC2).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { usePrivateTmp } = require('./private-tmp.cjs');
const { standaloneEnv } = require('../standalone-env.cjs');

const PRIVATE_TMP = usePrivateTmp('build'); // thư mục tạm riêng: leftovers() không đụng test chạy song song
test.after(() => PRIVATE_TMP.cleanup());

const root = path.resolve(__dirname, '..', '..');
const fx = path.join(__dirname, 'fixtures');
const { build } = require('../../scripts/diagram/build.cjs');
const { exportDiagram } = require('../../scripts/diagram/export.cjs');
const { SUPPORTED_TYPES, slug, resolveOut } = require('../../scripts/diagram/lib/paths.cjs');
const { makeReceipt, sha256File } = require('../../scripts/diagram/lib/receipt.cjs');
const { fieldPath } = require('../../scripts/diagram/lib/engine-steps.cjs');
const engineModule = require('../../scripts/diagram/lib/run-engine.cjs');

const spec = (name) => path.join(fx, `${name}.json`);
const invalid = (name) => path.join(fx, 'invalid', `${name}.json`);
const mkOut = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tk4-out-'));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const listDir = (d) => (fs.existsSync(d) ? fs.readdirSync(d).sort() : []);
const workdirs = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('diagram-design-')); // chỉ thư mục tạm lượt chạy, trong thư mục tạm riêng của tệp này
const leftovers = () => fs.readdirSync(os.tmpdir()).filter((n) => /^(diagram-design-|tk4-out-)/.test(n));

test('SUPPORTED_TYPES lists the ten Archify types', () => {
  assert.deepEqual([...SUPPORTED_TYPES], ['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'tree', 'class', 'timeline', 'waterfall']);
});

test('builds_each_supported_type', async () => {
  const dir = mkOut();
  try {
    for (const type of SUPPORTED_TYPES) {
      const r = await build({ spec: spec(type), outDir: dir });
      assert.equal(r.ok, true, `${type}: ${JSON.stringify(r.errors)}`);
      assert.equal(r.exitCode, 0, type);
      assert.equal(r.command, 'build');
      assert.equal(r.engine, 'archify');
      assert.equal(r.type, type);
      assert.equal(r.outputs.length, 1, type);
      const out = r.outputs[0];
      assert.ok(out.path.startsWith(dir), `${type}: ${out.path}`);
      const head = fs.readFileSync(out.path, 'utf8').slice(0, 200);
      assert.match(head, /<html/i, type);
      assert.equal(out.sha256, sha(out.path), type);
      assert.equal(out.bytes, fs.statSync(out.path).size, type);
      assert.equal(r.blocked.node, 0, type);
      assert.equal(r.blocked.browser, 0, type);
      assert.ok(r.duration_ms >= 0);
      assert.match(path.basename(out.path), new RegExp(`^${type}-[a-z0-9-]+\\.html$`));
    }
  } finally { rm(dir); }
});

test('layout field of the receipt follows the spec', async () => {
  const dir = mkOut();
  try {
    const a = await build({ spec: spec('architecture'), outDir: dir });
    assert.equal(a.layout, 'archify-auto');
    const e = await build({ spec: spec('erd'), outDir: dir });
    assert.equal(e.layout, 'archify-grid');
    const t = await build({ spec: spec('tree'), outDir: dir });
    assert.equal(t.layout, 'n/a');
  } finally { rm(dir); }
});

test('rejects_invalid_spec_with_field_path', async () => {
  for (const type of SUPPORTED_TYPES) {
    const dir = mkOut();
    try {
      const r = await build({ spec: invalid(type), outDir: dir });
      assert.equal(r.ok, false, type);
      assert.equal(r.exitCode, 2, type);
      assert.ok(r.errors.length > 0, type);
      assert.ok(r.errors[0].path, `${type}: path rỗng: ${JSON.stringify(r.errors[0])}`);
      assert.match(r.errors[0].path, /\[0\]\.id$/, type);
      assert.equal(r.outputs.length, 0, type);
      assert.deepEqual(listDir(dir), [], `${type}: không được ghi gì`);
    } finally { rm(dir); }
  }
});

test('rejects_invalid_spec_reports_exact_architecture_path', async () => {
  const dir = mkOut();
  try {
    const r = await build({ spec: invalid('architecture'), outDir: dir });
    assert.equal(r.errors[0].path, 'components[0].id');
    assert.match(r.errors[0].message, /id/);
  } finally { rm(dir); }
});

test('rejects unreadable and non-JSON specs with exit 2', async () => {
  const dir = mkOut();
  try {
    const missing = await build({ spec: path.join(dir, 'nope.json'), outDir: dir });
    assert.equal(missing.exitCode, 2);
    assert.equal(missing.errors[0].code, 'E_SPEC_UNREADABLE');
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, '{ not json', 'utf8');
    const r = await build({ spec: bad, outDir: dir });
    assert.equal(r.exitCode, 2);
    assert.equal(r.errors[0].code, 'E_SPEC_JSON');
    const noType = path.join(dir, 'notype.json');
    fs.writeFileSync(noType, '{"meta":{"title":"x"}}', 'utf8');
    const r2 = await build({ spec: noType, outDir: dir });
    assert.equal(r2.exitCode, 2);
    assert.equal(r2.errors[0].code, 'E_TYPE_UNSUPPORTED');
  } finally { rm(dir); }
});

test('refuses_to_overwrite', async () => {
  const dir = mkOut();
  try {
    const first = await build({ spec: spec('tree'), outDir: dir, name: 'mine' });
    assert.equal(first.exitCode, 0);
    const before = sha(first.outputs[0].path);
    const again = await build({ spec: spec('tree'), outDir: dir, name: 'mine' });
    assert.equal(again.ok, false);
    assert.equal(again.exitCode, 3);
    assert.equal(again.errors[0].code, 'E_EXISTS');
    assert.equal(again.outputs.length, 0);
    assert.equal(sha(first.outputs[0].path), before, 'tệp cũ phải nguyên vẹn');
    assert.deepEqual(listDir(dir), ['mine.html']);
    // Kiểm đích trước khi chạy engine: đặc tả sai schema nhưng đích đã có -> vẫn mã 3, không phải 2.
    const early = await build({ spec: invalid('tree'), outDir: dir, name: 'mine' });
    assert.equal(early.exitCode, 3);
  } finally { rm(dir); }
});

test('leaves_only_listed_outputs', async () => {
  const dir = mkOut();
  const tmpBefore = new Set(leftovers());
  try {
    for (const type of SUPPORTED_TYPES) {
      const before = new Set(listDir(dir));
      const r = await build({ spec: spec(type), outDir: dir });
      assert.equal(r.exitCode, 0, type);
      const added = listDir(dir).filter((n) => !before.has(n));
      assert.deepEqual(added, r.outputs.map((o) => path.basename(o.path)).sort(), type);
    }
    const html = path.join(dir, listDir(dir).find((n) => n.startsWith('architecture-')));
    const before = new Set(listDir(dir));
    const x = await exportDiagram({ spec: spec('architecture'), html, format: 'svg', theme: 'both' });
    assert.equal(x.exitCode, 0, JSON.stringify(x.errors));
    const added = listDir(dir).filter((n) => !before.has(n));
    assert.deepEqual(added, x.outputs.map((o) => path.basename(o.path)).sort());
    assert.equal(added.length, 2);
  } finally { rm(dir); }
  assert.deepEqual(leftovers().filter((n) => !tmpBefore.has(n)), [], 'không để thư mục tạm của lượt chạy');
});

test('rejects_unsupported_type', async () => {
  const dir = mkOut();
  try {
    const p = path.join(dir, 'explainer.json');
    fs.writeFileSync(p, JSON.stringify({ schema_version: 1, diagram_type: 'explainer', meta: { title: 'x', output: 'x.html' } }), 'utf8');
    const out = path.join(dir, 'out');
    const r = await build({ spec: p, outDir: out });
    assert.equal(r.ok, false);
    assert.equal(r.exitCode, 2);
    assert.equal(r.errors[0].code, 'E_TYPE_UNSUPPORTED');
    assert.equal(r.blocked.node, 0);
    assert.deepEqual(listDir(out), []);
  } finally { rm(dir); }
});

test('exports_svg_for_each_type', async () => {
  const dir = mkOut();
  try {
    for (const type of SUPPORTED_TYPES) {
      const b = await build({ spec: spec(type), outDir: dir });
      assert.equal(b.exitCode, 0, type);
      const x = await exportDiagram({ spec: spec(type), html: b.outputs[0].path, format: 'svg' });
      assert.equal(x.ok, true, `${type}: ${JSON.stringify(x.errors)}`);
      assert.equal(x.exitCode, 0, type);
      assert.equal(x.command, 'export');
      assert.equal(x.outputs.length, 1, type);
      const svgPath = x.outputs[0].path;
      assert.equal(svgPath, b.outputs[0].path.replace(/\.html$/, '.svg'), type);
      const svg = fs.readFileSync(svgPath, 'utf8');
      assert.match(svg.replace(/^<\?xml[^>]*\?>\s*/, ''), /^<svg\b/, type);
      assert.match(svg.match(/<svg\b[^>]*>/)[0], /viewBox="[^"]+"/, type);
      assert.equal(x.outputs[0].sha256, sha(svgPath));
      assert.equal(x.blocked.node, 0, type);
    }
  } finally { rm(dir); }
});

test('export both themes writes -light and -dark; dark alone writes -dark', async () => {
  const dir = mkOut();
  try {
    const b = await build({ spec: spec('workflow'), outDir: dir, name: 'wf' });
    const both = await exportDiagram({ spec: spec('workflow'), html: b.outputs[0].path, format: 'svg', theme: 'both' });
    assert.equal(both.exitCode, 0);
    assert.deepEqual(both.outputs.map((o) => path.basename(o.path)).sort(), ['wf-dark.svg', 'wf-light.svg']);
    const dir2 = mkOut();
    try {
      const b2 = await build({ spec: spec('workflow'), outDir: dir2, name: 'wf' });
      const dark = await exportDiagram({ spec: spec('workflow'), html: b2.outputs[0].path, format: 'svg', theme: 'dark' });
      assert.deepEqual(dark.outputs.map((o) => path.basename(o.path)), ['wf-dark.svg']);
    } finally { rm(dir2); }
  } finally { rm(dir); }
});

test('export refuses to overwrite, bad spec, missing html, png/both formats', async () => {
  const dir = mkOut();
  try {
    const b = await build({ spec: spec('lifecycle'), outDir: dir, name: 'lc' });
    const x1 = await exportDiagram({ spec: spec('lifecycle'), html: b.outputs[0].path, format: 'svg' });
    assert.equal(x1.exitCode, 0);
    const x2 = await exportDiagram({ spec: spec('lifecycle'), html: b.outputs[0].path, format: 'svg' });
    assert.equal(x2.exitCode, 3);
    assert.equal(x2.errors[0].code, 'E_EXISTS');
    // Một trong hai tệp theme đã có -> không ghi tệp nào, tệp cũ nguyên vẹn.
    fs.copyFileSync(x1.outputs[0].path, path.join(dir, 'lc-dark.svg'));
    const both = await exportDiagram({ spec: spec('lifecycle'), html: b.outputs[0].path, format: 'svg', theme: 'both' });
    assert.equal(both.exitCode, 3);
    assert.ok(!fs.existsSync(path.join(dir, 'lc-light.svg')));
    const fresh = path.join(dir, 'fresh.html');
    fs.copyFileSync(b.outputs[0].path, fresh);
    const bad = await exportDiagram({ spec: invalid('lifecycle'), html: fresh, format: 'svg', theme: 'dark' });
    assert.equal(bad.exitCode, 2);
    assert.equal(bad.errors[0].path, 'states[0].id');
    const noHtml = await exportDiagram({ spec: spec('lifecycle'), html: path.join(dir, 'nope.html'), format: 'svg', theme: 'dark' });
    assert.equal(noHtml.exitCode, 2);
    assert.equal(noHtml.errors[0].code, 'E_HTML_MISSING');
    // PNG: đích đã có -> mã 3 trước khi mở trình duyệt (PNG thật do tests/diagram/png.test.cjs kiểm).
    fs.writeFileSync(path.join(dir, 'lc-dark.png'), 'cu');
    const pngExists = await exportDiagram({ spec: spec('lifecycle'), html: b.outputs[0].path, format: 'png', theme: 'dark' });
    assert.equal(pngExists.exitCode, 3);
    assert.equal(pngExists.errors[0].code, 'E_EXISTS');
    assert.equal(fs.readFileSync(path.join(dir, 'lc-dark.png'), 'utf8'), 'cu');
    const badFmt = await exportDiagram({ spec: spec('lifecycle'), html: b.outputs[0].path, format: 'gif' });
    assert.equal(badFmt.exitCode, 64);
  } finally { rm(dir); }
});

test('renders_vietnamese_labels', async () => {
  const dir = mkOut();
  try {
    const b = await build({ spec: spec('architecture-vi'), outDir: dir });
    assert.equal(b.exitCode, 0, JSON.stringify(b.errors));
    assert.equal(path.basename(b.outputs[0].path), 'architecture-kien-truc-thanh-toan-don-hang.html');
    const html = fs.readFileSync(b.outputs[0].path, 'utf8');
    assert.ok(html.includes('Thanh toán đơn hàng'), 'HTML mất dấu tiếng Việt');
    assert.ok(html.includes('Cổng thanh toán'));
    const x = await exportDiagram({ spec: spec('architecture-vi'), html: b.outputs[0].path, format: 'svg', theme: 'light' });
    assert.equal(x.exitCode, 0, JSON.stringify(x.errors));
    const svg = fs.readFileSync(x.outputs[0].path, 'utf8');
    assert.ok(svg.includes('Thanh toán đơn hàng'), 'SVG mất dấu tiếng Việt');
    assert.ok(!svg.includes('�') && !html.includes('�'), 'ký tự thay thế U+FFFD');
  } finally { rm(dir); }
});

test('wrapper_commands_report_zero_blocked_for_all_fixtures', async () => {
  const dir = mkOut();
  try {
    const all = [...SUPPORTED_TYPES, 'architecture-vi'];
    for (const name of all) {
      const b = await build({ spec: spec(name), outDir: dir });
      assert.equal(b.exitCode, 0, name);
      assert.equal(b.blocked.node, 0, `build ${name}`);
      const x = await exportDiagram({ spec: spec(name), html: b.outputs[0].path, format: 'svg' });
      assert.equal(x.blocked.node, 0, `export ${name}`);
    }
  } finally { rm(dir); }
});

test('engine failures map to exit codes 5 and 6, never leave files', async (t) => {
  const dir = mkOut();
  try {
    const real = engineModule.runEngine;
    const ok = (stdout) => ({ code: 0, stdout, stderr: '', blocked: 0 });
    // validate bị guard chặn -> 6
    t.mock.method(engineModule, 'runEngine', async () => ({ code: 1, stdout: '', stderr: 'AGS_BLOCKED:https.get', blocked: 1 }));
    let r = await build({ spec: spec('tree'), outDir: dir });
    assert.equal(r.exitCode, 6);
    assert.deepEqual(workdirs(), [], 'mã 6: không sót thư mục tạm');
    assert.equal(r.blocked.node, 1);
    assert.equal(r.errors[0].code, 'E_POLICY_RUNTIME');
    // engine chết/treo -> 5
    engineModule.runEngine.mock.mockImplementation(async () => ({ code: 'TIMEOUT', stdout: '', stderr: '', blocked: 0 }));
    r = await build({ spec: spec('tree'), outDir: dir });
    assert.equal(r.exitCode, 5);
    assert.deepEqual(workdirs(), [], 'mã 5: không sót thư mục tạm');
    assert.equal(r.errors[0].code, 'E_ENGINE');
    // validate in rác không phải JSON -> 5
    engineModule.runEngine.mock.mockImplementation(async () => ({ code: 1, stdout: 'garbage', stderr: 'boom', blocked: 0 }));
    r = await build({ spec: spec('tree'), outDir: dir });
    assert.equal(r.exitCode, 5);
    assert.deepEqual(workdirs(), [], 'mã 5: không sót thư mục tạm');
    // validate đạt, render lỗi -> 5
    let step = 0;
    engineModule.runEngine.mock.mockImplementation(async (args) => {
      step += 1;
      if (args[0] === 'validate') return ok('{"ok":true}');
      return { code: 1, stdout: '', stderr: 'render failed', blocked: 0 };
    });
    r = await build({ spec: spec('tree'), outDir: dir });
    assert.equal(r.exitCode, 5);
    assert.deepEqual(workdirs(), [], 'mã 5: không sót thư mục tạm');
    assert.match(r.errors[0].message, /render failed/);
    // validate, render đạt nhưng check báo hỏng -> 5
    engineModule.runEngine.mock.mockImplementation(async (args, opts) => {
      if (args[0] === 'validate') return ok('{"ok":true}');
      if (args[0] === 'render') { fs.writeFileSync(args[3], '<html></html>'); return ok(''); }
      return { code: 1, stdout: '{"ok":false,"diagnostics":[{"code":"check/x","message":"xấu"}]}', stderr: '', blocked: 0 };
    });
    r = await build({ spec: spec('tree'), outDir: dir });
    assert.equal(r.exitCode, 5);
    assert.deepEqual(workdirs(), [], 'mã 5: không sót thư mục tạm');
    assert.equal(r.errors[0].code, 'check/x');
    // render ghi nhưng guard đã chặn lần gọi -> 6, không ra tệp
    engineModule.runEngine.mock.mockImplementation(async (args) => {
      if (args[0] === 'validate') return ok('{"ok":true}');
      if (args[0] === 'render') { fs.writeFileSync(args[3], '<html></html>'); return { code: 0, stdout: '', stderr: '', blocked: 2 }; }
      return ok('{"ok":true}');
    });
    r = await build({ spec: spec('tree'), outDir: dir });
    assert.equal(r.exitCode, 6);
    assert.deepEqual(workdirs(), [], 'mã 6: không sót thư mục tạm');
    assert.equal(r.blocked.node, 2);
    assert.deepEqual(listDir(dir), []);
    // engine export-svg không tạo tệp mà vẫn báo 0 -> 5
    engineModule.runEngine.mock.mockImplementation(async (args) => ok('{"ok":true}'));
    const html = path.join(dir, 'a.html');
    fs.writeFileSync(html, '<html></html>');
    const x = await exportDiagram({ spec: spec('tree'), html, format: 'svg' });
    assert.equal(x.exitCode, 5);
    assert.deepEqual(workdirs(), [], 'export mã 5: không sót thư mục tạm');
    engineModule.runEngine.mock.restore();
    assert.equal(engineModule.runEngine, real);
  } finally { rm(dir); }
});

test('slug_resolveOut_receipt_fieldPath', () => {
  assert.equal(slug('Kiến trúc thanh toán đơn hàng'), 'kien-truc-thanh-toan-don-hang');
  assert.equal(slug('  Đơn   Hàng!! (v2)  '), 'don-hang-v2');
  assert.equal(slug('日本語'), 'diagram');
  assert.equal(slug(''), 'diagram');
  assert.equal(slug(undefined), 'diagram');
  assert.equal(slug('a'.repeat(100)).length, 60);
  assert.equal(slug('x'.repeat(59) + ' y'), 'x'.repeat(59));
  const dir = mkOut();
  try {
    assert.equal(resolveOut(dir, 'foo', 'html'), path.join(dir, 'foo.html'));
    fs.writeFileSync(path.join(dir, 'foo.html'), 'x');
    assert.throws(() => resolveOut(dir, 'foo', 'html'), (e) => e.code === 'E_EXISTS');
    assert.throws(() => resolveOut(dir, '../evil', 'html'), (e) => e.code === 'E_NAME_INVALID');
    assert.throws(() => resolveOut(dir, 'a/b', 'html'), (e) => e.code === 'E_NAME_INVALID');
    assert.equal(resolveOut(dir, 'bar.html', 'html'), path.join(dir, 'bar.html'));
    const p = path.join(dir, 'f.txt');
    fs.writeFileSync(p, 'abc');
    assert.equal(sha256File(p), crypto.createHash('sha256').update('abc').digest('hex'));
  } finally { rm(dir); }
  const r = makeReceipt({ command: 'build' });
  assert.deepEqual(Object.keys(r), ['ok', 'command', 'engine', 'type', 'layout', 'outputs', 'warnings', 'errors', 'blocked', 'duration_ms']);
  assert.equal(r.ok, true);
  assert.equal(r.exitCode, 0);
  assert.ok(!JSON.stringify(r).includes('exitCode'));
  const bad = makeReceipt({ command: 'build', errors: [{ code: 'E', path: '', message: 'm' }], exitCode: 2 });
  assert.equal(bad.ok, false);
  assert.equal(fieldPath({ subject: { path: '/components/0' }, evidence: { keyword: 'required', missingProperty: 'id' } }), 'components[0].id');
  assert.equal(fieldPath({ subject: { path: '/meta/title' }, evidence: { keyword: 'type' } }), 'meta.title');
  assert.equal(fieldPath({ subject: { path: '' }, evidence: { keyword: 'required', missingProperty: 'meta' } }), 'meta');
  assert.equal(fieldPath({ subject: { diagramType: 'x' } }), '');
  assert.equal(fieldPath({}), '');
});

test('cli_build_export_exit_codes', () => {
  const cli = path.join(root, 'scripts', 'diagram.cjs');
  const run = (args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: standaloneEnv(), windowsHide: true });
  const dir = mkOut();
  try {
    const ok = run(['build', '--spec', spec('sequence'), '--out-dir', dir, '--name', 'seq', '--json']);
    assert.equal(ok.status, 0, ok.stderr);
    const rec = JSON.parse(ok.stdout);
    assert.equal(rec.ok, true);
    assert.equal(rec.command, 'build');
    assert.deepEqual(rec.outputs.map((o) => path.basename(o.path)), ['seq.html']);
    const again = run(['build', '--spec', spec('sequence'), '--out-dir', dir, '--name', 'seq', '--json']);
    assert.equal(again.status, 3);
    assert.equal(JSON.parse(again.stdout).errors[0].code, 'E_EXISTS');
    const bad = run(['build', '--spec', invalid('sequence'), '--out-dir', dir, '--json']);
    assert.equal(bad.status, 2);
    assert.equal(JSON.parse(bad.stdout).errors[0].path, 'participants[0].id');
    const exp = run(['export', '--spec', spec('sequence'), '--html', path.join(dir, 'seq.html'), '--format', 'svg', '--theme', 'both', '--json']);
    assert.equal(exp.status, 0, exp.stderr);
    assert.equal(JSON.parse(exp.stdout).outputs.length, 2);
    const human = run(['build', '--spec', spec('tree'), '--out-dir', dir, '--name', 'tr']);
    assert.equal(human.status, 0);
    assert.match(human.stdout, /tr\.html/);
    for (const args of [[], ['nope'], ['build'], ['build', '--spec', spec('tree'), '--bogus', 'x'], ['build', '--spec', spec('tree'), '--out-dir', dir, '--layout', 'zzz'],
      ['export', '--spec', spec('tree'), '--html', 'x.html', '--format', 'gif'], ['export', '--spec', spec('tree'), '--html', 'x.html', '--scale', '9'], ['export', '--spec', spec('tree'), '--html', 'x.html', '--theme', 'auto'], ['unknown-command', 'x']]) {
      const r = run(args);
      assert.equal(r.status, 64, `${args.join(' ')} -> ${r.status}`);
    }
    const elk = run(['build', '--spec', spec('tree'), '--out-dir', dir, '--layout', 'elk', '--json']); // ELK thật có từ TK7; chỉ architecture dùng được
    assert.equal(elk.status, 2);
    assert.equal(JSON.parse(elk.stdout).errors[0].code, 'E_LAYOUT_UNSUPPORTED');
    assert.ok(!listDir(dir).some((n) => n.startsWith('tree-')));
  } finally { rm(dir); }
});

test('cli_uses_AGS_DIAGRAM_OUT_only_when_out_dir_missing', () => {
  const cli = path.join(root, 'scripts', 'diagram.cjs');
  const dir = mkOut();
  const other = mkOut();
  try {
    const env = { ...standaloneEnv(), AGS_DIAGRAM_OUT: dir };
    const r = spawnSync(process.execPath, [cli, 'build', '--spec', spec('tree'), '--name', 'envout', '--json'], { encoding: 'utf8', env, windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(listDir(dir), ['envout.html']);
    const r2 = spawnSync(process.execPath, [cli, 'build', '--spec', spec('tree'), '--name', 'envout', '--out-dir', other, '--json'], { encoding: 'utf8', env, windowsHide: true });
    assert.equal(r2.status, 0, r2.stderr);
    assert.deepEqual(listDir(other), ['envout.html']);
    assert.deepEqual(listDir(dir), ['envout.html']);
  } finally { rm(dir); rm(other); }
});

test('build_keeps_receipt_when_workdir_cleanup_fails', async () => {
  const dir = mkOut();
  const real = fs.rmSync;
  let stuck = null;
  fs.rmSync = (p, o) => {
    if (!stuck && path.basename(String(p)).startsWith('diagram-design-') && !fs.existsSync(path.join(String(p), 'guard.log'))) { stuck = String(p); throw Object.assign(new Error('busy'), { code: 'EBUSY' }); }
    return real(p, o);
  };
  let r;
  try { r = await build({ spec: spec('tree'), outDir: dir, name: 'busy' }); } finally { fs.rmSync = real; }
  try {
    assert.ok(stuck, 'đã mô phỏng EBUSY ở thư mục tạm');
    assert.equal(r.ok, true);
    assert.equal(r.exitCode, 0);
    assert.equal(r.outputs.length, 1);
    assert.ok(fs.existsSync(r.outputs[0].path));
    assert.ok(r.warnings.some((w) => w.includes('Chưa xoá được thư mục tạm') && w.includes('EBUSY')), JSON.stringify(r.warnings));
    // Lượt lỗi cũng giữ biên nhận lỗi (không bị đè bởi lỗi dọn).
    stuck = null;
    fs.rmSync = (p, o) => {
      if (!stuck && path.basename(String(p)).startsWith('diagram-design-') && !fs.existsSync(path.join(String(p), 'guard.log'))) { stuck = String(p); throw Object.assign(new Error('busy'), { code: 'EBUSY' }); }
      return real(p, o);
    };
    let bad;
    try { bad = await build({ spec: invalid('tree'), outDir: dir, name: 'busy2' }); } finally { fs.rmSync = real; }
    assert.equal(bad.ok, false);
    assert.equal(bad.exitCode, 2);
  } finally {
    real(dir, { recursive: true, force: true });
    for (const n of workdirs()) real(path.join(os.tmpdir(), n), { recursive: true, force: true });
  }
});
