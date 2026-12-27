/** Toadstool shown before the user picks an image. Drawn in code so there is no file to load. */
export function sampleImage(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 480;
  const c = canvas.getContext('2d')!;
  const blob = (color: string, x: number, y: number, rx: number, ry: number, turn = 0) => {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, rx, ry, turn, 0, Math.PI * 2);
    c.fill();
  };
  const path = (color: string, d: string) => {
    c.fillStyle = color;
    c.fill(new Path2D(d));
  };
  blob('#3F7D3A', 240, 432, 205, 30);
  blob('#76A94C', 240, 424, 170, 18);
  path('#EADFC8', 'M196 240 C200 320 186 370 172 414 Q240 446 312 414 C294 370 282 320 286 240Z');
  path('#C9B592', 'M254 240 C256 320 268 380 270 428 Q296 424 312 414 C294 370 282 320 286 240Z');
  path('#FFFFFF', 'M178 268 Q240 316 304 268 L300 246 L182 246Z');
  path('#C4202F', 'M30 246 C40 110 130 40 240 40 C350 40 440 110 450 246 Q240 292 30 246Z');
  path('#8E1526', 'M30 246 Q240 292 450 246 C448 226 444 208 438 192 Q240 262 34 214Z');
  path('#E8505B', 'M88 150 C120 88 170 62 226 58 C170 84 130 120 108 168Z');
  for (const [x, y, rx, ry, t] of [
    [240, 100, 34, 25, 0], [142, 162, 30, 26, -0.4], [330, 142, 30, 25, 0.4],
    [240, 194, 32, 23, 0], [394, 208, 22, 22, 0.4], [78, 214, 17, 18, -0.3],
  ]) blob('#FFFFFF', x, y, rx, ry, t);
  path('#3F7D3A', 'M66 430 Q74 370 48 336 Q98 372 96 430Z M96 432 Q110 384 138 360 Q124 396 126 432Z');
  path('#3F7D3A', 'M352 432 Q358 378 338 350 Q382 382 382 432Z M380 432 Q396 366 430 338 Q408 386 414 430Z');
  return canvas;
}
