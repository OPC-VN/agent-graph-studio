// Thử ghi đúng một tệp (AGS_TEST_FILE); in 'ok' hoặc thông điệp lỗi.
import fs from 'node:fs';
try { fs.writeFileSync(process.env.AGS_TEST_FILE, 'x'); process.stdout.write('ok'); } catch (e) { process.stdout.write(e.message); }
