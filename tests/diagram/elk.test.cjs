'use strict';
// agent-graph-studio:SPR-01, TK7 — ELK dàn trang cho architecture lớn (FR6.1, FR6.2, SC5).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { usePrivateTmp } = require('./private-tmp.cjs');

const PRIVATE_TMP = usePrivateTmp('elk');
test.after(() => PRIVATE_TMP.cleanup());

const fx = path.join(__dirname, 'fixtures');
const { build } = require('../../scripts/diagram/build.cjs');
const elk = require('../../scripts/diagram/lib/elk-layout.cjs');

const load = (name) => JSON.parse(fs.readFileSync(path.join(fx, `${name}.json`), 'utf8'));
const specPath = (name) => path.join(fx, `${name}.json`);
const mkOut = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tk7-out-'));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });

// Khoảng cách tối thiểu giữa hai hộp (âm = chồng); renderer Archify đòi ≥ 8 px.
function gap(a, b) {
  const dx = Math.max(a.pos[0] - (b.pos[0] + b.size[0]), b.pos[0] - (a.pos[0] + a.size[0]));
  const dy = Math.max(a.pos[1] - (b.pos[1] + b.size[1]), b.pos[1] - (a.pos[1] + a.size[1]));
  return Math.max(dx, dy);
}

test('uses_elk_above_threshold', async () => {
  const spec = load('architecture-25');
  assert.ok(spec.components.length > elk.ELK_NODE_THRESHOLD);
  const laid = await elk.layoutWithElk(spec, {});
  assert.equal(laid.layout, undefined, 'khoá layout phải bị xoá để renderer dùng pos');
  assert.equal(laid.components.length, 25);
  for (const c of laid.components) {
    assert.ok(c.pos.length === 2 && c.pos.every(Number.isInteger), `${c.id} pos`);
    assert.ok(c.size[0] > 0 && c.size[1] > 0, `${c.id} size`);
  }
  for (let i = 0; i < laid.components.length; i += 1) {
    for (let j = i + 1; j < laid.components.length; j += 1) {
      assert.ok(gap(laid.components[i], laid.components[j]) >= 8, `${laid.components[i].id} / ${laid.components[j].id} cách < 8 px (ngưỡng Archify)`);
    }
  }
  assert.deepEqual(laid.connections, spec.connections, 'không lấy đường đi cạnh');
  assert.ok(spec.layout && !spec.components[0].pos, 'đặc tả vào không bị sửa tại chỗ');

  const dir = mkOut();
  try {
    const r = await build({ spec: specPath('architecture-25'), outDir: dir });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.layout, 'elk');
    assert.deepEqual(r.warnings, []);
    assert.equal(r.outputs.length, 1);
    assert.match(fs.readFileSync(r.outputs[0].path, 'utf8').slice(0, 200), /<html/i);
    // ngưỡng: đặc tả nhỏ không dùng ELK; --layout archify tắt ELK; --layout elk ép ELK
    const small = await build({ spec: specPath('architecture'), outDir: dir });
    assert.equal(small.layout, 'archify-auto');
    const forcedOff = await build({ spec: specPath('architecture-25'), outDir: dir, name: 'off', layout: 'archify' });
    assert.equal(forcedOff.layout, 'archify-auto');
    const forcedOn = await build({ spec: specPath('architecture'), outDir: dir, name: 'on', layout: 'elk' });
    assert.equal(forcedOn.layout, 'elk', JSON.stringify(forcedOn.errors));
  } finally { rm(dir); }
});

test('terminates_elk_on_timeout', async () => {
  let worker = null;
  await assert.rejects(
    elk.layoutWithElk(load('architecture-25'), { timeoutMs: 1, onWorker: (w) => { worker = w; } }),
    (e) => e.code === 'E_ELK_TIMEOUT',
  );
  assert.ok(worker, 'đã tạo worker');
  await new Promise((resolve) => { if (worker.threadId === -1) resolve(); else worker.once('exit', resolve); });
  assert.equal(worker.threadId, -1, 'worker phải đã bị terminate trước khi layout xong');

  const dir = mkOut();
  try {
    const r = await build({ spec: specPath('architecture-25'), outDir: dir, elkTimeoutMs: 1 });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.layout, 'archify-auto');
    assert.equal(r.warnings.length, 1);
    assert.match(r.warnings[0], /^ELK .*quá hạn.*; dùng dàn trang Archify$/);
    assert.equal(r.outputs.length, 1);
    assert.ok(fs.existsSync(r.outputs[0].path));
  } finally { rm(dir); }
});

