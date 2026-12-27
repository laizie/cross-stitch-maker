export type Lab = [number, number, number];

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

/**
 * sRGB to OKLab with a and b doubled, so straight-line distance follows
 * perceived difference and distinct hues are not traded for shades of one.
 */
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
    2 * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s),
    2 * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s),
  ];
}

export const hexToLab = (hex: string) => rgbToLab(...hexToRgb(hex));

export const dist2 = (a: Lab, b: Lab) =>
  (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/** Colorfulness (a and b doubled) at which matching starts to protect hue, and where it does so fully. */
const VIVID_FROM = 0.2, VIVID_FULL = 0.32;
/** Extra cost of a change of hue for fully vivid colors. */
const HUE_COST = 2;

/**
 * How badly a thread stands in for an image color. Screens show more vivid
 * colors than thread can, and by distance alone the closest thread may then have
 * another hue, such as purple for a bright blue. So for vivid colors a change of
 * hue counts extra. For other colors this equals `dist2`.
 */
export function mismatch(color: Lab, thread: Lab): number {
  const plain = dist2(color, thread);
  const chroma2 = color[1] ** 2 + color[2] ** 2;
  if (chroma2 <= VIVID_FROM ** 2) return plain;
  const vivid = Math.min(1, (Math.sqrt(chroma2) - VIVID_FROM) / (VIVID_FULL - VIVID_FROM));
  // The part of the distance that is due to hue, rather than to lightness or colorfulness.
  const hue = 2 * (Math.sqrt(chroma2 * (thread[1] ** 2 + thread[2] ** 2)) - color[1] * thread[1] - color[2] * thread[2]);
  return plain + HUE_COST * vivid * hue;
}

export function nearest(color: Lab, options: Lab[]): number {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < options.length; i++) {
    const d = mismatch(color, options[i]);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

export interface Weighted {
  lab: Lab;
  weight: number;
}

/** Combine colors that look the same, so choosing a palette stays fast for photos. */
export function tally(colors: Weighted[], detail = 40): Weighted[] {
  const bins = new Map<string, number[]>();
  for (const { lab: [l, a, b], weight: w } of colors) {
    if (!w) continue;
    const key = `${Math.round(l * detail)},${Math.round(a * detail)},${Math.round(b * detail)}`;
    const bin = bins.get(key);
    if (bin) {
      bin[0] += l * w; bin[1] += a * w; bin[2] += b * w; bin[3] += w;
    } else bins.set(key, [l * w, a * w, b * w, w]);
  }
  // Very noisy images need coarser bins to stay quick.
  if (bins.size > 1500 && detail > 12) return tally(colors, detail * 0.75);
  return [...bins.values()].map(([l, a, b, w]) => ({ lab: [l / w, a / w, b / w], weight: w }));
}

/** How far apart two tints can be, ignoring lightness, and still count as one color family. */
const FAMILY = 0.12;
/** 0 favors large areas; 1 treats every family alike, however small. */
const BALANCE = 0.6;

/**
 * Limit the pull of large areas in one color family, so a palette covers small
 * distinct colors before it adds more shades of a big one. A color's weight is
 * divided by a power of the total weight of its family.
 */
export function balanceFamilies(colors: Weighted[]): Weighted[] {
  // Dividing by lightness lines up light and dark versions of the same color.
  const tints = colors.map(({ lab: [l, a, b] }) => [a / Math.max(l, 0.25), b / Math.max(l, 0.25)]);
  return colors.map((c, i) => {
    let family = 0;
    for (let j = 0; j < colors.length; j++) {
      const gap = (tints[i][0] - tints[j][0]) ** 2 + (tints[i][1] - tints[j][1]) ** 2;
      family += colors[j].weight * Math.exp(-gap / (2 * FAMILY * FAMILY));
    }
    return { lab: c.lab, weight: c.weight / family ** BALANCE };
  });
}

/** Smallest worthwhile improvement per stitch. Below this, another color would not be noticed. */
const MIN_GAIN = 1.5e-5;
const FAR = 100;

/** Add up to `count` candidates to `chosen`, each time the one that helps most. */
function grow(colors: Weighted[], between: Float64Array[], chosen: number[], count: number) {
  const minGain = MIN_GAIN * colors.reduce((sum, c) => sum + c.weight, 0);
  const reach = new Float64Array(colors.length).fill(FAR);
  const include = (c: number) => between[c].forEach((d, i) => { if (d < reach[i]) reach[i] = d; });
  chosen.forEach(include);
  for (let n = 0; n < count; n++) {
    let best = -1, bestGain = minGain;
    between.forEach((d, c) => {
      let gain = 0;
      for (let i = 0; i < reach.length; i++) if (d[i] < reach[i]) gain += (reach[i] - d[i]) * colors[i].weight;
      if (gain > bestGain) { bestGain = gain; best = c; }
    });
    if (best < 0) break;
    chosen.push(best);
    include(best);
  }
}

const distances = (colors: Weighted[], candidates: Lab[]) =>
  candidates.map((c) => Float64Array.from(colors, (p) => mismatch(p.lab, c)));

/** The candidates that would improve an existing palette most, best first. */
export function suggestColors(
  colors: Weighted[], candidates: Lab[], palette: number[], count: number,
): number[] {
  const chosen = [...palette];
  grow(colors, distances(colors, candidates), chosen, count);
  return chosen.slice(palette.length);
}

/**
 * Pick up to `count` of the candidates that together stay closest to the colors.
 *
 * Adds the most useful candidate one at a time, then swaps candidates while that
 * still helps. There is no randomness, so results are stable as settings change.
 */
export function choosePalette(colors: Weighted[], candidates: Lab[], count: number): number[] {
  const total = colors.reduce((sum, c) => sum + c.weight, 0);
  const between = distances(colors, candidates);
  const chosen: number[] = [];
  grow(colors, between, chosen, count);

  for (let pass = 0; pass < 60 && chosen.length; pass++) {
    // For each color: its closest option, and the fallback if that one were swapped out.
    const first = new Float64Array(colors.length), second = new Float64Array(colors.length);
    const owner = new Int32Array(colors.length);
    const removal = new Float64Array(chosen.length);
    colors.forEach(({ weight }, i) => {
      let d1 = FAR, d2 = FAR, own = 0;
      chosen.forEach((c, k) => {
        const d = between[c][i];
        if (d < d1) { d2 = d1; d1 = d; own = k; } else if (d < d2) d2 = d;
      });
      first[i] = d1; second[i] = d2; owner[i] = own;
      removal[own] += (d2 - d1) * weight;
    });
    let best = -1e-9 * total, swapOut = -1, swapIn = -1;
    const change = new Float64Array(chosen.length);
    between.forEach((d, c) => {
      if (chosen.includes(c)) return;
      change.set(removal);
      let shared = 0;
      for (let i = 0; i < d.length; i++) {
        const w = colors[i].weight, own = owner[i];
        if (d[i] < first[i]) {
          shared += (d[i] - first[i]) * w;
          change[own] -= (second[i] - first[i]) * w;
        } else if (d[i] < second[i]) change[own] -= (second[i] - d[i]) * w;
      }
      change.forEach((v, k) => {
        if (v + shared < best) { best = v + shared; swapOut = k; swapIn = c; }
      });
    });
    if (swapOut < 0) break;
    chosen[swapOut] = swapIn;
  }
  return chosen;
}
