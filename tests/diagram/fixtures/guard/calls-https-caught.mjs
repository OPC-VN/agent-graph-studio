// Engine giả: gọi mạng, bắt lỗi rồi thoát 0 -> runEngine phải đếm blocked = 1.
import https from 'node:https';
try { https.get('https://example.com/'); } catch { /* guard đã ghi log */ }
process.stdout.write('done');
