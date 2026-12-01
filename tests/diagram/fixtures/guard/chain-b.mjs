// Tầng 2: sinh tầng 3 với env rỗng — guard phải tự chèn lại.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const r = spawnSync(process.execPath, [path.join(process.env.AGS_VENDOR_ROOT, 'chain-c.mjs')], { encoding: 'utf8', env: {} });
process.stdout.write(r.stdout);
