import { jsPDF } from 'jspdf';
import { BORDER } from './export3d';
import { hexToRgb } from './palette';
import { BLANK, inkOn, type Pattern } from './pattern';
import { pdfTitle } from './pdf';
import { layoutOverlay, SHEET_HEADER, SHEET_MARGIN, threadOnCanvas, type Paper } from './sheets';

export interface OverlayOptions {
  title: string;
  /** Holes per inch of the 3D canvas this will lie on. */
  mesh: number;
  paper: Paper;
}

/** The pattern at the size of the 3D canvas, to lay on top and stitch through. */
export function makeOverlay(p: Pattern, o: OverlayOptions): jsPDF {
  const { landscape, cell, sheets } = layoutOverlay(p, o.mesh, o.paper);
  const doc = new jsPDF({
    unit: 'mm', format: o.paper, orientation: landscape ? 'landscape' : 'portrait', compress: true,
  });
  // Asks PDF viewers not to shrink the page, which would throw off the holes.
  doc.viewerPreferences({ PrintScaling: 'None' });
  const title = pdfTitle(o.title);
  const cols = p.cols + 2 * BORDER, rows = p.rows + 2 * BORDER;
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const M = SHEET_MARGIN;

  sheets.forEach(({ x0, y0, nx, ny }, i) => {
    if (i > 0) doc.addPage();
    const X = (x: number) => M + (x - x0) * cell;
    const Y = (y: number) => M + SHEET_HEADER + (y - y0) * cell;
    const x1 = x0 + nx, y1 = y0 + ny;

    doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(0);
    doc.text(`${title.slice(0, 40)}: overlay ${i + 1} of ${sheets.length}`, M, M + 3);
    doc.setFont('helvetica', 'normal').setFontSize(8);
    doc.text(`For ${o.mesh} holes per inch. Print at 100% scale.`, M, M + 7);
    if (x0 > 0 || y0 > 0) {
      const neighbor = x0 > 0 && y0 > 0 ? 'sheets to the left and above' : x0 > 0 ? 'sheet to the left' : 'sheet above';
      doc.text(`Cut along the dashed line, then tape against the colored edge of the ${neighbor}.`, M, M + 11);
    }
    // Scale check: 50 mm with end ticks.
    const ruler = W - M - 50;
    doc.setDrawColor(0).setLineWidth(0.3);
    doc.line(ruler, M + 6, W - M, M + 6);
    doc.line(ruler, M + 4.5, ruler, M + 7.5);
    doc.line(W - M, M + 4.5, W - M, M + 7.5);
    doc.text('This line must measure 50 mm', W - M, M + 3, { align: 'right' });

    doc.setFont('helvetica', 'bold').setFontSize(cell * 1.75);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const c = threadOnCanvas(p, x, y);
        if (c === BLANK) continue;
        const t = p.threads[c];
        doc.setFillColor(...hexToRgb(t.hex)).setDrawColor(150).setLineWidth(0.1);
        doc.rect(X(x), Y(y), cell, cell, 'FD');
        doc.setTextColor(inkOn(t.hex));
        doc.text(t.symbol, X(x + 0.5), Y(y + 0.5) + cell * 0.22, { align: 'center' });
      }
    }

    // Needle holes at the corners of every stitch.
    doc.setFillColor(255, 255, 255).setDrawColor(0).setLineWidth(0.15);
    for (let y = Math.max(1, y0); y <= Math.min(rows - 1, y1); y++) {
      for (let x = Math.max(1, x0); x <= Math.min(cols - 1, x1); x++) {
        const used = [[0, 0], [1, 0], [0, 1], [1, 1]]
          .some(([dx, dy]) => threadOnCanvas(p, x - dx, y - dy) !== BLANK);
        if (used) doc.circle(X(x), Y(y), cell * 0.13, 'FD');
      }
    }

    // Solid lines follow the edge of the canvas. Dashed lines show where to cut off the
    // cells repeated from the sheet before, which leaves the two edges meeting exactly.
    doc.setDrawColor(0).setLineWidth(0.4);
    if (x0 === 0) doc.line(X(0), Y(y0), X(0), Y(y1));
    if (x1 === cols) doc.line(X(cols), Y(y0), X(cols), Y(y1));
    if (y0 === 0) doc.line(X(x0), Y(0), X(x1), Y(0));
    if (y1 === rows) doc.line(X(x0), Y(rows), X(x1), Y(rows));
    doc.setLineDashPattern([2, 1.5], 0).setLineWidth(0.3);
    if (x0 > 0) doc.line(X(x0 + 1), Y(y0), X(x0 + 1), Y(y1));
    if (y0 > 0) doc.line(X(x0), Y(y0 + 1), X(x1), Y(y0 + 1));
    doc.setLineDashPattern([], 0);
  });

  // Thread key on its own page, in columns.
  doc.addPage();
  doc.setFont('helvetica', 'bold').setFontSize(12).setTextColor(0);
  doc.text(`${title.slice(0, 40)}: threads`, M, M + 4);
  const perColumn = Math.floor((H - 2 * M - 10) / 6.2);
  p.threads.forEach((t, i) => {
    const x = M + Math.floor(i / perColumn) * 90, y = M + 10 + (i % perColumn) * 6.2;
    doc.setFillColor(...hexToRgb(t.hex)).setDrawColor(120).setLineWidth(0.15).rect(x, y, 6, 5, 'FD');
    doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(inkOn(t.hex));
    doc.text(t.symbol, x + 3, y + 3.6, { align: 'center' });
    doc.setFont('helvetica', 'normal').setTextColor(0);
    doc.text(`DMC ${t.code}  ${t.name}`, x + 9, y + 3.6);
  });
  return doc;
}
