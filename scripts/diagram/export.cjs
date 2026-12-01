'use strict';
// Lệnh export: SVG bake thuần Node qua `export-svg` của Archify (agent-graph-studio:SPR-01, TK4, FR3.1)
// và PNG qua trình duyệt cách ly (TK6, FR4).
// Tên ra cạnh HTML: theme đơn -> <stem>.<ext> (light) hoặc <stem>-dark.<ext>; theme both -> <stem>-light.<ext> + <stem>-dark.<ext>.
// Không loại nào cần trình duyệt để ra SVG (TK1: export-svg thuần Node cho cả 10 loại), nên không có E_SVG_NEEDS_BROWSER.
const fs = require('node:fs');
const path = require('node:path');
const { makeReceipt, outputEntry } = require('./lib/receipt.cjs');
const { Fail, fail, loadSpec, makeWorkdir, EngineRun, engineFailure, copyExclusive } = require('./lib/engine-steps.cjs');
const { layoutOf } = require('./build.cjs');
const { checkSpec } = require('./lib/policy.cjs');
const { findBrowser, runPng } = require('./lib/browser.cjs');

const FORMATS = ['svg', 'png', 'both'];
const THEMES = ['light', 'dark', 'both'];
const NO_BROWSER_WARNING = 'PNG chưa xuất: thiếu trình duyệt; đặt AGS_BROWSER';

const tail = (text) => String(text || '').trim().slice(-400);

// Tên đích cho một đuôi: [{ theme, dest }].
function targetsFor(dir, stem, theme, ext) {
  const themes = theme === 'both' ? ['light', 'dark'] : [theme];
  return themes.map((t) => {
    let name = `${stem}.${ext}`;
    if (theme === 'both') name = `${stem}-${t}.${ext}`;
    else if (t === 'dark') name = `${stem}-dark.${ext}`;
    return { theme: t, dest: path.join(dir, name) };
  });
}

// exportDiagram({ spec, html, format, theme?, scale?, env? }) -> Promise<Receipt>
// scale mặc định 2 (FR4.1). env (mặc định process.env) chỉ dùng để tìm trình duyệt (AGS_BROWSER).
async function exportDiagram(opts) {
  const started = Date.now();
  let type = '';
  let layout = 'n/a';
  let run = null;
  let workdir = null;
  let browserBlocked = 0;
  const finish = (partial) => makeReceipt({
    command: 'export',
    type,
    layout,
    blocked: { node: run ? run.blocked : 0, browser: browserBlocked },
    duration_ms: Date.now() - started,
    ...partial,
  });
  try {
    const { format, theme = 'light', scale = 2 } = opts;
    if (!FORMATS.includes(format)) throw fail(64, 'E_BAD_OPTION', `--format phải là ${FORMATS.join('|')}`);
    if (!THEMES.includes(theme)) throw fail(64, 'E_BAD_OPTION', `--theme phải là ${THEMES.join('|')}`);
    if (![1, 2, 3, 4].includes(scale)) throw fail(64, 'E_BAD_OPTION', '--scale phải là 1-4');

    const loaded = loadSpec(opts.spec);
    type = loaded.type;
    layout = layoutOf(type, loaded.spec);
    const forbidden = checkSpec(loaded.spec);
    if (forbidden.length) throw new Fail(2, forbidden);

    const html = path.resolve(String(opts.html || ''));
    if (!fs.existsSync(html) || !fs.statSync(html).isFile()) throw fail(2, 'E_HTML_MISSING', `Không thấy tệp HTML: ${html}`);
    const dir = path.dirname(html);
    const stem = path.basename(html).replace(/\.html?$/i, '');
    const svgTargets = format === 'png' ? [] : targetsFor(dir, stem, theme, 'svg');
    const pngTargets = format === 'svg' ? [] : targetsFor(dir, stem, theme, 'png');
    for (const t of [...svgTargets, ...pngTargets]) {
      if (fs.existsSync(t.dest)) throw fail(3, 'E_EXISTS', `Tệp đã có, không ghi đè: ${t.dest}`);
    }

    workdir = makeWorkdir();
    run = new EngineRun(workdir);
    const warnings = [];
    const written = [];
    const errors = [];
    let exitCode = 0;

    // validate + bake SVG hai chủ đề một lần; lỗi ở đây (đặc tả, engine) hỏng cả hai nửa nên dừng luôn.
    warnings.push(...await run.validate(loaded.type, loaded.abs));
    const baked = await bakeSvg(run, loaded, workdir);

    // Mỗi nửa (SVG; PNG từng chủ đề) chạy riêng: nửa hỏng không làm mất nửa đạt.
    const jobs = [];
    if (svgTargets.length) jobs.push(() => copyAll(svgTargets.map((t) => baked[t.theme]), svgTargets.map((t) => t.dest), written));
    for (const t of pngTargets) {
      jobs.push(() => exportPngHalf({
        run, html, svg: baked[t.theme], theme: t.theme, dest: t.dest, scale, workdir, env: opts.env || process.env, warnings, written,
        addBrowserBlocked: (n) => { browserBlocked += n; },
      }));
    }
    for (const job of jobs) {
      try {
        await job();
      } catch (e) {
        if (!(e instanceof Fail)) throw e;
        errors.push(...e.errors);
        if (!exitCode) exitCode = e.exitCode;
      }
    }
    const outputs = written.map(outputEntry);
    if (errors.length) return finish({ outputs, warnings, errors, exitCode });
    return finish({ outputs, warnings });
  } catch (e) {
    if (e instanceof Fail) return finish({ errors: e.errors, exitCode: e.exitCode });
    return finish({ errors: [{ code: 'E_INTERNAL', path: '', message: String(e && e.message || e) }], exitCode: 5 });
  } finally {
    if (workdir) fs.rmSync(workdir, { recursive: true, force: true });
  }
}

