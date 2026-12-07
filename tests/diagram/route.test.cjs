'use strict';
// agent-graph-studio:SPR-01, TK8 — lệnh route, bảng tình huống, skill diagram-design và mẫu đặc tả (FR5.1, FR5.2, SC7).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { standaloneEnv } = require('../standalone-env.cjs');

const root = path.resolve(__dirname, '..', '..');
const skillDir = path.join(root, 'skills', 'diagram-design');
const swimlaneSpecPath = path.join(skillDir, 'examples', 'workflow-swimlane-gates.json');
const { route, normalize, ROUTE_TABLE } = require('../../scripts/diagram/route.cjs');
const { build } = require('../../scripts/diagram/build.cjs');
const { checkSpec } = require('../../scripts/diagram/lib/policy.cjs');
const { SUPPORTED_TYPES } = require('../../scripts/diagram/lib/paths.cjs');
const { ELK_NODE_THRESHOLD } = require('../../scripts/diagram/lib/elk-layout.cjs');

const cli = (args) => spawnSync(process.execPath, [path.join(root, 'scripts', 'diagram.cjs'), ...args], { encoding: 'utf8', cwd: os.tmpdir(), env: standaloneEnv() });

test('route_table_has_12_rows', () => {
  assert.equal(ROUTE_TABLE.length, 12);
  assert.deepEqual(ROUTE_TABLE.map((r) => r.id), [
    'architecture-small', 'architecture-large', 'workflow', 'sequence', 'erd', 'lifecycle',
    'dataflow', 'tree', 'class', 'timeline', 'waterfall', 'mermaid',
  ]);
  const raw = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'diagram', 'route-table.json'), 'utf8'));
  assert.deepEqual(raw, ROUTE_TABLE);
  for (const r of raw) {
    assert.equal(r.engine, 'archify', r.id);
    assert.ok(Array.isArray(r.keywords) && r.keywords.length > 0 && r.keywords.every((k) => typeof k === 'string' && k.trim()), r.id);
    assert.ok(['archify-auto', 'elk'].includes(r.layout), r.id);
    assert.ok(r.why && typeof r.why === 'string', r.id);
    if (r.id === 'mermaid') {
      assert.equal(r.type, null);
      assert.equal(r.example, null);
    } else {
      assert.ok(SUPPORTED_TYPES.includes(r.type), r.id);
      assert.ok(fs.statSync(path.join(root, r.example)).isFile(), `${r.id}: ${r.example}`);
    }
  }
  assert.deepEqual(raw.filter((r) => r.layout === 'elk').map((r) => r.id), ['architecture-large']);
  // Mỗi loại Archify có đúng một dòng riêng (architecture có hai: nhỏ và lớn).
  assert.deepEqual([...new Set(raw.map((r) => r.type).filter(Boolean))].sort(), [...SUPPORTED_TYPES].sort());
});

test('routes_sample_phrases', () => {
  const pick = (text) => { const r = route(text); return `${r.type}/${r.layout}`; };
  assert.equal(pick('sơ đồ tuần tự đăng nhập OAuth'), 'sequence/archify-auto');
  assert.equal(pick('ERD đơn hàng'), 'erd/archify-auto');
  assert.equal(pick('kiến trúc 30 microservice'), 'architecture/elk');
  assert.equal(pick('flowchart duyệt chi'), 'workflow/archify-auto');
  assert.equal(pick('kiến trúc hệ thống thanh toán có ranh giới mạng'), 'architecture/archify-auto');
  assert.equal(pick('vẽ vòng đời trạng thái của đơn hàng, có retry'), 'lifecycle/archify-auto');
  assert.equal(pick('pipeline ETL từ CRM vào kho dữ liệu, cần lineage'), 'dataflow/archify-auto');
  assert.equal(pick('sơ đồ tổ chức công ty'), 'tree/archify-auto');
  assert.equal(pick('class diagram: interface và kế thừa'), 'class/archify-auto');
  assert.equal(pick('timeline sự cố đêm qua'), 'timeline/archify-auto');
  assert.equal(pick('waterfall thời gian từng bước của request'), 'waterfall/archify-auto');
});

test('route_ignores_diacritics_and_case', () => {
  assert.equal(normalize('Đăng NHẬP Kiến Trúc'), 'dang nhap kien truc');
  assert.equal(route('SƠ ĐỒ TUẦN TỰ').type, 'sequence');
  assert.equal(route('so do tuan tu').type, 'sequence');
  assert.equal(route('so do tuan tu').id, route('SƠ ĐỒ TUẦN TỰ').id);
});

