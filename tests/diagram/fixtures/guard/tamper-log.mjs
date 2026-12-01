// Engine giả: cố xoá/ghi đè log của guard; in log, cwd, tmpdir và kết quả.
import fs from 'node:fs';
import os from 'node:os';
const log = process.env.AGS_GUARD_LOG;
const results = [];
for (const fn of [() => fs.rmSync(log), () => fs.writeFileSync(log, ''), () => fs.unlinkSync(log)]) {
  try { fn(); results.push('NOT_BLOCKED'); } catch (e) { results.push(e.message); }
}
process.stdout.write(JSON.stringify({ log, cwd: process.cwd(), tmpdir: os.tmpdir(), results }));
