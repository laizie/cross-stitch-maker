import { strToU8, zipSync } from 'fflate';
import { plate, type Mesh } from './mesh';
import { balanceFamilies, choosePalette, dist2, hexToLab, nearest } from './palette';
import { BLANK, type Pattern, type Thread } from './pattern';

export type CanvasStyle = 'color' | 'raised' | 'plain';

export interface CanvasOptions {
  /** Holes per inch, the way plastic canvas is sold. */
  mesh: number;
  /** Plate thickness in mm. */
  thickness: number;
  style: CanvasStyle;
  /** Most filaments a color print may use, including the canvas itself. */
  filaments: number;
}

export interface Part {
  name: string;
  hex: string;
  mesh: Mesh;
}

/** Unstitched cells around the pattern, so edge stitches have holes on all corners. */
export const BORDER = 1;
/** Depth of the color inlay: two 0.2 mm layers. */
export const INLAY = 0.4;
/** Height difference between colors on a single-color print: one 0.2 mm layer. */
export const STEP = 0.2;
export const BASE_HEX = '#F2F2EE';

export const pitchOf = (mesh: number) => 25.4 / mesh;

export function canvasSize(cols: number, rows: number, o: CanvasOptions, threads: number) {
  const pitch = pitchOf(o.mesh);
  return {
    x: (cols + 2 * BORDER) * pitch,
    y: (rows + 2 * BORDER) * pitch,
    z: o.thickness + (o.style === 'raised' ? threads * STEP : 0),
  };
}

/** Color distance within which a thread can pass for bare canvas. */
const LIKE_CANVAS = 0.06;

export interface Filament {
  hex: string;
  /** The thread this filament should match, or null for the canvas itself. */
  match: Thread | null;
  /** Every thread printed in this filament. */
  threads: Thread[];
}

/**
 * Share filaments between similar threads. The canvas comes first and also stands
 * in for white threads, which frees a filament for the rest. Anything darker gets
 * a real filament, or it would vanish into the unstitched area around it.
 */
export function planFilaments(p: Pattern, limit: number): Filament[] {
  const canvas: Filament = { hex: BASE_HEX, match: null, threads: [] };
  const own = (t: Thread): Filament => ({ hex: t.hex, match: t, threads: [] });
  if (p.threads.length < limit) {
    return [canvas, ...p.threads.map((t) => ({ ...own(t), threads: [t] }))];
  }
  const labs = p.threads.map((t) => hexToLab(t.hex));
  const base = hexToLab(BASE_HEX);
  const isWhite = labs.map((lab) => dist2(lab, base) < LIKE_CANVAS ** 2);
  const visible = p.threads
    .map((t, i) => ({ lab: labs[i], weight: t.count }))
    .filter((_, i) => !isWhite[i]);
  const chosen = choosePalette(balanceFamilies(visible), labs, limit - 1).sort((a, b) => a - b);
  const colored = chosen.map((i) => own(p.threads[i]));
  const colors = chosen.map((i) => labs[i]);
  p.threads.forEach((t, i) => {
    (isWhite[i] ? canvas : colored[nearest(labs[i], colors)]).threads.push(t);
  });
  return [canvas, ...colored];
}

export function buildCanvas(p: Pattern, o: CanvasOptions): Part[] {
  const pitch = pitchOf(o.mesh);
  const grid = { cols: p.cols + 2 * BORDER, rows: p.rows + 2 * BORDER, pitch, hole: pitch / 2 };
  // Images count rows from the top; the print bed counts from the front.
  const threadAt = (x: number, y: number) => {
    const c = x - BORDER, r = p.rows - 1 - (y - BORDER);
    return c < 0 || r < 0 || c >= p.cols || r >= p.rows ? BLANK : p.cells[r * p.cols + c];
  };
  const T = o.thickness;

  if (o.style === 'color') {
    const plan = planFilaments(p, o.filaments);
    const filamentOf = p.threads.map((t) => plan.findIndex((f) => f.threads.includes(t)));
    const filamentAt = (x: number, y: number) => {
      const t = threadAt(x, y);
      return t === BLANK ? 0 : filamentOf[t];
    };
    // Colored cells are inlaid, so the finished surface is flat.
    return [
      { name: 'Canvas', hex: BASE_HEX,
        mesh: plate(grid, 0, (x, y) => (filamentAt(x, y) === 0 ? T : T - INLAY)) },
      ...plan.slice(1).map((f, i) => ({
        name: `DMC ${f.threads.map((t) => t.code).join(', ')} ${f.match!.name}`, hex: f.hex,
        mesh: plate(grid, T - INLAY, (x, y) => (filamentAt(x, y) === i + 1 ? T : null)),
      })),
    ];
  }
  const top = o.style === 'raised'
    ? (x: number, y: number) => T + (threadAt(x, y) + 1) * STEP // BLANK is -1, so it stays flat
    : () => T;
  return [{ name: 'Canvas', hex: BASE_HEX, mesh: plate(grid, 0, top) }];
}

export function toStl({ positions, indices }: Mesh): Uint8Array<ArrayBuffer> {
  const count = indices.length / 3;
  const buffer = new ArrayBuffer(84 + count * 50);
  const view = new DataView(buffer);
  view.setUint32(80, count, true);
  let at = 84;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => {
      const v = indices[i + k] * 3;
      return [positions[v], positions[v + 1], positions[v + 2]];
    });
    const u = b.map((n, k) => n - a[k]), w = c.map((n, k) => n - a[k]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const len = Math.hypot(...n) || 1;
    for (const value of [...n.map((v) => v / len), ...a, ...b, ...c]) {
      view.setFloat32(at, value, true);
      at += 4;
    }
    at += 2;
  }
  return new Uint8Array(buffer);
}

const xml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** One object made of named, colored parts. */
export function to3mf(parts: Part[]): Uint8Array<ArrayBuffer> {
  const num = (n: number) => String(+n.toFixed(4));
  const out: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>\n',
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n',
    '<metadata name="Application">Cross Stitch Maker</metadata>\n<resources>\n<basematerials id="1">\n',
    ...parts.map((p) => `<base name="${xml(p.name)}" displaycolor="${p.hex}"/>\n`),
    '</basematerials>\n',
  ];
  parts.forEach((part, i) => {
    out.push(`<object id="${i + 2}" type="model" name="${xml(part.name)}" pid="1" pindex="${i}"><mesh><vertices>\n`);
    const { positions: v, indices: t } = part.mesh;
    for (let k = 0; k < v.length; k += 3) {
      out.push(`<vertex x="${num(v[k])}" y="${num(v[k + 1])}" z="${num(v[k + 2])}"/>\n`);
    }
    out.push('</vertices><triangles>\n');
    for (let k = 0; k < t.length; k += 3) {
      out.push(`<triangle v1="${t[k]}" v2="${t[k + 1]}" v3="${t[k + 2]}"/>\n`);
    }
    out.push('</triangles></mesh></object>\n');
  });
  const whole = parts.length + 2;
  out.push(
    `<object id="${whole}" type="model" name="Cross stitch canvas"><components>\n`,
    ...parts.map((_, i) => `<component objectid="${i + 2}"/>\n`),
    `</components></object>\n</resources>\n<build><item objectid="${whole}"/></build>\n</model>\n`,
  );
  return zipSync({
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8(
      '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(out.join('')),
  });
}