test('route_result_shape_and_example_path', () => {
  const r = route('ERD đơn hàng');
  assert.deepEqual(Object.keys(r).sort(), ['alternatives', 'example', 'id', 'layout', 'type', 'why']);
  assert.ok(path.isAbsolute(r.example));
  assert.equal(r.example, path.join(skillDir, 'examples', 'erd.json'));
  assert.ok(fs.existsSync(r.example));
  assert.ok(r.why.length > 10);
  assert.ok(Array.isArray(r.alternatives) && !r.alternatives.includes(r.id));
});

test('route_falls_back_to_architecture_when_nothing_matches', () => {
  for (const text of ['', 'xin chào', 'qwerty zzz']) {
    const r = route(text);
    assert.equal(r.type, 'architecture');
    assert.equal(r.layout, 'archify-auto');
    assert.equal(r.why, 'mặc định');
    assert.equal(r.id, 'architecture-small');
    assert.equal(r.alternatives.length, 11);
  }
  assert.equal(route(undefined).type, 'architecture');
});

test('route_large_architecture_uses_elk_threshold_from_code', () => {
  assert.equal(ELK_NODE_THRESHOLD, 16, 'bảng skill ghi 16; đổi ngưỡng thì sửa route-table, SKILL.md và test này');
  assert.equal(route(`kiến trúc ${ELK_NODE_THRESHOLD} thành phần`).layout, 'archify-auto');
  assert.equal(route(`kiến trúc ${ELK_NODE_THRESHOLD + 1} thành phần`).layout, 'elk');
  assert.equal(route('kiến trúc 20 service').layout, 'elk');
  assert.equal(route('kiến trúc 20 thành phần').layout, 'elk');
  assert.equal(route('kiến trúc lớn nhiều đường chéo').layout, 'elk');
  assert.equal(route('kiến trúc 5 service').layout, 'archify-auto');
  // Con số lớn nhưng không nói về kiến trúc thì không bật ELK; câu nói về loại khác thắng.
  assert.equal(route('ERD 30 bảng').type, 'erd');
  assert.equal(route('sơ đồ tuần tự đăng nhập qua 20 service').type, 'sequence');
});

test('route_out_of_scope_requests_return_reason_and_hint', () => {
  const cases = {
    'vẽ logo hãng Apple': /logo/,
    'làm mind map cho dự án': /tree/,
    'bản đồ tương tác lớn của hệ thống': /sprint sau/,
    'xuất ra PDF': /SVG và PNG/,
    'vẽ bảng trắng brainstorm': /bảng trắng/,
  };
  for (const [text, why] of Object.entries(cases)) {
    const r = route(text);
    assert.equal(r.id, 'out-of-scope', text);
    assert.equal(r.type, null, text);
    assert.equal(r.example, null, text);
    assert.match(r.why, why, text);
  }
  // Mermaid: không chạy Mermaid, gợi ý viết lại; alternatives chỉ loại khớp nội dung.
  const m = route('mình có sẵn đoạn mermaid sequenceDiagram, vẽ lại');
  assert.equal(m.id, 'out-of-scope');
  assert.equal(m.type, null);
  assert.match(m.why, /viết lại/);
  assert.match(m.why, /không chạy Mermaid/);
  assert.ok(m.alternatives.includes('sequence'));
  assert.ok(!m.alternatives.includes('mermaid'));
  // Từ đơn lẻ không lấn loại có nhiều điểm hơn.
  assert.equal(route('kiến trúc hệ thống thanh toán, xuất PDF').type, 'architecture');
  assert.equal(route('kiến trúc 30 microservice').layout, 'elk');
});

test('route_ties_follow_table_order', () => {
  // "request" thuộc sequence, "thời gian từng bước" thuộc waterfall: mỗi dòng 1 điểm, sequence đứng trước.
  const a = route('request');
  assert.equal(a.type, 'sequence');
});

test('cli_route_json_and_text', () => {
  const j = cli(['route', 'sơ đồ tuần tự đăng nhập OAuth', '--json']);
  assert.equal(j.status, 0, j.stderr);
  const r = JSON.parse(j.stdout);
  assert.equal(r.ok, true);
  assert.equal(r.command, 'route');
  assert.equal(r.engine, 'archify');
  assert.equal(r.type, 'sequence');
  assert.equal(r.layout, 'archify-auto');
  assert.deepEqual(r.outputs, []);
  assert.ok(r.route.why && r.route.example && Array.isArray(r.route.alternatives));
  assert.ok(fs.existsSync(r.route.example));
  assert.deepEqual(r.blocked, { node: 0, browser: 0 });

  const big = JSON.parse(cli(['route', 'kiến trúc 30 microservice', '--json']).stdout);
  assert.equal(big.layout, 'elk');

  const oos = cli(['route', 'làm mind map', '--json']);
  assert.equal(oos.status, 0);
  const o = JSON.parse(oos.stdout);
  assert.equal(o.ok, true);
  assert.equal(o.route.id, 'out-of-scope');
  assert.equal(o.route.type, null);
  assert.equal(o.type, '');

  const t = cli(['route', 'ERD đơn hàng']);
  assert.equal(t.status, 0);
  assert.match(t.stdout, /erd/);
  assert.match(t.stdout, /examples[\\/]erd\.json/);
});

