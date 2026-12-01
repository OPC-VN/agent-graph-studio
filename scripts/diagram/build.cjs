'use strict';
// Lệnh build: đặc tả -> chính sách -> validate -> render -> check -> CSP + kiểm HTML -> một tệp HTML ở đích (agent-graph-studio:SPR-01, TK4, TK5).
// Không dùng deliver/finalize của Archify; engine chỉ ghi trong thư mục tạm của lượt chạy.
const fs = require('node:fs');
const path = require('node:path');
const { PathError, slug, resolveOut } = require('./lib/paths.cjs');
const { makeReceipt, outputEntry } = require('./lib/receipt.cjs');
const { checkSpec, injectCsp, checkHtml } = require('./lib/policy.cjs');
const { Fail, fail, loadSpec, makeWorkdir, EngineRun, parseJson, engineFailure, copyExclusive } = require('./lib/engine-steps.cjs');
const elk = require('./lib/elk-layout.cjs');

const LAYOUTS = ['auto', 'elk', 'archify'];

// Dàn trang Archify của đặc tả (receipt.layout).
function layoutOf(type, spec) {
  const mode = spec.layout && spec.layout.mode;
  if (type === 'architecture') return mode === 'auto' ? 'archify-auto' : 'archify-grid';
  if (type === 'erd' || type === 'class') return 'archify-grid';
  return 'n/a';
}

// Đặc tả gốc cho lần dựng lùi: thiếu cả layout lẫn pos thì thêm layout auto để renderer có toạ độ.
function withAutoLayout(spec, abs, workdir) {
  if (spec.layout || (spec.components || []).every((c) => Array.isArray(c.pos))) return { spec, abs };
  const copy = { ...spec, layout: { mode: 'auto' } };
  const file = path.join(workdir, 'spec-fallback.json');
  fs.writeFileSync(file, JSON.stringify(copy), 'utf8');
  return { spec: copy, abs: file };
}

// validate -> render -> check cho một đặc tả; ghi HTML vào tmpHtml, trả cảnh báo.
async function generate(run, type, specAbs, tmpHtml) {
  const warnings = await run.validate(type, specAbs);
  const rendered = await run.exec(['render', type, specAbs, tmpHtml]);
  if (rendered.code !== 0 || !fs.existsSync(tmpHtml)) throw engineFailure('render', rendered);

  const checked = await run.exec(['check', tmpHtml, '--json']);
  const checkJson = parseJson(checked.stdout);
  if (checked.code !== 0 || !checkJson || checkJson.ok === false) {
    const diags = checkJson && Array.isArray(checkJson.diagnostics) ? checkJson.diagnostics : [];
    if (diags.length) throw new Fail(5, diags.map((d) => ({ code: String(d.code || 'E_CHECK'), path: '', message: String(d.message || '') })));
    throw engineFailure('check', checked);
  }
  return warnings;
}

// build({ spec, outDir, name?, layout? }) -> Promise<Receipt>
async function build(opts) {
  const started = Date.now();
  let type = '';
  let layout = 'n/a';
  let run = null;
  let workdir = null;
  const finish = (partial) => makeReceipt({
    command: 'build', type, layout, blocked: { node: run ? run.blocked : 0 }, duration_ms: Date.now() - started, ...partial,
  });
  try {
    const loaded = loadSpec(opts.spec);
    type = loaded.type;
    layout = layoutOf(type, loaded.spec);
    const forbidden = checkSpec(loaded.spec);
    if (forbidden.length) throw new Fail(2, forbidden);
    const wanted = opts.layout || 'auto';
    if (!LAYOUTS.includes(wanted)) throw fail(64, 'E_BAD_OPTION', `--layout phải là ${LAYOUTS.join('|')}`);
    if (wanted === 'elk' && type !== 'architecture') throw fail(2, 'E_LAYOUT_UNSUPPORTED', `--layout elk chỉ dùng cho architecture, không dùng cho "${type}".`);
    const useElk = type === 'architecture' && wanted !== 'archify'
      && (wanted === 'elk' || (loaded.spec.components || []).length > elk.ELK_NODE_THRESHOLD);

    const title = loaded.spec.meta && loaded.spec.meta.title;
    let dest;
    try {
      dest = resolveOut(path.resolve(opts.outDir), opts.name || `${type}-${slug(title)}`, 'html');
    } catch (e) {
      if (e instanceof PathError) throw fail(e.code === 'E_EXISTS' ? 3 : 2, e.code, e.message);
      throw e;
    }

    workdir = makeWorkdir();
    run = new EngineRun(workdir);
    const tmpHtml = path.join(workdir, 'out.html');
    let warnings = [];
    let done = false;
    if (useElk) {
      // ELK lỗi/quá hạn, hoặc Archify từ chối toạ độ ELK (validate/render/check lỗi) -> dựng lại bằng dàn trang Archify.
      let reason = '';
      try {
        const laid = await (opts.elkLayout || elk.layoutWithElk)(loaded.spec, { timeoutMs: opts.elkTimeoutMs || elk.ELK_TIMEOUT_MS });
        const elkSpec = path.join(workdir, 'spec-elk.json');
        fs.writeFileSync(elkSpec, JSON.stringify(laid), 'utf8');
        warnings = await generate(run, type, elkSpec, tmpHtml);
        layout = 'elk';
        done = true;
      } catch (e) {
        if (e instanceof Fail && e.exitCode === 6) throw e; // vi phạm chính sách không lùi
        reason = e instanceof Fail ? `bị Archify từ chối (${e.errors[0] ? e.errors[0].code : 'lỗi'})` : `${e.message}`;
        fs.rmSync(tmpHtml, { force: true });
      }
      if (!done) {
        const fallback = withAutoLayout(loaded.spec, loaded.abs, workdir);
        layout = layoutOf(type, fallback.spec);
        warnings = [`ELK ${reason}; dùng dàn trang Archify`, ...await generate(run, type, fallback.abs, tmpHtml)];
      }
    } else {
      warnings = await generate(run, type, loaded.abs, tmpHtml);
    }

    let html;
    try { html = injectCsp(fs.readFileSync(tmpHtml, 'utf8')); } catch (e) {
      throw fail(5, e.code || 'E_CSP', String(e.message || e));
    }
    const htmlProblems = checkHtml(html);
    if (htmlProblems.length) throw new Fail(6, htmlProblems.map((d) => ({ code: d.code, path: '', message: d.message })));
    fs.writeFileSync(tmpHtml, html, 'utf8');

    fs.mkdirSync(path.dirname(dest), { recursive: true });
    copyExclusive(tmpHtml, dest);
    return finish({ outputs: [outputEntry(dest)], warnings });
  } catch (e) {
    if (e instanceof Fail) return finish({ errors: e.errors, exitCode: e.exitCode });
    return finish({ errors: [{ code: 'E_INTERNAL', path: '', message: String(e && e.message || e) }], exitCode: 5 });
  } finally {
    if (workdir) fs.rmSync(workdir, { recursive: true, force: true });
  }
}

module.exports = { build, layoutOf };
