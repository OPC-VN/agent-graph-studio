'use strict';
// Chính sách đặc tả, CSP và kiểm HTML của lớp bọc diagram (agent-graph-studio:SPR-01, TK5; FR1.4, FR2.1, FR2.2).
// - checkSpec: từ chối trường làm engine mở mạng hoặc chạy git, trước khi chạy engine.
// - injectCsp: chèn thẻ Content-Security-Policy với băm tính từ chính các khối <script> nội tuyến.
// - checkHtml: HTML đầu ra không tải tài nguyên ngoài và có CSP cấm kết nối.
const crypto = require('node:crypto');

// Chuỗi tấn công dùng cho test thoát ký tự (FR2.1, SC3); TK6 dùng lại ở trình duyệt.
const ATTACK_STRINGS = Object.freeze([
  '<script>window.__pwned=1</script>',
  '<img src=x onerror="window.__pwned=1">',
  'javascript:window.__pwned=1',
  '</style><script>window.__pwned=1</script>',
  '"><svg onload="window.__pwned=1">',
  '{{constructor.constructor("window.__pwned=1")()}}',
]);

// Biến thể ngắn của chuỗi tấn công: vừa nhãn nút, làn, cạnh, người tham gia mà engine còn chịu (ràng buộc chiều rộng).
const ATTACK_STRINGS_SHORT = Object.freeze([
  '<svg onload=P()>',
  '"><svg/onload=P>',
  '<img src=x onerror=P>',
  '</script><b>X',
  '</style><b>Y',
  "'><a href=javascript:P>",
]);

// Băm SHA-256 (base64) của hai khối <script> thực thi mà template Archify (vendor/archify, pin d6b0f71f2, archify 3.3.2)
// sinh ra: 1.104 và 488.387 byte UTF-8, giống hệt ở mọi loại sơ đồ và mọi nội dung đặc tả (đo ở 11 đặc tả).
// Vendor khai `-text` (giữ byte) nên băm không đổi theo EOL. Đổi vendor/template thì đo và cập nhật hằng này.
const TEMPLATE_SCRIPT_HASHES = Object.freeze([
  '2bHRpy6NCJnBMLP1uWLpzCNclUMg79W5Fzj8fNLlOAI=',
  'qxzet9s7LHB2xdM8mJXvM9s1bxS+cI2W71qnkKzEeYg=',
]);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ['components', 0, 'brand'] -> 'components[0].brand'
function joinPath(parts) {
  let out = '';
  for (const p of parts) out += typeof p === 'number' ? `[${p}]` : `${out ? '.' : ''}${p}`;
  return out;
}

// Liên kết hợp lệ: đường tương đối nằm trong thư mục đích, hoặc https://.
function linkProblem(value) {
  if (typeof value !== 'string') return 'không phải chuỗi';
  let v = value;
  // Giải mã %-encoding (tối đa 3 lớp) trước khi xét scheme và '..': %2e%2e/x.html là '..'. Mã % hỏng thì xét nguyên văn.
  for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(v); i += 1) {
    try { v = decodeURIComponent(v); } catch { break; }
  }
  v = v.replace(/[\u0000- ]/g, ''); // trình duyệt bỏ khoảng trắng, tab, xuống dòng khi đọc scheme
  if (/^https:\/\//i.test(v)) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return `scheme không cho phép (${v.split(':')[0].toLowerCase()}:)`;
  if (/^[\\/]/.test(v)) return 'đường tuyệt đối hoặc // không cho phép';
  if (v.split(/[\\/]/).includes('..')) return 'đường tương đối thoát khỏi thư mục đích';
  return null;
}

