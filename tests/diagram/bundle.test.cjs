'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { usePrivateTmp } = require('./private-tmp.cjs');
const { standaloneEnv } = require('../standalone-env.cjs');
const { build } = require('../../scripts/diagram/build.cjs');
const policy = require('../../scripts/diagram/lib/policy.cjs');
const { checkHtml, executableInlineScripts } = policy;

const tmp = usePrivateTmp('bundle');
test.after(() => tmp.cleanup());

const cliPath = path.resolve(__dirname, '../../scripts/diagram.cjs');
const cli = (...args) => spawnSync(process.execPath, [cliPath, 'bundle', ...args], {
  cwd: tmp.dir, env: standaloneEnv(), encoding: 'utf8',
});
const bundle = (opts) => require('../../scripts/diagram/bundle.cjs').bundle(opts);
const sha256 = (value, encoding = 'hex') => crypto.createHash('sha256').update(value).digest(encoding);
const bundleWorkdirs = () => fs.readdirSync(tmp.dir).filter((name) => name.startsWith('diagram-design-bundle-'));

function fixture() {
  const dir = fs.mkdtempSync(path.join(tmp.dir, 'case-'));
  const diagram = '<!doctype html><title>Diagram</title>';
  fs.writeFileSync(path.join(dir, 'a.html'), diagram, 'utf8');
  fs.writeFileSync(path.join(dir, 'b.html'), diagram, 'utf8');
  const data = {
    schema_version: 1,
    title: 'Đối chiếu quy trình',
    subtitle: 'Hai chế độ làm việc',
    tabs: [
      { id: 'standard', label: 'Chuẩn', kind: 'diagram', src: 'a.html' },
      { id: 'autopilot', label: 'Autopilot', kind: 'diagram', src: 'b.html' },
      {
        id: 'compare', label: 'So sánh', kind: 'table',
        columns: ['Điểm', 'Chuẩn', 'Autopilot'],
        legend: [{ tone: 'human', label: 'Người phải vào' }, { tone: 'agent', label: 'Agent tự làm' }],
        filter: { label: 'Chỉ hiện dòng khác' },
        rows: [
          { diff: true, cells: ['Cổng 2', { text: 'Người ký', tone: 'human' }, { text: 'Tier 4 ký', tone: 'agent' }] },
          { cells: ['Kiểm tra', 'Có', 'Có'] },
          { diff: false, cells: ['Biên nhận', 'Có', 'Có'] },
        ],
      },
    ],
  };
  const manifest = path.join(dir, 'bundle.json');
  const save = () => fs.writeFileSync(manifest, JSON.stringify(data), 'utf8');
  save();
  return { dir, data, manifest, save };
}

function assertManifestError(receipt, field) {
  assert.equal(receipt.exitCode, 2, JSON.stringify(receipt.errors));
  assert.ok(receipt.errors.some((error) => error.code === 'E_MANIFEST' && error.path === field), JSON.stringify(receipt.errors));
  assert.deepEqual(receipt.outputs, []);
}

function assertScriptCsp(html) {
  const csp = /<head>\s*<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  const scripts = executableInlineScripts(html);
  assert.equal(scripts.length, 1);
  const hash = sha256(scripts[0], 'base64');
  assert.match(csp, /default-src 'none'/);
  assert.equal(csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src ')),
    `script-src 'sha256-${hash}'`);
  assert.deepEqual(checkHtml(html, { extraScriptHashes: [hash] }), []);
}

