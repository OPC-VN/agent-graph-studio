'use strict';
// Lệnh export: SVG bake thuần Node qua `export-svg` của Archify (agent-graph-studio:SPR-01, TK4, FR3.1).
// PNG do TK6 thêm; ở bản này format png/both trả E_FORMAT_UNAVAILABLE.
// Tên ra cạnh HTML: theme đơn -> <stem>.svg (light) hoặc <stem>-dark.svg; theme both -> <stem>-light.svg + <stem>-dark.svg.
const fs = require('node:fs');
const path = require('node:path');
const { makeReceipt, outputEntry } = require('./lib/receipt.cjs');
const { Fail, fail, loadSpec, makeWorkdir, EngineRun, engineFailure, copyExclusive } = require('./lib/engine-steps.cjs');
const { layoutOf } = require('./build.cjs');
const { checkSpec } = require('./lib/policy.cjs');

const FORMATS = ['svg', 'png', 'both'];
const THEMES = ['light', 'dark', 'both'];

// exportDiagram({ spec, html, format, theme?, scale? }) -> Promise<Receipt>
async function exportDiagram(opts) {
  const started = Date.now();
  let type = '';
  let layout = 'n/a';
  let run = null;
  let workdir = null;
  const finish = (partial) => makeReceipt({
    command: 'export', type, layout, blocked: { node: run ? run.blocked : 0 }, duration_ms: Date.now() - started, ...partial,
  });
  try {
    const { format, theme = 'light', scale } = opts;
    if (!FORMATS.includes(format)) throw fail(64, 'E_BAD_OPTION', `--format phải là ${FORMATS.join('|')}`);
    if (!THEMES.includes(theme)) throw fail(64, 'E_BAD_OPTION', `--theme phải là ${THEMES.join('|')}`);
    if (scale !== undefined && ![1, 2, 3, 4].includes(scale)) throw fail(64, 'E_BAD_OPTION', '--scale phải là 1-4');
    if (format !== 'svg') throw fail(2, 'E_FORMAT_UNAVAILABLE', `Định dạng "${format}" chưa có trong bản này (PNG do TK6).`);

    const loaded = loadSpec(opts.spec);
    type = loaded.type;
    layout = layoutOf(type, loaded.spec);
    const forbidden = checkSpec(loaded.spec);
    if (forbidden.length) throw new Fail(2, forbidden);

    const html = path.resolve(String(opts.html || ''));
    if (!fs.existsSync(html) || !fs.statSync(html).isFile()) throw fail(2, 'E_HTML_MISSING', `Không thấy tệp HTML: ${html}`);
    const dir = path.dirname(html);
    const stem = path.basename(html).replace(/\.html?$/i, '');
    const names = theme === 'both' ? [`${stem}-light.svg`, `${stem}-dark.svg`] : [theme === 'dark' ? `${stem}-dark.svg` : `${stem}.svg`];
    const dests = names.map((n) => path.join(dir, n));
    for (const d of dests) if (fs.existsSync(d)) throw fail(3, 'E_EXISTS', `Tệp đã có, không ghi đè: ${d}`);

    workdir = makeWorkdir();
    run = new EngineRun(workdir);
    const warnings = await run.validate(type, loaded.abs);

    const tmpSvg = path.join(workdir, 'out.svg');
    const r = await run.exec(['export-svg', type, loaded.abs, tmpSvg, '--theme', theme]);
    const produced = theme === 'both' ? [path.join(workdir, 'out-light.svg'), path.join(workdir, 'out-dark.svg')] : [tmpSvg];
    if (r.code !== 0 || !produced.every((p) => fs.existsSync(p))) throw engineFailure('export-svg', r);

    const written = [];
    try {
      produced.forEach((p, i) => written.push(copyExclusive(p, dests[i])));
    } catch (e) {
      for (const w of written) fs.rmSync(w, { force: true });
      throw e;
    }
    return finish({ outputs: written.map(outputEntry), warnings });
  } catch (e) {
    if (e instanceof Fail) return finish({ errors: e.errors, exitCode: e.exitCode });
    return finish({ errors: [{ code: 'E_INTERNAL', path: '', message: String(e && e.message || e) }], exitCode: 5 });
  } finally {
    if (workdir) fs.rmSync(workdir, { recursive: true, force: true });
  }
}

module.exports = { exportDiagram };
