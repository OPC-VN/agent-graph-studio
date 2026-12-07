#!/usr/bin/env node
'use strict';
// Phân lệnh diagram: route | build | export | bundle. Mã thoát theo hợp đồng bàn giao của PLAN
// (0 đạt · 2 đặc tả sai · 3 đích đã có · 4 thiếu trình duyệt (PNG) · 5 engine lỗi · 6 vi phạm chính sách · 64 sai cú pháp).
const { build } = require('./diagram/build.cjs');
const { exportDiagram } = require('./diagram/export.cjs');
const { bundle } = require('./diagram/bundle.cjs');
const { route } = require('./diagram/route.cjs');
const { defaultOutDir } = require('./diagram/lib/paths.cjs');
const { makeReceipt } = require('./diagram/lib/receipt.cjs');

const USAGE = [
  'Cú pháp:',
  '  node scripts/diagram.cjs route "<tình huống>" [--json]',
  '  node scripts/diagram.cjs build --spec <file.json> [--out-dir <dir>] [--name <slug>] [--layout auto|elk|archify] [--json]',
  '  node scripts/diagram.cjs export --spec <file.json> --html <file.html> [--format svg|png|both] [--theme light|dark|both] [--scale 1-4] [--layout auto|elk|archify] [--json]',
  '  node scripts/diagram.cjs bundle --manifest <bundle.json> [--out-dir <dir>] [--name <slug>] [--json]',
].join('\n');

const FLAGS = {
  build: { '--spec': 'spec', '--out-dir': 'outDir', '--name': 'name', '--layout': 'layout' },
  export: { '--spec': 'spec', '--html': 'html', '--format': 'format', '--theme': 'theme', '--scale': 'scale', '--layout': 'layout' },
  bundle: { '--manifest': 'manifest', '--out-dir': 'outDir', '--name': 'name' },
};

class UsageError extends Error {}

function parseArgs(command, argv) {
  const known = FLAGS[command];
  const out = { json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') { out.json = true; continue; }
    if (!Object.prototype.hasOwnProperty.call(known, a)) throw new UsageError(`Tuỳ chọn không biết: ${a}`);
    if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new UsageError(`Thiếu giá trị cho ${a}`);
    out[known[a]] = argv[i + 1];
    i += 1;
  }
  if (command === 'bundle') {
    if (!out.manifest) throw new UsageError('Thiếu --manifest');
  } else if (!out.spec) {
    throw new UsageError('Thiếu --spec');
  }
  if (command === 'export' && !out.html) throw new UsageError('Thiếu --html');
  return out;
}

function usageReceipt(command, message) {
  return makeReceipt({ command, errors: [{ code: 'E_USAGE', path: '', message }], exitCode: 64 });
}

function human(r) {
  const lines = [];
  if (r.ok) {
    lines.push(`Xong (${r.type}, ${r.duration_ms} ms):`);
    for (const o of r.outputs) lines.push(`  ${o.path}  ${o.bytes} byte  sha256 ${o.sha256}`);
  } else {
    lines.push('Không thành công:');
    for (const e of r.errors) lines.push(`  [${e.code}]${e.path ? ` ${e.path}:` : ''} ${e.message}`);
  }
  for (const w of r.warnings) lines.push(`  cảnh báo: ${w}`);
  return lines.join('\n');
}

function routeCommand(rest) {
  const started = Date.now();
  const json = rest.includes('--json');
  const words = rest.filter((a) => a !== '--json');
  if (words.length !== 1 || words[0].startsWith('--') || !words[0].trim()) {
    const receipt = usageReceipt('route', 'Cú pháp: route "<tình huống>" [--json] (đúng một câu, đặt trong dấu nháy)');
    if (json) process.stdout.write(`${JSON.stringify(receipt)}\n`);
    else process.stderr.write(`${receipt.errors[0].message}\n${USAGE}\n`);
    return 64;
  }
  const r = route(words[0]);
  const receipt = makeReceipt({ command: 'route', type: r.type || '', layout: r.layout, duration_ms: Date.now() - started });
  if (json) {
    process.stdout.write(`${JSON.stringify({ ...receipt, route: { id: r.id, type: r.type, layout: r.layout, why: r.why, example: r.example, alternatives: r.alternatives } })}\n`);
  } else {
    process.stdout.write([
      `Loại: ${r.type || '(theo nội dung; viết lại Mermaid thành đặc tả)'}`,
      `Dàn trang: ${r.layout}`,
      `Lý do: ${r.why}`,
      `Mẫu đặc tả: ${r.example || '(không có)'}`,
      `Phương án khác: ${r.alternatives.join(', ') || '(không)'}`,
    ].join('\n') + '\n');
  }
  return 0;
}

async function main(argv) {
  const [command, ...rest] = argv;
  let receipt;
  if (command === 'route') return routeCommand(rest);
  if (!Object.prototype.hasOwnProperty.call(FLAGS, command)) {
    receipt = usageReceipt(command || '', `Lệnh không biết: ${command || '(trống)'}`);
    process.stderr.write(`${receipt.errors[0].message}\n${USAGE}\n`);
    return 64;
  }
  let args;
  try { args = parseArgs(command, rest); } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    receipt = usageReceipt(command, e.message);
    if (rest.includes('--json')) process.stdout.write(`${JSON.stringify(receipt)}\n`);
    else process.stderr.write(`${e.message}\n${USAGE}\n`);
    return 64;
  }
  if (command === 'build') {
    receipt = await build({ spec: args.spec, outDir: args.outDir || defaultOutDir(), name: args.name, layout: args.layout });
  } else if (command === 'bundle') {
    receipt = await bundle({ manifest: args.manifest, outDir: args.outDir, name: args.name });
  } else {
    const scale = args.scale === undefined ? undefined : Number(args.scale);
    receipt = await exportDiagram({ spec: args.spec, html: args.html, format: args.format || 'svg', theme: args.theme, scale, layout: args.layout });
  }
  if (args.json) process.stdout.write(`${JSON.stringify(receipt)}\n`);
  else process.stdout.write(`${human(receipt)}\n`);
  return receipt.exitCode;
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
  process.stderr.write(`Lỗi nội bộ: ${e && e.message}\n`);
  process.exitCode = 5;
});
