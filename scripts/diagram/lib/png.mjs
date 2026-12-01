// Xuất PNG của một trang HTML sơ đồ qua trình duyệt headless cách ly (agent-graph-studio:SPR-01, TK6, FR4).
// Chạy qua runEngine: `node png.mjs <html> <png> <theme> <scale> <svg>` dưới guard.mjs; trình duyệt là exe duy nhất
// guard cho spawn (AGS_GUARD_ALLOW_SPAWN). PNG ghi trong vùng ghi của lượt chạy (AGS_WRITE_ROOT).
// Cách ly: hồ sơ tạm riêng (ChromeVisualBrowser), kênh pipe (không cổng), Fetch chặn mọi URL ngoài file:/data:/blob:/about:,
// tải xuống bị từ chối, hộp thoại JS bị bỏ, env cắt gọn (không NODE_OPTIONS, không ARCHIFY_CHROME_NO_SANDBOX).
// Kết quả: một dòng JSON cuối stdout { ok, blocked_browser, pwned, clicks, ... }; lỗi -> stderr + mã 1.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ChromeVisualBrowser } from '../../../vendor/archify/archify/bin/visual-check.mjs';

const ALLOWED_SCHEMES = new Set(['file:', 'data:', 'blob:', 'about:']);
const VIEWPORT = Object.freeze({ width: 1600, height: 1000 });
const CLICK_PASSES = 2;
const MAX_CLICKS = 200;
const CLICK_TIMEOUT_MS = 2000;
// Cờ ở tầng trình duyệt, lưới thứ hai sau Fetch: Fetch không thấy WebRTC/UDP tới IP viết thẳng và dừng yêu cầu trước khi phân giải tên.
//   host-resolver-rules: mọi tên miền không phân giải được; proxy-server=127.0.0.1:1: TCP ra ngoài đi vào cổng chết;
//   proxy-bypass-list=<-loopback>: bỏ ngoại lệ ngầm của loopback (127.0.0.1 cũng đi vào proxy chết);
//   webrtc-ip-handling-policy: WebRTC chỉ được dùng UDP qua proxy (tức là không có UDP nào). Đo trên Edge: tên cũ
//   `--webrtc-ip-handling-policy` là cờ có tác dụng (khi chỉ có `--force-...` thì STUN UDP tới 127.0.0.1 vẫn ra);
//   giữ cả hai tên để Chrome/Edge bản khác nhau đều nhận.
const HARDENING_FLAGS = Object.freeze([
  '--host-resolver-rules=MAP * ~NOTFOUND',
  '--proxy-server=127.0.0.1:1',
  '--proxy-bypass-list=<-loopback>',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
]);
// Lề quanh khung bao nội dung, theo đơn vị viewBox.
const CROP_MARGIN = 24;

const CLICKABLE_SELECTOR = 'button, [role=button], [tabindex]';

// Env của tiến trình trình duyệt: chỉ những biến tối thiểu; không NODE_OPTIONS/AGS_*/ARCHIFY_*.
export function browserEnv(source = process.env) {
  const env = {};
  for (const key of ['SystemRoot', 'TEMP', 'TMP']) {
    if (source[key] !== undefined) env[key] = source[key];
  }
  return env;
}

// spawn có thêm cờ cứng hoá; vẫn đi qua child_process.spawn đã vá của guard (exe phải là trình duyệt được phép).
function spawnWithResolverRule(file, args, options) {
  return spawn(file, [...args, ...HARDENING_FLAGS], options);
}

function parseArgs(argv) {
  const [html, png, theme, scaleText, svg] = argv;
  const scale = Number(scaleText);
  if (!html || !png || !svg || !['light', 'dark'].includes(theme) || ![1, 2, 3, 4].includes(scale)) {
    throw new Error('Cú pháp: png.mjs <html> <png> <light|dark> <1-4> <svg>');
  }
  return { html, png, theme, scale, svg };
}

async function evaluate(cdp, sessionId, expression, { awaitPromise = false, timeoutMs = 15000 } = {}) {
  const response = await cdp.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true }, sessionId, timeoutMs);
  if (response.exceptionDetails) {
    throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text || 'Runtime.evaluate lỗi');
  }
  return response.result?.value;
}