test('falls_back_when_archify_rejects_elk', async () => {
  const dir = mkOut();
  try {
    // toạ độ ELK giả: mọi thành phần chồng lên nhau tại [0,0] -> validate báo layout/component-overlap
    const overlapping = async (spec) => {
      const copy = JSON.parse(JSON.stringify(spec));
      delete copy.layout;
      for (const c of copy.components) { c.pos = [0, 0]; c.size = [120, 60]; }
      return copy;
    };
    const r = await build({ spec: specPath('architecture-25'), outDir: dir, elkLayout: overlapping });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.layout, 'archify-auto');
    assert.equal(r.warnings.length, 1);
    assert.match(r.warnings[0], /^ELK bị Archify từ chối.*; dùng dàn trang Archify$/);
    assert.equal(r.outputs.length, 1);
    assert.ok(fs.existsSync(r.outputs[0].path));
    assert.deepEqual(fs.readdirSync(dir), [path.basename(r.outputs[0].path)]);

    const broken = async () => { throw new elk.ElkError('E_ELK_FAILED', 'lỗi: giả'); };
    const r2 = await build({ spec: specPath('architecture-25'), outDir: dir, name: 'b', elkLayout: broken });
    assert.equal(r2.layout, 'archify-auto');
    assert.match(r2.warnings[0], /^ELK lỗi: giả; dùng dàn trang Archify$/);
  } finally { rm(dir); }
});

test('falls_back_without_layout_key_in_spec', async () => {
  const dir = mkOut();
  try {
    const spec = load('architecture-25');
    delete spec.layout; // không layout, không pos: lần dựng lùi phải tự thêm layout auto
    const file = path.join(dir, 'in.json');
    fs.writeFileSync(file, JSON.stringify(spec));
    const r = await build({ spec: file, outDir: path.join(dir, 'out'), elkTimeoutMs: 1 });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.equal(r.layout, 'archify-auto');
  } finally { rm(dir); }
});

test('rejects_elk_for_non_architecture', async () => {
  const dir = mkOut();
  try {
    const r = await build({ spec: specPath('tree'), outDir: dir, layout: 'elk' });
    assert.equal(r.ok, false);
    assert.equal(r.exitCode, 2);
    assert.equal(r.errors[0].code, 'E_LAYOUT_UNSUPPORTED');
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally { rm(dir); }
});

test('elk_worker_opens_no_socket_and_spawns_nothing', async () => {
  const log = path.join(PRIVATE_TMP.dir, 'spy.log');
  process.env.AGS_TEST_SECRET_LIKE = 'must-not-leak'; // lớp bọc có biến này; worker không được thừa hưởng
  try {
    const laid = await elk.layoutWithElk(load('architecture-25'), {
      workerExecArgv: ['--require', path.join(__dirname, 'elk-spy.cjs')], workerEnv: { ELK_SPY_LOG: log },
    });
    assert.equal(laid.components.length, 25, 'layout vẫn chạy được dưới móc chặn');
  } finally { delete process.env.AGS_TEST_SECRET_LIKE; }
  const lines = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
  assert.ok(lines.includes('hook-loaded'), 'móc phải chạy trong worker (đối chứng)');
  assert.deepEqual(lines.filter((l) => l.startsWith('env:')), ['env:ELK_SPY_LOG|count:1'], 'worker chỉ có đúng biến được truyền');
  assert.deepEqual(lines.filter((l) => l.startsWith('blocked:')), [], 'worker không được mở socket hay spawn');
  const bare = new Set(lines.filter((l) => l.startsWith('load:')).map((l) => l.slice(5)));
  assert.ok(!bare.has('web-worker'), 'nhánh require("web-worker") của ELK không được chạy');
  for (const name of bare) assert.match(name, /^(node:)?(worker_threads|path)$/, `worker nạp mô-đun trần ngoài danh sách: ${name}`);
});

test('elk_worker_source_requires_only_allowed_modules', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'diagram', 'lib', 'elk-worker.cjs'), 'utf8').replace(/^\s*\/\/.*$/gm, ''); // bỏ dòng chú thích
  const requires = [...src.matchAll(/require\(([^)]*)\)/g)].map((m) => m[1]);
  assert.deepEqual(requires, ["'node:worker_threads'", "'node:path'", 'ELK_BUNDLE']);
  assert.match(src, /'vendor', 'floorplan', 'skills', 'floorplan', 'assets', 'vendor', 'elk\.bundled\.js'/);
  assert.doesNotMatch(src, /\b(readFile|writeFile|fs\.|net\.|http|spawn|exec|fetch|workerUrl)/);
});

test('graph_builder_nests_boundaries_and_skips_dangling_edges', () => {
  const spec = {
    components: [
      { id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' },
      { id: 'd', label: 'D', size: [200, 80] },
    ],
    boundaries: [
      { kind: 'region', label: 'Outer', wraps: ['a', 'b', 'c'] },
      { kind: 'region', label: 'Inner', wraps: ['a', 'b'] },
      { kind: 'region', label: 'Empty', wraps: ['zzz'] },
    ],
    connections: [{ from: 'a', to: 'b' }, { from: 'a', to: 'nope' }],
  };
  const g = elk.buildElkGraph(spec);
  const ids = (n) => (n.children || []).map((x) => x.id).sort();
  assert.deepEqual(ids(g), ['b:0', 'c:d']);
  const outer = g.children.find((x) => x.id === 'b:0');
  assert.deepEqual(ids(outer), ['b:1', 'c:c']);
  assert.deepEqual(ids(outer.children.find((x) => x.id === 'b:1')), ['c:a', 'c:b']);
  assert.equal(g.edges.length, 1);
  const d = g.children.find((x) => x.id === 'c:d');
  assert.deepEqual([d.width, d.height], [200, 80]);
  assert.throws(() => elk.applyElkResult(spec, { children: [] }), (e) => e.code === 'E_ELK_FAILED');
});