// checkSpec(spec) -> Array<{code, path, message}>; mảng rỗng = đạt.
function checkSpec(spec) {
  const errors = [];
  const add = (code, parts, message) => errors.push({ code, path: joinPath(parts), message });
  const checkLink = (value, parts) => {
    const why = linkProblem(value);
    if (why) add('E_LINK_SCHEME', parts, `Liên kết "${String(value).slice(0, 80)}" bị từ chối: ${why}. Chỉ nhận đường tương đối trong thư mục đích hoặc https://.`);
  };
  const walk = (node, parts) => {
    if (Array.isArray(node)) { node.forEach((x, i) => walk(x, [...parts, i])); return; }
    if (!isObj(node)) return;
    for (const [k, v] of Object.entries(node)) {
      const here = [...parts, k];
      if (k === 'brand') add('E_BRAND', here, 'Trường brand bị từ chối: engine có thể tải logo qua mạng; bản này không hỗ trợ logo hãng.');
      else if (k === 'sources') add('E_SOURCES', here, 'Trường sources bị từ chối: engine có thể chạy git hoặc tải nguồn.');
      else if (k === 'href' || k === 'parentHref') checkLink(v, here);
      else if (k === 'drilldowns') {
        if (Array.isArray(v)) {
          v.forEach((d, i) => {
            if (typeof d === 'string') checkLink(d, [...here, i]);
            else if (isObj(d) && 'href' in d) checkLink(d.href, [...here, i, 'href']);
          });
        } else if (v !== undefined && v !== null) checkLink(v, here);
      }
      walk(v, here);
    }
  };
  if (!isObj(spec)) return errors;
  walk(spec, []);
  if (isObj(spec.meta) && spec.meta.repository !== undefined) {
    add('E_REPOSITORY', ['meta', 'repository'], 'Trường meta.repository bị từ chối: engine có thể chạy git trên kho đó.');
  }
  // drilldowns[].href đã được walk quét một lần; bỏ lặp cùng đường.
  const seen = new Set();
  return errors.filter((e) => { const key = `${e.code}|${e.path}`; if (seen.has(key)) return false; seen.add(key); return true; });
}

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const JS_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'module', 'text/ecmascript', 'application/ecmascript', 'application/x-javascript', 'text/jscript', 'text/livescript']);

function attrValue(attrs, name) {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs);
  return m ? (m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3]) : null;
}

// Khối <script> nội tuyến mà trình duyệt thực thi (không có src, type không phải khối dữ liệu).
function executableInlineScripts(html) {
  const out = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    if (attrValue(m[1], 'src') !== null) continue;
    const type = (attrValue(m[1], 'type') || '').trim().toLowerCase();
    if (JS_TYPES.has(type)) out.push(m[2]);
  }
  return out;
}

const sha256b64 = (text) => crypto.createHash('sha256').update(text, 'utf8').digest('base64');

const CSP_META_RE = /<meta\b(?:[^>"']|"[^"]*"|'[^']*')*?http-equiv\s*=\s*(?:"content-security-policy"|'content-security-policy'|content-security-policy)(?:[^>"']|"[^"]*"|'[^']*')*>\s*/gi;

function buildCsp(html) {
  const hashes = [...new Set(executableInlineScripts(html).map((s) => `'sha256-${sha256b64(s)}'`))];
  const script = hashes.length ? hashes.join(' ') : "'none'";
  return `default-src 'none'; script-src ${script}; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'`;
}

// injectCsp(html) -> html: thẻ CSP ngay sau <head>, trước mọi script. Thẻ CSP có sẵn bị thay.
function injectCsp(html) {
  const input = String(html);
  const head = /<head\b[^>]*>/i.exec(input);
  if (!head) {
    const err = new Error('HTML không có thẻ <head> để chèn CSP');
    err.code = 'E_NO_HEAD';
    throw err;
  }
  const stripped = input.replace(CSP_META_RE, '');
  const at = /<head\b[^>]*>/i.exec(stripped);
  const csp = buildCsp(stripped);
  const tag = `\n  <meta http-equiv="Content-Security-Policy" content="${csp}">`;
  return stripped.slice(0, at.index + at[0].length) + tag + stripped.slice(at.index + at[0].length);
}

// ---- checkHtml ----

const TAG_RE = /<([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const ATTR_RE = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const URL_ATTRS = new Set(['src', 'srcset', 'poster', 'data', 'action', 'formaction']);
const REMOTE_RE = /^(?:(?:https?|wss?|ftp):|\/\/)/i;

function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16) || 32))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(parseInt(d, 10) || 32))
    .replace(/&colon;/gi, ':').replace(/&sol;/gi, '/').replace(/&amp;/gi, '&');
}

