import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildCanvas, canvasSize, INLAY, to3mf, toStl, type CanvasStyle } from '../src/export3d';
import type { Mesh } from '../src/mesh';
import { makePdf } from '../src/pdf';
import { BLANK, convert, skeins, withoutThreads, type Pattern, type Pixels } from '../src/pattern';

function image(width: number, height: number, color: (x: number, y: number) => number[]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) data.set(color(x, y), (y * width + x) * 4);
  return { width, height, data };
}

/** Every directed edge must be used once and matched by its reverse. */
function expectWatertight({ indices }: Mesh) {
  const edges = new Map<string, number>();
  for (let i = 0; i < indices.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const key = `${indices[i + k]}>${indices[i + ((k + 1) % 3)]}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  let bad = 0;
  for (const [key, n] of edges) {
    const [a, b] = key.split('>');
    if (n !== 1 || edges.get(`${b}>${a}`) !== 1) bad++;
  }
  expect(bad).toBe(0);
}

function volume({ positions: p, indices }: Mesh) {
  let v = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => p.slice(indices[i + k] * 3, indices[i + k] * 3 + 3));
    v += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  return v / 6;
}

function randomPattern(cols: number, rows: number, colors: number): Pattern {
  let s = 3;
  const cells = Int16Array.from({ length: cols * rows }, () => {
    s = (s * 48271) % 2147483647;
    return (s % (colors + 1)) - 1;
  });
  const threads = Array.from({ length: colors }, (_, i) => ({
    code: String(i), name: `A & B <${i}>`, hex: '#123456', symbol: 'X', count: cells.filter((c) => c === i).length,
  }));
  return { cols, rows, cells, threads };
}

describe('convert', () => {
  it('keeps layout and matches pure colors to DMC threads', () => {
    const p = convert(image(100, 50, (x) => (x < 50 ? [0, 0, 0, 255] : [255, 255, 255, 255])),
      { cols: 20, maxColors: 5, smooth: true });
    expect([p.cols, p.rows]).toEqual([20, 10]);
    expect(p.threads.length).toBe(2);
    expect(p.threads[p.cells[0]].code).toBe('310');
    expect(p.cells[0]).not.toBe(p.cells[19]);
  });
  it('leaves transparent areas blank', () => {
    const p = convert(image(40, 40, (x) => [200, 0, 0, x < 20 ? 0 : 255]), { cols: 10, maxColors: 5, smooth: true });
    expect(p.cells[0]).toBe(BLANK);
    expect(p.cells[9]).toBe(0);
  });
  it('handles a fully transparent image', () => {
    const p = convert(image(10, 10, () => [0, 0, 0, 0]), { cols: 10, maxColors: 5, smooth: true });
    expect(p.threads).toEqual([]);
  });
  it('respects the color limit, row limit and count totals', () => {
    const p = convert(image(60, 400, (x, y) => [x * 4, y % 256, (x * y) % 256, 255]), { cols: 60, maxColors: 8, smooth: false });
    expect(p.threads.length).toBeLessThanOrEqual(8);
    expect(p.rows).toBe(200);
    expect(p.threads.reduce((n, t) => n + t.count, 0)).toBe(p.cols * p.rows);
  });
  it('smooths lone stitches only when asked', () => {
    const src = image(9, 9, (x, y) => (x === 4 && y === 4 ? [255, 0, 0, 255] : [255, 255, 255, 255]));
    expect(convert(src, { cols: 9, maxColors: 4, smooth: true }).threads.length).toBe(1);
    expect(convert(src, { cols: 9, maxColors: 4, smooth: false }).threads.length).toBe(2);
  });
  it('skips threads and keeps the other symbols', () => {
    const p = convert(image(20, 20, (x) => (x < 12 ? [0, 0, 0, 255] : [255, 255, 255, 255])), { cols: 20, maxColors: 2, smooth: true });
    const q = withoutThreads(p, new Set(['310']));
    expect(q.cells[0]).toBe(BLANK);
    expect(q.threads[q.cells[19]].symbol).toBe(p.threads[p.cells[19]].symbol);
  });
  it('estimates skeins in line with common charts', () => {
    expect(skeins(1700, 14)).toBe(1);
    expect(skeins(2100, 14)).toBe(2);
  });
});

describe('3D canvas', () => {
  for (const style of ['color', 'raised', 'plain'] as CanvasStyle[]) {
    it(`builds watertight ${style} parts with the expected volume`, () => {
      const p = randomPattern(13, 9, 4);
      const o = { mesh: 7, thickness: 1.2, style };
      const parts = buildCanvas(p, o);
      expect(parts.length).toBe(style === 'color' ? 5 : 1);
      parts.forEach((part) => expectWatertight(part.mesh));
      const pitch = 25.4 / 7, cell = pitch * pitch, corner = (pitch / 4) ** 2;
      if (style !== 'raised') {
        // Whole plate minus one full hole per interior grid point.
        const expected = (15 * 11 * cell - 14 * 10 * 4 * corner) * 1.2;
        expect(parts.reduce((v, q) => v + volume(q.mesh), 0)).toBeCloseTo(expected, 3);
      }
      if (style === 'color') {
        expect(volume(parts[1].mesh)).toBeCloseTo(p.threads[0].count * (cell - 4 * corner) * INLAY, 3);
      }
      const size = canvasSize(p.cols, p.rows, o, p.threads.length);
      const xs = parts[0].mesh.positions.filter((_, i) => i % 3 === 0);
      expect(Math.max(...xs)).toBeCloseTo(size.x, 5);
    });
  }
  it('puts the top image row at the back of the plate', () => {
    const cells = new Int16Array(9).fill(BLANK);
    cells[0] = 0; // top left
    const p: Pattern = { cols: 3, rows: 3, cells, threads: [{ code: '1', name: 'n', hex: '#000000', symbol: 'X', count: 1 }] };
    const { positions } = buildCanvas(p, { mesh: 5.08, thickness: 1, style: 'color' })[1].mesh;
    expect(Math.max(...positions.filter((_, i) => i % 3 === 0))).toBeCloseTo(10);
    expect(Math.min(...positions.filter((_, i) => i % 3 === 1))).toBeCloseTo(15);
  });
  it('writes valid STL and 3MF containers', () => {
    const parts = buildCanvas(randomPattern(6, 5, 3), { mesh: 7, thickness: 1.2, style: 'color' });
    const stl = toStl(parts[0].mesh);
    expect(stl.length).toBe(84 + (parts[0].mesh.indices.length / 3) * 50);
    const files = unzipSync(to3mf(parts));
    const model = strFromU8(files['3D/3dmodel.model']);
    expect(model.match(/<component /g)?.length).toBe(4);
    expect(model).toContain('A &amp; B &lt;0&gt;');
  });
});

describe('PDF', () => {
  it('has a page per chart section, leaving out empty ones', () => {
    const p = randomPattern(110, 60, 3);
    const o = { title: 'Test', fabricCount: 14, paper: 'a4' as const, color: true };
    expect(makePdf(p, o).getNumberOfPages()).toBe(1 + 3);
    p.cells.forEach((_, n) => { if (n % 110 >= 100) p.cells[n] = BLANK; });
    expect(makePdf(p, o).getNumberOfPages()).toBe(1 + 2);
  });
});
