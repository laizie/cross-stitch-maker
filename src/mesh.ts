/** Indexed triangle mesh in millimeters. */
export interface Mesh {
  positions: number[];
  indices: number[];
}

export interface GridSpec {
  cols: number;
  rows: number;
  /** Distance between hole centers. */
  pitch: number;
  /** Side of each square hole. */
  hole: number;
}

/**
 * Build a closed mesh for a plate made of square cells, with a square hole
 * centered on every interior grid point.
 *
 * `top(x, y)` gives a cell's top height, or null for no material. y = 0 is the
 * front edge. Every cell shares the same `bottom`.
 *
 * Neighboring cells use the same vertices, and walls are split where a lower
 * neighbor meets them, so the result is watertight.
 */
export function plate(
  grid: GridSpec, bottom: number, top: (x: number, y: number) => number | null,
): Mesh {
  const { cols, rows, pitch, hole } = grid;
  const half = hole / 2;
  const positions: number[] = [];
  const indices: number[] = [];
  const ids = new Map<string, number>();

  // Points sit on a lattice with 3 steps per cell: grid line, and half a hole either side.
  type P = [number, number];
  const coord = (n: number) => {
    const line = Math.round(n / 3);
    return line * pitch + (n - line * 3) * half;
  };
  const vertex = (p: P, z: number) => {
    const key = `${p[0]},${p[1]},${z.toFixed(4)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = positions.length / 3;
      positions.push(coord(p[0]), coord(p[1]), z);
      ids.set(key, id);
    }
    return id;
  };
  const height = (x: number, y: number) =>
    x < 0 || y < 0 || x >= cols || y >= rows ? null : top(x, y);

  /** Wall below edge a-b, seen from outside with a on the left. */
  const wall = (a: P, b: P, lo: number, hi: number, aMeets: number | null, bMeets: number | null) => {
    const chain = (p: P, meets: number | null) => {
      const zs = meets !== null && meets > lo + 1e-6 && meets < hi - 1e-6 ? [lo, meets, hi] : [lo, hi];
      return zs.map((z) => vertex(p, z));
    };
    const left = chain(a, aMeets), right = chain(b, bMeets);
    for (let j = 0; j + 1 < right.length; j++) indices.push(left[0], right[j], right[j + 1]);
    const last = right[right.length - 1];
    for (let i = 0; i + 1 < left.length; i++) indices.push(left[i], last, left[i + 1]);
  };

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const h = height(x, y);
      if (h === null) continue;
      const X = x * 3, Y = y * 3;
      const interior = (gx: number, gy: number) => gx > 0 && gy > 0 && gx < cols && gy < rows;

      // Corners counterclockwise from front left. `enter` and `exit` are where the
      // outline arrives at and leaves the corner; `core` is the point nearest the center.
      const corner = (cut: boolean, enter: P, core: P, exit: P, plain: P) =>
        cut ? { cut, enter, core, exit } : { cut, enter: plain, core: plain, exit: plain };
      const corners = [
        corner(interior(x, y), [X, Y + 1], [X + 1, Y + 1], [X + 1, Y], [X, Y]),
        corner(interior(x + 1, y), [X + 2, Y], [X + 2, Y + 1], [X + 3, Y + 1], [X + 3, Y]),
        corner(interior(x + 1, y + 1), [X + 3, Y + 2], [X + 2, Y + 2], [X + 2, Y + 3], [X + 3, Y + 3]),
        corner(interior(x, y + 1), [X + 1, Y + 3], [X + 1, Y + 2], [X, Y + 2], [X, Y + 3]),
      ];
      // Side i runs from corner i to corner i + 1.
      const beside = [height(x, y - 1), height(x + 1, y), height(x, y + 1), height(x - 1, y)];

      const face = (a: P, b: P, c: P) => {
        indices.push(vertex(a, h), vertex(b, h), vertex(c, h));
        indices.push(vertex(a, bottom), vertex(c, bottom), vertex(b, bottom));
      };
      face(corners[0].core, corners[1].core, corners[2].core);
      face(corners[0].core, corners[2].core, corners[3].core);

      for (let i = 0; i < 4; i++) {
        const from = corners[i], to = corners[(i + 1) % 4];
        if (to.cut) face(from.exit, to.enter, to.core);
        if (from.cut) face(from.exit, to.core, from.core);

        const prev = beside[(i + 3) % 4], next = beside[(i + 1) % 4];
        const across = beside[i];
        if (across === null) {
          wall(from.exit, to.enter, bottom, h, from.cut ? null : prev, to.cut ? null : next);
        } else if (across < h - 1e-6) {
          wall(from.exit, to.enter, across, h, null, null);
        }
        if (from.cut) {
          wall(from.enter, from.core, bottom, h, prev, null);
          wall(from.core, from.exit, bottom, h, null, across);
        }
      }
    }
  }
  return { positions, indices };
}
