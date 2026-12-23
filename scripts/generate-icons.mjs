#!/usr/bin/env node
/**
 * Generates FocusGuard's PNG icons with no external dependencies.
 *
 * The artwork (emerald rounded square, white shield, dark check) is rasterised
 * with 4×4 supersampling from signed-distance / polygon tests and encoded as a
 * standard RGBA PNG. Run `npm run icons` after changing the design.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
const SIZES = [16, 32, 48, 128];

// ---------------------------------------------------------------------------
// PNG encoding
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, crc]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Vector-ish artwork in a 0..1 coordinate space
// ---------------------------------------------------------------------------

function cubic(p0, p1, p2, p3, steps) {
  const points = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const mt = 1 - t;
    points.push([
      mt ** 3 * p0[0] + 3 * mt ** 2 * t * p1[0] + 3 * mt * t ** 2 * p2[0] + t ** 3 * p3[0],
      mt ** 3 * p0[1] + 3 * mt ** 2 * t * p1[1] + 3 * mt * t ** 2 * p2[1] + t ** 3 * p3[1],
    ]);
  }
  return points;
}

function buildShield(dy = 0) {
  const top = [0.5, 0.135];
  const rightShoulder = [0.815, 0.235];
  const rightCurve = cubic([0.815, 0.235], [0.815, 0.53], [0.69, 0.755], [0.5, 0.885], 28);
  const leftCurve = rightCurve
    .map(([x, y]) => [1 - x, y])
    .reverse()
    .slice(1, -1);
  return [top, rightShoulder, ...rightCurve.slice(1), ...leftCurve].map(([x, y]) => [x, y + dy]);
}

const SHIELD = buildShield(0);
const SHIELD_SHADOW = buildShield(0.028);

const CHECK_POINTS = [
  [0.35, 0.5],
  [0.455, 0.615],
  [0.66, 0.375],
];
const CHECK_HALF_WIDTH = 0.052;

function insidePolygon(polygon, x, y) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distanceToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function insideRoundedSquare(x, y) {
  const radius = 0.225;
  const qx = Math.abs(x - 0.5) - (0.5 - radius);
  const qy = Math.abs(y - 0.5) - (0.5 - radius);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - radius <= 0;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/** Applies `source` over the premultiplied accumulator (all channels 0..1). */
function over(acc, [sr, sg, sb, sa]) {
  const inv = 1 - sa;
  acc[0] = sr * sa + acc[0] * inv;
  acc[1] = sg * sa + acc[1] * inv;
  acc[2] = sb * sa + acc[2] * inv;
  acc[3] = sa + acc[3] * inv;
}

function shade(x, y) {
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  const apply = (sr, sg, sb, sa) => {
    const inv = 1 - sa;
    r = sr * sa + r * inv;
    g = sg * sa + g * inv;
    b = sb * sa + b * inv;
    a = sa + a * inv;
  };

  if (insideRoundedSquare(x, y)) {
    // Diagonal emerald gradient with a soft top-left highlight.
    const t = Math.min(1, Math.max(0, x * 0.35 + y * 0.65));
    let cr = lerp(0.13, 0.02, t);
    let cg = lerp(0.78, 0.45, t);
    let cb = lerp(0.58, 0.32, t);
    const highlight = Math.max(0, 1 - Math.hypot(x - 0.22, y - 0.12) / 0.55);
    cr += 0.12 * highlight * highlight;
    cg += 0.16 * highlight * highlight;
    cb += 0.1 * highlight * highlight;
    apply(cr, cg, cb, 1);
  } else {
    return [0, 0, 0, 0];
  }

  if (insidePolygon(SHIELD_SHADOW, x, y) && !insidePolygon(SHIELD, x, y)) {
    apply(0.01, 0.16, 0.12, 0.32);
  }
  if (insidePolygon(SHIELD, x, y)) {
    apply(0.98, 1, 0.99, 1);
  }
  let checkDistance = Infinity;
  for (let i = 0; i < CHECK_POINTS.length - 1; i += 1) {
    checkDistance = Math.min(checkDistance, distanceToSegment(x, y, CHECK_POINTS[i], CHECK_POINTS[i + 1]));
  }
  if (checkDistance <= CHECK_HALF_WIDTH) {
    apply(0.02, 0.42, 0.3, 1);
  }
  return [r, g, b, a];
}

function renderIcon(size) {
  const samples = 4;
  const buffer = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const x = (px + (sx + 0.5) / samples) / size;
          const y = (py + (sy + 0.5) / samples) / size;
          const sample = shade(x, y);
          r += sample[0] * sample[3];
          g += sample[1] * sample[3];
          b += sample[2] * sample[3];
          a += sample[3];
        }
      }
      const count = samples * samples;
      const alpha = a / count;
      const offset = (py * size + px) * 4;
      if (alpha > 0) {
        buffer[offset] = Math.round(Math.min(1, r / a) * 255);
        buffer[offset + 1] = Math.round(Math.min(1, g / a) * 255);
        buffer[offset + 2] = Math.round(Math.min(1, b / a) * 255);
        buffer[offset + 3] = Math.round(alpha * 255);
      }
    }
  }
  return encodePng(size, size, buffer);
}

mkdirSync(OUT_DIR, { recursive: true });
for (const size of SIZES) {
  const png = renderIcon(size);
  const target = resolve(OUT_DIR, `icon${size}.png`);
  writeFileSync(target, png);
  console.log(`icons: wrote ${target} (${png.length} bytes)`);
}