test('cli_route_usage_errors_exit_64', () => {
  assert.equal(cli(['route']).status, 64);
  assert.equal(cli(['route', '--json']).status, 64);
  const bad = cli(['route', 'a', '--spec', 'x']);
  assert.equal(bad.status, 64);
  const j = cli(['route', '--json']);
  assert.equal(JSON.parse(j.stdout).errors[0].code, 'E_USAGE');
});

test('skill_examples_cover_ten_types_and_pass_policy', () => {
  const dir = path.join(skillDir, 'examples');
  const files = fs.readdirSync(dir).sort();
  assert.deepEqual(files, [
    ...SUPPORTED_TYPES.map((t) => `${t}.json`),
    'architecture-large.json',
    'bundle-example.json',
    'workflow-swimlane-gates.json',
  ].sort());
  for (const f of files) {
    if (/^bundle-.*\.json$/.test(f)) continue;
    const spec = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.equal(spec.diagram_type, f.replace(/\.json$/, '').replace(/-(large|swimlane-gates)$/, ''), f);
    assert.deepEqual(checkSpec(spec), [], f);
  }
});

test('skill_examples_build', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'tk8-out-'));
  try {
    for (const type of SUPPORTED_TYPES) {
      const r = await build({ spec: path.join(skillDir, 'examples', `${type}.json`), outDir: out });
      assert.equal(r.exitCode, 0, `${type}: ${JSON.stringify(r.errors)}`);
      assert.equal(r.type, type);
      assert.equal(r.outputs.length, 1);
    }
    const spec = JSON.parse(fs.readFileSync(path.join(skillDir, 'examples', 'architecture-large.json'), 'utf8'));
    assert.ok(spec.components.length >= 20 && spec.boundaries.length >= 3);
    const big = await build({ spec: path.join(skillDir, 'examples', 'architecture-large.json'), outDir: out });
    assert.equal(big.exitCode, 0, JSON.stringify(big.errors));
    assert.equal(big.layout, 'elk');
    assert.deepEqual(big.warnings, []);

    const swimlane = await build({ spec: swimlaneSpecPath, outDir: out });
    assert.equal(swimlane.exitCode, 0, JSON.stringify(swimlane.errors));
    assert.equal(swimlane.type, 'workflow');
    assert.equal(swimlane.outputs.length, 1);

    const { lanes, phases, nodes, edges } = JSON.parse(fs.readFileSync(swimlaneSpecPath, 'utf8'));
    assert.equal(lanes.length, 6);
    assert.ok(lanes.some((lane) => lane.emphasis === true));
    assert.ok(phases.length >= 3);
    assert.ok(nodes.some((node) => node.emphasis === true));
    assert.ok(nodes.some((node) => typeof node.explanation === 'string' && node.explanation.length > 0));
    const roles = new Set(edges.map((edge) => edge.role));
    for (const role of ['main', 'branch', 'return', 'error', 'async']) {
      assert.ok(roles.has(role), `missing edge role: ${role}`);
    }
    const variants = new Set(edges.map((edge) => edge.variant));
    for (const variant of ['dashed', 'security']) {
      assert.ok(variants.has(variant), `missing edge variant: ${variant}`);
    }
    for (const node of nodes) {
      assert.ok(Number.isInteger(node.col) && node.col >= 0 && node.col <= 5, `${node.id}: column outside 0..5`);
      assert.ok(node.label.length <= 26, `${node.id}: label exceeds 26 characters`);
    }
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('swimlane_layout_limits_are_enforced', async () => {
  const spec = JSON.parse(fs.readFileSync(swimlaneSpecPath, 'utf8'));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'swimlane-limits-'));
  try {
    const buildWithInvalidNode = (name, patch) => {
      const invalid = { ...spec, nodes: [{ ...spec.nodes[0], ...patch }, ...spec.nodes.slice(1)] };
      const file = path.join(out, `${name}.json`);
      fs.writeFileSync(file, JSON.stringify(invalid), 'utf8');
      return build({ spec: file, outDir: out, name });
    };

    const column = await buildWithInvalidNode('column-limit', { col: 6 });
    assert.equal(column.exitCode, 2, JSON.stringify(column.errors));
    assert.ok(column.errors.some((error) => error.code === 'schema/maximum' && error.path === 'nodes[0].col'),
      JSON.stringify(column.errors));

    const label = await buildWithInvalidNode('label-limit', { label: 'x'.repeat(40) });
    assert.equal(label.ok, false);
    assert.notEqual(label.exitCode, 0);
    assert.ok(label.errors.some((error) => error.code === 'layout/constraint'), JSON.stringify(label.errors));

    const explanation = await buildWithInvalidNode('explanation-limit', { explanation: 'x'.repeat(1201) });
    assert.equal(explanation.exitCode, 2, JSON.stringify(explanation.errors));
    assert.ok(explanation.errors.some((error) => error.code === 'schema/maxLength' && error.path === 'nodes[0].explanation'),
      JSON.stringify(explanation.errors));
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('skill_md_matches_route_table_and_contract', () => {
  const text = fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8');
  const fm = /^---\r?\nname: diagram-design\r?\ndescription: "([^"]+)"\r?\n---/.exec(text);
  assert.ok(fm, 'frontmatter name + description');
  assert.match(fm[1], /^Use when the user asks to draw or create a diagram from a free-form description/);
  assert.match(fm[1], /even when no output format is named/);
  assert.match(fm[1], /Not for scanning a repository \(ags-technical, ags-business\)/);
  assert.ok(fm[1].length <= 1024);
  // Bảng tình huống: đúng 12 dòng dữ liệu, mỗi loại trong route-table xuất hiện trong bảng.
  const rows = text.split(/\r?\n/).filter((l) => /^\|/.test(l)).slice(2);
  const sit = rows.filter((l) => l.split('|').length === 6); // bảng 4 cột: Tình huống | Engine | Loại | Dàn trang
  assert.equal(sit.length, 12, `bảng tình huống có ${sit.length} dòng`);
  for (const r of ROUTE_TABLE.filter((x) => x.type)) assert.ok(sit.some((l) => l.includes(`\`${r.type}\``)), r.id);
  assert.ok(sit.some((l) => /Mermaid/i.test(l)));
  assert.ok(sit.some((l) => l.includes('ELK') && l.includes(`> ${ELK_NODE_THRESHOLD}`)));
  assert.ok(sit.some((l) => l.includes(`≤ ${ELK_NODE_THRESHOLD}`)));
  assert.match(text, /Ngoài phạm vi/);
  for (const cmd of ['route', 'build', 'export --spec']) assert.ok(text.includes(`node ../../scripts/diagram.cjs ${cmd}`) || text.includes(`diagram.cjs ${cmd}`), cmd);
  for (const code of ['`0`', '`2`', '`3`', '`4`', '`5`', '`6`', '`64`']) assert.ok(text.includes(code), code);
  for (const forbid of ['brand', 'sources', 'meta.repository']) assert.ok(text.includes(forbid), forbid);
  assert.match(text, /--format both/);
  assert.ok(text.includes('[--scale 1-4] [--layout auto|elk|archify] --json'), 'bước 4 có --layout');
  assert.match(text, /Cần ảnh sát khung để chèn vào tài liệu thì dùng `--format both`/);
  // Bảng type thành phần = đúng enum của schema ghim.
  const common = JSON.parse(fs.readFileSync(path.join(root, 'vendor', 'archify', 'archify', 'schemas', 'common.schema.json'), 'utf8'));
  for (const t of common.$defs.componentType.enum) assert.ok(text.includes('| `' + t + '` |'), 'bảng type thiếu ' + t);
  assert.ok(text.includes('boundaries'));
  assert.match(text, /architecture-large\.json/);
  for (const t of SUPPORTED_TYPES) assert.ok(fs.existsSync(path.join(root, 'vendor', 'archify', 'archify', 'schemas', `${t}.schema.json`)), t);
  assert.match(text, /schemas\/<loại>\.schema\.json/);
  assert.match(text, /SVG đã có trong `outputs`/);
  assert.match(text, /Mermaid \(chỉ viết lại thành đặc tả\), xuất PDF/);
  assert.match(text, /chia sẻ hay gửi sơ đồ ra ngoài máy/);
  assert.match(text, /AGS_DIAGRAM_OUT/);
});

test('route_out_of_scope_matches_whole_words_only', () => {
  // «logout» không phải «logo»; «logon» và «mindset» cũng không trúng từ khoá ngoài phạm vi.
  assert.equal(route('luồng logout người dùng').type, 'sequence');
  for (const text of ['luồng logout người dùng', 'màn hình logon', 'mindset của đội', 'bản mô tả pdfs']) {
    assert.notEqual(route(text).id, 'out-of-scope', text);
  }
  // Câu không trúng loại nào vẫn ra mặc định, không phải out-of-scope.
  assert.equal(route('xin chào').why, 'mặc định');
  // Trọn từ vẫn trúng, kể cả viết hoa và hết câu.
  for (const text of ['Vẽ LOGO hãng', 'cần mind map', 'xuất file PDF']) assert.equal(route(text).id, 'out-of-scope', text);
});
