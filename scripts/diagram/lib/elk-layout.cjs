'use strict';
// Dàn trang ELK cho sơ đồ architecture lớn (agent-graph-studio:SPR-01, TK7, FR6.1, FR6.2).
// ELK tính toạ độ trong worker_threads (ngắt được bằng terminate); chỉ lấy pos/size của thành phần,
// xoá khoá `layout` để renderer Archify dùng pos (render-architecture.mjs:2000-2001) và tự đi dây.
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const ELK_TIMEOUT_MS = 20000;
const ELK_NODE_THRESHOLD = 16; // chốt ở evidence/elk-threshold.md: ELK hơn rõ từ 17 thành phần
const WORKER_PATH = path.join(__dirname, 'elk-worker.cjs');

const PAD_NODE = '[top=30,left=30,bottom=30,right=30]';
const PAD_BOUNDARY = '[top=44,left=34,bottom=26,right=34]'; // lớn hơn inset mặc định của Archify (30/30/20) để khung không đè hàng xóm
const ROOT_OPTIONS = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.spacing.nodeNode': '40', // ≥ 24: Archify đòi cách nhau ≥ 8 px
  'elk.layered.spacing.nodeNodeBetweenLayers': '80',
  'elk.padding': PAD_NODE,
};

class ElkError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// Kích thước nút: size của đặc tả, không có thì ước từ độ dài chữ (Archify kiểm tràn chữ; sai thì lùi về dàn trang Archify).
function sizeOf(component) {
  if (Array.isArray(component.size) && component.size.length === 2) return [component.size[0], component.size[1]];
  const label = String(component.label || '');
  const sub = String(component.sublabel || '');
  const width = Math.min(256, Math.max(120, Math.ceil(Math.max(label.length * 7.5, sub.length * 6.2) + 44)));
  return [width, sub && component.tag ? 72 : 60];
}

// Mỗi thành phần thuộc boundary hẹp nhất (ít wraps nhất) chứa nó; boundary lồng vào boundary hẹp nhất bao nó nghiêm ngặt.
function boundaryTree(spec) {
  const boundaries = (Array.isArray(spec.boundaries) ? spec.boundaries : []).map((b, i) => ({ i, wraps: new Set(Array.isArray(b.wraps) ? b.wraps : []) }));
  const narrowest = (candidates) => candidates.reduce((best, b) => (!best || b.wraps.size < best.wraps.size ? b : best), null);
  const parentOf = new Map();
  for (const b of boundaries) {
    const supers = boundaries.filter((o) => o !== b && o.wraps.size > b.wraps.size && [...b.wraps].every((id) => o.wraps.has(id)));
    parentOf.set(b.i, narrowest(supers));
  }
  return { boundaries, parentOf, narrowest };
}

// Đặc tả -> đồ thị ELK. Nút ELK: "c:<id>" (thành phần), "b:<i>" (boundary, nút cha). Cạnh nằm ở gốc (INCLUDE_CHILDREN).
function buildElkGraph(spec) {
  const components = Array.isArray(spec.components) ? spec.components : [];
  const ids = new Set(components.map((c) => c.id));
  const { boundaries, parentOf, narrowest } = boundaryTree(spec);
  const boundaryNode = new Map(boundaries.map((b) => [b.i, { id: `b:${b.i}`, layoutOptions: { ...ROOT_OPTIONS, 'elk.padding': PAD_BOUNDARY }, children: [] }]));
  const root = { id: 'root', layoutOptions: ROOT_OPTIONS, children: [], edges: [] };
  for (const c of components) {
    const [width, height] = sizeOf(c);
    const home = narrowest(boundaries.filter((b) => b.wraps.has(c.id)));
    (home ? boundaryNode.get(home.i) : root).children.push({ id: `c:${c.id}`, width, height });
  }
  for (const b of boundaries) {
    const node = boundaryNode.get(b.i);
    if (!node.children.length && !boundaries.some((o) => parentOf.get(o.i) === b)) continue; // boundary rỗng: bỏ
    const parent = parentOf.get(b.i);
    (parent ? boundaryNode.get(parent.i) : root).children.push(node);
  }
  (Array.isArray(spec.connections) ? spec.connections : []).forEach((conn, i) => {
    if (ids.has(conn.from) && ids.has(conn.to)) root.edges.push({ id: `e:${i}`, sources: [`c:${conn.from}`], targets: [`c:${conn.to}`] });
  });
  return root;
}

