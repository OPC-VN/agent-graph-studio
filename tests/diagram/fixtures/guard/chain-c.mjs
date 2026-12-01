// Tầng 3 (cháu): gọi mạng, báo pid và thông điệp.
import https from 'node:https';
let msg = 'NOT_BLOCKED';
try { https.get('https://example.com/'); } catch (e) { msg = e.message; }
process.stdout.write(JSON.stringify({ pid: process.pid, msg }));