// Chặn mạng: Fetch trên trang và trên mọi mục tiêu con (iframe khác tiến trình, worker).
async function installNetworkBlock(cdp, sessionId, state) {
  const enableFetch = (sid) => cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, sid);
  cdp.subscribe((message) => {
    if (message.method === 'Fetch.requestPaused') {
      const { requestId, request } = message.params;
      let scheme = '';
      try { scheme = new URL(request.url).protocol; } catch { scheme = ''; }
      if (ALLOWED_SCHEMES.has(scheme)) {
        cdp.send('Fetch.continueRequest', { requestId }, message.sessionId).catch(() => {});
      } else {
        state.blocked += 1;
        cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }, message.sessionId).catch(() => {});
      }
    } else if (message.method === 'Target.attachedToTarget') {
      const sid = message.params.sessionId;
      enableFetch(sid)
        .then(() => cdp.send('Runtime.runIfWaitingForDebugger', {}, sid))
        .catch(() => {});
    } else if (message.method === 'Page.javascriptDialogOpening') {
      cdp.send('Page.handleJavaScriptDialog', { accept: false }, message.sessionId).catch(() => {});
    }
  });
  await enableFetch(sessionId);
  await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sessionId);
}

async function waitStable(cdp, sessionId) {
  await evaluate(cdp, sessionId, `(function () {
    document.documentElement.setAttribute('data-motion', 'still');
    var fonts = document.fonts && document.fonts.ready ? document.fonts.ready.catch(function () {}) : Promise.resolve();
    return fonts.then(function () {
      if (window.Archify && Archify.layoutStability && typeof Archify.layoutStability.whenStable === 'function') {
        return Archify.layoutStability.whenStable();
      }
      return new Promise(function (resolve) { requestAnimationFrame(function () { requestAnimationFrame(resolve); }); });
    });
  })()`, { awaitPromise: true, timeoutMs: 30000 });
}

// Bấm từng phần tử nhìn thấy (offsetParent !== null), tối đa MAX_CLICKS phần tử mỗi lượt, hạn CLICK_TIMEOUT_MS mỗi lần.
async function clickEverything(cdp, sessionId) {
  let clicked = 0;
  for (let pass = 0; pass < CLICK_PASSES; pass += 1) {
    const total = await evaluate(cdp, sessionId, `(function () {
      var all = Array.prototype.filter.call(document.querySelectorAll(${JSON.stringify(CLICKABLE_SELECTOR)}), function (el) { return el.offsetParent !== null; });
      window.__agsClickList = all.slice(0, ${MAX_CLICKS});
      return window.__agsClickList.length;
    })()`);
    for (let i = 0; i < total; i += 1) {
      try {
        await evaluate(cdp, sessionId, `(function () { var el = window.__agsClickList[${i}]; if (el && el.isConnected) el.click(); })()`, { timeoutMs: CLICK_TIMEOUT_MS });
        clicked += 1;
      } catch { /* quá hạn hoặc phần tử biến mất: bỏ qua, tiếp phần tử sau */ }
    }
    await evaluate(cdp, sessionId, 'delete window.__agsClickList; undefined').catch(() => {});
  }
  return clicked;
}

// Mở một tệp file: và đợi nạp xong.
async function open(cdp, sessionId, url) {
  const loaded = cdp.waitFor('Page.loadEventFired', sessionId, 30000);
  loaded.catch(() => {});
  const nav = await cdp.send('Page.navigate', { url }, sessionId);
  if (nav.errorText) throw new Error(`Trình duyệt không mở được trang: ${nav.errorText}`);
  await loaded;
}

// Đo SVG bake: kích thước thuộc tính, viewBox (canvas của engine) và khung bao nội dung + lề CROP_MARGIN (đơn vị viewBox),
// kẹp trong canvas để nền bake phủ hết khung. Nội dung = con trực tiếp của gốc trừ title/desc/style/defs/metadata/script,
// nền bake và lớp chấm lưới (rect).
async function measureSvg(cdp, sessionId) {
  const size = await evaluate(cdp, sessionId, `(function () {
    var svg = document.documentElement;
    if (!svg || svg.localName !== 'svg') return null;
    var vb = svg.viewBox && svg.viewBox.baseVal;
    if (!vb || !(vb.width > 0) || !(vb.height > 0)) return null;
    var w = parseFloat(svg.getAttribute('width')) || vb.width;
    var h = parseFloat(svg.getAttribute('height')) || vb.height;
    var skip = { title: 1, desc: 1, style: 1, defs: 1, metadata: 1, script: 1 };
    var root = svg.getBoundingClientRect();
    var sx = root.width / vb.width;
    var sy = root.height / vb.height;
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    Array.prototype.forEach.call(svg.children, function (el) {
      if (skip[el.localName]) return;
      if (el.localName === 'rect' && (el.classList.contains('archify-bake-background') || (el.getAttribute('fill') || '').indexOf('#grid') >= 0)) return;
      var r = el.getBoundingClientRect();
      if (!(r.width > 0 || r.height > 0)) return;
      x0 = Math.min(x0, vb.x + (r.left - root.left) / sx);
      y0 = Math.min(y0, vb.y + (r.top - root.top) / sy);
      x1 = Math.max(x1, vb.x + (r.right - root.left) / sx);
      y1 = Math.max(y1, vb.y + (r.bottom - root.top) / sy);
    });
    if (!(x1 > x0 && y1 > y0)) return { width: w, height: h, viewBox: { x: vb.x, y: vb.y, w: vb.width, h: vb.height }, crop: null };
    var m = ${CROP_MARGIN};
    var cx = Math.max(vb.x, x0 - m), cy = Math.max(vb.y, y0 - m);
    var cw = Math.min(vb.x + vb.width, x1 + m) - cx, ch = Math.min(vb.y + vb.height, y1 + m) - cy;
    function r2(n) { return Math.round(n * 100) / 100; }
    return { width: w, height: h, viewBox: { x: vb.x, y: vb.y, w: vb.width, h: vb.height }, crop: { x: r2(cx), y: r2(cy), w: r2(cw), h: r2(ch) } };
  })()`);
  if (!size || !(size.width > 0) || !(size.height > 0)) throw new Error('SVG của sơ đồ không có kích thước (width/height/viewBox).');
  return size;
}

