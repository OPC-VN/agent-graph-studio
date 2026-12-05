'use strict';
// agent-graph-studio:SPR-01, TK6 — xuất PNG qua trình duyệt cách ly (FR4.1-FR4.3, FR2.1, SC2, SC3, SC4).
// Ca cần trình duyệt `skip` (kèm lý do) khi máy không có Edge/Chrome; skip KHÔNG tính Đạt cho SC2/SC3.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { usePrivateTmp } = require('./private-tmp.cjs');
const { standaloneEnv } = require('../standalone-env.cjs');

const PRIVATE_TMP = usePrivateTmp('png');
test.after(() => PRIVATE_TMP.cleanup());

const fx = path.join(__dirname, 'fixtures');
const REF_PNG = path.join(fx, 'ref', 'architecture-vi.png');
const { build } = require('../../scripts/diagram/build.cjs');
const { exportDiagram } = require('../../scripts/diagram/export.cjs');
const { findBrowser } = require('../../scripts/diagram/lib/browser.cjs');
const { SUPPORTED_TYPES } = require('../../scripts/diagram/lib/paths.cjs');
const engineModule = require('../../scripts/diagram/lib/run-engine.cjs');
const dgram = require('node:dgram');
const { spawn } = require('node:child_process');
const { runPng } = require('../../scripts/diagram/lib/browser.cjs');
const { readIhdr, decodePng, diffRatio } = require('./png-reader.cjs');

const BROWSER_PATHS = [process.env.AGS_BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].filter(Boolean);
const HAS_BROWSER = BROWSER_PATHS.some((p) => fs.existsSync(p));
const NEEDS_BROWSER = HAS_BROWSER ? {} : { skip: 'máy không có Edge/Chrome (đặt AGS_BROWSER); ca này không tính Đạt cho SC2/SC3' };

const MIN_CLICKS = 5; // HTML mẫu có từ 35 phần tử bấm được; ngưỡng thấp để không dính đếm của từng loại
const mkOut = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tk6-out-'));
const rm = (d) => fs.rmSync(d, { recursive: true, force: true });
const spec = (name) => path.join(fx, `${name}.json`);
const viewBoxOf = (svgPath) => {
  const m = /<svg\b[^>]*\bviewBox="([^"]+)"/.exec(fs.readFileSync(svgPath, 'utf8'));
  assert.ok(m, `SVG thiếu viewBox: ${svgPath}`);
  const [, , w, h] = m[1].trim().split(/[\s,]+/).map(Number);
  return { w, h };
};

async function builtHtml(specPath, dir) {
  const r = await build({ spec: specPath, outDir: dir });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  return r.outputs[0].path;
}

// Ghi lại stdout của mọi lượt png.mjs (báo cáo trình duyệt, pid) bằng cách bọc runEngine.
function recordPngRuns() {
  const original = engineModule.runEngine;
  const runs = [];
  engineModule.runEngine = async (args, opts) => {
    const r = await original(args, opts);
    if (opts && opts.enginePath && /png\.mjs$/.test(opts.enginePath)) runs.push(r);
    return r;
  };
  return { runs, restore() { engineModule.runEngine = original; } };
}
const jsonLines = (stdout) => String(stdout).split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });

test('findBrowser: AGS_BROWSER sai đường thì null, không lùi sang trình duyệt khác', async () => {
  assert.equal(await findBrowser({ AGS_BROWSER: path.join(os.tmpdir(), 'khong-co', 'browser.exe') }), null);
  if (HAS_BROWSER) assert.ok(await findBrowser({}), 'phải tìm thấy Edge/Chrome mặc định');
});

test('browser_env_is_trimmed', async () => {
  const { browserEnv } = await import('../../scripts/diagram/lib/png.mjs');
  const env = browserEnv({
    SystemRoot: 'C:\\Windows', TEMP: 'C:\\t', TMP: 'C:\\t', NODE_OPTIONS: '--import=x', ARCHIFY_CHROME_NO_SANDBOX: '1',
    AGS_WRITE_ROOT: 'C:\\w', USERPROFILE: 'C:\\Users\\x', PATH: 'C:\\bin',
  });
  assert.deepEqual(Object.keys(env).sort(), ['SystemRoot', 'TEMP', 'TMP']);
});

