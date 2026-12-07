'use strict';
// agent-graph-studio:SPR-01, TK5 — chính sách đặc tả, CSP, kiểm HTML (FR1.4, FR2.1, FR2.2, SC3, SC4).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { usePrivateTmp } = require('./private-tmp.cjs');
const { standaloneEnv } = require('../standalone-env.cjs');

const PRIVATE_TMP = usePrivateTmp('policy');
test.after(() => PRIVATE_TMP.cleanup());

const root = path.resolve(__dirname, '..', '..');
const fx = path.join(__dirname, 'fixtures');
const { build } = require('../../scripts/diagram/build.cjs');
const { exportDiagram } = require('../../scripts/diagram/export.cjs');
const { SUPPORTED_TYPES } = require('../../scripts/diagram/lib/paths.cjs');
const engineModule = require('../../scripts/diagram/lib/run-engine.cjs');
const { ATTACK_STRINGS, ATTACK_STRINGS_SHORT, TEMPLATE_SCRIPT_HASHES, checkSpec, injectCsp, checkHtml, executableInlineScripts } = require('../../scripts/diagram/lib/policy.cjs');

const mkOut = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tk5-out-'));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
const workdirs = () => fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('diagram-design-'));
const readSpec = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Dạng đã thoát chấp nhận được của một chuỗi: &lt; &gt; &quot; và dấu nháy đơn thô hoặc &#39;/&#x27;.
const escForms = (s) => { const e = escHtml(s); return [e, e.replace(/'/g, '&#39;'), e.replace(/'/g, '&#x27;')]; };
function javascriptUrlAttrs(html) {
  const found = [];
  const markup = html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  for (const tag of markup.matchAll(/<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
    for (const a of tag[2].matchAll(/([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)) {
      const value = a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : a[4];
      if (/^(?:href|xlink:href|src|action|formaction)$/i.test(a[1]) && /^javascript:/i.test(value.replace(/[\u0000- ]/g, ''))) found.push(`<${tag[1]} ${a[1]}="${value.slice(0, 40)}">`);
    }
  }
  return found;
}
const cspOf = (html) => {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html);
  return m ? m[1] : null;
};

// Dựng một lần mỗi đặc tả, dùng chung cho nhiều test (engine chậm).
const builtCache = new Map();
async function builtHtml(specPath) {
  if (!builtCache.has(specPath)) {
    const dir = mkOut();
    try {
      const r = await build({ spec: specPath, outDir: dir });
      assert.equal(r.exitCode, 0, `${specPath}: ${JSON.stringify(r.errors)}`);
      builtCache.set(specPath, fs.readFileSync(r.outputs[0].path, 'utf8'));
    } finally { rm(dir); }
  }
  return builtCache.get(specPath);
}

test('ATTACK_STRINGS has the six agreed strings', () => {
  assert.equal(ATTACK_STRINGS.length, 6);
  assert.ok(ATTACK_STRINGS.every((s) => s.includes('window.__pwned=1')));
  assert.equal(ATTACK_STRINGS_SHORT.length, 6);
  // máy dò javascript: không rỗng: bắt thẻ thật, bỏ qua chữ trong aria-label
  assert.equal(javascriptUrlAttrs('<a href="JavaScript:P">x</a><p aria-label="&lt;a href=javascript:P&gt;">y</p>').length, 1);
});

test('rejects_network_triggering_fields', async (t) => {
  const cases = [
    ['brand-url', 'E_BRAND', 'components[1].brand'],
    ['sources', 'E_SOURCES', 'components[0].sources'],
    ['repository', 'E_REPOSITORY', 'meta.repository'],
    ['link-scheme', 'E_LINK_SCHEME', 'components[0].href'],
  ];
  // Engine không được chạy: thay bằng bản ném lỗi để chứng minh.
  let calls = 0;
  t.mock.method(engineModule, 'runEngine', async () => { calls += 1; throw new Error('engine không được chạy'); });
  const dir = mkOut();
  try {
    for (const [name, code, where] of cases) {
      const specPath = path.join(fx, 'forbidden', `${name}.json`);
      const r = await build({ spec: specPath, outDir: dir });
      assert.equal(r.exitCode, 2, name);
      assert.equal(r.ok, false);
      assert.deepEqual(r.errors.map((e) => e.code), [code], name);
      assert.equal(r.errors[0].path, where, name);
      assert.deepEqual(fs.readdirSync(dir), [], `${name}: không ghi tệp`);
      const x = await exportDiagram({ spec: specPath, html: path.join(dir, 'none.html'), format: 'svg' });
      assert.equal(x.exitCode, 2, `export ${name}`);
      assert.equal(x.errors[0].code, code, `export ${name}`);
    }
    assert.equal(calls, 0, 'engine chưa được gọi lần nào');
  } finally { rm(dir); }
  assert.deepEqual(workdirs(), [], 'không sót thư mục tạm');
});

test('checkSpec flags forbidden fields at any depth and accepts safe specs', () => {
  const ids = (spec) => checkSpec(spec).map((e) => `${e.code}@${e.path}`);
  assert.deepEqual(checkSpec({ diagram_type: 'tree', nodes: [{ id: 'a', label: 'x', href: 'child.html' }] }), []);
  assert.deepEqual(ids({ a: { b: [{ brand: 'aws' }] } }), ['E_BRAND@a.b[0].brand']);
  assert.deepEqual(ids({ brand: { url: 'https://x.invalid', sha256: 'a' } }), ['E_BRAND@brand']);
  assert.deepEqual(ids({ x: { sources: [] } }), ['E_SOURCES@x.sources']);
  assert.deepEqual(ids({ meta: { repository: { url: 'u' } } }), ['E_REPOSITORY@meta.repository']);
  assert.deepEqual(ids({ meta: { parentHref: 'http://a.invalid/' } }), ['E_LINK_SCHEME@meta.parentHref']);
  // liên kết: đường tương đối và https:// được, còn lại không
  for (const ok of ['child.html', './child.html', 'sub/child.html#frag', 'https://example.com/a']) {
    assert.deepEqual(checkSpec({ nodes: [{ href: ok }] }), [], ok);
  }
  for (const bad of ['%2e%2e/x.html', '%2E%2E%2Fx.html', 'a/%2e%2e/%2e%2e/b.html', '%252e%252e/x.html', 'javascript%3Aalert(1)', 'java%0ascript:1', '%2f%2fevil.invalid/x', 'http://example.com', 'javascript:alert(1)', 'JaVaScRiPt:1', ' javascript:1', 'ja\tvascript:1', 'data:text/html,x', 'file:///c:/x', '//evil.invalid/x', '/etc/passwd', '\\\\host\\share', '../up.html', 'a/../../b.html', 'ftp://x', 'C:\\x.html']) {
    assert.deepEqual(ids({ nodes: [{ href: bad }] }), ['E_LINK_SCHEME@nodes[0].href'], JSON.stringify(bad));
  }
  assert.deepEqual(ids({ nodes: [{ drilldowns: [{ label: 'a', href: 'ok.html' }, { label: 'b', href: 'http://x.invalid/' }, 'javascript:1'] }] }),
    ['E_LINK_SCHEME@nodes[0].drilldowns[1].href', 'E_LINK_SCHEME@nodes[0].drilldowns[2]']);
  assert.deepEqual(checkSpec({ nodes: [{ href: '100%.html' }, { href: 'a%20b.html' }] }), [], '%-mã hỏng hoặc vô hại: xét nguyên văn, không sập');
  assert.deepEqual(checkSpec(null), []);
  assert.deepEqual(checkSpec('x'), []);
  // chuỗi tấn công trong NHÃN không phải trường cấm
  assert.deepEqual(checkSpec({ nodes: [{ label: 'brand', note: 'sources href=javascript:1' }] }), []);
});

test('attack_strings_render_as_text', async () => {
  for (const type of SUPPORTED_TYPES) {
    const html = await builtHtml(path.join(fx, 'attack', `${type}.json`));
    // Mỗi chuỗi nằm trong đặc tả (hiện diện ở dạng đã thoát), không bao giờ ở dạng thô.
    for (const s of ATTACK_STRINGS) {
      assert.ok(html.includes(escHtml(s)), `${type}: thiếu dạng đã thoát của ${s}`);
      if (/[<>"]/.test(s)) assert.ok(!html.includes(s), `${type}: còn dạng thô của ${s}`);
    }
    // Biến thể ngắn: có ở nhãn nút/làn/cạnh/người tham gia/thuộc tính mà chuỗi dài không vào được.
    for (const s of ATTACK_STRINGS_SHORT) {
      assert.ok(escForms(s).some((f) => html.includes(f)), `${type}: thiếu dạng đã thoát của ${s}`);
      if (/[<>"]/.test(s)) assert.ok(!html.includes(s), `${type}: còn dạng thô của ${s}`);
    }
    // Không thẻ thực thi nào do chuỗi tấn công sinh ra.
    assert.ok(!/<script>\s*window\.__pwned/.test(html), type);
    assert.ok(!/<img\b[^>]*\bonerror\s*=/i.test(html), `${type}: <img onerror>`);
    assert.ok(!/<svg\b[^>]*\bonload\s*=/i.test(html), `${type}: <svg onload>`);
    // Phân tích thẻ thật: chỉ GIÁ TRỊ của thuộc tính URL bắt đầu bằng javascript: mới tính (chữ đã thoát trong văn bản hay aria-label không tính).
    assert.deepEqual(javascriptUrlAttrs(html), [], `${type}: javascript: trong thuộc tính URL`);
    // __pwned không lọt vào mã thực thi.
    for (const code of executableInlineScripts(html)) assert.ok(!code.includes('__pwned'), `${type}: __pwned trong script thực thi`);
    assert.deepEqual(checkHtml(html), [], type);
  }
});

test('every_html_has_csp_without_connect', async () => {
  for (const name of [...SUPPORTED_TYPES, 'architecture-vi']) {
    const html = await builtHtml(path.join(fx, `${name}.json`));
    const csp = cspOf(html);
    assert.ok(csp, `${name}: thiếu CSP`);
    assert.ok(csp.includes("connect-src 'none'"), name);
    assert.ok(csp.startsWith("default-src 'none'; script-src "), name);
    for (const frag of ["style-src 'unsafe-inline'", 'font-src data:', 'img-src data: blob:', "base-uri 'none'", "form-action 'none'"]) assert.ok(csp.includes(frag), `${name}: ${frag}`);
    const scriptSrc = /script-src ([^;]*);/.exec(csp)[1];
    assert.ok(!/unsafe-inline|unsafe-eval|\*/.test(scriptSrc), `${name}: script-src lỏng`);
    // Băm tính độc lập từ mọi khối <script> thực thi của HTML đã dựng.
    const blocks = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter((m) => !/type\s*=\s*["']application\/json["']/i.test(m[1]));
    assert.ok(blocks.length >= 2, `${name}: kỳ vọng có script nội tuyến`);
    const want = new Set(blocks.map((m) => `'sha256-${crypto.createHash('sha256').update(m[2], 'utf8').digest('base64')}'`));
    assert.deepEqual(new Set(scriptSrc.split(' ')), want, name);
    // CSP đứng trước mọi <script>.
    assert.ok(html.indexOf('Content-Security-Policy') < html.search(/<script\b/i), `${name}: CSP phải đứng trước script`);
    assert.equal((html.match(/http-equiv="Content-Security-Policy"/g) || []).length, 1, name);
    assert.deepEqual(checkHtml(html), [], name);
  }
});

test('html_has_no_remote_references', async () => {
  for (const type of SUPPORTED_TYPES) {
    const html = await builtHtml(path.join(fx, `${type}.json`));
    assert.deepEqual(checkHtml(html), [], type);
    assert.ok(!/<(?:img|script|iframe|source|video|audio|embed)\b[^>]*\bsrc\s*=\s*["']?(?:https?:)?\/\//i.test(html), type);
    assert.ok(!/<link\b[^>]*\bhref\s*=\s*["']?(?:https?:)?\/\//i.test(html), type);
  }
});

test('injectCsp computes hashes from the html it is given', () => {
  const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><script>var a=1;</script><script type="application/json">{"x":1}</script>'
    + '<script type="module">export {}</script><script src="x.js"></script><script type="text/javascript">b()</script></head><body></body></html>';
  const out = injectCsp(html);
  const csp = cspOf(out);
  const h = (s) => `'sha256-${crypto.createHash('sha256').update(s, 'utf8').digest('base64')}'`;
  assert.equal(csp, `default-src 'none'; script-src ${h('var a=1;')} ${h('export {}')} ${h('b()')}; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'`);
  assert.ok(out.indexOf('Content-Security-Policy') > out.indexOf('<head>') && out.indexOf('Content-Security-Policy') < out.indexOf('<meta charset'), 'ngay sau <head>');
  // đổi nội dung script -> đổi băm (không danh sách cứng)
  assert.notEqual(cspOf(injectCsp(html.replace('var a=1;', 'var a=2;'))), csp);
  // không script thực thi -> script-src 'none'
  assert.match(cspOf(injectCsp('<html><head></head><body></body></html>')), /script-src 'none';/);
  // CSP có sẵn bị thay, không nhân đôi
  const pre = '<html><head><META HTTP-EQUIV="content-security-policy" content="default-src *"><title>t</title></head><body></body></html>';
  const re = injectCsp(pre);
  assert.equal((re.match(/Content-Security-Policy/gi) || []).length, 1);
  assert.ok(!re.includes('default-src *'));
  assert.match(re, /<title>t<\/title>/);
  // chạy hai lần vẫn một thẻ
  assert.equal((injectCsp(out).match(/Content-Security-Policy/g) || []).length, 1);
  assert.throws(() => injectCsp('<html><body></body></html>'), (e) => e.code === 'E_NO_HEAD');
});

test('checkHtml flags remote references, missing or weak CSP, and exempts anchors', () => {
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'">`;
  const page = (body, head = '') => `<html><head>${csp}${head}</head><body>${body}</body></html>`;
  const codes = (html) => checkHtml(html).map((e) => e.code);
  assert.deepEqual(codes(page('<p>ok</p>')), []);
  assert.deepEqual(codes(page('<a href="https://github.com/tt-a1i/archify" rel="noopener noreferrer">x</a><a href=http://a.invalid>y</a>')), [], '<a href> được miễn');
  assert.deepEqual(codes(page('<img src="data:image/png;base64,AAAA"><div style="background:url(data:image/png;base64,AA)"></div>')), []);
  assert.deepEqual(codes(page('<p>văn bản url(https://x.invalid) và src="https://y.invalid" chỉ là chữ</p>')), [], 'văn bản không phải thuộc tính');
  const bad = [
    page('<img src="https://example.invalid/x.png">'),
    page('<img src=//example.invalid/x.png>'),
    page("<img SRC='HTTP://example.invalid/x.png'>"),
    page('<img src="&#104;ttps://example.invalid/x.png">'),
    page('<img src=" \thttps://example.invalid/x.png">'),
    page('<img srcset="a.png 1x, https://example.invalid/b.png 2x">'),
    page('<iframe src="https://example.invalid/"></iframe>'),
    page('<form action="https://example.invalid/"></form>'),
    page('<svg><image href="https://example.invalid/x.png"/></svg>'),
    page('<svg><use xlink:href="//example.invalid/s.svg#a"/></svg>'),
    page('', '<link rel="stylesheet" href="https://example.invalid/a.css">'),
    page('', '<link rel="icon" href="http://example.invalid/i.ico">'),
    page('', '<script src="https://example.invalid/a.js"></script>'),
    page('', '<style>@import "https://example.invalid/a.css";</style>'),
    page('', "<style>@import url('//example.invalid/a.css');</style>"),
    page('', '<style>.a{background:url("https://example.invalid/x.png")}</style>'),
    page('', '<style>.a{background:url( //example.invalid/x.png )}</style>'),
    page('<div style="background:url(https://example.invalid/x.png)"></div>'),
    page('<rect fill="url(https://example.invalid/g)"/>'),
    page('', '<meta http-equiv="refresh" content="0; url=https://example.invalid/">'),
    page('', '<meta http-equiv="refresh" content="0">'),
    page('', '<meta http-equiv="refresh" content="5;url=next.html">'),
    page('', '<meta http-equiv="Refresh">'),
    page('', "<meta http-equiv='REFRESH' content=\"0;URL='//example.invalid/'\">"),
  ];
  for (const html of bad) assert.ok(codes(html).includes('E_REMOTE_REF'), html);
  // mã trong script (dữ liệu JSON hay mã) không bị coi là tham chiếu thẻ
  assert.deepEqual(codes(page('<script type="application/json">{"u":"<img src=\\"https://x.invalid/\\">"}</script>')), []);
  assert.ok(!codes(page('<script>var s=\'<img src="https://x.invalid/">\';</script>')).includes('E_REMOTE_REF'), 'thân script không bị quét như thẻ');
  assert.deepEqual(codes('<html><head></head><body></body></html>'), ['E_NO_CSP']);
  assert.deepEqual(codes(page('<p>x</p>').replace("connect-src 'none'", "connect-src 'self'")), ['E_NO_CSP']);
  assert.deepEqual(codes(page('<p>x</p>').replace("default-src 'none'", "default-src 'self'")), ['E_NO_CSP']);
  assert.deepEqual(codes('<html><!-- <meta http-equiv="Content-Security-Policy" content="default-src \'none\'; connect-src \'none\'"> --><head></head></html>'), ['E_NO_CSP'], 'CSP trong chú thích không tính');
});

test('check_html_extra_script_hashes_are_opt_in', () => {
  const script = 'const bundleReady = true;';
  const html = injectCsp(`<html><head></head><body><script>${script}</script></body></html>`);
  const hash = crypto.createHash('sha256').update(script, 'utf8').digest('base64');
  const otherHash = crypto.createHash('sha256').update('const bundleReady = false;', 'utf8').digest('base64');
  const codes = (options) => checkHtml(html, options).map((e) => e.code);
  assert.deepEqual(codes(), ['E_INJECTED']);
  assert.deepEqual(codes({ extraScriptHashes: [otherHash] }), ['E_INJECTED']);
  assert.deepEqual(codes({ extraScriptHashes: ['not-a-hash', 42, null, { toString: () => hash }] }), ['E_INJECTED']);
  assert.deepEqual(codes({ extraScriptHashes: [null, hash, 'not-a-hash'] }), []);
  assert.deepEqual(codes(), ['E_INJECTED']);
});

test('template_script_hashes_are_pinned', async () => {
  // Mọi HTML dựng ra (10 loại, ca VI, 10 đặc tả tấn công) chỉ có đúng hai khối script thực thi của template.
  const pinned = new Set(TEMPLATE_SCRIPT_HASHES);
  assert.equal(pinned.size, 2);
  const specs = [...SUPPORTED_TYPES.map((t) => path.join(fx, `${t}.json`)), path.join(fx, 'architecture-vi.json'), ...SUPPORTED_TYPES.map((t) => path.join(fx, 'attack', `${t}.json`))];
  for (const sp of specs) {
    const html = await builtHtml(sp);
    const got = new Set(executableInlineScripts(html).map((c) => crypto.createHash('sha256').update(c, 'utf8').digest('base64')));
    assert.deepEqual(got, pinned, path.basename(sp));
  }
});

test('checkHtml reports E_INJECTED for an executable script outside the pinned template', async () => {
  const html = await builtHtml(path.join(fx, 'tree.json'));
  assert.deepEqual(checkHtml(html), []);
  const inject = (tag) => html.replace('</body>', `${tag}</body>`);
  const codes = (h) => checkHtml(h).map((e) => e.code);
  assert.ok(codes(inject('<script>window.__pwned=1</script>')).includes('E_INJECTED'));
  assert.ok(codes(inject('<script type="module">window.__pwned=1</script>')).includes('E_INJECTED'));
  assert.ok(codes(inject('<script type="text/javascript">1</script>')).includes('E_INJECTED'));
  assert.ok(codes(inject('<script src="app.js"></script>')).includes('E_INJECTED'));
  assert.deepEqual(codes(inject('<script type="application/json">{"a":1}</script>')), [], 'khối dữ liệu JSON không phải mã thực thi');
  // đổi một byte trong khối thực thi của template cũng bị bắt
  const [first] = executableInlineScripts(html);
  assert.ok(codes(html.replace(first, `${first} `)).includes('E_INJECTED'));
  // injectCsp băm cả script bị chèn (không im lặng bỏ), checkHtml mới là cổng chặn
  const csp = cspOf(injectCsp(inject('<script>window.__pwned=1</script>')));
  assert.equal(csp.match(/'sha256-/g).length, 3);
});

test('build rejects an engine output carrying an injected script (exit 6, no output)', async (t) => {
  const dir = mkOut();
  try {
    const ok = (stdout) => ({ code: 0, stdout, stderr: '', blocked: 0 });
    const real = await builtHtml(path.join(fx, 'tree.json'));
    t.mock.method(engineModule, 'runEngine', async (args) => {
      if (args[0] === 'render') { fs.writeFileSync(args[3], real.replace('</body>', '<script>window.__pwned=1</script></body>').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ''), 'utf8'); return ok(''); }
      return ok('{"ok":true}');
    });
    const r = await build({ spec: path.join(fx, 'tree.json'), outDir: dir });
    assert.equal(r.exitCode, 6);
    assert.ok(r.errors.some((e) => e.code === 'E_INJECTED'), JSON.stringify(r.errors));
    assert.deepEqual(fs.readdirSync(dir), []);
    assert.deepEqual(workdirs(), []);
  } finally { rm(dir); }
});

test('build maps checkHtml failure to exit 6 and removes the work directory', async (t) => {
  const dir = mkOut();
  try {
    const ok = (stdout) => ({ code: 0, stdout, stderr: '', blocked: 0 });
    t.mock.method(engineModule, 'runEngine', async (args) => {
      if (args[0] === 'validate') return ok('{"ok":true}');
      if (args[0] === 'render') { fs.writeFileSync(args[3], '<!DOCTYPE html><html><head></head><body><img src="https://example.invalid/x.png"></body></html>'); return ok(''); }
      return ok('{"ok":true}');
    });
    const r = await build({ spec: path.join(fx, 'tree.json'), outDir: dir });
    assert.equal(r.exitCode, 6);
    assert.equal(r.ok, false);
    assert.ok(r.errors.some((e) => e.code === 'E_REMOTE_REF'), JSON.stringify(r.errors));
    assert.deepEqual(r.outputs, []);
    assert.deepEqual(fs.readdirSync(dir), [], 'không để tệp ở đích');
    assert.deepEqual(workdirs(), [], 'không sót thư mục tạm');
    // HTML không có <head> -> không chèn được CSP -> mã 5, vẫn sạch
    engineModule.runEngine.mock.mockImplementation(async (args) => {
      if (args[0] === 'render') { fs.writeFileSync(args[3], '<html><body></body></html>'); return ok(''); }
      return ok('{"ok":true}');
    });
    const r2 = await build({ spec: path.join(fx, 'tree.json'), outDir: dir });
    assert.equal(r2.exitCode, 5);
    assert.equal(r2.errors[0].code, 'E_NO_HEAD');
    assert.deepEqual(fs.readdirSync(dir), []);
    assert.deepEqual(workdirs(), []);
  } finally { rm(dir); }
});

test('cli build exits 2 for forbidden fields without running the engine', () => {
  const cli = path.join(root, 'scripts', 'diagram.cjs');
  const dir = mkOut();
  try {
    const r = spawnSync(process.execPath, [cli, 'build', '--spec', path.join(fx, 'forbidden', 'sources.json'), '--out-dir', dir, '--json'], { encoding: 'utf8', env: standaloneEnv(), windowsHide: true });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(JSON.parse(r.stdout).errors[0].code, 'E_SOURCES');
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally { rm(dir); }
});
