'use strict';
// TK2 (SPR-01): kiểm kê vendor/ — mọi tệp có trong manifest với sha256 khớp, không đường cấm FR7.1.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..', '..');
const vendorDir = path.join(root, 'vendor');
const manifestPath = path.join(vendorDir, 'MANIFEST.json');

// Tệp trong vendor/ không cần có mặt trong manifest.
const META = new Set(['MANIFEST.json', 'README.md', 'NOTICE.md']);

// Danh sách cấm FR7.1 (tính từ gốc repo upstream; tiền tố kết thúc bằng '/').
const FORBIDDEN = [
  'archify/modules/code-analysis/',
  'archify/pr/',
  'archify-pr/',
  'archify/bin/preview.mjs',
  'archify/bin/delivery-update.mjs',
  'archify/scripts/delivery-update-child.mjs',
  'archify/scripts/check-update.mjs',
  'archify/scripts/update-contract.mjs',
  'archify/assets/serve.mjs',
  'archify/scripts/lib/claudemd.mjs',
  'archify/references/explainer-authoring.md',
  'archify/references/',
  'archify/SKILL.md',
  'archify/test/update-notice.test.mjs',
  'test/update-notice.test.mjs',
  'tools/contributor-cards/github.mjs',
  'archify/tools/contributor-cards/github.mjs',
];
// Ngoại lệ FR7.1: tệp bị import tĩnh, thay bằng stub cùng đường (patched:true + diff).
const STUBS = new Set([
  'archify/bin/update-notice.mjs',
  'archify/explainer/check.mjs',
  'archify/explainer/browser-check.mjs',
  'archify/renderers/shared/generated-brand-marks.mjs',
]);

const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? walk(p) : [p];
});
const rel = (p) => path.relative(root, p).split(path.sep).join('/');
const load = () => JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const isForbidden = (up) => FORBIDDEN.some((f) => (f.endsWith('/') ? up.startsWith(f) : up === f));
const patchName = (vendorPath) => vendorPath.replace(/^vendor\//, '').replace(/\//g, '__') + '.diff';

test('vendor_matches_manifest_hashes', () => {
  assert.ok(fs.existsSync(manifestPath), 'thiếu vendor/MANIFEST.json');
  const m = load();
  assert.equal(m.schema, 1);
  assert.deepEqual(m.sources.map((s) => s.id), ['archify', 'floorplan']);
  assert.equal(m.sources[0].commit, 'd6b0f71f25a3337ed2fcd09c973cacf67be7baba');
  assert.equal(m.sources[1].commit, '94f81b463b7617e06d873ac71323ce71644c8399');
  assert.ok(m.files.length > 0);
  for (const f of m.files) {
    assert.match(f.sha256, /^[0-9a-f]{64}$/, f.path);
    assert.equal(sha256(path.join(root, f.path)), f.sha256, `băm lệch: ${f.path}`);
  }
  const listed = new Set(m.files.map((f) => f.path));
  assert.equal(listed.size, m.files.length, 'đường trùng trong manifest');
  const onDisk = walk(vendorDir).map(rel).filter((p) => {
    const r = p.slice('vendor/'.length);
    return !META.has(r) && !r.startsWith('patches/');
  });
  for (const p of onDisk) assert.ok(listed.has(p), `tệp có trên đĩa nhưng không có trong manifest: ${p}`);
  for (const p of listed) assert.ok(onDisk.includes(p), `manifest ghi tệp không có trên đĩa: ${p}`);
});

test('vendor_excludes_forbidden_paths', () => {
  const m = load();
  const ids = new Set(m.sources.map((s) => s.id));
  for (const f of m.files) {
    assert.ok(ids.has(f.source), `source lạ: ${f.path}`);
    assert.equal(f.path, `vendor/${f.source}/${f.upstream_path}`, 'đường vendor phải bằng vendor/<source>/<upstream_path>');
    const key = f.source === 'archify' ? f.upstream_path : `floorplan:${f.upstream_path}`;
    if (STUBS.has(f.upstream_path) && f.source === 'archify') {
      assert.equal(f.patched, true, `stub phải patched:true: ${f.path}`);
      const diff = path.join(vendorDir, 'patches', patchName(f.path));
      assert.ok(fs.existsSync(diff), `thiếu diff cho stub: ${f.path}`);
      continue;
    }
    assert.equal(isForbidden(f.upstream_path), false, `đường cấm FR7.1: ${key}`);
    assert.notEqual(f.patched, true, `tệp patched ngoài danh sách stub: ${f.path}`);
  }
  // Mọi phần tử ép trong vendor/ cũng không được là đường cấm (kiểm theo đĩa, không chỉ theo manifest).
  for (const p of walk(vendorDir).map(rel)) {
    const r = p.slice('vendor/'.length);
    if (META.has(r) || r.startsWith('patches/')) continue;
    assert.ok(!/\/(SKILL\.md)$/.test(p), `SKILL.md upstream không được chép: ${p}`);
    assert.ok(!/^vendor\/archify\/archify\/references\//.test(p), `references/ upstream không được chép: ${p}`);
    assert.ok(!/(^|\/)(modules\/code-analysis|pr)\//.test(p.replace('vendor/archify/archify/', '')), `vùng cấm: ${p}`);
  }
});

test('vendor_hash_semantics_patched_vs_original', () => {
  const m = load();
  for (const f of m.files) {
    assert.match(f.upstream_sha256, /^[0-9a-f]{64}$/, f.path);
    if (f.patched) assert.notEqual(f.sha256, f.upstream_sha256, `stub trùng bản gốc: ${f.path}`);
    else assert.equal(f.sha256, f.upstream_sha256, `tệp không vá mà băm khác upstream: ${f.path}`);
    assert.ok(f.license && typeof f.license === 'string', `thiếu giấy phép: ${f.path}`);
  }
  const patched = m.files.filter((f) => f.patched).map((f) => f.upstream_path).sort();
  assert.deepEqual(patched, [...STUBS].sort());
  const diffs = fs.readdirSync(path.join(vendorDir, 'patches')).sort();
  assert.deepEqual(diffs, m.files.filter((f) => f.patched).map((f) => patchName(f.path)).sort());
});

test('vendor_carries_license_files_and_no_delivery_entry', () => {
  const m = load();
  const paths = new Set(m.files.map((f) => f.upstream_path));
  for (const p of ['archify/LICENSE', 'archify/LICENSE-MIT', 'archify/NOTICE', 'archify/THIRD_PARTY_NOTICES.md',
    'archify/assets/JetBrainsMono-OFL.txt', 'archify/story/vendor/parse5-LICENSE.txt', 'archify/story/vendor/entities-LICENSE.txt',
    'skills/floorplan/assets/vendor/elk.bundled.js', 'skills/floorplan/assets/vendor/elkjs-LICENSE.md', 'LICENSE']) {
    assert.ok(paths.has(p), `thiếu tệp giấy phép/closure: ${p}`);
  }
  assert.ok(!paths.has('archify/bin/delivery-update.mjs'));
  for (const f of ['README.md', 'NOTICE.md']) assert.ok(fs.existsSync(path.join(vendorDir, f)), `thiếu vendor/${f}`);
});
