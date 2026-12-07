'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PathError, resolveOut } = require('./lib/paths.cjs');
const { makeReceipt, outputEntry } = require('./lib/receipt.cjs');
const { Fail, fail, copyExclusive } = require('./lib/engine-steps.cjs');
const policy = require('./lib/policy.cjs');

const FRAME_SRC = "'self'";
const IFRAME_SANDBOX = 'allow-scripts';
const DEFAULT_THEME = { accent: '#2563eb', human: '#c2185b', agent: '#17806d' };
const TONES = ['human', 'agent', 'none'];
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text) => text.replace(/[&<>"']/g, (char) => ESCAPES[char]);

function loadManifest(file) {
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch (error) {
    throw fail(2, 'E_MANIFEST', `Không đọc được manifest (${error.code || error.message}).`);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw fail(2, 'E_MANIFEST', 'Manifest phải là JSON UTF-8 hợp lệ.');
  }
}

function checkSource(src, outDir, outputName, add, field) {
  if (typeof src !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.html$/.test(src) || src.includes('..')) {
    add(field, 'Dùng tên tệp .html cùng thư mục, không kèm đường dẫn hoặc hai dấu chấm liên tiếp.');
    return;
  }
  const sameName = process.platform === 'win32' ? src.toLowerCase() === outputName.toLowerCase() : src === outputName;
  if (sameName) {
    add(field, 'Tệp sơ đồ trùng tên tệp đích.');
    return;
  }
  try {
    const file = fs.realpathSync(path.join(outDir, src));
    if (path.dirname(file) !== fs.realpathSync(outDir) || !fs.statSync(file).isFile()) {
      add(field, 'Nguồn phải là tệp thường trong thư mục đích.');
    }
  } catch (error) {
    add(field, `Không truy cập được tệp sơ đồ (${error.code || error.message}).`);
  }
}

function validateManifest(data, outDir, outputName) {
  const errors = [];
  const add = (field, message) => errors.push({ code: 'E_MANIFEST', path: field, message });
  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  const object = (value, field, keys) => {
    if (!isObject(value)) {
      add(field, 'Phải là một đối tượng JSON.');
      return false;
    }
    for (const key of Object.keys(value)) {
      if (!keys.includes(key)) add(field ? `${field}.${key}` : key, 'Trường không được hỗ trợ.');
    }
    return true;
  };
  const string = (value, field, min, max) => {
    if (typeof value !== 'string') add(field, 'Phải là chuỗi.');
    else if (value.length < min || value.length > max) add(field, `Độ dài phải từ ${min} đến ${max} ký tự.`);
  };
  const list = (value, field, min, max, visit) => {
    if (!Array.isArray(value)) add(field, 'Phải là một mảng.');
    else if (value.length < min || value.length > max) add(field, `Số phần tử phải từ ${min} đến ${max}.`);
    else value.forEach((item, index) => visit(item, `${field}[${index}]`));
  };
  const choice = (value, field, choices) => {
    if (!choices.includes(value)) add(field, `Chỉ chấp nhận ${choices.join(', ')}.`);
  };
  const fragments = (parts, field) => list(parts, field, 0, 40, (part, at) => {
    if (!object(part, at, ['type', 'text'])) return;
    choice(part.type, `${at}.type`, ['text', 'bold', 'human', 'code']);
    string(part.text, `${at}.text`, 0, 2000);
  });
  const toneLabel = (item, field, label, max) => {
    if (!object(item, field, [label, 'tone'])) return;
    string(item[label], `${field}.${label}`, 0, max);
    choice(item.tone, `${field}.tone`, TONES);
  };
  const table = (tab, field) => {
    list(tab.columns, `${field}.columns`, 2, 8, (column, at) => string(column, at, 0, 200));
    list(tab.rows, `${field}.rows`, 1, 200, (row, at) => {
      if (!object(row, at, ['diff', 'cells'])) return;
      if (row.diff !== undefined && typeof row.diff !== 'boolean') add(`${at}.diff`, 'Phải là true hoặc false.');
      if (!Array.isArray(row.cells) || (Array.isArray(tab.columns) && row.cells.length !== tab.columns.length)) {
        add(`${at}.cells`, 'Phải là mảng có số ô bằng số cột.');
      } else {
        row.cells.forEach((cell, index) => {
          const cellPath = `${at}.cells[${index}]`;
          if (typeof cell === 'string') string(cell, cellPath, 0, 2000);
          else toneLabel(cell, cellPath, 'text', 2000);
        });
      }
    });
    if (tab.legend !== undefined) {
      list(tab.legend, `${field}.legend`, 0, 12, (item, at) => toneLabel(item, at, 'label', 200));
    }
    if (tab.filter !== undefined && object(tab.filter, `${field}.filter`, ['label'])) {
      string(tab.filter.label, `${field}.filter.label`, 0, 200);
    }
  };

  if (!object(data, '', ['schema_version', 'lang', 'title', 'subtitle', 'theme', 'tabs', 'footer'])) throw new Fail(2, errors);
  if (data.schema_version !== 1) add('schema_version', 'Chỉ chấp nhận phiên bản 1.');
  if (data.lang !== undefined) choice(data.lang, 'lang', ['vi', 'en']);
  string(data.title, 'title', 1, 200);
  if (data.subtitle !== undefined) string(data.subtitle, 'subtitle', 0, 400);
  const colors = Object.keys(DEFAULT_THEME);
  if (data.theme !== undefined && object(data.theme, 'theme', colors)) {
    for (const color of colors) {
      const value = data.theme[color];
      if (value !== undefined && (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value))) {
        add(`theme.${color}`, 'Dùng mã màu dạng #RRGGBB.');
      }
    }
  }
  if (data.footer !== undefined) fragments(data.footer, 'footer');

  const ids = new Set();
  list(data.tabs, 'tabs', 1, 12, (tab, at) => {
    const keys = ['id', 'label', 'kind', 'note'];
    if (tab?.kind === 'diagram') keys.push('src');
    if (tab?.kind === 'table') keys.push('columns', 'rows', 'legend', 'filter');
    if (!object(tab, at, keys)) return;
    if (typeof tab.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(tab.id)) {
      add(`${at}.id`, 'Dùng từ 1 đến 40 chữ thường ASCII, chữ số hoặc dấu gạch nối.');
    } else if (ids.has(tab.id)) {
      add(`${at}.id`, 'Mã tab bị trùng.');
    } else {
      ids.add(tab.id);
    }
    string(tab.label, `${at}.label`, 1, 80);
    choice(tab.kind, `${at}.kind`, ['diagram', 'table']);
    if (tab.note !== undefined) fragments(tab.note, `${at}.note`);
    if (tab.kind === 'diagram') checkSource(tab.src, outDir, outputName, add, `${at}.src`);
    if (tab.kind === 'table') table(tab, at);
  });
  if (errors.length) throw new Fail(2, errors);
}

const SCRIPT = `
(() => {
  const tabs = Array.from(document.querySelectorAll('.tabs [role="tab"]'));
  function select(id) {
    for (const tab of tabs) {
      const active = tab.dataset.p === id;
      tab.setAttribute('aria-selected', String(active));
      document.getElementById('p-' + tab.dataset.p).hidden = !active;
    }
  }
  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      select(tab.dataset.p);
      history.replaceState(null, '', '#' + tab.dataset.p);
    });
  }
  const initial = location.hash.slice(1);
  if (tabs.some((tab) => tab.dataset.p === initial)) select(initial);
  for (const filter of document.querySelectorAll('.panel input[type="checkbox"]')) {
    const rows = filter.closest('.panel').querySelectorAll('tr[data-diff="0"]');
    function applyFilter() {
      for (const row of rows) row.hidden = filter.checked;
    }
    filter.addEventListener('change', applyFilter);
    applyFilter();
  }
})();
`;
const SCRIPT_HASH = crypto.createHash('sha256').update(SCRIPT, 'utf8').digest('base64');

function renderFragments(parts = []) {
  return parts.map(({ type, text }) => {
    const value = escapeHtml(text);
    if (type === 'bold') return `<b>${value}</b>`;
    if (type === 'human') return `<b class="h">${value}</b>`;
    if (type === 'code') return `<code>${value}</code>`;
    return value;
  }).join('');
}

function renderTable(tab) {
  const legend = tab.legend?.length
    ? `<ul class="legend">${tab.legend.map(({ tone, label }) => `<li><span class="swatch t-${tone}" aria-hidden="true"></span>${escapeHtml(label)}</li>`).join('')}</ul>`
    : '';
  const filter = tab.filter ? `<label class="filter"><input type="checkbox"> ${escapeHtml(tab.filter.label)}</label>` : '';
  const header = tab.columns.map((column) => `<th scope="col">${escapeHtml(column)}</th>`).join('');
  const rows = tab.rows.map(({ diff, cells }) => {
    const content = cells.map((cell) => {
      if (typeof cell === 'string') return `<td>${escapeHtml(cell)}</td>`;
      const tone = cell.tone === 'none' ? '' : ` class="t-${cell.tone}"`;
      return `<td${tone}>${escapeHtml(cell.text)}</td>`;
    }).join('');
    return `<tr data-diff="${diff ? '1' : '0'}">${content}</tr>`;
  }).join('\n');
  return `${legend}${filter}
<div class="table-scroll"><table><thead><tr>${header}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function renderPage(data) {
  const theme = { ...DEFAULT_THEME, ...data.theme };
  const script = `<script>${SCRIPT}</script>`;
  const csp = `default-src 'none'; script-src 'sha256-${SCRIPT_HASH}'; style-src 'unsafe-inline'; frame-src ${FRAME_SRC}; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'`;
  const tabs = data.tabs.map(({ id, label }, index) =>
    `<button type="button" id="tab-${id}" role="tab" aria-selected="${index === 0}" aria-controls="p-${id}" data-p="${id}">${escapeHtml(label)}</button>`).join('\n');
  const panels = data.tabs.map((tab, index) => {
    const note = tab.note?.length ? `<div class="note">${renderFragments(tab.note)}</div>` : '';
    const content = tab.kind === 'diagram'
      ? `<iframe src="${escapeHtml(tab.src)}" title="${escapeHtml(tab.label)}" loading="lazy" sandbox="${IFRAME_SANDBOX}"></iframe>`
      : renderTable(tab);
    return `<section class="panel" id="p-${tab.id}" role="tabpanel" aria-labelledby="tab-${tab.id}"${index === 0 ? '' : ' hidden'}>${note}${content}</section>`;
  }).join('\n');
  const title = escapeHtml(data.title);
  const subtitle = data.subtitle === undefined ? '' : `<p>${escapeHtml(data.subtitle)}</p>`;

  return `<!doctype html>
<html lang="${data.lang ?? 'vi'}">
<head>
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
:root{--accent:${theme.accent};--human:${theme.human};--agent:${theme.agent}}
*{box-sizing:border-box}
body{margin:0;background:#f6f8fc;color:#172033;font:1rem/1.5 system-ui,sans-serif}
header,nav,main,footer{padding-inline:clamp(1rem,4vw,3rem)}
header{padding-block:1.5rem 1rem}
h1,p{margin:0}
.tabs{display:flex;gap:.5rem;overflow-x:auto;border-bottom:1px solid #dbe2ef}
.tabs button{font:inherit;padding:.6rem .9rem;border:0;border-bottom:3px solid transparent;background:none;color:inherit;white-space:nowrap;cursor:pointer}
.tabs button[aria-selected="true"]{border-color:var(--accent);font-weight:700}
.tabs button:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.panel{padding-block:1rem}
.note{padding:.75rem 1rem;margin-bottom:1rem;border-left:3px solid var(--accent);background:#fff;white-space:pre-wrap}
iframe{display:block;width:100%;height:78vh;border:1px solid #dbe2ef;border-radius:.5rem;background:#fff}
.legend{display:flex;gap:.5rem 1.25rem;flex-wrap:wrap;list-style:none;padding:0;margin:0 0 1rem}
.swatch{display:inline-block;width:.8em;height:.8em;margin-right:.4em;border-radius:.15em;background:currentColor}
.h,.t-human{color:var(--human)}
.t-agent{color:var(--agent)}
.filter{display:block;margin-bottom:.75rem}
.filter input{accent-color:var(--accent)}
.table-scroll{overflow-x:auto}
table{width:100%;border-collapse:collapse;background:#fff}
th,td{padding:.65rem .85rem;border:1px solid #dbe2ef;text-align:left;vertical-align:top}
th{background:#eef2f9}
footer{padding-block:.75rem 1.5rem}
footer:empty{display:none}
</style>
</head>
<body>
<header><h1>${title}</h1>${subtitle}</header>
<nav class="tabs" role="tablist">${tabs}</nav>
<main>${panels}</main>
<footer>${renderFragments(data.footer)}</footer>
${script}
</body>
</html>
`;
}

function bundle({ manifest, outDir, name = 'index' }) {
  const started = Date.now();
  const finish = (partial) => makeReceipt({ command: 'bundle', type: 'bundle', duration_ms: Date.now() - started, ...partial });
  let workdir;
  let tempHtml;
  let receipt;
  try {
    const manifestFile = path.resolve(manifest);
    const targetDir = outDir === undefined ? path.dirname(manifestFile) : path.resolve(outDir);
    const base = String(name);
    const outputName = base.toLowerCase().endsWith('.html') ? `${base.slice(0, -5)}.html` : `${base}.html`;
    const data = loadManifest(manifestFile);
    validateManifest(data, targetDir, outputName);
    const dest = resolveOut(targetDir, name, 'html');
    const html = renderPage(data);
    const problems = policy.checkHtml(html, { extraScriptHashes: [SCRIPT_HASH] });
    if (problems.length) throw new Fail(6, problems.map((issue) => ({ ...issue, path: '' })));

    workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'diagram-design-bundle-'));
    tempHtml = path.join(workdir, 'bundle.html');
    fs.writeFileSync(tempHtml, html, 'utf8');
    fs.mkdirSync(targetDir, { recursive: true });
    copyExclusive(tempHtml, dest);
    receipt = finish({ outputs: [outputEntry(dest)] });
  } catch (error) {
    if (error instanceof PathError) error = fail(error.code === 'E_EXISTS' ? 3 : 2, error.code, error.message);
    if (!(error instanceof Fail)) error = fail(5, 'E_INTERNAL', error.message);
    receipt = finish({ errors: error.errors, exitCode: error.exitCode });
  } finally {
    if (workdir) {
      try {
        fs.rmSync(tempHtml, { force: true });
        fs.rmdirSync(workdir);
      } catch (error) {
        receipt.warnings.push(`Chưa dọn được thư mục tạm ${workdir}: ${error.code || error.message}`);
      }
    }
  }
  return receipt;
}

module.exports = { bundle };
