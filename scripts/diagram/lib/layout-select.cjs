'use strict';
// Chọn dàn trang dùng chung cho build và export (agent-graph-studio:SPR-01, TK7, FR6.1-FR6.2):
// cùng đặc tả + cùng --layout -> cùng bố cục, nên HTML, SVG và PNG khớp nhau.
const fs = require('node:fs');
const path = require('node:path');
const { Fail, fail } = require('./engine-steps.cjs');
const elk = require('./elk-layout.cjs');

const LAYOUTS = ['auto', 'elk', 'archify'];

// Dàn trang Archify của đặc tả (receipt.layout).
function layoutOf(type, spec) {
  const mode = spec.layout && spec.layout.mode;
  if (type === 'architecture') return mode === 'auto' ? 'archify-auto' : 'archify-grid';
  if (type === 'erd' || type === 'class') return 'archify-grid';
  return 'n/a';
}

// Kiểm cờ --layout cho loại đặc tả; ném Fail (64 sai giá trị, 2 elk cho loại khác architecture).
function checkLayoutOption(wanted, type) {
  if (!LAYOUTS.includes(wanted)) throw fail(64, 'E_BAD_OPTION', `--layout phải là ${LAYOUTS.join('|')}`);
  if (wanted === 'elk' && type !== 'architecture') throw fail(2, 'E_LAYOUT_UNSUPPORTED', `--layout elk chỉ dùng cho architecture, không dùng cho "${type}".`);
}

// ELK khi: architecture và (--layout elk, hoặc auto + nhiều hơn ngưỡng + đặc tả đang để Archify tự xếp: layout.mode auto,
// hoặc không layout lẫn pos). Đặc tả xếp tay (pos) hoặc grid không bị ghi đè trừ khi --layout elk tường minh.
function wantsElk(type, spec, wanted) {
  if (type !== 'architecture' || wanted === 'archify') return false;
  if (wanted === 'elk') return true;
  const comps = Array.isArray(spec.components) ? spec.components : [];
  if (comps.length <= elk.ELK_NODE_THRESHOLD) return false;
  const mode = spec.layout && spec.layout.mode;
  return mode === 'auto' || (!mode && !comps.some((c) => Array.isArray(c.pos)));
}

function writeSpec(workdir, name, spec) {
  const file = path.join(workdir, name);
  fs.writeFileSync(file, JSON.stringify(spec), 'utf8');
  return file;
}

// Bản lùi: luôn dàn trang tự động của Archify (layout auto, bỏ pos tay).
function autoSpec(spec) {
  const copy = JSON.parse(JSON.stringify(spec));
  copy.layout = { mode: 'auto' };
  for (const c of copy.components || []) delete c.pos;
  return copy;
}

// withLayout(loaded, { layout, workdir, elkLayout?, elkTimeoutMs? }, attempt) -> { layout, warnings, result }
// attempt(specAbs) dựng/kiểm một đặc tả (build: validate+render+check; export: validate+bake) và ném Fail khi hỏng.
// ELK lỗi/quá hạn hoặc attempt ném Fail mã 2/5 với toạ độ ELK -> attempt lại với đặc tả auto; mã 6 không lùi.
async function withLayout(loaded, opts, attempt) {
  const { type, spec, abs } = loaded;
  const wanted = opts.layout || 'auto';
  if (!wantsElk(type, spec, wanted)) {
    return { layout: layoutOf(type, spec), warnings: [], result: await attempt(abs) };
  }
  let reason;
  try {
    const laid = await (opts.elkLayout || elk.layoutWithElk)(spec, { timeoutMs: opts.elkTimeoutMs || elk.ELK_TIMEOUT_MS });
    return { layout: 'elk', warnings: [], result: await attempt(writeSpec(opts.workdir, 'spec-elk.json', laid)) };
  } catch (e) {
    if (e instanceof Fail && e.exitCode === 6) throw e;
    reason = e instanceof Fail ? `bị Archify từ chối (${e.errors[0] ? e.errors[0].code : 'lỗi'})` : String(e.message || e);
  }
  const fallback = autoSpec(spec);
  const result = await attempt(writeSpec(opts.workdir, 'spec-fallback.json', fallback));
  return { layout: layoutOf(type, fallback), warnings: [`ELK ${reason}; dùng dàn trang Archify`], result };
}

module.exports = { LAYOUTS, layoutOf, checkLayoutOption, wantsElk, withLayout };
