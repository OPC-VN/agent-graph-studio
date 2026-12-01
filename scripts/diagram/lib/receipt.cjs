'use strict';
// Biên nhận JSON của lệnh build/export (hợp đồng bàn giao trong PLAN; agent-graph-studio:SPR-01, TK4).
const fs = require('node:fs');
const crypto = require('node:crypto');

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function outputEntry(p) {
  return { path: p, sha256: sha256File(p), bytes: fs.statSync(p).size };
}

// makeReceipt(partial) -> Receipt. `exitCode` (mã thoát của CLI) là thuộc tính KHÔNG liệt kê:
// không vào JSON in ra, nhưng bên gọi đọc được. ok mặc định = không có lỗi.
function makeReceipt(partial = {}) {
  const errors = partial.errors || [];
  const receipt = {
    ok: partial.ok !== undefined ? partial.ok : errors.length === 0,
    command: partial.command,
    engine: 'archify',
    type: partial.type || '',
    layout: partial.layout || 'n/a',
    outputs: partial.outputs || [],
    warnings: partial.warnings || [],
    errors,
    blocked: { node: 0, browser: 0, ...(partial.blocked || {}) },
    duration_ms: partial.duration_ms || 0,
  };
  Object.defineProperty(receipt, 'exitCode', { value: partial.exitCode || 0, enumerable: false, writable: true });
  return receipt;
}

module.exports = { makeReceipt, sha256File, outputEntry };
