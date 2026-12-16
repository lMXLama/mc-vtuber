// Draws the pixel-art app icon (original design) and writes PNG + multi-size ICO files.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ACC = [62, 224, 143], INK = [12, 20, 16], TOP = [29, 43, 35], SHADE = [43, 196, 121];

function draw(size) {
  const px = Buffer.alloc(size * size * 4);
  const u = size / 16;   // one logo "pixel"
  const r = 3.5 * u;     // corner radius
  const set = (x, y, c, a = 255) => { const i = (y * size + x) * 4; px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = a; };
  const inRect = (x, y, rx, ry, rw, rh) => x >= rx * u && x < (rx + rw) * u && y >= ry * u && y < (ry + rh) * u;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    // rounded square with soft edge
    const cx = Math.min(Math.max(x + 0.5, r), size - r), cy = Math.min(Math.max(y + 0.5, r), size - r);
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    const a = Math.max(0, Math.min(1, r - d + 0.5));
    if (a <= 0) { set(x, y, [0, 0, 0], 0); continue; }
    let c = y < size * 0.55 ? ACC : SHADE.map((v, k) => Math.round(v + (ACC[k] - v) * (1 - (y / size - 0.55) / 0.45) * 0.5));
    if (inRect(x, y, 3, 3, 10, 10)) c = INK;
    if (inRect(x, y, 3, 3, 10, 3)) c = TOP;
    if (inRect(x, y, 5, 8, 2, 2) || inRect(x, y, 9, 8, 2, 2) || inRect(x, y, 6, 11, 4, 1)) c = ACC;
    set(x, y, c, Math.round(a * 255));
  }
  return png(size, size, px);
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
function ico(images) {
  const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const dir = [], data = [];
  for (const { size, buf } of images) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size; e[1] = size >= 256 ? 0 : size; e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(buf.length, 8); e.writeUInt32LE(offset, 12);
    offset += buf.length; dir.push(e); data.push(buf);
  }
  return Buffer.concat([head, ...dir, ...data]);
}

const root = path.join(__dirname, '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
fs.mkdirSync(path.join(root, 'electron', 'assets'), { recursive: true });
fs.writeFileSync(path.join(root, 'build', 'icon.png'), draw(512));
fs.writeFileSync(path.join(root, 'electron', 'assets', 'icon.png'), draw(256));
fs.writeFileSync(path.join(root, 'electron', 'assets', 'tray.png'), draw(32));
fs.writeFileSync(path.join(root, 'build', 'icon.ico'), ico([16, 24, 32, 48, 64, 128, 256].map((s) => ({ size: s, buf: draw(s) }))));
console.log('icons written');