// Giá trị URL như trình duyệt đọc: bỏ khoảng trắng đầu và tab/xuống dòng giữa chừng.
const normUrl = (s) => decodeEntities(s).replace(/[\t\n\r]/g, '').replace(/^[\u0000- ]+/, '');
const isRemote = (s) => REMOTE_RE.test(normUrl(s));
const URL_FN_REMOTE_RE = /url\(\s*(["']?)\s*((?:https?|wss?|ftp):|\/\/)/i;
const IMPORT_REMOTE_RE = /@import\s*(?:url\(\s*)?(["']?)\s*((?:https?|wss?|ftp):|\/\/)/i;

// checkHtml(html, options?) -> Array<{code, message}>; extraScriptHashes bổ sung mã băm SHA-256 base64, mặc định [].
function checkHtml(html, options = {}) {
  const errors = [];
  const remote = (message) => errors.push({ code: 'E_REMOTE_REF', message });
  const text = String(html);
  // Thân <script> (mã và dữ liệu JSON) và chú thích không phải đánh dấu: bỏ trước khi quét thẻ.
  const markup = text.replace(SCRIPT_RE, (m, attrs) => `<script${attrs}></script>`).replace(/<!--[\s\S]*?-->/g, '');
  let hasCsp = false;
  let strongCsp = false;
  for (const tag of markup.matchAll(TAG_RE)) {
    const name = tag[1].toLowerCase();
    const attrs = {};
    for (const a of tag[2].matchAll(ATTR_RE)) {
      const v = a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : a[4] !== undefined ? a[4] : '';
      attrs[a[1].toLowerCase()] = v;
    }
    if (name === 'meta' && String(attrs['http-equiv'] || '').toLowerCase() === 'content-security-policy') {
      hasCsp = true;
      const csp = decodeEntities(String(attrs.content || ''));
      strongCsp = /(?:^|;)\s*connect-src\s+'none'\s*(?:;|$)/i.test(csp) && /(?:^|;)\s*default-src\s+'none'\s*(?:;|$)/i.test(csp);
    }
    if (name === 'meta' && String(attrs['http-equiv'] || '').toLowerCase() === 'refresh') {
      // Điều hướng không bị CSP chặn: mọi <meta refresh> bị từ chối, dù content có url= hay không.
      remote(`<meta http-equiv="refresh" content="${String(attrs.content || '').slice(0, 80)}"> bị từ chối (điều hướng)`);
    }
    for (const [k, v] of Object.entries(attrs)) {
      if (URL_ATTRS.has(k)) {
        const candidates = k === 'srcset' ? v.split(',').map((c) => c.trim().split(/\s+/)[0]) : [v];
        if (candidates.some((c) => c && isRemote(c))) remote(`<${name} ${k}="${v.slice(0, 80)}"> trỏ ra ngoài`);
      } else if ((k === 'href' || k === 'xlink:href') && name !== 'a' && name !== 'area' && isRemote(v)) {
        remote(`<${name} ${k}="${v.slice(0, 80)}"> trỏ ra ngoài`);
      }
      if (URL_FN_REMOTE_RE.test(decodeEntities(v))) remote(`url() trỏ ra ngoài trong thuộc tính ${k} của <${name}>`);
    }
  }
  for (const m of markup.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    const css = m[1].replace(/\/\*[\s\S]*?\*\//g, '');
    if (URL_FN_REMOTE_RE.test(css)) remote('url() trỏ ra ngoài trong <style>');
    if (IMPORT_REMOTE_RE.test(css)) remote('@import trỏ ra ngoài trong <style>');
  }
  // Mã thực thi phải khớp băm của template hoặc băm hợp lệ do bên gọi cung cấp.
  const pinned = new Set(TEMPLATE_SCRIPT_HASHES);
  const extraScriptHashes = options?.extraScriptHashes ?? [];
  if (Array.isArray(extraScriptHashes)) {
    for (const hash of extraScriptHashes) {
      if (typeof hash === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(hash)) pinned.add(hash);
    }
  }
  executableInlineScripts(text).forEach((code, i) => {
    const h = sha256b64(code);
    if (!pinned.has(h)) errors.push({ code: 'E_INJECTED', message: `Khối script thực thi #${i + 1} (${Buffer.byteLength(code, 'utf8')} byte, sha256-${h}) không thuộc template.` });
  });
  for (const m of text.matchAll(SCRIPT_RE)) {
    if (attrValue(m[1], 'src') !== null) errors.push({ code: 'E_INJECTED', message: '<script src> không được phép: mọi script phải nội tuyến và nằm trong danh sách băm của template.' });
  }
  if (!hasCsp) errors.push({ code: 'E_NO_CSP', message: 'Thiếu thẻ <meta http-equiv="Content-Security-Policy">.' });
  else if (!strongCsp) errors.push({ code: 'E_NO_CSP', message: "CSP thiếu default-src 'none' hoặc connect-src 'none'." });
  return errors;
}

module.exports = { ATTACK_STRINGS, ATTACK_STRINGS_SHORT, TEMPLATE_SCRIPT_HASHES,checkSpec, injectCsp, checkHtml, executableInlineScripts, linkProblem };