test('bundles two diagrams and a comparison table into one checked HTML page', async () => {
  const { dir, manifest } = fixture();
  const receipt = await bundle({ manifest });
  assert.equal(receipt.exitCode, 0, JSON.stringify(receipt.errors));
  assert.equal(receipt.command, 'bundle');
  assert.equal(receipt.type, 'bundle');
  assert.equal(receipt.outputs.length, 1);
  const [out] = receipt.outputs;
  assert.equal(out.path, path.join(dir, 'index.html'));
  const bytes = fs.readFileSync(out.path);
  assert.equal(out.sha256, sha256(bytes));
  assert.equal(out.bytes, bytes.length);
  const html = bytes.toString('utf8');
  assert.equal([...html.matchAll(/<button\b[^>]*\brole="tab"/g)].length, 3);
  assert.equal([...html.matchAll(/<section\b[^>]*\brole="tabpanel"/g)].length, 3);
  assert.match(html, /aria-selected="true"[^>]*aria-controls="p-standard"/);
  const frames = [...html.matchAll(/<iframe\b[^>]*>/g)].map(([tag]) => tag);
  assert.deepEqual(frames.map((tag) => /\ssrc="([^"]+)"/.exec(tag)?.[1]), ['a.html', 'b.html']);
  assert.deepEqual(frames.map((tag) => /\ssandbox="([^"]*)"/.exec(tag)?.[1]), ['allow-scripts', 'allow-scripts']);
  const tbody = /<tbody>([\s\S]*?)<\/tbody>/.exec(html)[1];
  assert.equal([...tbody.matchAll(/<tr\b/g)].length, 3);
  assert.equal([...tbody.matchAll(/data-diff="1"/g)].length, 1);
  assert.equal([...tbody.matchAll(/data-diff="0"/g)].length, 2);
  assert.match(tbody, /class="t-human"/);
  assert.match(tbody, /class="t-agent"/);
  assert.match(html, /type="checkbox"/);
  assertScriptCsp(html);

  const repeated = await bundle({ manifest });
  assert.equal(repeated.exitCode, 3);
  assert.equal(repeated.errors[0].code, 'E_EXISTS');
  assert.equal(sha256(fs.readFileSync(out.path)), out.sha256);
});