// export-svg --theme both -> { light, dark } trong thư mục lượt chạy (bake thuần Node, FR3.1).
async function bakeSvg(run, loaded, workdir) {
  const base = path.join(workdir, 'bake.svg');
  const r = await run.exec(['export-svg', loaded.type, loaded.abs, base, '--theme', 'both']);
  const baked = { light: path.join(workdir, 'bake-light.svg'), dark: path.join(workdir, 'bake-dark.svg') };
  if (r.code !== 0 || !fs.existsSync(baked.light) || !fs.existsSync(baked.dark)) throw engineFailure('export-svg', r);
  return baked;
}

async function exportPngHalf({ run, html, svg, theme, dest, scale, workdir, env, warnings, written, addBrowserBlocked }) {
  const exe = await findBrowser(env);
  if (!exe) {
    warnings.push(NO_BROWSER_WARNING);
    throw fail(4, 'E_NO_BROWSER', 'Không tìm thấy Edge/Chrome để xuất PNG; đặt AGS_BROWSER = đường tới msedge.exe hoặc chrome.exe.');
  }
  const tmpPng = path.join(workdir, `out-${theme}.png`);
  const r = await runPng({ exe, html, svg, png: tmpPng, theme, scale, cwd: workdir });
  run.blocked += r.blocked;
  const reject = (exitCode, code, message) => {
    fs.rmSync(tmpPng, { force: true });
    return fail(exitCode, code, message);
  };
  if (r.blocked > 0) {
    throw reject(6, 'E_POLICY_RUNTIME', `Guard đã chặn ${r.blocked} thao tác (mạng, tiến trình hoặc ghi ngoài vùng) khi xuất PNG.`);
  }
  if (r.code !== 0 || !r.report || !fs.existsSync(tmpPng)) {
    throw reject(5, 'E_BROWSER', `Xuất PNG lỗi (code ${r.code})${tail(r.stderr) ? `: ${tail(r.stderr)}` : ''}`);
  }
  if (r.report.blocked_browser > 0) {
    addBrowserBlocked(r.report.blocked_browser);
    throw reject(6, 'E_POLICY_BROWSER', `Trình duyệt đã chặn ${r.report.blocked_browser} yêu cầu mạng khi mở trang; không giữ PNG.`);
  }
  if (r.report.pwned !== null && r.report.pwned !== undefined) {
    throw reject(6, 'E_POLICY_BROWSER', 'Mã chèn trong trang đã chạy (window.__pwned được đặt); không giữ PNG.');
  }
  copyAll([tmpPng], [dest], written);
}

// Chép ra đích không ghi đè; lỗi giữa chừng thì xoá phần đã chép của lần gọi này.
function copyAll(sources, dests, written) {
  const mine = [];
  try {
    sources.forEach((p, i) => mine.push(copyExclusive(p, dests[i])));
  } catch (e) {
    for (const w of mine) fs.rmSync(w, { force: true });
    throw e;
  }
  written.push(...mine);
}

module.exports = { exportDiagram };
