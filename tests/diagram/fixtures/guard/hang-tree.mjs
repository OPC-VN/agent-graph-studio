// Engine giả: sinh một cháu node ngủ vô hạn, in pid cháu rồi tự ngủ.
import { spawn } from 'node:child_process';
import path from 'node:path';
const c = spawn(process.execPath, [path.join(process.env.AGS_VENDOR_ROOT, 'sleeper.mjs')], { stdio: 'ignore' });
process.stdout.write(String(c.pid) + '\n');
setInterval(() => {}, 1000);