test('exports_png_for_each_type', NEEDS_BROWSER, async () => {
  const dir = mkOut();
  try {
    for (const type of SUPPORTED_TYPES) {
      const html = await builtHtml(spec(type), dir);
      const r = await exportDiagram({ spec: spec(type), html, format: 'both' });
      assert.equal(r.ok, true, `${type}: ${JSON.stringify(r.errors)}`);
      assert.equal(r.exitCode, 0, type);
      assert.equal(r.blocked.browser, 0, type);
      assert.equal(r.blocked.node, 0, type);
      const svg = r.outputs.find((o) => o.path.endsWith('.svg')).path;
      const png = r.outputs.find((o) => o.path.endsWith('.png')).path;
      const { width, height } = readIhdr(fs.readFileSync(png));
      assert.ok(width > 0 && height > 0, `${type}: IHDR ${width}x${height}`);
      const vb = viewBoxOf(svg);
      const ratio = (width / height) / (vb.w / vb.h);
      assert.ok(Math.abs(ratio - 1) <= 0.05, `${type}: tỉ lệ PNG ${(width / height).toFixed(3)} so viewBox ${(vb.w / vb.h).toFixed(3)}`);
      assert.ok(fs.statSync(png).size > 1000, `${type}: PNG quá nhỏ`);
      if (process.env.AGS_SAMPLES_DIR) {
        fs.mkdirSync(process.env.AGS_SAMPLES_DIR, { recursive: true });
        fs.copyFileSync(svg, path.join(process.env.AGS_SAMPLES_DIR, `${type}.svg`));
        fs.copyFileSync(png, path.join(process.env.AGS_SAMPLES_DIR, `${type}.png`));
      }
    }
  } finally { rm(dir); }
});

test('png_scale_and_dark_theme', NEEDS_BROWSER, async () => {
  const dir = mkOut();
  try {
    const html = await builtHtml(spec('workflow'), dir);
    const r = await exportDiagram({ spec: spec('workflow'), html, format: 'png', theme: 'both', scale: 1 });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.deepEqual(r.outputs.map((o) => path.basename(o.path)).sort(), [`${path.basename(html, '.html')}-dark.png`, `${path.basename(html, '.html')}-light.png`].sort());
    const [a, b] = r.outputs.map((o) => decodePng(fs.readFileSync(o.path)));
    assert.equal(a.width, b.width);
    const two = await exportDiagram({ spec: spec('workflow'), html, format: 'png', theme: 'light', scale: 2 });
    assert.equal(two.ok, true, JSON.stringify(two.errors));
    const doubled = decodePng(fs.readFileSync(two.outputs[0].path));
    assert.ok(Math.abs(doubled.width - 2 * a.width) <= 2, `scale 2 rộng ${doubled.width}, scale 1 rộng ${a.width}`);
    assert.ok(diffRatio(a, b) > 0.05, 'sáng và tối phải khác nhau rõ');
  } finally { rm(dir); }
});

test('reports_missing_browser', async () => {
  const dir = mkOut();
  try {
    const html = await builtHtml(spec('workflow'), dir);
    const missing = { AGS_BROWSER: path.join(os.tmpdir(), 'khong-co', 'browser.exe') };
    const png = await exportDiagram({ spec: spec('workflow'), html, format: 'png', env: missing });
    assert.equal(png.exitCode, 4);
    assert.equal(png.ok, false);
    assert.equal(png.errors[0].code, 'E_NO_BROWSER');
    assert.deepEqual(png.warnings, ['PNG chưa xuất: thiếu trình duyệt; đặt AGS_BROWSER']);
    assert.ok(fs.existsSync(html), 'HTML phải còn nguyên');
    // both: SVG vẫn xuất, PNG không; mã 4 (khác mã lỗi đặc tả 2)
    const both = await exportDiagram({ spec: spec('workflow'), html, format: 'both', env: missing });
    assert.equal(both.exitCode, 4);
    assert.equal(both.ok, false);
    assert.deepEqual(both.outputs.map((o) => path.extname(o.path)), ['.svg']);
    assert.ok(fs.existsSync(both.outputs[0].path), 'nửa SVG đạt phải được giữ');
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.png')), []);
  } finally { rm(dir); }
});

