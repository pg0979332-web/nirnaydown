import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

// Precomputed CRC32 table for valid PNG chunks
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

export function encodeRgbaPng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter None
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - hw + r;
  const dy = Math.abs(py - cy) - hh + r;
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(dx, dy), 0) - r;
}

function sdCapsule(px, py, ax, ay, bx, by, r) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const lenSq = bax * bax + bay * bay;
  const h = lenSq > 0 ? clamp01((pax * bax + pay * bay) / lenSq) : 0;
  return Math.hypot(pax - bax * h, pay - bay * h) - r;
}

/**
 * Renders the ByteDown icon as an anti-aliased RGBA buffer.
 * Mode 'full': rounded squircle cobalt glass background + white arrow + gold bar.
 * Mode 'round': full circular icon for legacy round launcher slots.
 * Mode 'foreground': transparent background with centered ByteDown arrow + bar (Android Adaptive Icon safe zone).
 */
export function renderByteDownIconRgba(size, mode = 'full') {
  const rgba = Buffer.alloc(size * size * 4);
  const pxScale = 64 / size;
  const aa = Math.max(0.65, pxScale * 1.15);

  // Foreground uses 108dp adaptive icon safe-zone scaling (~0.66 of canvas)
  const fgScale = mode === 'foreground' ? 1.32 : 1.0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = ((x + 0.5) / size) * 64;
      const v = ((y + 0.5) / size) * 64;

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;

      if (mode !== 'foreground') {
        const bgDist =
          mode === 'round'
            ? Math.hypot(u - 32, v - 32) - 30
            : sdRoundedBox(u, v, 32, 32, 30, 30, 16);

        const bgAlpha = clamp01(0.5 - bgDist / aa);
        if (bgAlpha > 0) {
          const gradT = clamp01((u + v) / 128);
          // #6A93FF -> #3B2FE0 -> #2219A8
          let br, bgc, bb;
          if (gradT < 0.55) {
            const t = gradT / 0.55;
            br = mix(106, 59, t);
            bgc = mix(147, 47, t);
            bb = mix(255, 224, t);
          } else {
            const t = (gradT - 0.55) / 0.45;
            br = mix(59, 34, t);
            bgc = mix(47, 25, t);
            bb = mix(224, 168, t);
          }

          // Subtle top-left glass specular highlight rim
          const rimBand = Math.exp(-Math.pow((bgDist + 1.4) / 1.1, 2));
          const topLight = clamp01(1 - (u + v) / 96) * 0.42;
          const rimMix = rimBand * topLight;
          r = mix(br, 255, rimMix);
          g = mix(bgc, 255, rimMix);
          b = mix(bb, 255, rimMix);
          a = bgAlpha;
        }
      }

      // Map coordinates for foreground glyph (if adaptive foreground, scale down inside safe zone)
      const gu = 32 + (u - 32) * fgScale;
      const gv = 32 + (v - 32) * fgScale;

      // White arrow: stem (32,15)->(32,36), left wing (22,28)->(32,38), right wing (42,28)->(32,38)
      const dStem = sdCapsule(gu, gv, 32, 15, 32, 36, 2.75);
      const dLeft = sdCapsule(gu, gv, 22, 28, 32, 38, 2.75);
      const dRight = sdCapsule(gu, gv, 42, 28, 32, 38, 2.75);
      const dArrow = Math.min(dStem, dLeft, dRight);
      const arrowAlpha = clamp01(0.5 - dArrow / (aa * fgScale));

      if (arrowAlpha > 0) {
        const outA = arrowAlpha + a * (1 - arrowAlpha);
        r = (255 * arrowAlpha + r * a * (1 - arrowAlpha)) / (outA || 1);
        g = (255 * arrowAlpha + g * a * (1 - arrowAlpha)) / (outA || 1);
        b = (255 * arrowAlpha + b * a * (1 - arrowAlpha)) / (outA || 1);
        a = outA;
      }

      // Gold bar: center (32, 47), width 26 (hw 13), height 6 (hh 3), radius 3
      const dBar = sdRoundedBox(gu, gv, 32, 47, 13, 3, 3);
      const barAlpha = clamp01(0.5 - dBar / (aa * fgScale));
      if (barAlpha > 0) {
        const bt = clamp01((gu - 19) / 26);
        const gr = mix(255, 255, bt);
        const gg = mix(226, 184, bt);
        const gb = mix(122, 0, bt);
        const outA = barAlpha + a * (1 - barAlpha);
        r = (gr * barAlpha + r * a * (1 - barAlpha)) / (outA || 1);
        g = (gg * barAlpha + g * a * (1 - barAlpha)) / (outA || 1);
        b = (gb * barAlpha + b * a * (1 - barAlpha)) / (outA || 1);
        a = outA;
      }

      const idx = (y * size + x) * 4;
      rgba[idx] = Math.round(r);
      rgba[idx + 1] = Math.round(g);
      rgba[idx + 2] = Math.round(b);
      rgba[idx + 3] = Math.round(a * 255);
    }
  }
  return rgba;
}

export function writeByteDownPng(filePath, size, mode = 'full') {
  const rgba = renderByteDownIconRgba(size, mode);
  const png = encodeRgbaPng(size, size, rgba);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, png);
}

// Generate public PWA icons when run directly
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  writeByteDownPng(path.join(ROOT, 'public/icon-192.png'), 192, 'full');
  writeByteDownPng(path.join(ROOT, 'public/icon-512.png'), 512, 'full');
  console.log('Generated public/icon-192.png and public/icon-512.png');
}
