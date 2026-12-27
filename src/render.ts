import { hexToRgb } from './palette';
import { BLANK, inkOn, type Pattern } from './pattern';

function shade(hex: string, by: number): string {
  return `rgb(${hexToRgb(hex).map((c) => Math.round(Math.min(255, c * by))).join(' ')})`;
}

export interface RenderOptions {
  cell: number;
  /** Fade every thread except this one. */
  highlight: string | null;
}

function prepare(canvas: HTMLCanvasElement, w: number, h: number) {
  // Stay within the canvas area phones allow.
  const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(16_000_000 / (w * h)));
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  return ctx;
}

export function drawStitched(canvas: HTMLCanvasElement, p: Pattern, o: RenderOptions) {
  const margin = 2; // cells of bare fabric around the design
  const s = o.cell;
  const w = (p.cols + margin * 2) * s, h = (p.rows + margin * 2) * s;
  const ctx = prepare(canvas, w, h);
  ctx.fillStyle = '#FAFBFB';
  ctx.fillRect(0, 0, w, h);
  if (s >= 5) {
    ctx.fillStyle = '#CDD6D5';
    const r = Math.max(0.6, s * 0.09);
    for (let y = 1; y < p.rows + margin * 2; y++) {
      for (let x = 1; x < p.cols + margin * 2; x++) ctx.fillRect(x * s - r, y * s - r, r * 2, r * 2);
    }
  }
  ctx.lineCap = 'round';
  ctx.lineWidth = s * 0.36;
  const inset = s * 0.17;
  // One path per thread and direction keeps large patterns fast.
  p.threads.forEach((t, i) => {
    ctx.globalAlpha = o.highlight && o.highlight !== t.code ? 0.12 : 1;
    const under = new Path2D(), over = new Path2D();
    p.cells.forEach((c, n) => {
      if (c !== i) return;
      const x = ((n % p.cols) + margin) * s, y = (Math.floor(n / p.cols) + margin) * s;
      under.moveTo(x + inset, y + inset);
      under.lineTo(x + s - inset, y + s - inset);
      over.moveTo(x + inset, y + s - inset);
      over.lineTo(x + s - inset, y + inset);
    });
    ctx.strokeStyle = shade(t.hex, 0.8);
    ctx.stroke(under);
    ctx.strokeStyle = t.hex;
    ctx.stroke(over);
  });
  ctx.globalAlpha = 1;
}

export function drawChart(canvas: HTMLCanvasElement, p: Pattern, o: RenderOptions) {
  const s = o.cell, gutter = 26;
  const w = p.cols * s + gutter + 8, h = p.rows * s + gutter + 8;
  const ctx = prepare(canvas, w, h);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  ctx.translate(gutter, gutter);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${s * 0.68}px "Familjen Grotesk Variable", sans-serif`;
  const inks = p.threads.map((t) => inkOn(t.hex));
  p.cells.forEach((c, n) => {
    if (c === BLANK) return;
    const t = p.threads[c];
    const x = (n % p.cols) * s, y = Math.floor(n / p.cols) * s;
    ctx.globalAlpha = o.highlight && o.highlight !== t.code ? 0.12 : 1;
    ctx.fillStyle = t.hex;
    ctx.fillRect(x, y, s, s);
    ctx.fillStyle = inks[c];
    ctx.fillText(t.symbol, x + s / 2, y + s / 2 + s * 0.04);
  });
  ctx.globalAlpha = 1;
  const lines = (major: boolean) => {
    ctx.beginPath();
    for (let x = 0; x <= p.cols; x++) {
      if ((x % 10 === 0 || x === p.cols) === major) { ctx.moveTo(x * s, 0); ctx.lineTo(x * s, p.rows * s); }
    }
    for (let y = 0; y <= p.rows; y++) {
      if ((y % 10 === 0 || y === p.rows) === major) { ctx.moveTo(0, y * s); ctx.lineTo(p.cols * s, y * s); }
    }
    ctx.lineWidth = major ? 1.5 : 0.5;
    ctx.strokeStyle = major ? '#17302D' : '#8FA3A0';
    ctx.stroke();
  };
  lines(false);
  lines(true);
  ctx.fillStyle = '#17302D';
  ctx.font = '500 11px "Familjen Grotesk Variable", sans-serif';
  for (let x = 10; x <= p.cols; x += 10) ctx.fillText(String(x), x * s, -10);
  ctx.textAlign = 'right';
  for (let y = 10; y <= p.rows; y += 10) ctx.fillText(String(y), -6, y * s);
}
