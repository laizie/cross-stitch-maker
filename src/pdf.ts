import { jsPDF } from 'jspdf';
import { hexToRgb } from './palette';
import { BLANK, inkOn, skeins, stitchTotal, type Pattern } from './pattern';

/** The built-in PDF fonts only cover Latin-1. */
export const pdfTitle = (title: string) =>
  title.replace(/[^\x20-\x7e\xa0-\xff]/g, '').trim() || 'Cross stitch pattern';

export interface PdfOptions {
  title: string;
  fabricCount: number;
  paper: 'letter' | 'a4';
  color: boolean;
}

const CELL = 3.4; // mm, large enough to read a symbol
const MARGIN = 12;
const RULER = 6;

export function chartPages(cols: number, rows: number, paper: 'letter' | 'a4') {
  const [w, h] = paper === 'a4' ? [210, 297] : [215.9, 279.4];
  // Break on multiples of 10 so the bold grid lines carry across pages.
  const perX = Math.floor((w - 2 * MARGIN - RULER) / CELL / 10) * 10;
  const perY = Math.floor((h - 2 * MARGIN - RULER - 8) / CELL / 10) * 10;
  return { perX, perY, across: Math.ceil(cols / perX), down: Math.ceil(rows / perY) };
}

export function makePdf(p: Pattern, o: PdfOptions): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: o.paper, compress: true });
  const title = pdfTitle(o.title);
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const fill = (hex: string) => doc.setFillColor(...hexToRgb(hex));

  // First page: preview, facts and thread key.
  doc.setFont('helvetica', 'bold').setFontSize(18);
  doc.text(doc.splitTextToSize(title, W - 2 * MARGIN)[0], MARGIN, 20);
  const inches = [p.cols, p.rows].map((n) => n / o.fabricCount);
  doc.setFont('helvetica', 'normal').setFontSize(10);
  doc.text([
    `${p.cols} x ${p.rows} stitches, ${stitchTotal(p).toLocaleString('en-US')} in total`,
    `${inches.map((n) => n.toFixed(1)).join(' x ')} in (${inches.map((n) => (n * 2.54).toFixed(1)).join(' x ')} cm) on ${o.fabricCount} count fabric`,
    'Full crosses with 2 strands. Skein amounts are estimates.',
  ], MARGIN, 27);

  const s = Math.min((W - 2 * MARGIN) / p.cols, 95 / p.rows);
  const left = (W - s * p.cols) / 2, top = 42;
  for (let y = 0; y < p.rows; y++) {
    for (let x = 0; x < p.cols;) {
      const c = p.cells[y * p.cols + x];
      let end = x + 1;
      while (end < p.cols && p.cells[y * p.cols + end] === c) end++;
      if (c !== BLANK) {
        fill(p.threads[c].hex);
        // Slight overlap hides hairline gaps in PDF viewers.
        doc.rect(left + x * s, top + y * s, (end - x) * s + 0.05, s + 0.05, 'F');
      }
      x = end;
    }
  }

  let y = top + s * p.rows + 12;
  const heading = () => {
    doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(0);
    ([['Symbol', 0], ['DMC', 18], ['Color', 34], ['Stitches', 110], ['Skeins', 132]] as const)
      .forEach(([label, x]) => doc.text(label, MARGIN + x, y));
    y += 3;
  };
  heading();
  for (const t of p.threads) {
    if (y + 7 > H - MARGIN) { doc.addPage(); y = MARGIN + 6; heading(); }
    fill(t.hex);
    doc.setDrawColor(120).setLineWidth(0.15).rect(MARGIN, y, 6, 5, 'FD');
    doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(inkOn(t.hex));
    doc.text(t.symbol, MARGIN + 3, y + 3.6, { align: 'center' });
    doc.setFont('helvetica', 'normal').setTextColor(0);
    doc.text(t.code, MARGIN + 18, y + 3.6);
    doc.text(t.name, MARGIN + 34, y + 3.6);
    doc.text(t.count.toLocaleString('en-US'), MARGIN + 110, y + 3.6);
    doc.text(String(skeins(t.count, o.fabricCount)), MARGIN + 132, y + 3.6);
    y += 6.2;
  }

  // Chart pages, left to right then top to bottom.
  const { perX, perY, across, down } = chartPages(p.cols, p.rows, o.paper);
  const pages = Array.from({ length: across * down }, (_, i) => {
    const x0 = (i % across) * perX, y0 = Math.floor(i / across) * perY;
    return { x0, y0, nx: Math.min(perX, p.cols - x0), ny: Math.min(perY, p.rows - y0) };
  }).filter(({ x0, y0, nx, ny }) => // nothing to stitch, nothing to print
    p.cells.some((c, n) => {
      const x = n % p.cols - x0, y = Math.floor(n / p.cols) - y0;
      return c !== BLANK && x >= 0 && y >= 0 && x < nx && y < ny;
    }));
  pages.forEach(({ x0, y0, nx, ny }, i) => {
    doc.addPage();
    const ox = MARGIN + RULER, oy = MARGIN + 8 + RULER;
    doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(0);
    doc.text(`${title.slice(0, 50)}: chart ${i + 1} of ${pages.length}`, MARGIN, MARGIN + 3);
    doc.text(`Columns ${x0 + 1}-${x0 + nx}, rows ${y0 + 1}-${y0 + ny}`, W - MARGIN, MARGIN + 3, { align: 'right' });

    doc.setFont('helvetica', 'bold').setFontSize(7);
    for (let r = 0; r < ny; r++) {
      for (let c = 0; c < nx; c++) {
        const cell = p.cells[(y0 + r) * p.cols + x0 + c];
        if (cell === BLANK) continue;
        const t = p.threads[cell];
        if (o.color) {
          fill(t.hex);
          doc.rect(ox + c * CELL, oy + r * CELL, CELL, CELL, 'F');
        }
        doc.setTextColor(o.color ? inkOn(t.hex) : '#000000');
        doc.text(t.symbol, ox + (c + 0.5) * CELL, oy + (r + 0.5) * CELL + 0.88, { align: 'center' });
      }
    }
    doc.setFont('helvetica', 'normal').setFontSize(7).setTextColor(0);
    for (const major of [false, true]) {
      doc.setLineWidth(major ? 0.4 : 0.1).setDrawColor(major ? 0 : 130);
      for (let c = 0; c <= nx; c++) {
        const n = x0 + c, bold = n % 10 === 0 || n === p.cols;
        if (bold !== major) continue;
        doc.line(ox + c * CELL, oy, ox + c * CELL, oy + ny * CELL);
        if (n % 10 === 0) doc.text(String(n), ox + c * CELL, oy - 1.5, { align: 'center' });
      }
      for (let r = 0; r <= ny; r++) {
        const n = y0 + r, bold = n % 10 === 0 || n === p.rows;
        if (bold !== major) continue;
        doc.line(ox, oy + r * CELL, ox + nx * CELL, oy + r * CELL);
        if (n % 10 === 0) doc.text(String(n), ox - 1.2, oy + r * CELL + 0.9, { align: 'right' });
      }
    }
  });
  return doc;
}
