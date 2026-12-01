// Thử gọi mạng: nếu guard còn thì ném AGS_BLOCKED; in thông điệp.
import https from 'node:https';
let msg = 'NOT_BLOCKED';
try { https.get('https://example.com/'); } catch (e) { msg = e.message; }
process.stdout.write(msg);