// Đồ thị đã dàn -> bản sao đặc tả: components[].pos/size (toạ độ tuyệt đối, số nguyên), không còn `layout`.
function applyElkResult(spec, graph) {
  const abs = new Map();
  const walk = (node, ox, oy) => {
    for (const child of node.children || []) {
      const x = ox + (child.x || 0);
      const y = oy + (child.y || 0);
      if (child.id.startsWith('c:')) abs.set(child.id.slice(2), { x, y, w: child.width, h: child.height });
      else walk(child, x, y);
    }
  };
  walk(graph, 0, 0);
  const out = JSON.parse(JSON.stringify(spec));
  for (const c of out.components) {
    const g = abs.get(c.id);
    if (!g || ![g.x, g.y, g.w, g.h].every(Number.isFinite)) throw new ElkError('E_ELK_FAILED', `ELK không trả toạ độ cho thành phần "${c.id}"`);
    c.pos = [Math.round(g.x), Math.round(g.y)];
    c.size = [Math.round(g.w), Math.round(g.h)];
  }
  delete out.layout;
  return out;
}

// layoutWithElk(spec, { timeoutMs, onWorker?, workerExecArgv?, workerEnv? }) -> Promise<spec>
// Quá hạn -> worker.terminate() và ném E_ELK_TIMEOUT; lỗi -> E_ELK_FAILED. onWorker/workerExecArgv/workerEnv chỉ là đường thử cho test.
function layoutWithElk(spec, opts = {}) {
  const { timeoutMs = ELK_TIMEOUT_MS, onWorker = null, workerExecArgv = null, workerEnv = {} } = opts;
  return new Promise((resolve, reject) => {
    let settled = false;
    let worker;
    const done = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate().catch(() => {});
      fn(value);
    };
    try {
      const graph = buildElkGraph(spec);
      worker = new Worker(WORKER_PATH, {
        workerData: { graph },
        env: workerEnv, // worker không thừa hưởng process.env của lớp bọc
        ...(workerExecArgv ? { execArgv: workerExecArgv } : {}),
        resourceLimits: { maxOldGenerationSizeMb: 512 },
      });
    } catch (e) {
      reject(new ElkError('E_ELK_FAILED', `Không dựng được luồng ELK: ${e.message}`));
      return;
    }
    if (onWorker) onWorker(worker);
    const timer = setTimeout(() => done(reject, new ElkError('E_ELK_TIMEOUT', `quá hạn ${timeoutMs} ms`)), timeoutMs);
    worker.once('message', (m) => {
      if (!m || !m.ok) { done(reject, new ElkError('E_ELK_FAILED', `lỗi: ${m && m.message}`)); return; }
      try { done(resolve, applyElkResult(spec, m.graph)); } catch (e) { done(reject, e instanceof ElkError ? e : new ElkError('E_ELK_FAILED', e.message)); }
    });
    worker.once('error', (e) => done(reject, new ElkError('E_ELK_FAILED', `lỗi: ${e.message}`)));
    worker.once('exit', (code) => done(reject, new ElkError('E_ELK_FAILED', `luồng ELK thoát sớm (code ${code})`)));
  });
}

module.exports = { ELK_TIMEOUT_MS, ELK_NODE_THRESHOLD, ElkError, buildElkGraph, applyElkResult, layoutWithElk };
