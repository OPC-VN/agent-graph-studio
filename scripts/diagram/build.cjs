'use strict';
// Lệnh build: đặc tả -> chính sách -> validate -> render -> check -> CSP + kiểm HTML -> một tệp HTML ở đích (agent-graph-studio:SPR-01, TK4, TK5).
// Không dùng deliver/finalize của Archify; engine chỉ ghi trong thư mục tạm của lượt chạy.
const fs = require('node:fs');
const path = require('node:path');
const { PathError, slug, resolveOut } = require('./lib/paths.cjs');
const { makeReceipt, outputEntry } = require('./lib/receipt.cjs');
const { checkSpec, injectCsp, checkHtml } = require('./lib/policy.cjs');
const { Fail, fail, loadSpec, makeWorkdir, EngineRun, parseJson, engineFailure, copyExclusive } = require('./lib/engine-steps.cjs');
const { layoutOf, checkLayoutOption, withLayout } = require('./lib/layout-select.cjs');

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
  let result = null;
  const finish = (partial) => makeReceipt({
    command: 'build', type, layout, blocked: { node: run ? run.blocked : 0 }, duration_ms: Date.now() - started, ...partial,
  });
  try {
    const loaded = loadSpec(opts.spec);
    type = loaded.type;
    layout = layoutOf(type, loaded.spec);
    const forbidden = checkSpec(loaded.spec);
    if (forbidden.length) throw new Fail(2, forbidden);
    checkLayoutOption(opts.layout || 'auto', type);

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
    // ELK lỗi/quá hạn hoặc Archify từ chối toạ độ ELK -> withLayout dựng lại bằng dàn trang auto của Archify.
    const picked = await withLayout(loaded, { layout: opts.layout, workdir, elkLayout: opts.elkLayout, elkTimeoutMs: opts.elkTimeoutMs }, async (specAbs) => {
      fs.rmSync(tmpHtml, { force: true });
      return generate(run, type, specAbs, tmpHtml);
    });
    layout = picked.layout;
    const warnings = [...picked.warnings, ...picked.result];

    let html;
    try { html = injectCsp(fs.readFileSync(tmpHtml, 'utf8')); } catch (e) {
      throw fail(5, e.code || 'E_CSP', String(e.message || e));
    }
    const htmlProblems = checkHtml(html);
    if (htmlProblems.length) throw new Fail(6, htmlProblems.map((d) => ({ code: d.code, path: '', message: d.message })));
    fs.writeFileSync(tmpHtml, html, 'utf8');

    fs.mkdirSync(path.dirname(dest), { recursive: true });
    copyExclusive(tmpHtml, dest);
    result = finish({ outputs: [outputEntry(dest)], warnings });
  } catch (e) {
    if (e instanceof Fail) result = finish({ errors: e.errors, exitCode: e.exitCode });
    else result = finish({ errors: [{ code: 'E_INTERNAL', path: '', message: String(e && e.message || e) }], exitCode: 5 });
  } finally {
    // Dọn không làm mất biên nhận: thư mục còn bị giữ (EBUSY) thì chỉ thêm cảnh báo.
    if (workdir) {
      try { fs.rmSync(workdir, { recursive: true, force: true }); } catch (e) {
        if (result) result.warnings.push(`Chưa xoá được thư mục tạm ${workdir}: ${e.code || e.message}`);
      }
    }
  }
  return result;
}

module.exports = { build, layoutOf };
