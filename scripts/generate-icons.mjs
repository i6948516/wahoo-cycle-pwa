// Генерация PNG-иконок PWA без внешних зависимостей.
// Запуск: npm run icons
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = new URL('../public/icons/', import.meta.url);
mkdirSync(OUT, { recursive: true });

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function png(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const start = y * (width * 4 + 1);
    raw[start] = 0;
    rgba.copy(raw, start + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const mix = (a, b, t) => a + (b - a) * Math.max(0, Math.min(1, t));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

const pulse = [
  [0.14, 0.52],
  [0.34, 0.52],
  [0.42, 0.33],
  [0.52, 0.7],
  [0.6, 0.46],
  [0.86, 0.46],
];

function sample(x, y) {
  // Фон: диагональный градиент + мягкое свечение.
  let r = mix(8, 12, (x + y) / 2);
  let g = mix(59, 111, (x + y) / 2);
  let b = mix(58, 101, (x + y) / 2);
  const glow = Math.max(0, 1 - Math.hypot(x - 0.22, y - 0.12) / 0.8);
  r = mix(r, 50, glow * 0.22);
  g = mix(g, 201, glow * 0.22);
  b = mix(b, 184, glow * 0.22);

  // Кольцо-цепик.
  const ringDist = Math.abs(Math.hypot(x - 0.5, y - 0.5) - 0.275);
  if (ringDist < 0.021) {
    const a = 0.2;
    r = mix(r, 225, a);
    g = mix(g, 255, a);
    b = mix(b, 248, a);
  }

  // Пульсовая линия.
  let distance = Infinity;
  for (let i = 0; i < pulse.length - 1; i++) {
    const [ax, ay] = pulse[i];
    const [bx, by] = pulse[i + 1];
    distance = Math.min(distance, distToSegment(x, y, ax, ay, bx, by));
  }
  if (distance < 0.027) {
    const a = clamp((0.027 - distance) / 0.006 + 0.86, 0, 1);
    r = mix(r, 250, a);
    g = mix(g, 255, a);
    b = mix(b, 252, a);
  }
  return [r, g, b];
}

function render(size) {
  const ss = 3;
  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const [cr, cg, cb] = sample((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size);
          r += cr;
          g += cg;
          b += cb;
        }
      }
      const count = ss * ss;
      const idx = (py * size + px) * 4;
      out[idx] = Math.round(r / count);
      out[idx + 1] = Math.round(g / count);
      out[idx + 2] = Math.round(b / count);
      out[idx + 3] = 255;
    }
  }
  return png(size, size, out);
}

for (const [name, size] of [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['maskable-512.png', 512],
]) {
  writeFileSync(new URL(name, OUT), render(size));
  console.log(`${name} — ${size}x${size}`);
}
