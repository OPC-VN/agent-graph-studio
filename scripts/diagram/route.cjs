'use strict';
// Gợi ý loại sơ đồ và dàn trang từ một câu tình huống (agent-graph-studio:SPR-01, TK8, FR5.2).
// Chạy cục bộ thuần chuỗi: không mạng, không tiến trình con, không đọc đặc tả.
const fs = require('node:fs');
const path = require('node:path');
const { ELK_NODE_THRESHOLD } = require('./lib/elk-layout.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const ROUTE_TABLE = Object.freeze(JSON.parse(fs.readFileSync(path.join(__dirname, 'route-table.json'), 'utf8')));
const SMALL = 'architecture-small';
const LARGE = 'architecture-large';
const MERMAID = 'mermaid';

// Yêu cầu ngoài phạm vi skill: route trả id 'out-of-scope', type null và lý do + gợi ý (không đoán sang loại khác).
const OUT_OF_SCOPE = Object.freeze([
  { keywords: ['logo hãng', 'logo', 'brand mark'], why: 'Ngoài phạm vi: bản này không hỗ trợ logo hãng (engine tải logo qua mạng nên bị chặn). Dùng nhãn chữ và `type` của thành phần.' },
  { keywords: ['mind map', 'mindmap', 'sơ đồ tư duy'], why: 'Ngoài phạm vi: không có loại mind map. Nếu nội dung là phân cấp một gốc, viết thành loại `tree`.' },
  { keywords: ['bản đồ tương tác', 'interactive map', 'bản đồ lớn'], why: 'Ngoài phạm vi: bản đồ tương tác lớn để sprint sau. Sơ đồ nhỏ hơn dùng `architecture` hoặc `dataflow`.' },
  { keywords: ['pdf'], why: 'Ngoài phạm vi: chưa xuất PDF. Dùng `export --format both` lấy SVG và PNG rồi chèn vào tài liệu.' },
  { keywords: ['bảng trắng', 'whiteboard', 'explainer', 'video explainer'], why: 'Ngoài phạm vi: bảng trắng và explainer/video không do skill này làm.' },
]);

// Bỏ dấu (NFD), đ -> d, chữ thường.
function normalize(text) {
  return String(text == null ? '' : text).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

const ARCH_WORDS = ['kien truc', 'microservice', 'thanh phan', 'service', 'architecture', 'component'];
const escapeRe = (kw) => kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const startsWord = (haystack, kw) => new RegExp(`(^|[^a-z0-9])${escapeRe(kw)}`).test(haystack);
const score = (haystack, row) => row.keywords.filter((k) => startsWord(haystack, normalize(k))).length;
// Khớp trọn từ (cả hai đầu): dùng cho từ khoá ngoài phạm vi để «logo» không trúng «logout».
const wholeWord = (haystack, kw) => new RegExp(`(^|[^a-z0-9])${escapeRe(kw)}($|[^a-z0-9])`).test(haystack);
const scoreWhole = (haystack, row) => row.keywords.filter((k) => wholeWord(haystack, normalize(k))).length;

// Câu có số > ngưỡng ELK đi cùng từ về kiến trúc/thành phần/service (ELK chỉ tự bật khi > ngưỡng, nên 16 vẫn là «nhỏ»).
function hasBigNumber(haystack) {
  const nums = (haystack.match(/\d+/g) || []).map(Number);
  return nums.some((n) => n > ELK_NODE_THRESHOLD) && ARCH_WORDS.some((w) => startsWord(haystack, w));
}

// route(text) -> { id, type, layout, why, example, alternatives }
function route(text) {
  const h = normalize(text);
  const scores = new Map(ROUTE_TABLE.map((r) => [r.id, score(h, r)]));
  const small = scores.get(SMALL);
  const otherMax = Math.max(0, ...ROUTE_TABLE.filter((r) => ![SMALL, LARGE].includes(r.id)).map((r) => scores.get(r.id)));
  const own = scores.get(LARGE);
  const rule = hasBigNumber(h) && small > 0 && otherMax < small;
  if (own > 0 || rule) scores.set(LARGE, small + own + (rule ? 1 : 0));

  let best = null;
  for (const r of ROUTE_TABLE) { // hoà điểm: dòng đứng trước trong bảng thắng
    const s = scores.get(r.id);
    if (s > 0 && (!best || s > scores.get(best.id))) best = r;
  }
  const abs = (row) => (row.example ? path.join(ROOT, row.example) : null);
  const bestScore = best ? scores.get(best.id) : 0;
  const oos = OUT_OF_SCOPE.map((o) => ({ ...o, s: scoreWhole(h, o) })).filter((o) => o.s > 0).sort((a, b) => b.s - a.s)[0];
  const mermaid = best && best.id === MERMAID;
  if (mermaid || (oos && oos.s > 0 && oos.s >= bestScore)) {
    const alternatives = ROUTE_TABLE.filter((r) => r.id !== MERMAID && scores.get(r.id) > 0)
      .sort((a, b) => scores.get(b.id) - scores.get(a.id)).map((r) => r.id);
    const why = mermaid && !(oos && oos.s > 0 && oos.s >= bestScore) ? best.why : oos.why;
    return { id: 'out-of-scope', type: null, layout: 'n/a', why, example: null, alternatives };
  }
  if (!best) {
    const row = ROUTE_TABLE.find((r) => r.id === SMALL);
    return { id: row.id, type: 'architecture', layout: 'archify-auto', why: 'mặc định', example: abs(row), alternatives: ROUTE_TABLE.filter((r) => r.id !== row.id).map((r) => r.id) };
  }
  const alternatives = ROUTE_TABLE.filter((r) => r.id !== best.id && scores.get(r.id) > 0)
    .sort((a, b) => scores.get(b.id) - scores.get(a.id)).map((r) => r.id);
  return { id: best.id, type: best.type, layout: best.layout, why: best.why, example: abs(best), alternatives };
}

module.exports = { route, normalize, ROUTE_TABLE };
