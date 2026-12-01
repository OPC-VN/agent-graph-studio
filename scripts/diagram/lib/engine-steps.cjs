'use strict';
// Các bước dùng chung của build và export: đọc đặc tả, gọi engine qua runEngine (guard bật),
// đổi lỗi engine thành mã thoát của lớp bọc, chuyển tệp ra đích không ghi đè (agent-graph-studio:SPR-01, TK4).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const engine = require('./run-engine.cjs'); // gọi qua engine.runEngine để test thay được
const { SUPPORTED_TYPES } = require('./paths.cjs');

// Lỗi có mã thoát: dừng luồng và trở thành biên nhận lỗi.
class Fail extends Error {
  constructor(exitCode, errors) {
    super(errors[0] ? errors[0].message : 'fail');
    this.exitCode = exitCode;
    this.errors = errors;
  }
}
const fail = (exitCode, code, message, p = '') => new Fail(exitCode, [{ code, path: p, message }]);

// '/components/0' + thiếu 'id' -> 'components[0].id'.
function fieldPath(diag) {
  const subject = (diag && diag.subject) || {};
  const evidence = (diag && diag.evidence) || {};
  let out = '';
  for (const seg of String(subject.path || '').split('/').filter(Boolean)) {
    out += /^\d+$/.test(seg) ? `[${seg}]` : `${out ? '.' : ''}${seg}`;
  }
  if (evidence.keyword === 'required' && evidence.missingProperty) out += `${out ? '.' : ''}${evidence.missingProperty}`;
  return out;
}

// Đọc đặc tả JSON, kiểm loại. Trả { spec, type, abs }.
function loadSpec(specPath) {
  const abs = path.resolve(String(specPath || ''));
  let raw;
  try { raw = fs.readFileSync(abs, 'utf8'); } catch (e) {
    throw fail(2, 'E_SPEC_UNREADABLE', `Không đọc được đặc tả: ${abs} (${e.code || e.message})`);
  }
  let spec;
  try { spec = JSON.parse(raw); } catch (e) {
    throw fail(2, 'E_SPEC_JSON', `Đặc tả không phải JSON hợp lệ: ${e.message}`);
  }
  const type = spec && typeof spec === 'object' ? spec.diagram_type : undefined;
  if (typeof type !== 'string' || !SUPPORTED_TYPES.includes(type)) {
    throw fail(2, 'E_TYPE_UNSUPPORTED', `diagram_type "${type}" không được hỗ trợ; dùng một trong: ${SUPPORTED_TYPES.join(', ')}`, 'diagram_type');
  }
  return { spec, type, abs };
}

// Thư mục làm việc tạm của lượt chạy; engine chỉ ghi dưới đây.
function makeWorkdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'diagram-design-'));
}

// Một lượt chạy: cộng dồn số lần guard chặn, đổi thành mã 6 ngay khi có.
class EngineRun {
  constructor(workdir) { this.cwd = workdir; this.blocked = 0; }

  async exec(args) {
    const r = await engine.runEngine(args, { cwd: this.cwd });
    this.blocked += r.blocked || 0;
    if (r.blocked > 0) {
      throw fail(6, 'E_POLICY_RUNTIME', `Guard đã chặn ${r.blocked} thao tác (mạng, tiến trình hoặc ghi ngoài vùng) khi chạy "${args[0]}".`);
    }
    return r;
  }

  // validate --json: đạt -> cảnh báo; sai đặc tả -> mã 2 kèm đường trường; engine hỏng -> mã 5.
  async validate(type, specAbs) {
    const r = await this.exec(['validate', type, specAbs, '--json']);
    const json = parseJson(r.stdout);
    if (r.code === 0 && json && json.ok !== false) return warningsOf(json);
    if (json && json.ok === false) {
      const diags = Array.isArray(json.diagnostics) ? json.diagnostics : [];
      const errors = diags.length
        ? diags.map((d) => ({ code: String(d.code || 'E_SPEC'), path: fieldPath(d), message: String(d.message || json.error || '') }))
        : [{ code: 'E_SPEC', path: '', message: String(json.error || 'Đặc tả không đạt') }];
      throw new Fail(2, errors);
    }
    throw engineFailure('validate', r);
  }
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

function warningsOf(json) {
  const diags = Array.isArray(json.diagnostics) ? json.diagnostics : [];
  return diags.filter((d) => d.severity === 'warning').map((d) => String(d.message || d.code));
}

function engineFailure(step, r) {
  const tail = String(r.stderr || r.stdout || '').trim().slice(-400);
  return fail(5, 'E_ENGINE', `Engine lỗi ở bước ${step} (code ${r.code})${tail ? `: ${tail}` : ''}`);
}

// Chép exclusive (COPYFILE_EXCL): không bao giờ ghi đè. Trả đường đã ghi hoặc ném mã 3.
function copyExclusive(src, dest) {
  try {
    fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
  } catch (e) {
    if (e.code === 'EEXIST') throw fail(3, 'E_EXISTS', `Tệp đã có, không ghi đè: ${dest}`);
    throw e;
  }
  return dest;
}

module.exports = { Fail, fail, fieldPath, loadSpec, makeWorkdir, EngineRun, parseJson, engineFailure, copyExclusive };
