// Tầng 1: sinh tầng 2 (node con trong vendor).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const r = spawnSync(process.execPath, [path.join(process.env.AGS_VENDOR_ROOT, 'chain-b.mjs')], { encoding: 'utf8' });
process.stdout.write(r.stdout);
