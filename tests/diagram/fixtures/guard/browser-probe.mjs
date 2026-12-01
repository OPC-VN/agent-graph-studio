// Thử spawn exe trình duyệt được liệt kê, exe không liệt kê, và exe liệt kê qua shell.
import { spawnSync } from 'node:child_process';
const out = {};
function t(name, fn) {
  try { const r = fn(); out[name] = { status: r.status, error: r.error ? String(r.error.message) : null }; }
  catch (e) { out[name] = { blocked: String(e.message) }; }
}
t('listed', () => spawnSync(process.env.AGS_TEST_LISTED, [], { encoding: 'utf8' }));
t('listed_shell', () => spawnSync(process.env.AGS_TEST_LISTED, [], { encoding: 'utf8', shell: true }));
t('unlisted', () => spawnSync(process.env.AGS_TEST_OTHER_EXE, [], { encoding: 'utf8' }));
process.stdout.write(JSON.stringify(out));
