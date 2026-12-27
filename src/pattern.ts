import dmcData from './dmc.json';

export interface Thread {
  code: string;
  name: string;
  hex: string;
  symbol: string;
  count: number;
}

export interface Pattern {
  cols: number;
  rows: number;
  /** Row by row from the top left. An index into `threads`, or BLANK. */
  cells: Int16Array;
  threads: Thread[];
}

export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface ConvertOptions {
  cols: number;
  maxColors: number;
  /** Recolor stitches that have no neighbor in the same color. */
  smooth: boolean;
}

export const BLANK = -1;
export const MAX_ROWS = 200;
export const MAX_COLORS = 40;

// Characters that are hard to confuse when printed small.
const SYMBOLS = 'XSAHTNEVKPZRUCYFLWJDM34679#+%&?=@<>/*$~^';

type Lab = [number, number, number];

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

/** sRGB to OKLab, where straight-line distance is close to perceived difference. */
export function rgbToLab(r: number, g: number, b: number): Lab {
  const lin = (c: number) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const R = lin(r), G = lin(g), B = lin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const DMC = (dmcData as string[][]).map(([code, name, hex]) => ({
  code, name, hex, lab: rgbToLab(...hexToRgb(hex)),
}));

const dist2 = (a: Lab, b: Lab) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

function nearest(color: Lab, options: Lab[]): number {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < options.length; i++) {
    const d = dist2(color, options[i]);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

export function gridSize(width: number, height: number, cols: number) {
  let rows = Math.max(1, Math.round((cols * height) / width));
  if (rows > MAX_ROWS) {
    rows = MAX_ROWS;
    cols = Math.max(1, Math.round((rows * width) / height));
  }
  return { cols, rows };
}

/** Average the pixels under each stitch. Mostly transparent stitches become null. */
function downsample(src: Pixels, cols: number, rows: number): (Lab | null)[] {
  const out: (Lab | null)[] = [];
  for (let y = 0; y < rows; y++) {
    const y0 = Math.floor((y * src.height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * src.height) / rows));
    for (let x = 0; x < cols; x++) {
      const x0 = Math.floor((x * src.width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * src.width) / cols));
      let r = 0, g = 0, b = 0, a = 0;
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const i = (py * src.width + px) * 4;
          const w = src.data[i + 3];
          r += src.data[i] * w;
          g += src.data[i + 1] * w;
          b += src.data[i + 2] * w;
          a += w;
        }
      }
      const covered = a / ((y1 - y0) * (x1 - x0) * 255);
      out.push(covered < 0.5 ? null : rgbToLab(r / a, g / a, b / a));
    }
  }
  return out;
}

/** k-means with a fixed seed, so the same image and settings give the same pattern. */
function cluster(points: Lab[], k: number): Lab[] {
  let seed = 7;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  let centers: Lab[] = [points[Math.floor(random() * points.length)]];
  const d = points.map((p) => dist2(p, centers[0]));
  while (centers.length < k) {
    const total = d.reduce((sum, v) => sum + v, 0);
    if (total < 1e-9) break;
    let target = random() * total;
    let pick = d.findIndex((v) => (target -= v) <= 0);
    if (pick < 0) pick = points.length - 1; // rounding left a remainder
    const next = points[pick];
    centers.push(next);
    points.forEach((p, i) => { d[i] = Math.min(d[i], dist2(p, next)); });
  }
  for (let iter = 0; iter < 16; iter++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (const p of points) {
      const s = sums[nearest(p, centers)];
      s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++;
    }
    centers = centers.map((c, i) => {
      const [l, a, b, n] = sums[i];
      return n ? [l / n, a / n, b / n] : c;
    });
  }
  return centers;
}

function smoothCells(cells: Int16Array, cols: number, rows: number): Int16Array {
  const out = cells.slice();
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const own = cells[y * cols + x];
      if (own === BLANK) continue;
      const tally = new Map<number, number>();
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if ((!dx && !dy) || nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const c = cells[ny * cols + nx];
          if (c !== BLANK) tally.set(c, (tally.get(c) ?? 0) + 1);
        }
      }
      if (tally.size === 0 || tally.has(own)) continue;
      out[y * cols + x] = [...tally].sort((a, b) => b[1] - a[1])[0][0];
    }
  }
  return out;
}

/** Drop unused threads, order the rest by stitch count and hand out symbols. */
function finalize(
  cols: number, rows: number, cells: Int16Array,
  colors: { code: string; name: string; hex: string }[],
): Pattern {
  const counts = colors.map(() => 0);
  for (const c of cells) if (c !== BLANK) counts[c]++;
  const order = colors.map((_, i) => i).filter((i) => counts[i] > 0)
    .sort((a, b) => counts[b] - counts[a]);
  const remap = new Map(order.map((from, to) => [from, to]));
  return {
    cols, rows,
    cells: cells.map((c) => (c === BLANK ? BLANK : remap.get(c)!)),
    threads: order.map((i, n) => ({
      code: colors[i].code, name: colors[i].name, hex: colors[i].hex,
      symbol: SYMBOLS[n], count: counts[i],
    })),
  };
}

export function convert(src: Pixels, opts: ConvertOptions): Pattern {
  const { cols, rows } = gridSize(src.width, src.height, opts.cols);
  const labs = downsample(src, cols, rows);
  const points = labs.filter((p): p is Lab => p !== null);
  if (points.length === 0) {
    return { cols, rows, cells: new Int16Array(cols * rows).fill(BLANK), threads: [] };
  }
  const centers = cluster(points, Math.min(opts.maxColors, MAX_COLORS));
  const dmcLabs = DMC.map((c) => c.lab);
  const chosen = [...new Set(centers.map((c) => nearest(c, dmcLabs)))].map((i) => DMC[i]);
  const chosenLabs = chosen.map((c) => c.lab);
  let cells = Int16Array.from(labs, (p) => (p ? nearest(p, chosenLabs) : BLANK));
  if (opts.smooth) cells = smoothCells(cells, cols, rows) as typeof cells;
  return finalize(cols, rows, cells, chosen);
}

/** Leave the given threads unstitched. Remaining threads keep their symbols. */
export function withoutThreads(p: Pattern, skipped: Set<string>): Pattern {
  if (!p.threads.some((t) => skipped.has(t.code))) return p;
  const kept = p.threads.filter((t) => !skipped.has(t.code));
  const remap = p.threads.map((t) => kept.indexOf(t));
  return { ...p, threads: kept, cells: p.cells.map((c) => (c === BLANK ? BLANK : remap[c])) };
}

export const stitchTotal = (p: Pattern) => p.threads.reduce((n, t) => n + t.count, 0);

/**
 * Skeins needed for full crosses with 2 of the 6 strands of an 8 m skein.
 * Allows 30% for thread ends and travel between areas.
 */
export function skeins(stitches: number, fabricCount: number): number {
  const cellMm = 25.4 / fabricCount;
  const perCross = cellMm * (2 * Math.SQRT2 + 2);
  return Math.max(1, Math.ceil((stitches * perCross) / (24000 * 0.7)));
}

/** Black or white, whichever reads better on the given color. */
export function inkOn(hex: string): string {
  return rgbToLab(...hexToRgb(hex))[0] > 0.62 ? '#000000' : '#FFFFFF';
}