// Hai việc trong một trình duyệt: (1) mở HTML thật, bấm mọi nút hai lượt, kiểm window.__pwned (cổng an toàn FR2.1);
// (2) chụp SVG bake cùng sơ đồ ở hệ số phóng `scale` (FR4.1). Mạng bị Fetch chặn ở cả hai trang.
async function run({ html, png, theme, scale, svg }) {
  const exe = process.env.AGS_GUARD_ALLOW_SPAWN;
  if (!exe) throw new Error('Thiếu AGS_GUARD_ALLOW_SPAWN (đường trình duyệt).');
  const state = { blocked: 0 };
  const browser = new ChromeVisualBrowser(exe, { env: browserEnv(), spawnImpl: spawnWithResolverRule, shutdownTimeoutMs: 10000 });
  try {
    process.stdout.write(`${JSON.stringify({ browser_pid: browser.child.pid })}\n`);
    const { cdp } = browser;
    const sessionId = await browser.sessionPromise;
    await installNetworkBlock(cdp, sessionId, state);
    await cdp.send('Emulation.setDeviceMetricsOverride', { ...VIEWPORT, deviceScaleFactor: 1, mobile: false }, sessionId);
    const htmlUrl = pathToFileURL(html);
    htmlUrl.searchParams.set('theme', theme);
    await open(cdp, sessionId, htmlUrl.href);
    await waitStable(cdp, sessionId);
    const clicks = await clickEverything(cdp, sessionId);
    await waitStable(cdp, sessionId);
    const readPwned = () => evaluate(cdp, sessionId, 'typeof window.__pwned === "undefined" ? null : String(window.__pwned)');
    let pwned = await readPwned();

    await open(cdp, sessionId, pathToFileURL(svg).href);
    pwned = pwned ?? await readPwned(); // SVG bake cũng là tài liệu có thể chạy mã: dò lại ở đó
    const size = await measureSvg(cdp, sessionId);
    const width = Math.ceil(size.width);
    const height = Math.ceil(size.height);
    const crop = size.crop || { x: size.viewBox.x, y: size.viewBox.y, w: size.viewBox.w, h: size.viewBox.h };
    const sx = size.width / size.viewBox.w;
    const sy = size.height / size.viewBox.h;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false }, sessionId);
    const shot = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: true,
      clip: { x: (crop.x - size.viewBox.x) * sx, y: (crop.y - size.viewBox.y) * sy, width: crop.w * sx, height: crop.h * sy, scale: 1 },
    }, sessionId, 30000);
    if (!shot.data) throw new Error('Trình duyệt trả ảnh rỗng.');
    fs.writeFileSync(png, Buffer.from(shot.data, 'base64'), { flag: 'wx' });
    process.stdout.write(`${JSON.stringify({ ok: true, blocked_browser: state.blocked, pwned, clicks, crop: size.crop, viewBox: size.viewBox, svg: { width: size.width, height: size.height } })}\n`);
  } finally {
    await browser.close();
  }
}

// Chỉ chạy khi là tệp đầu vào (test nhập tệp này để thử browserEnv).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(parseArgs(process.argv.slice(2))).then(() => { process.exitCode = 0; }, (e) => {
    process.stderr.write(`${e && e.message ? e.message : e}\n`);
    process.exitCode = 1;
  });
}
