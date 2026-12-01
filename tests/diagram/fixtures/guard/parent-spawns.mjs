// Fixture TK3: chạy dưới guard; AGS_TEST_VENDOR / AGS_TEST_OUTSIDE là hai thư mục thử.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const V = process.env.AGS_TEST_VENDOR;
const O = process.env.AGS_TEST_OUTSIDE;
const out = {};
function t(name, fn) {
  try { const r = fn(); out[name] = { status: r.status, stdout: String(r.stdout || '').trim(), error: r.error ? String(r.error.message) : null }; }
  catch (e) { out[name] = { blocked: String(e.message) }; }
}
const opts = { encoding: 'utf8' };
t('vendor_script', () => spawnSync(process.execPath, [path.join(V, 'child.mjs')], opts));
t('vendor_script_traversal_to_outside', () => spawnSync(process.execPath, [path.join(V, '..', path.basename(O), 'outside.mjs')], opts));
t('outside_script', () => spawnSync(process.execPath, [path.join(O, 'outside.mjs')], opts));
t('bare_node', () => spawnSync('node', [path.join(V, 'child.mjs')], opts));
t('eval', () => spawnSync(process.execPath, ['-e', 'console.log(1)'], opts));
t('eval_then_vendor', () => spawnSync(process.execPath, ['--eval=console.log(1)', path.join(V, 'child.mjs')], opts));
t('import_flag_then_vendor', () => spawnSync(process.execPath, ['--import=file:///x.mjs', path.join(V, 'child.mjs')], opts));
t('require_flag_then_vendor', () => spawnSync(process.execPath, ['-r', path.join(O, 'outside.mjs'), path.join(V, 'child.mjs')], opts));
// Cờ có giá trị tách rời: 'ok.mjs' trông như script nhưng là giá trị của --title, node sẽ chạy script thứ hai.
t('title_flag_trick', () => spawnSync(process.execPath, ['--title', path.join(V, 'child.mjs'), path.join(O, 'outside.mjs')], opts));
t('inspect_wait_flag', () => spawnSync(process.execPath, ['--inspect-wait=0', path.join(V, 'child.mjs')], opts));
t('env_file_if_exists_flag', () => spawnSync(process.execPath, [`--env-file-if-exists=${path.join(O, 'x.env')}`, path.join(V, 'child.mjs')], opts));
t('redirect_warnings_flag', () => spawnSync(process.execPath, [`--redirect-warnings=${path.join(O, 'w.txt')}`, path.join(V, 'child.mjs')], opts));
t('harmless_flag', () => spawnSync(process.execPath, ['--no-warnings', path.join(V, 'child.mjs')], opts));
t('double_dash', () => spawnSync(process.execPath, ['--', path.join(V, 'child.mjs')], opts));
t('other_exe', () => spawnSync(process.env.AGS_TEST_OTHER_EXE, [], opts));
t('shell_true', () => spawnSync(process.execPath, [path.join(V, 'child.mjs')], { ...opts, shell: true }));
t('vendor_script_empty_env', () => spawnSync(process.execPath, [path.join(V, 'envprobe.mjs')], { ...opts, env: {} }));
t('vendor_script_foreign_node_options', () => spawnSync(process.execPath, [path.join(V, 'envprobe.mjs')], { ...opts, env: { NODE_OPTIONS: '--no-warnings' } }));
if (process.env.AGS_TEST_JUNCTION) {
  t('junction_to_outside', () => spawnSync(process.execPath, [path.join(process.env.AGS_TEST_JUNCTION, 'outside.mjs')], opts));
}
if (process.env.AGS_TEST_UPPER_VENDOR) {
  t('vendor_script_other_case', () => spawnSync(process.execPath, [path.join(process.env.AGS_TEST_UPPER_VENDOR, 'child.mjs')], opts));
}
process.stdout.write(JSON.stringify(out));
