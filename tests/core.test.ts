import { strFromU8, unzipSync, unzlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildCanvas, canvasSize, INLAY, planFilaments, to3mf, toStl, type CanvasStyle } from '../src/export3d';
import type { Mesh } from '../src/mesh';
import { applyEdits, MIN_CROP, moveCrop, resizeCrop, shapeCrop, toneCurve, WHOLE, type Crop } from '../src/edit';
import { makeOverlay } from '../src/overlay';
import { layoutOverlay } from '../src/sheets';
import { dist2, hexToLab, hexToRgb, mismatch } from '../src/palette';
import { makePdf } from '../src/pdf';
import {
  BLANK, convert, prepare, searchThreads, skeins, suggestThreads, withoutThreads, type Pattern, type Pixels,
} from '../src/pattern';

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
  it('does not invent blended colors along edges', () => {
    const src = image(95, 95, (x) => (x < 48 ? [200, 0, 0, 255] : [255, 255, 255, 255]));
    expect(convert(src, { cols: 10, maxColors: 14, smooth: false }).threads.length).toBe(2);
  });
  it('smooths lone stitches only when asked', () => {
    const src = image(9, 9, (x, y) => (x === 4 && y === 4 ? [255, 0, 0, 255] : [255, 255, 255, 255]));
    expect(convert(src, { cols: 9, maxColors: 4, smooth: true }).threads.length).toBe(1);
    expect(convert(src, { cols: 9, maxColors: 4, smooth: false }).threads.length).toBe(2);
  });
  /** Blue sky shading over most of the image, green ground, and a small purple patch. */
  const landscape = image(120, 120, (x, y) => {
    if (x >= 60 && x < 66 && y >= 100 && y < 106) return [122, 63, 160, 255];
    if (y >= 90) return [40, 150 - y, 30, 255];
    return [20 + y * 2, 70 + y * 1.6, 150 + y, 255];
  });
  const patch = (p: Pattern) => p.threads[p.cells[51 * 60 + 31]];

  it('gives a small distinct color a thread before adding shades of a large one', () => {
    const p = convert(landscape, { cols: 60, maxColors: 5, smooth: true });
    expect(patch(p).count).toBeLessThan(20);
  });
  it('adds chosen colors on top of the limit, up to 40 in all', () => {
    const opts = { cols: 60, maxColors: 2, smooth: true };
    const before = convert(landscape, opts), after = convert(landscape, { ...opts, added: ['3837'] });
    expect(before.threads.length).toBe(2);
    expect(after.threads.length).toBe(3);
    expect(patch(after).code).toBe('3837');
    const noisy = image(100, 100, (x, y) => [(x * 37) % 256, (y * 53) % 256, (x * y) % 256, 255]);
    const most = convert(noisy, { cols: 100, maxColors: 40, smooth: false, added: ['310', '666', '3837'] });
    expect(most.threads.length).toBeLessThanOrEqual(40);
    expect(most.threads.every((t) => t.symbol)).toBe(true);
  });
  it('suggests colors that are in the image but not in the pattern', () => {
    const opts = { cols: 60, maxColors: 2, smooth: true };
    const used = convert(landscape, opts).threads.map((t) => t.code);
    const ideas = suggestThreads(prepare(landscape, opts), used, 6).map((t) => t.code);
    expect(ideas.length).toBeGreaterThan(2);
    expect(ideas.some((c) => used.includes(c))).toBe(false);
    expect(patch(convert(landscape, { ...opts, added: ideas })).count).toBeLessThan(20);
  });
  it('finds threads by number or name', () => {
    expect(searchThreads('310', 5)[0].code).toBe('310');
    expect(searchThreads('dmc 550', 5)[0].code).toBe('550');
    expect(searchThreads('violet dark', 8).every((t) => /violet/i.test(t.name) && /dark/i.test(t.name))).toBe(true);
    expect(searchThreads('  ', 5)).toEqual([]);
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

describe('vivid colors', () => {
  const only = (hex: string) => {
    const [r, g, b] = hexToRgb(hex);
    return convert(image(40, 40, () => [r, g, b, 255]), { cols: 10, maxColors: 1, smooth: true }).threads[0];
  };
  const hue = (hex: string) => {
    const [, a, b] = hexToLab(hex);
    return (Math.atan2(b, a) * 180) / Math.PI;
  };

  it.each(['#0000FF', '#2040D0', '#1E90FF', '#30E030', '#D030E0', '#FF2020', '#FF8000'])('keeps the hue of %s', (hex) => {
    const gap = Math.abs(hue(only(hex).hex) - hue(hex));
    expect(Math.min(gap, 360 - gap)).toBeLessThan(15);
  });

  it('does not turn vivid colors gray', () => {
    for (const hex of ['#0000FF', '#1E90FF', '#30E030', '#D030E0', '#FF2020']) {
      const [, a, b] = hexToLab(only(hex).hex);
      expect(Math.hypot(a, b)).toBeGreaterThan(0.12);
    }
  });

  it('matches other colors by plain distance', () => {
    const muted = hexToLab('#8A7F96');
    for (const hex of ['#50518D', '#C72B3B', '#8C8C8C']) {
      expect(mismatch(muted, hexToLab(hex))).toBe(dist2(muted, hexToLab(hex)));
    }
  });
});

describe('3D canvas', () => {
  for (const style of ['color', 'raised', 'plain'] as CanvasStyle[]) {
    it(`builds watertight ${style} parts with the expected volume`, () => {
      const p = randomPattern(13, 9, 4);
      const o = { mesh: 7, thickness: 1.2, style, filaments: 99 };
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
    const { positions } = buildCanvas(p, { mesh: 5.08, thickness: 1, style: 'color', filaments: 99 })[1].mesh;
    expect(Math.max(...positions.filter((_, i) => i % 3 === 0))).toBeCloseTo(10);
    expect(Math.min(...positions.filter((_, i) => i % 3 === 1))).toBeCloseTo(15);
  });
  it('shares filaments within the limit and covers every stitch once', () => {
    const p = randomPattern(12, 10, 6);
    ['#FFFFFF', '#C72B3B', '#871723', '#557822', '#C0B090', '#E8E0D0'].forEach((hex, i) => { p.threads[i].hex = hex; });
    const plan = planFilaments(p, 4);
    expect(plan.length).toBe(4);
    expect(plan.flatMap((f) => f.threads).length).toBe(6);
    expect(plan[0].threads).toEqual([p.threads[0]]); // white uses the canvas, beige does not
    const o = { mesh: 7, thickness: 1.2, style: 'color' as const };
    const parts = buildCanvas(p, { ...o, filaments: 4 });
    expect(parts.length).toBe(4);
    parts.forEach((part) => expectWatertight(part.mesh));
    const total = (all: typeof parts) => all.reduce((v, q) => v + volume(q.mesh), 0);
    expect(total(parts)).toBeCloseTo(total(buildCanvas(p, { ...o, filaments: 99 })), 3);
  });
  it('gives each thread its own filament when there are enough', () => {
    expect(planFilaments(randomPattern(8, 8, 3), 4).map((f) => f.threads.length)).toEqual([0, 1, 1, 1]);
  });
  it('writes valid STL and 3MF containers', () => {
    const parts = buildCanvas(randomPattern(6, 5, 3), { mesh: 7, thickness: 1.2, style: 'color', filaments: 99 });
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

describe('paper overlay', () => {
  /** Drawing commands of each page, converted to mm from the top left. */
  function pages(p: Pattern, mesh: number) {
    const doc = makeOverlay(p, { title: 'Test', mesh, paper: 'letter' });
    const height = doc.internal.pageSize.getHeight();
    const raw = new Uint8Array(doc.output('arraybuffer'));
    const text = strFromU8(raw, true);
    const found: { rects: number[][]; circles: number[][] }[] = [];
    for (const m of text.matchAll(/\/Length (\d+)[^>]*>>\s*stream\r?\n/g)) {
      const start = m.index + m[0].length;
      let body: string;
      try { body = strFromU8(unzlibSync(raw.subarray(start, start + Number(m[1]))), true); } catch { continue; }
      if (!/ re\n/.test(body)) continue;
      const mm = (v: string) => (Number(v) * 25.4) / 72;
      found.push({
        rects: [...body.matchAll(/([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) re/g)]
          .map((r) => [mm(r[1]), height - mm(r[2]), mm(r[3]), Math.abs(mm(r[4]))]),
        // A circle starts at its rightmost point; its first curve ends at the top.
        circles: [...body.matchAll(/([\d.-]+) ([\d.-]+) m\s+(?:[\d.-]+ ){4}([\d.-]+) ([\d.-]+) c/g)]
          .map((c) => [mm(c[3]), height - mm(c[2])]),
      });
    }
    return found;
  }

  it('puts every needle mark on a hole of the 3D canvas', () => {
    const p = randomPattern(12, 9, 3);
    for (const mesh of [5, 7, 10]) {
      const pitch = 25.4 / mesh;
      const [{ rects, circles }] = pages(p, mesh);
      expect(rects.length).toBe(p.cells.filter((c) => c !== BLANK).length);
      rects.forEach(([, , w, h]) => { expect(w).toBeCloseTo(pitch, 2); expect(h).toBeCloseTo(pitch, 2); });
      expect(circles.length).toBeGreaterThan(100);

      // Hole centers of the real mesh, found from the midpoints of its hole walls.
      const size = canvasSize(12, 9, { mesh, thickness: 1.2, style: 'plain', filaments: 4 }, 3);
      const [{ mesh: solid }] = buildCanvas(p, { mesh, thickness: 1.2, style: 'plain', filaments: 4 });
      const axis = (k: number) => [...new Set(solid.positions.filter((_, i) => i % 3 === k).map((v) => v.toFixed(4)))]
        .map(Number).sort((a, b) => a - b).slice(1, -1);
      // Per grid line: one hole wall, the line itself (from the outer rim), the other wall.
      const centers = (vs: number[]) => vs.filter((_, i) => i % 3 === 0).map((v, i) => (v + vs[i * 3 + 2]) / 2);
      const holesX = centers(axis(0)), holesY = centers(axis(1));
      expect([holesX.length, holesY.length]).toEqual([13, 10]);
      circles.forEach(([x, y]) => {
        const cx = x - 10, cy = size.y - (y - 24); // sheet margin and header; the bed counts from the front
        expect(Math.min(...holesX.map((h) => Math.abs(h - cx)))).toBeLessThan(0.02);
        expect(Math.min(...holesY.map((h) => Math.abs(h - cy)))).toBeLessThan(0.02);
      });
    }
  });
  it('covers large patterns with sheets that share one cell', () => {
    const p = randomPattern(120, 90, 3);
    const { sheets } = layoutOverlay(p, 7, 'letter');
    const seen = new Set<number>();
    for (const s of sheets) {
      for (let y = s.y0; y < s.y0 + s.ny; y++) for (let x = s.x0; x < s.x0 + s.nx; x++) seen.add(y * 122 + x);
    }
    expect(seen.size).toBe(122 * 92);
    const row = sheets.filter((s) => s.y0 === 0);
    expect(row[1].x0).toBe(row[0].x0 + row[0].nx - 1);
  });
});

describe('image edits', () => {
  const src = image(100, 50, (x, y) => [x, y, 128, x < 10 ? 0 : 255]);
  const none = { crop: WHOLE, brightness: 0, contrast: 0 };
  const inside = (c: Crop) => {
    expect(Math.min(c.x, c.y)).toBeGreaterThanOrEqual(-1e-9);
    expect(Math.max(c.x + c.w, c.y + c.h)).toBeLessThanOrEqual(1 + 1e-9);
  };

  it('returns the same image when nothing changed', () => {
    expect(applyEdits(src, none)).toBe(src);
  });
  it('keeps exactly the cropped pixels', () => {
    const out = applyEdits(src, { ...none, crop: { x: 0.2, y: 0.4, w: 0.5, h: 0.2 } });
    expect([out.width, out.height]).toEqual([50, 10]);
    expect([...out.data.slice(0, 4)]).toEqual([20, 20, 128, 255]);
    expect([...out.data.slice(-4)]).toEqual([69, 29, 128, 255]);
  });
  it('brightens midtones without moving black, white or transparency', () => {
    const lighter = toneCurve(60, 0), darker = toneCurve(-60, 0), punchier = toneCurve(0, 60);
    expect([lighter[0], lighter[255], darker[0], darker[255]]).toEqual([0, 255, 0, 255]);
    expect(lighter[100]).toBeGreaterThan(130);
    expect(darker[100]).toBeLessThan(70);
    expect(punchier[60]).toBeLessThan(60);
    expect(punchier[200]).toBeGreaterThan(200);
    expect(applyEdits(src, { ...none, brightness: 60 }).data[3]).toBe(0);
    expect(src.data[2]).toBe(128); // the original is untouched
  });
  it('keeps the crop box inside the image however it is dragged', () => {
    const start = { x: 0.3, y: 0.3, w: 0.4, h: 0.4 };
    for (const ratio of [null, 1, 2.5, 0.3]) {
      const from = ratio ? shapeCrop(start, ratio) : start;
      for (const h of [-1, 0, 1] as const) for (const v of [-1, 0, 1] as const) {
        if (ratio && (!h || !v)) continue; // side handles are hidden for fixed shapes
        for (const dx of [-2, -0.35, 0.1, 2]) for (const dy of [-2, -0.35, 0.1, 2]) {
          const c = resizeCrop(from, { h, v }, dx, dy, ratio);
          inside(c);
          expect(Math.min(c.w, c.h)).toBeGreaterThan(MIN_CROP - 1e-9);
          if (ratio) expect(c.w / c.h).toBeCloseTo(ratio, 6);
          if (h > 0) expect(c.x).toBeCloseTo(from.x, 9);
          if (h < 0) expect(c.x + c.w).toBeCloseTo(from.x + from.w, 9);
        }
      }
    }
    for (const d of [-2, 0.1, 2]) {
      const c = moveCrop(start, d, -d);
      inside(c);
      expect([c.w, c.h]).toEqual([0.4, 0.4]);
    }
  });
});