test('blocks_browser_network', NEEDS_BROWSER, async () => {
  const dir = mkOut();
  try {
    const html = await builtHtml(spec('workflow'), dir);
    // Bỏ CSP rồi chèn tay một ảnh từ xa: lưới Fetch của trình duyệt phải chặn và đếm.
    const tampered = fs.readFileSync(html, 'utf8')
      .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, '')
      .replace('</body>', '<img src="https://example.invalid/x.png"></body>');
    assert.ok(tampered.includes('example.invalid') && !/Content-Security-Policy/i.test(tampered));
    fs.writeFileSync(html, tampered, 'utf8');
    const r = await exportDiagram({ spec: spec('workflow'), html, format: 'png' });
    assert.equal(r.exitCode, 6);
    assert.equal(r.ok, false);
    assert.ok(r.blocked.browser >= 1, `blocked.browser = ${r.blocked.browser}`);
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.png')), [], 'PNG vừa ghi phải bị xoá');
  } finally { rm(dir); }
});

test('detects_script_that_ran_in_page', NEEDS_BROWSER, async () => {
  // Đối chứng cho runtime_does_not_execute...: bộ dò __pwned thật sự bắt được mã chạy.
  const dir = mkOut();
  try {
    const html = await builtHtml(spec('workflow'), dir);
    const tampered = fs.readFileSync(html, 'utf8')
      .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, '')
      .replace('</body>', '<script>window.__pwned = 1;</script></body>');
    fs.writeFileSync(html, tampered, 'utf8');
    const r = await exportDiagram({ spec: spec('workflow'), html, format: 'png' });
    assert.equal(r.exitCode, 6);
    assert.equal(r.errors[0].code, 'E_POLICY_BROWSER');
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.png')), []);
  } finally { rm(dir); }
});

test('cleans_profile_and_process_on_failure', NEEDS_BROWSER, async () => {
  const dir = mkOut();
  const rec = recordPngRuns();
  try {
    const html = await builtHtml(spec('workflow'), dir);
    // Lỗi thật sau khi trình duyệt đã mở: trang làm document.fonts ném lỗi khi đợi bố cục ổn định.
    const broken = path.join(dir, 'trang-loi.html');
    fs.writeFileSync(broken, '<!doctype html><html><body><script>Object.defineProperty(document, "fonts", { get() { throw new Error("hong"); } });</script></body></html>', 'utf8');
    const r = await exportDiagram({ spec: spec('workflow'), html: broken, format: 'both' });
    assert.equal(r.ok, false);
    assert.equal(r.exitCode, 5);
    assert.equal(r.errors[0].code, 'E_BROWSER');
    assert.deepEqual(r.outputs.map((o) => path.extname(o.path)), ['.svg'], 'nửa SVG đạt được giữ');
    const pids = rec.runs.flatMap((x) => jsonLines(x.stdout)).map((j) => j.browser_pid).filter(Boolean);
    assert.ok(pids.length >= 1, 'png.mjs phải báo pid trình duyệt');
    for (const pid of pids) {
      assert.throws(() => process.kill(pid, 0), (e) => e.code === 'ESRCH', `trình duyệt pid ${pid} còn sống`);
    }
    const left = fs.readdirSync(os.tmpdir()).filter((n) => /^(archify-visual-check-profile-|diagram-design-)/.test(n));
    assert.deepEqual(left, [], 'thư mục tạm còn sót');
    const inDest = fs.readdirSync(dir).filter((n) => /^(archify-export-svg-|archify-validate-|\.archify-render-)/.test(n));
    assert.deepEqual(inDest, [], 'thư mục đích còn tệp tạm của engine');
    assert.ok(fs.existsSync(html));
  } finally { rec.restore(); rm(dir); }
});

test('runtime_does_not_execute_injected_after_clicks', NEEDS_BROWSER, async () => {
  const dir = mkOut();
  const rec = recordPngRuns();
  try {
    for (const type of SUPPORTED_TYPES) {
      const html = await builtHtml(path.join(fx, 'attack', `${type}.json`), dir);
      const before = rec.runs.length;
      const r = await exportDiagram({ spec: path.join(fx, 'attack', `${type}.json`), html, format: 'png' });
      assert.equal(r.ok, true, `${type}: ${JSON.stringify(r.errors)}`);
      assert.equal(r.blocked.browser, 0, type);
      const reports = rec.runs.slice(before).flatMap((x) => jsonLines(x.stdout)).filter((j) => j.ok !== undefined);
      assert.equal(reports.length, 1, type);
      assert.equal(reports[0].pwned, null, `${type}: window.__pwned đã được đặt`);
      assert.ok(reports[0].clicks >= MIN_CLICKS, `${type}: chỉ bấm được ${reports[0].clicks} phần tử (cần >= ${MIN_CLICKS})`);
      assert.equal(reports[0].blocked_browser, 0, type);
    }
  } finally { rec.restore(); rm(dir); }
});

