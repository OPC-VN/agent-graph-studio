'use strict';
// Loại sơ đồ được hỗ trợ, đặt tên tệp ra, chống ghi đè (agent-graph-studio:SPR-01, TK4).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { resolveStation } = require('../../station.cjs');

const SUPPORTED_TYPES = Object.freeze(['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'tree', 'class', 'timeline', 'waterfall']);

class PathError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// Bỏ dấu tiếng Việt, chữ thường, ký tự ngoài [a-z0-9] thành '-', gộp '-', cắt 60 ký tự; rỗng -> 'diagram'.
function slug(title) {
  const s = String(title == null ? '' : title)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return s || 'diagram';
}

// Thư mục ra mặc định khi thiếu --out-dir.
function defaultOutDir() {
  if (process.env.AGS_DIAGRAM_OUT) return path.resolve(process.env.AGS_DIAGRAM_OUT);
  const station = resolveStation() || path.join(os.homedir(), 'OpcOS', 'workspaces', 'agent-graph-studio');
  return path.join(station, 'diagrams');
}

// outDir + tên (không đường dẫn) + đuôi -> đường đích; ném E_NAME_INVALID / E_EXISTS.
function resolveOut(outDir, name, ext) {
  const base = String(name);
  const stem = base.toLowerCase().endsWith(`.${ext}`) ? base.slice(0, -(ext.length + 1)) : base;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(stem) || stem.includes('..')) {
    throw new PathError('E_NAME_INVALID', `Tên tệp không hợp lệ: "${base}" (chỉ chữ, số, '.', '_', '-')`);
  }
  const dest = path.join(outDir, `${stem}.${ext}`);
  if (fs.existsSync(dest)) throw new PathError('E_EXISTS', `Tệp đã có, không ghi đè: ${dest}`);
  return dest;
}

module.exports = { SUPPORTED_TYPES, PathError, slug, defaultOutDir, resolveOut };