test('bundle_example_manifest_reproduces_page', async () => {
  const examples = path.resolve(__dirname, '../../skills/diagram-design/examples');
  const outDir = fs.mkdtempSync(path.join(tmp.dir, 'example-'));
  const diagram = await build({ spec: path.join(examples, 'workflow-swimlane-gates.json'), outDir });
  assert.equal(diagram.exitCode, 0, JSON.stringify(diagram.errors));

  const manifest = path.join(outDir, 'bundle-example.json');
  fs.copyFileSync(path.join(examples, 'bundle-example.json'), manifest);
  const { tabs } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const { rows } = tabs.find((tab) => tab.id === 'compare');
  const receipt = await bundle({ manifest });
  assert.equal(receipt.exitCode, 0, JSON.stringify(receipt.errors));
  assert.equal(receipt.ok, true);

  const html = fs.readFileSync(receipt.outputs[0].path, 'utf8');
  assert.equal([...html.matchAll(/<button\b[^>]*\brole="tab"/g)].length, 3);
  const sources = [...html.matchAll(/<iframe\b[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1]);
  const source = path.basename(diagram.outputs[0].path);
  assert.deepEqual(sources, [source, source]);
  const tbody = /<tbody>([\s\S]*?)<\/tbody>/.exec(html);
  assert.ok(tbody, 'comparison table body');
  assert.equal([...tbody[1].matchAll(/<tr\b/g)].length, rows.length);
  assert.equal([...tbody[1].matchAll(/data-diff="1"/g)].length, rows.filter((row) => row.diff === true).length);
});

test('preserves a pre-existing output and reports invalid output names', async () => {
  const { dir, manifest } = fixture();
  const dest = path.join(dir, 'index.html');
  fs.writeFileSync(dest, 'Pre-existing bundle', 'utf8');
  const digest = sha256(fs.readFileSync(dest));
  const repeated = await bundle({ manifest });
  assert.equal(repeated.exitCode, 3);
  assert.equal(repeated.errors[0].code, 'E_EXISTS');
  assert.equal(sha256(fs.readFileSync(dest)), digest);
  const invalid = await bundle({ manifest, name: '../index' });
  assert.equal(invalid.exitCode, 2);
  assert.equal(invalid.errors[0].code, 'E_NAME_INVALID');
});

test('returns exit 6 and leaves no output when checkHtml rejects the page', async (t) => {
  const { dir, manifest } = fixture();
  const rejection = { code: 'E_REMOTE_REF', message: 'Generated page rejected by policy' };
  const check = t.mock.method(policy, 'checkHtml', () => [rejection]);
  const receipt = await bundle({ manifest });
  assert.equal(check.mock.callCount(), 1);
  assert.equal(receipt.exitCode, 6);
  assert.deepEqual(receipt.errors, [{ ...rejection, path: '' }]);
  assert.deepEqual(receipt.outputs, []);
  assert.equal(fs.existsSync(path.join(dir, 'index.html')), false);
  assert.deepEqual(bundleWorkdirs(), []);
});

test('cleans temporary bundle directories after success and a collision during copy', async (t) => {
  const { dir, manifest } = fixture();
  const success = await bundle({ manifest });
  assert.equal(success.exitCode, 0, JSON.stringify(success.errors));
  assert.deepEqual(bundleWorkdirs(), []);

  const dest = path.join(dir, 'contended.html');
  const copyFileSync = fs.copyFileSync;
  const copy = t.mock.method(fs, 'copyFileSync', (source, target, mode) => {
    assert.equal(target, dest);
    assert.deepEqual(bundleWorkdirs(), [path.basename(path.dirname(source))]);
    fs.writeFileSync(target, 'Concurrent output', { flag: 'wx' });
    return copyFileSync(source, target, mode);
  });
  const failure = await bundle({ manifest, name: 'contended' });
  assert.equal(copy.mock.callCount(), 1);
  assert.equal(failure.exitCode, 3, JSON.stringify(failure.errors));
  assert.equal(failure.errors[0].code, 'E_EXISTS');
  assert.equal(fs.readFileSync(dest, 'utf8'), 'Concurrent output');
  assert.deepEqual(bundleWorkdirs(), []);
});

test('reports invalid manifest fields by path', async (t) => {
  const cases = [
    ['parent traversal', 'tabs[0].src', (d) => { d.tabs[0].src = '../a.html'; }],
    ['absolute source', 'tabs[0].src', (d, dir) => { d.tabs[0].src = path.join(dir, 'a.html'); }],
    ['remote source', 'tabs[0].src', (d) => { d.tabs[0].src = 'https://x/a.html'; }],
    ['wrong extension', 'tabs[0].src', (d) => { d.tabs[0].src = 'a.svg'; }],
    ['missing source', 'tabs[0].src', (d) => { d.tabs[0].src = 'missing.html'; }],
    ['directory source', 'tabs[0].src', (d, dir) => { d.tabs[0].src = 'folder.html'; fs.mkdirSync(path.join(dir, 'folder.html')); }],
    ['source matches destination', 'tabs[0].src', (d, dir) => { d.tabs[0].src = 'index.html'; fs.writeFileSync(path.join(dir, 'index.html'), 'existing'); }],
    ['uppercase id', 'tabs[0].id', (d) => { d.tabs[0].id = 'Standard'; }],
    ['id with a space', 'tabs[0].id', (d) => { d.tabs[0].id = 'the standard'; }],
    ['duplicate id', 'tabs[1].id', (d) => { d.tabs[1].id = d.tabs[0].id; }],
    ['named color', 'theme.accent', (d) => { d.theme = { accent: 'red' }; }],
    ['unsupported tone', 'tabs[2].rows[0].cells[1].tone', (d) => { d.tabs[2].rows[0].cells[1].tone = 'boss'; }],
    ['raw HTML fragment', 'tabs[0].note[0].type', (d) => { d.tabs[0].note = [{ type: 'html', text: '<b>' }]; }],
    ['unknown root key', 'extra', (d) => { d.extra = true; }],
    ['unknown tab key', 'tabs[0].extra', (d) => { d.tabs[0].extra = true; }],
    ['unknown fragment key', 'footer[0].extra', (d) => { d.footer = [{ type: 'text', text: 'X', extra: true }]; }],
    ['unknown cell key', 'tabs[2].rows[0].cells[1].extra', (d) => { d.tabs[2].rows[0].cells[1].extra = true; }],
    ['schema version', 'schema_version', (d) => { d.schema_version = 2; }],
    ['cell count', 'tabs[2].rows[0].cells', (d) => { d.tabs[2].rows[0].cells.pop(); }],
    ['long legend label', 'tabs[2].legend[0].label', (d) => { d.tabs[2].legend[0].label = 'x'.repeat(201); }],
    ['too many legend items', 'tabs[2].legend', (d) => { d.tabs[2].legend = Array(13).fill({ tone: 'human', label: 'Người' }); }],
    ['long column', 'tabs[2].columns[0]', (d) => { d.tabs[2].columns[0] = 'x'.repeat(201); }],
    ['long string cell', 'tabs[2].rows[0].cells[0]', (d) => { d.tabs[2].rows[0].cells[0] = 'x'.repeat(2001); }],
    ['long styled cell text', 'tabs[2].rows[0].cells[1].text', (d) => { d.tabs[2].rows[0].cells[1].text = 'x'.repeat(2001); }],
    ['long filter label', 'tabs[2].filter.label', (d) => { d.tabs[2].filter.label = 'x'.repeat(201); }],
  ];
  for (const [label, field, change] of cases) {
    await t.test(label, async () => {
      const { dir, data, manifest, save } = fixture();
      change(data, dir);
      save();
      assertManifestError(await bundle({ manifest }), field);
    });
  }
});

test('accepts table text and legend items at their limits', async () => {
  const { data, manifest, save } = fixture();
  const table = data.tabs[2];
  const label = 'x'.repeat(200);
  const text = 'x'.repeat(2000);
  table.legend = Array(12).fill({ tone: 'human', label });
  table.columns[0] = label;
  table.filter.label = label;
  table.rows[0].cells[0] = text;
  table.rows[0].cells[1].text = text;
  save();
  const receipt = await bundle({ manifest });
  assert.equal(receipt.exitCode, 0, JSON.stringify(receipt.errors));
});

test('reports multiple independent manifest errors in one receipt', async () => {
  const { data, manifest, save } = fixture();
  data.schema_version = 2;
  data.tabs[0].src = 'missing.html';
  save();
  const receipt = await bundle({ manifest });
  for (const field of ['schema_version', 'tabs[0].src']) assertManifestError(receipt, field);
});

test('rejects a source path through a junction', async () => {
  const { dir, data, manifest, save } = fixture();
  const outside = fixture().dir;
  const link = path.join(dir, 'link');
  fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.ok(fs.statSync(path.join(link, 'a.html')).isFile());
  // Khuôn tên nguồn chặn dấu gạch chéo trước khi kiểm tra đường dẫn thực.
  data.tabs[0].src = 'link/a.html';
  save();
  assertManifestError(await bundle({ manifest }), 'tabs[0].src');
});

test('rejects a symlinked HTML file outside the output directory', async (t) => {
  const { dir, data, manifest, save } = fixture();
  const outside = path.join(fixture().dir, 'a.html');
  try {
    fs.symlinkSync(outside, path.join(dir, 's.html'), 'file');
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS', 'ENOTSUP'].includes(error.code)) throw error;
    // Windows có thể yêu cầu quyền tạo liên kết tệp.
    t.skip(`File symlinks unavailable (${error.code})`);
    return;
  }
  data.tabs[0].src = 's.html';
  save();
  assertManifestError(await bundle({ manifest }), 'tabs[0].src');
});

test('escapes manifest text and keeps exactly one executable script', async () => {
  const { data, manifest, save } = fixture();
  const raw = `<script>alert(1)</script> " onmouseover="x & 'y'`;
  const escaped = '&lt;script&gt;alert(1)&lt;/script&gt; &quot; onmouseover=&quot;x &amp; &#39;y&#39;';
  data.title = raw;
  data.tabs[0].label = raw;
  data.tabs[0].note = ['text', 'bold', 'human', 'code'].map((type) => ({ type, text: raw }));
  data.tabs[2].rows[0].cells[0] = raw;
  save();
  const receipt = await bundle({ manifest });
  assert.equal(receipt.exitCode, 0, JSON.stringify(receipt.errors));
  const html = fs.readFileSync(receipt.outputs[0].path, 'utf8');
  assert.ok(!html.includes(raw));
  for (const fragment of [
    `<h1>${escaped}</h1>`, `title="${escaped}"`, `<div class="note">${escaped}`, `<b>${escaped}</b>`,
    `<b class="h">${escaped}</b>`, `<code>${escaped}</code>`, `<td>${escaped}</td>`,
  ]) assert.ok(html.includes(fragment), fragment);
  assertScriptCsp(html);
});

test('CLI reports E_USAGE when --manifest is missing', () => {
  const result = cli();
  assert.equal(result.status, 64, result.error?.message || result.stderr);
  assert.match(result.stderr, /--manifest/);
  const json = cli('--json');
  assert.equal(json.status, 64, json.error?.message || json.stderr);
  assert.equal(JSON.parse(json.stdout).errors[0].code, 'E_USAGE');
});

test('CLI writes a JSON receipt for --manifest and supports output options', () => {
  const { dir, manifest } = fixture();
  const outDir = fixture().dir;
  for (const [args, dest] of [
    [[], path.join(dir, 'index.html')],
    [['--out-dir', outDir, '--name', 'comparison'], path.join(outDir, 'comparison.html')],
  ]) {
    const result = cli('--manifest', manifest, ...args, '--json');
    assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.ok, true);
    assert.equal(receipt.outputs[0].path, dest);
  }
});
