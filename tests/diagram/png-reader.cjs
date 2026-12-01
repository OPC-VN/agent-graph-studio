'use strict';
// Bộ đọc PNG tối thiểu cho test (agent-graph-studio:SPR-01, TK6): không phụ thuộc ngoài, chỉ zlib.
// Hỗ trợ độ sâu 8 bit, không xen kẽ (đủ cho ảnh Chrome chụp); trả { width, height, channels, data }.
const zlib = require('node:zlib');

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = { 0: 1, 2: 3, 4: 2, 6: 4 };

function readIhdr(buf) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(SIGNATURE) || buf.toString('latin1', 12, 16) !== 'IHDR') {
    throw new Error('Không phải PNG hợp lệ');
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bitDepth: buf[24], colorType: buf[25], interlace: buf[28] };
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

function decodePng(buf) {
  const ihdr = readIhdr(buf);
  const channels = CHANNELS[ihdr.colorType];
  if (!channels || ihdr.bitDepth !== 8 || ihdr.interlace !== 0) throw new Error(`PNG kiểu chưa hỗ trợ: ${JSON.stringify(ihdr)}`);
  const idat = [];
  for (let pos = 8; pos < buf.length;) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    if (type === 'IDAT') idat.push(buf.subarray(pos + 8, pos + 8 + len));
    if (type === 'IEND') break;
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = ihdr.width * channels;
  const data = Buffer.alloc(stride * ihdr.height);
  for (let y = 0; y < ihdr.height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? data[y * stride + x - channels] : 0;
      const up = y > 0 ? data[(y - 1) * stride + x] : 0;
      const upLeft = y > 0 && x >= channels ? data[(y - 1) * stride + x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += left;
      else if (filter === 2) v += up;
      else if (filter === 3) v += (left + up) >> 1;
      else if (filter === 4) v += paeth(left, up, upLeft);
      data[y * stride + x] = v & 255;
    }
  }
  return { width: ihdr.width, height: ihdr.height, channels, data };
}

// Tỉ lệ pixel khác nhau (mỗi kênh lệch hơn `tolerance`); khác kích thước thì ném lỗi (= hỏng).
function diffRatio(a, b, tolerance = 24) {
  if (a.width !== b.width || a.height !== b.height || a.channels !== b.channels) {
    throw new Error(`Khác kích thước: ${a.width}x${a.height}x${a.channels} so với ${b.width}x${b.height}x${b.channels}`);
  }
  let differing = 0;
  const pixels = a.width * a.height;
  for (let i = 0; i < pixels; i += 1) {
    for (let c = 0; c < a.channels; c += 1) {
      if (Math.abs(a.data[i * a.channels + c] - b.data[i * a.channels + c]) > tolerance) { differing += 1; break; }
    }
  }
  return differing / pixels;
}

module.exports = { readIhdr, decodePng, diffRatio };
