import type { Pixels } from './pattern';

/** Part of the image to keep, as fractions of its width and height. */
export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Edits {
  crop: Crop;
  /** Both run from -100 to 100, with 0 leaving the image alone. */
  brightness: number;
  contrast: number;
}

export const WHOLE: Crop = { x: 0, y: 0, w: 1, h: 1 };
/** Smallest crop along either side. */
export const MIN_CROP = 0.05;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Output level for each input level, 0 to 255. */
export function toneCurve(brightness: number, contrast: number): Uint8ClampedArray {
  // Brightness bends the midtones, so black stays black and highlights keep their detail.
  const gamma = 2 ** (-brightness / 70);
  const slope = contrast >= 0 ? 1 + contrast / 60 : 1 + contrast / 125;
  return Uint8ClampedArray.from({ length: 256 }, (_, v) =>
    (((v / 255) ** gamma - 0.5) * slope + 0.5) * 255);
}

export function applyEdits(src: Pixels, { crop, brightness, contrast }: Edits): Pixels {
  const x0 = clamp(Math.round(crop.x * src.width), 0, src.width - 1);
  const y0 = clamp(Math.round(crop.y * src.height), 0, src.height - 1);
  const width = clamp(Math.round(crop.w * src.width), 1, src.width - x0);
  const height = clamp(Math.round(crop.h * src.height), 1, src.height - y0);
  const toned = brightness !== 0 || contrast !== 0;
  if (!toned && width === src.width && height === src.height) return src;

  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const from = ((y0 + y) * src.width + x0) * 4;
    data.set(src.data.subarray(from, from + width * 4), y * width * 4);
  }
  if (toned) {
    const curve = toneCurve(brightness, contrast);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = curve[data[i]];
      data[i + 1] = curve[data[i + 1]];
      data[i + 2] = curve[data[i + 2]];
    }
  }
  return { width, height, data };
}

export function moveCrop(c: Crop, dx: number, dy: number): Crop {
  return { ...c, x: clamp(c.x + dx, 0, 1 - c.w), y: clamp(c.y + dy, 0, 1 - c.h) };
}

/** Which sides a handle moves: -1 for left or top, 1 for right or bottom, 0 for neither. */
export interface Handle {
  h: -1 | 0 | 1;
  v: -1 | 0 | 1;
}

/**
 * Drag a handle by a fraction of the image, keeping the opposite side in place.
 * `ratio` is width over height in the same fractions, or null for any shape.
 */
export function resizeCrop(c: Crop, { h, v }: Handle, dx: number, dy: number, ratio: number | null): Crop {
  const right = c.x + c.w, bottom = c.y + c.h;
  // Space from the fixed side to the edge of the image.
  const roomW = h < 0 ? right : 1 - c.x;
  const roomH = v < 0 ? bottom : 1 - c.y;
  let w = h ? clamp(c.w + dx * h, MIN_CROP, roomW) : c.w;
  let height = v ? clamp(c.h + dy * v, MIN_CROP, roomH) : c.h;
  if (ratio !== null) {
    w = Math.min(Math.max(w, height * ratio, MIN_CROP, MIN_CROP * ratio), roomW, roomH * ratio);
    height = w / ratio;
  }
  return { x: h < 0 ? right - w : c.x, y: v < 0 ? bottom - height : c.y, w, h: height };
}

/** The largest crop of a given shape inside the current one, sharing its center. */
export function shapeCrop(c: Crop, ratio: number): Crop {
  const w = Math.min(c.w, c.h * ratio), h = w / ratio;
  return { x: c.x + (c.w - w) / 2, y: c.y + (c.h - h) / 2, w, h };
}
