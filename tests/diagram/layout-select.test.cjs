'use strict';
// agent-graph-studio:SPR-01, TK7 vòng sửa 1 — chọn dàn trang dùng chung build/export (RF1-RF4).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { usePrivateTmp } = require('./private-tmp.cjs');

const PRIVATE_TMP = usePrivateTmp('layout-select');
test.after(() => PRIVATE_TMP.cleanup());

const fx = path.join(__dirname, 'fixtures');
const { build } = require('../../scripts/diagram/build.cjs');
const { exportDiagram } = require('../../scripts/diagram/export.cjs');
const elk = require('../../scripts/diagram/lib/elk-layout.cjs');
const { wantsElk } = require('../../scripts/diagram/lib/layout-select.cjs');

const load = (name) => JSON.parse(fs.readFileSync(path.join(fx, `${name}.json`), 'utf8'));
const specPath = (name) => path.join(fx, `${name}.json`);
const mkOut = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tk7b-out-'));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
const clone = (o) => JSON.parse(JSON.stringify(o));

// RF1: bản lùi luôn là Archify-auto, kể cả khi đặc tả gốc là grid hoặc xếp tay.
test('fallback_is_always_archify_auto_even_for_grid_or_pos_specs', async () => {
  const dir = mkOut();
  try {
    const grid = load('architecture-25');
    grid.layout = { mode: 'grid', cols: 5 };
    const placed = load('architecture-25');
    delete placed.layout;
    placed.components.forEach((c, i) => { c.pos = [40 + (i % 5) * 220, 40 + Math.floor(i / 5) * 140]; });
    for (const [name, spec] of [['grid', grid], ['placed', placed]]) {
      const file = path.join(dir, `${name}.json`);
      fs.writeFileSync(file, JSON.stringify(spec));
      const r = await build({ spec: file, outDir: path.join(dir, name), layout: 'elk', elkTimeoutMs: 1 });
      assert.equal(r.ok, true, `${name}: ${JSON.stringify(r.errors)}`);
      assert.equal(r.layout, 'archify-auto', name);
      assert.match(r.warnings[0], /^ELK .*; dùng dàn trang Archify$/, name);
    }
  } finally { rm(dir); }
});

// RF2: ngưỡng chỉ tự bật ELK cho đặc tả để Archify tự xếp; --layout elk tường minh vẫn ép.
test('auto_threshold_does_not_override_hand_placed_or_grid_specs', async () => {
  const auto = load('architecture-25');
  assert.equal(wantsElk('architecture', auto, 'auto'), true);
  const noLayout = clone(auto); delete noLayout.layout;
  assert.equal(wantsElk('architecture', noLayout, 'auto'), true);
  const grid = clone(auto); grid.layout = { mode: 'grid' };
  assert.equal(wantsElk('architecture', grid, 'auto'), false);
  assert.equal(wantsElk('architecture', grid, 'elk'), true);
  const pos = clone(noLayout); pos.components[0].pos = [0, 0];
  assert.equal(wantsElk('architecture', pos, 'auto'), false);
  assert.equal(wantsElk('architecture', auto, 'archify'), false);
  assert.equal(wantsElk('tree', auto, 'auto'), false);
  const dir = mkOut();
  try {
    const file = path.join(dir, 'grid.json');
    fs.writeFileSync(file, JSON.stringify(grid));
    const neverCalled = async () => { throw new Error('ELK không được gọi cho đặc tả grid ở chế độ auto'); };
    const r = await build({ spec: file, outDir: path.join(dir, 'o'), elkLayout: neverCalled });
    assert.equal(r.layout, 'archify-grid', JSON.stringify(r.errors));
    assert.deepEqual(r.warnings.filter((w) => w.startsWith('ELK')), []);
  } finally { rm(dir); }
});