test('vietnamese_png_matches_reference', NEEDS_BROWSER, async () => {
  const dir = mkOut();
  try {
    const html = await builtHtml(spec('architecture-vi'), dir);
    const r = await exportDiagram({ spec: spec('architecture-vi'), html, format: 'png', scale: 2 });
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    const out = r.outputs[0].path;
    if (process.env.AGS_UPDATE_REF === '1') {
      fs.mkdirSync(path.dirname(REF_PNG), { recursive: true });
      fs.copyFileSync(out, REF_PNG);
    }
    assert.ok(fs.existsSync(REF_PNG), `thiếu ảnh tham chiếu ${REF_PNG}; sinh bằng AGS_UPDATE_REF=1 rồi duyệt bằng mắt`);
    const ratio = diffRatio(decodePng(fs.readFileSync(out)), decodePng(fs.readFileSync(REF_PNG)));
    assert.ok(ratio <= 0.02, `PNG tiếng Việt lệch ${(ratio * 100).toFixed(2)} % pixel so với tham chiếu (ngưỡng 2 %)`);
  } finally { rm(dir); }
});

test('blocks_webrtc_udp', NEEDS_BROWSER, async () => {
  // WebRTC gửi UDP tới IP viết thẳng, Fetch và host-resolver không thấy: cờ trình duyệt phải chặn.
  const server = dgram.createSocket('udp4');
  const received = [];
  server.on('message', (m) => received.push(m.length));
  await new Promise((resolve) => server.bind(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const dir = mkOut();
  try {
    const html = await builtHtml(spec('workflow'), dir);
    const tampered = fs.readFileSync(html, 'utf8')
      .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, '')
      .replace('</body>', `<script>var pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${port}' }] }); pc.createDataChannel('x'); pc.createOffer().then(function (o) { return pc.setLocalDescription(o); });</script></body>`);
    fs.writeFileSync(html, tampered, 'utf8');
    const r = await exportDiagram({ spec: spec('workflow'), html, format: 'png' });
    assert.equal(r.exitCode, 0, JSON.stringify(r.errors));
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual(received, [], `máy chủ UDP cục bộ nhận ${received.length} gói từ trình duyệt`);
  } finally { server.close(); rm(dir); }
});

test('png_and_svg_are_cropped_to_content', NEEDS_BROWSER, async () => {
  const dir = mkOut();
  try {
    const html = await builtHtml(spec('architecture'), dir);
    const engineFrame = path.join(dir, 'engine-frame.html');
    fs.copyFileSync(html, engineFrame);
    // --format svg một mình: giữ khung engine và nói rõ.
    const only = await exportDiagram({ spec: spec('architecture'), html: engineFrame, format: 'svg' });
    assert.equal(only.ok, true, JSON.stringify(only.errors));
    assert.ok(only.warnings.includes('SVG giữ khung engine; dùng --format both để cắt sát'), JSON.stringify(only.warnings));
    const canvas = viewBoxOf(only.outputs[0].path);
    // --format both: PNG cắt theo khung bao nội dung + lề 24, SVG viết lại khung cho khớp.
    const both = await exportDiagram({ spec: spec('architecture'), html, format: 'both' });
    assert.equal(both.ok, true, JSON.stringify(both.errors));
    const svg = both.outputs.find((o) => o.path.endsWith('.svg')).path;
    const png = both.outputs.find((o) => o.path.endsWith('.png')).path;
    const cropped = viewBoxOf(svg);
    assert.ok(cropped.w * cropped.h < canvas.w * canvas.h * 0.9, `khung chưa được cắt: ${cropped.w}x${cropped.h} so canvas ${canvas.w}x${canvas.h}`);
    const root = /<svg\b[^>]*>/.exec(fs.readFileSync(svg, 'utf8'))[0];
    assert.equal(Number(/\swidth="([^"]+)"/.exec(root)[1]), cropped.w, 'width gốc phải theo viewBox mới');
    assert.equal(Number(/\sheight="([^"]+)"/.exec(root)[1]), cropped.h, 'height gốc phải theo viewBox mới');
    const img = decodePng(fs.readFileSync(png));
    assert.equal(img.width, Math.round(cropped.w * 2), 'PNG scale 2 rộng đúng khung đã cắt');
    assert.equal(img.height, Math.round(cropped.h * 2));
    // Dải trống toàn màu nền ở mép trên/dưới (cho phép chấm lưới mờ) không quá 10 % chiều cao.
    const bg = [img.data[0], img.data[1], img.data[2]];
    const rowBlank = (y) => {
      for (let x = 0; x < img.width; x += 1) {
        for (let c = 0; c < 3; c += 1) if (Math.abs(img.data[(y * img.width + x) * img.channels + c] - bg[c]) > 12) return false;
      }
      return true;
    };
    let top = 0;
    while (top < img.height && rowBlank(top)) top += 1;
    let bottom = 0;
    while (bottom < img.height && rowBlank(img.height - 1 - bottom)) bottom += 1;
    assert.ok(top <= img.height * 0.1, `dải trống phía trên ${top}/${img.height} px`);
    assert.ok(bottom <= img.height * 0.1, `dải trống phía dưới ${bottom}/${img.height} px`);
  } finally { rm(dir); }
});

test('run_png_kills_orphan_browser_by_reported_pid', async () => {
  // png.mjs có thể thoát (close() ném) mà trình duyệt còn sống: lớp bọc diệt theo browser_pid đã báo.
  const orphan = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', env: standaloneEnv() });
  const original = engineModule.runEngine;
  engineModule.runEngine = async () => ({ code: 1, stdout: `${JSON.stringify({ browser_pid: orphan.pid })}
`, stderr: 'Chrome did not exit', blocked: 0 });
  try {
    const r = await runPng({ exe: process.execPath, html: 'x', svg: 'y', png: 'z', theme: 'light', scale: 1, cwd: os.tmpdir() });
    assert.equal(r.code, 1);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.throws(() => process.kill(orphan.pid, 0), (e) => e.code === 'ESRCH', 'tiến trình mồ côi còn sống');
  } finally {
    engineModule.runEngine = original;
    try { orphan.kill('SIGKILL'); } catch { /* đã chết */ }
  }
});

const ON_WINDOWS = process.platform === 'win32' ? {} : { skip: 'chỉ Windows (taskkill, đường cài cố định)' };

test('findBrowser_probes_fixed_paths_only_and_loads_no_vendor_code', ON_WINDOWS, async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'diagram', 'lib', 'browser.cjs'), 'utf8');
  assert.ok(!/visual-check|import\(|pathToFileURL/.test(src), 'browser.cjs không được nạp mã vendor');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tk8-browser-'));
  try {
    // PATH có một chrome.exe giả: không được dùng.
    const fake = path.join(home, 'bin');
    fs.mkdirSync(fake);
    fs.writeFileSync(path.join(fake, 'chrome.exe'), '');
    const none = { ProgramFiles: path.join(home, 'a'), 'ProgramFiles(x86)': path.join(home, 'b'), LOCALAPPDATA: path.join(home, 'c'), PATH: fake, ARCHIFY_CHROME: path.join(fake, 'chrome.exe') };
    assert.equal(await findBrowser(none), null);
    // Đường cố định dưới Program Files (x86) và LOCALAPPDATA được tìm thấy; Edge trước Chrome.
    const edge = path.join(home, 'b', 'Microsoft', 'Edge', 'Application', 'msedge.exe');
    const chromeLocal = path.join(home, 'c', 'Google', 'Chrome', 'Application', 'chrome.exe');
    for (const f of [chromeLocal, edge]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ''); }
    assert.equal(await findBrowser(none), edge);
    fs.rmSync(edge);
    assert.equal(await findBrowser(none), chromeLocal);
  } finally { rm(home); }
});

test('run_png_kill_is_limited_to_the_browser_image_name', ON_WINDOWS, async () => {
  // pid báo về không còn là đúng exe trình duyệt (pid tái dùng): /FI IMAGENAME làm taskkill không động tới nó.
  const stranger = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore', env: standaloneEnv() });
  const original = engineModule.runEngine;
  engineModule.runEngine = async () => ({ code: 0, stdout: `${JSON.stringify({ browser_pid: stranger.pid })}\n`, stderr: '', blocked: 0 });
  try {
    await runPng({ exe: 'C:\\khong-co\\msedge.exe', html: 'x', svg: 'y', png: 'z', theme: 'light', scale: 1, cwd: os.tmpdir() });
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.doesNotThrow(() => process.kill(stranger.pid, 0), 'tiến trình lạ không được bị diệt');
  } finally {
    engineModule.runEngine = original;
    try { stranger.kill('SIGKILL'); } catch { /* đã chết */ }
  }
});
