'use strict';
// Lệnh export: SVG bake thuần Node qua `export-svg` của Archify (agent-graph-studio:SPR-01, TK4, FR3.1)
// và PNG qua trình duyệt cách ly (TK6, FR4).
// Tên ra cạnh HTML: theme đơn -> <stem>.<ext> (light) hoặc <stem>-dark.<ext>; theme both -> <stem>-light.<ext> + <stem>-dark.<ext>.
// Không loại nào cần trình duyệt để ra SVG (TK1: export-svg thuần Node cho cả 10 loại), nên không có E_SVG_NEEDS_BROWSER.
const fs = require('node:fs');
const path = require('node:path');
const { makeReceipt, outputEntry } = require('./lib/receipt.cjs');
const { Fail, fail, loadSpec, makeWorkdir, EngineRun, engineFailure, copyExclusive } = require('./lib/engine-steps.cjs');
const { layoutOf, checkLayoutOption, withLayout } = require('./lib/layout-select.cjs');
const { checkSpec } = require('./lib/policy.cjs');
const { findBrowser, runPng } = require('./lib/browser.cjs');

const FORMATS = ['svg', 'png', 'both'];
const THEMES = ['light', 'dark', 'both'];
const NO_BROWSER_WARNING = 'PNG chưa xuất: thiếu trình duyệt; đặt AGS_BROWSER';

const SVG_ENGINE_FRAME_WARNING = 'SVG giữ khung engine; dùng --format both để cắt sát';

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
  let result = null;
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
    checkLayoutOption(opts.layout || 'auto', type);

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
    // Cùng bộ chọn dàn trang với build (ELK hay Archify) nên SVG/PNG khớp bố cục HTML.
    const picked = await withLayout(loaded, { layout: opts.layout, workdir, elkLayout: opts.elkLayout, elkTimeoutMs: opts.elkTimeoutMs }, async (specAbs) => {
      const w = await run.validate(loaded.type, specAbs);
      return { warnings: w, baked: await bakeSvg(run, loaded.type, specAbs, workdir) };
    });
    layout = picked.layout;
    warnings.push(...picked.warnings, ...picked.result.warnings);
    const baked = picked.result.baked;

    // Mỗi nửa (SVG; PNG từng chủ đề) chạy riêng: nửa hỏng không làm mất nửa đạt.
    // PNG chạy trước vì nó đo khung bao nội dung; SVG ra đích được viết lại khung theo đúng khung đó (chỉ khi có PNG cùng theme).
    const crops = {};
    const jobs = [];
    for (const t of pngTargets) {
      jobs.push(() => exportPngHalf({
        run, html, svg: baked[t.theme], theme: t.theme, dest: t.dest, scale, workdir, env: opts.env || process.env, warnings, written,
        addBrowserBlocked: (n) => { browserBlocked += n; },
        setCrop: (crop) => { crops[t.theme] = crop; },
      }));
    }
    if (svgTargets.length) {
      jobs.push(() => {
        const sources = svgTargets.map((t) => {
          if (crops[t.theme]) return writeCroppedSvg(baked[t.theme], crops[t.theme], path.join(workdir, `crop-${t.theme}.svg`));
          warnings.push(format === 'svg' ? SVG_ENGINE_FRAME_WARNING : `${SVG_ENGINE_FRAME_WARNING} (PNG ${t.theme} không xuất được nên không đo khung)`);
          return baked[t.theme];
        });
        copyAll(sources, svgTargets.map((t) => t.dest), written);
      });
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
    result = errors.length ? finish({ outputs, warnings, errors, exitCode }) : finish({ outputs, warnings });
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

// Viết lại thuộc tính khung của thẻ svg gốc (viewBox, width, height) theo `crop` (đơn vị viewBox); không đụng nội dung.
function writeCroppedSvg(src, { crop, viewBox, svg }, dst) {
  const text = fs.readFileSync(src, 'utf8');
  const m = /<svg\b[^>]*>/.exec(text);
  if (!m) throw fail(5, 'E_ENGINE', 'SVG bake không có thẻ gốc <svg>.');
  const num = (n) => String(Math.round(n * 100) / 100);
  const width = svg.width * (crop.w / viewBox.w);
  const height = svg.height * (crop.h / viewBox.h);
  const root = m[0]
    .replace(/\sviewBox="[^"]*"/, ` viewBox="${num(crop.x)} ${num(crop.y)} ${num(crop.w)} ${num(crop.h)}"`)
    .replace(/\swidth="[^"]*"/, ` width="${num(width)}"`)
    .replace(/\sheight="[^"]*"/, ` height="${num(height)}"`);
  fs.writeFileSync(dst, text.slice(0, m.index) + root + text.slice(m.index + m[0].length), 'utf8');
  return dst;
}

// export-svg --theme both -> { light, dark } trong thư mục lượt chạy (bake thuần Node, FR3.1).
async function bakeSvg(run, type, specAbs, workdir) {
  const base = path.join(workdir, 'bake.svg');
  const r = await run.exec(['export-svg', type, specAbs, base, '--theme', 'both']);
  const baked = { light: path.join(workdir, 'bake-light.svg'), dark: path.join(workdir, 'bake-dark.svg') };
  if (r.code !== 0 || !fs.existsSync(baked.light) || !fs.existsSync(baked.dark)) throw engineFailure('export-svg', r);
  return baked;
}

async function exportPngHalf({ run, html, svg, theme, dest, scale, workdir, env, warnings, written, addBrowserBlocked, setCrop }) {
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
  if (r.report.crop) setCrop({ crop: r.report.crop, viewBox: r.report.viewBox, svg: r.report.svg });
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