// RF3: build và export dùng cùng bộ chọn dàn trang -> SVG khớp HTML.
test('export_uses_same_elk_layout_as_build', async () => {
  const dir = mkOut();
  try {
    const b = await build({ spec: specPath('architecture-25'), outDir: dir, name: 'big' });
    assert.equal(b.layout, 'elk');
    const e = await exportDiagram({ spec: specPath('architecture-25'), html: b.outputs[0].path, format: 'svg' });
    assert.equal(e.ok, true, JSON.stringify(e.errors));
    assert.equal(e.layout, 'elk');
    const rects = (text) => [...text.matchAll(/<rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)"[^>]*data-animate="node"/g)].map((m) => m.slice(1, 5).join(','));
    const fromHtml = rects(fs.readFileSync(b.outputs[0].path, 'utf8'));
    const fromSvg = rects(fs.readFileSync(e.outputs[0].path, 'utf8'));
    assert.equal(fromHtml.length, 25);
    assert.deepEqual(fromSvg, fromHtml, 'toạ độ nút SVG phải khớp HTML');

    const a = await exportDiagram({ spec: specPath('architecture-25'), html: b.outputs[0].path, format: 'svg', theme: 'dark', layout: 'archify' });
    assert.equal(a.ok, true, JSON.stringify(a.errors));
    assert.equal(a.layout, 'archify-auto');

    const bad = await exportDiagram({ spec: specPath('tree'), html: b.outputs[0].path, format: 'svg', layout: 'elk' });
    assert.equal(bad.exitCode, 2);
    assert.equal(bad.errors[0].code, 'E_LAYOUT_UNSUPPORTED');
    const worse = await exportDiagram({ spec: specPath('tree'), html: b.outputs[0].path, format: 'svg', layout: 'zzz' });
    assert.equal(worse.exitCode, 64);

    const second = path.join(dir, 'big2.html'); // tên SVG khác, tránh E_EXISTS với các ảnh trên
    fs.copyFileSync(b.outputs[0].path, second);
    const f = await exportDiagram({ spec: specPath('architecture-25'), html: second, format: 'svg', theme: 'both', elkTimeoutMs: 1 });
    assert.equal(f.ok, true, JSON.stringify(f.errors));
    assert.equal(f.layout, 'archify-auto');
    assert.match(f.warnings[0], /^ELK .*; dùng dàn trang Archify$/);
  } finally { rm(dir); }
});

test('cli_export_accepts_layout_flag', () => {
  const { spawnSync } = require('node:child_process');
  const { standaloneEnv } = require('../standalone-env.cjs');
  const cli = path.join(__dirname, '..', '..', 'scripts', 'diagram.cjs');
  const r = spawnSync(process.execPath, [cli, 'export', '--spec', specPath('tree'), '--html', 'x.html', '--layout', 'elk', '--json'], { encoding: 'utf8', env: standaloneEnv() });
  assert.equal(r.status, 2);
  assert.equal(JSON.parse(r.stdout).errors[0].code, 'E_LAYOUT_UNSUPPORTED');
});

// RF4: ngắt ELK đang chạy thật (đồ thị nặng), không chỉ ngắt trước khi nạp bundle.
test('terminates_elk_while_laying_out_a_heavy_graph', async () => {
  const n = 3000;
  const heavy = { components: [], connections: [] };
  for (let i = 0; i < n; i += 1) heavy.components.push({ id: `n${i}`, type: 'backend', label: `N${i}` });
  for (let i = 0; i < n * 3; i += 1) heavy.connections.push({ from: `n${(i * 7) % n}`, to: `n${(i * 13 + 1) % n}` });
  let worker = null;
  const t0 = Date.now();
  await assert.rejects(elk.layoutWithElk(heavy, { timeoutMs: 500, onWorker: (w) => { worker = w; } }), (e) => e.code === 'E_ELK_TIMEOUT');
  const rejectedAfter = Date.now() - t0;
  assert.ok(rejectedAfter >= 500 && rejectedAfter < 3000, `từ chối sau ${rejectedAfter} ms`);
  await new Promise((resolve) => { if (worker.threadId === -1) resolve(); else worker.once('exit', resolve); });
  assert.ok(Date.now() - t0 < 5000, 'worker phải thoát ngay sau hạn');
  assert.equal(worker.threadId, -1);
});
