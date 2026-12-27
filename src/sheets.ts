import { BORDER, pitchOf } from './export3d';
import { BLANK, type Pattern } from './pattern';

export type Paper = 'letter' | 'a4';
export const PAPER_MM: Record<Paper, [number, number]> = { letter: [215.9, 279.4], a4: [210, 297] };

export const SHEET_MARGIN = 10;
/** Room above the overlay for its label and scale check. */
export const SHEET_HEADER = 14;

/** Part of the canvas on one sheet, in canvas cells including the unstitched border. */
export interface Sheet {
  x0: number;
  y0: number;
  nx: number;
  ny: number;
}

export interface OverlayLayout {
  landscape: boolean;
  /** Size of one cell in mm, the same as on the 3D canvas. */
  cell: number;
  sheets: Sheet[];
}

/** The thread at a canvas cell. Row 0 is the top. */
export function threadOnCanvas(p: Pattern, x: number, y: number): number {
  const c = x - BORDER, r = y - BORDER;
  return c < 0 || r < 0 || c >= p.cols || r >= p.rows ? BLANK : p.cells[r * p.cols + c];
}

/** Each sheet repeats the last cell of the one before, leaving a strip to cut along. */
function split(cells: number, perSheet: number): [number, number][] {
  const spans: [number, number][] = [];
  for (let at = 0; ; at += perSheet - 1) {
    spans.push([at, Math.min(perSheet, cells - at)]);
    if (at + perSheet >= cells) return spans;
  }
}

/** Fit the overlay on as few sheets as possible, leaving out sheets with no stitches. */
export function layoutOverlay(p: Pattern, mesh: number, paper: Paper): OverlayLayout {
  const cell = pitchOf(mesh);
  const [short, long] = PAPER_MM[paper];
  const options = [false, true].map((landscape) => {
    const [w, h] = landscape ? [long, short] : [short, long];
    const across = split(p.cols + 2 * BORDER, Math.floor((w - 2 * SHEET_MARGIN) / cell));
    const down = split(p.rows + 2 * BORDER, Math.floor((h - 2 * SHEET_MARGIN - SHEET_HEADER) / cell));
    const sheets = down.flatMap(([y0, ny]) => across.map(([x0, nx]) => ({ x0, y0, nx, ny })))
      .filter((s) => {
        for (let y = s.y0; y < s.y0 + s.ny; y++) {
          for (let x = s.x0; x < s.x0 + s.nx; x++) if (threadOnCanvas(p, x, y) !== BLANK) return true;
        }
        return false;
      });
    return { landscape, cell, sheets };
  });
  return options[1].sheets.length < options[0].sheets.length ? options[1] : options[0];
}
