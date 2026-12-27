import dmcData from './dmc.json';
import {
  balanceFamilies, choosePalette, dist2, hexToLab, nearest, rgbToLab, suggestColors, tally, type Lab, type Weighted,
} from './palette';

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
  /** DMC codes to include on top of `maxColors`. */
  added?: string[];
}

export const BLANK = -1;
export const MAX_ROWS = 200;
export const MAX_COLORS = 40;

// Characters that are hard to confuse when printed small.
const SYMBOLS = 'XSAHTNEVKPZRUCYFLWJDM34679#+%&?=@<>/*$~^';

const DMC = (dmcData as string[][]).map(([code, name, hex]) => ({
  code, name, hex, lab: hexToLab(hex),
}));

export function gridSize(width: number, height: number, cols: number) {
  let rows = Math.max(1, Math.round((cols * height) / width));
  if (rows > MAX_ROWS) {
    rows = MAX_ROWS;
    cols = Math.max(1, Math.round((rows * width) / height));
  }
  return { cols, rows };
}

type Rgb = [number, number, number];

function mean(pixels: Rgb[]): Rgb {
  const sum: Rgb = [0, 0, 0];
  for (const p of pixels) { sum[0] += p[0]; sum[1] += p[1]; sum[2] += p[2]; }
  return [sum[0] / pixels.length, sum[1] / pixels.length, sum[2] / pixels.length];
}

const rgbGap = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const farthest = (from: Rgb, pixels: Rgb[]) =>
  pixels.reduce((far, p) => (rgbGap(p, from) > rgbGap(far, from) ? p : far));

/** RGB distance above which a stitch is treated as crossing an edge. */
const EDGE = 70;

/**
 * One color for a stitch. Where the stitch straddles an edge, take the side that
 * covers more of it: averaging would invent a color found in neither side.
 */
function stitchColor(pixels: Rgb[]): Rgb {
  const middle = mean(pixels);
  let a = farthest(middle, pixels), b = farthest(a, pixels);
  if (rgbGap(a, b) < EDGE) return middle;
  let sideA = pixels, sideB: Rgb[] = [];
  for (let i = 0; i < 4; i++) {
    sideA = []; sideB = [];
    for (const p of pixels) (rgbGap(p, a) <= rgbGap(p, b) ? sideA : sideB).push(p);
    if (!sideA.length || !sideB.length) return middle;
    a = mean(sideA); b = mean(sideB);
  }
  if (rgbGap(a, b) < EDGE) return middle;
  return sideA.length >= sideB.length ? a : b;
}

/** The color of each stitch. Mostly transparent stitches become null. */
function downsample(src: Pixels, cols: number, rows: number): (Lab | null)[] {
  const out: (Lab | null)[] = [];
  for (let y = 0; y < rows; y++) {
    const y0 = Math.floor((y * src.height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * src.height) / rows));
    const stepY = Math.ceil((y1 - y0) / 10); // about 100 samples per stitch is plenty
    for (let x = 0; x < cols; x++) {
      const x0 = Math.floor((x * src.width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * src.width) / cols));
      const stepX = Math.ceil((x1 - x0) / 10);
      const solid: Rgb[] = [];
      let seen = 0;
      for (let py = y0; py < y1; py += stepY) {
        for (let px = x0; px < x1; px += stepX) {
          const i = (py * src.width + px) * 4;
          seen++;
          if (src.data[i + 3] >= 128) solid.push([src.data[i], src.data[i + 1], src.data[i + 2]]);
        }
      }
      out.push(solid.length * 2 < seen ? null : rgbToLab(...stitchColor(solid)));
    }
  }
  return out;
}

/** Color distance within which neighboring stitches belong to the same patch. */
const PATCH = 0.12;

/**
 * Weigh each stitch by how much it is part of a patch of similar color, so real
 * details count and stray stitches along edges do not claim a thread.
 */
function weighPatches(labs: (Lab | null)[], cols: number, rows: number, smooth: boolean): Weighted[] {
  const out: Weighted[] = [];
  labs.forEach((lab, i) => {
    if (!lab) return;
    const x = i % cols, y = Math.floor(i / cols);
    let alike = 0;
    for (let ny = Math.max(0, y - 1); ny <= Math.min(rows - 1, y + 1); ny++) {
      for (let nx = Math.max(0, x - 1); nx <= Math.min(cols - 1, x + 1); nx++) {
        const other = labs[ny * cols + nx];
        if (other && (nx !== x || ny !== y) && dist2(lab, other) < PATCH ** 2) alike++;
      }
    }
    out.push({ lab, weight: Math.max(Math.min(alike, 3) / 3, smooth ? 0.02 : 0.2) });
  });
  return out;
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

/** An image reduced to one color per stitch, ready to be matched to threads. */
export interface Prepared {
  cols: number;
  rows: number;
  labs: (Lab | null)[];
  colors: Weighted[];
}

export function prepare(src: Pixels, opts: Pick<ConvertOptions, 'cols' | 'smooth'>): Prepared {
  const { cols, rows } = gridSize(src.width, src.height, opts.cols);
  const labs = downsample(src, cols, rows);
  return { cols, rows, labs, colors: balanceFamilies(tally(weighPatches(labs, cols, rows, opts.smooth))) };
}

const DMC_LABS = DMC.map((c) => c.lab);
const indexOfCode = new Map(DMC.map((c, i) => [c.code, i]));

export function match(
  { cols, rows, labs, colors }: Prepared, opts: Pick<ConvertOptions, 'maxColors' | 'smooth' | 'added'>,
): Pattern {
  if (colors.length === 0) {
    return { cols, rows, cells: new Int16Array(cols * rows).fill(BLANK), threads: [] };
  }
  const added = (opts.added ?? []).map((code) => indexOfCode.get(code)!);
  const picked = choosePalette(colors, DMC_LABS, Math.min(opts.maxColors, MAX_COLORS - added.length));
  const chosen = [...new Set([...picked, ...added])].map((i) => DMC[i]);
  const chosenLabs = chosen.map((c) => c.lab);
  let cells = Int16Array.from(labs, (p) => (p ? nearest(p, chosenLabs) : BLANK));
  if (opts.smooth) cells = smoothCells(cells, cols, rows) as typeof cells;
  return finalize(cols, rows, cells, chosen);
}

export const convert = (src: Pixels, opts: ConvertOptions) => match(prepare(src, opts), opts);

export type DmcColor = Pick<Thread, 'code' | 'name' | 'hex'>;

/** Threads that would bring the pattern closest to the image, leaving out any already listed. */
export function suggestThreads({ colors }: Prepared, listed: string[], count: number): DmcColor[] {
  if (colors.length === 0) return [];
  return suggestColors(colors, DMC_LABS, listed.map((code) => indexOfCode.get(code)!), count).map((i) => DMC[i]);
}

/** Find threads by number or by words in the name. Exact and leading matches come first. */
export function searchThreads(query: string, count: number): DmcColor[] {
  const words = query.toLowerCase().replace(/^dmc\s*/, '').split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rank = (c: DmcColor) => {
    const code = c.code.toLowerCase();
    return code === words[0] ? 0 : code.startsWith(words[0]) ? 1 : 2;
  };
  return DMC.filter((c) => words.every((w) => `${c.code} ${c.name}`.toLowerCase().includes(w)))
    .sort((a, b) => rank(a) - rank(b)).slice(0, count);
}

export const threadByCode = (code: string): DmcColor => DMC[indexOfCode.get(code)!];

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
  return hexToLab(hex)[0] > 0.62 ? '#000000' : '#FFFFFF';
}
