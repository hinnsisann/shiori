// Writes the PNG app icons (bookmark mark on paper) without image dependencies.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BG = [0xf0, 0xee, 0xe8];
const FG = [0x33, 0x37, 0x2e];

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** Same shape as icon.svg (64-unit grid): an outlined bookmark with one line. */
function inMark(u, v) {
  const stroke = 1.9;
  const inBox = u >= 22 - stroke && u <= 42 + stroke && v >= 10 - stroke && v <= 52 + stroke;
  if (!inBox) return false;
  const notch = v > 44 ? 44 + (Math.abs(u - 32) / 10) * 8 : Infinity; // V cut at the bottom
  const outside = u < 22 || u > 42 || v < 10 || v > notch;
  const inner = u > 22 + stroke && u < 42 - stroke && v > 10 + stroke && v < notch - stroke * 1.4;
  if (!outside && !inner) return true;
  if (outside) return Math.abs(v - notch) < stroke && u >= 22 && u <= 42;
  return u >= 27 && u <= 37 && Math.abs(v - 22) < 1.5;
}

function png(size, file) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 3);
    for (let x = 0; x < size; x++) {
      let hits = 0;
      for (let sy = 0; sy < 3; sy++)
        for (let sx = 0; sx < 3; sx++) if (inMark(((x + (sx + 0.5) / 3) / size) * 64, ((y + (sy + 0.5) / 3) / size) * 64)) hits++;
      const t = hits / 9;
      for (let c = 0; c < 3; c++) row[1 + x * 3 + c] = Math.round(BG[c] + (FG[c] - BG[c]) * t);
    }
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  writeFileSync(
    file,
    Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]),
  );
}

png(180, new URL('../apps/web/public/icon-180.png', import.meta.url));
png(512, new URL('../apps/web/public/icon-512.png', import.meta.url));
