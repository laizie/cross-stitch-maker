import '@fontsource-variable/familjen-grotesk/wght.css';
import {
  BORDER, buildCanvas, canvasSize, pitchOf, STEP, to3mf, toStl, type CanvasOptions, type CanvasStyle,
} from './export3d';
import {
  convert, gridSize, inkOn, stitchTotal, withoutThreads, type Pattern, type Pixels,
} from './pattern';
import { drawChart, drawStitched } from './render';
import { sampleImage } from './sample';
import type { Viewer } from './viewer3d';
import { wordmark } from './wordmark';

type View = 'stitched' | 'chart' | 'canvas';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const cols = $<HTMLInputElement>('cols');
const colors = $<HTMLInputElement>('colors');
const smooth = $<HTMLInputElement>('smooth');
const stage = $('stage');
const paper = $<HTMLCanvasElement>('paper');
const viewerHost = $('viewer');
const selected = (id: string) => $<HTMLSelectElement>(id).value;

let source: Pixels;
let title = 'Toadstool';
let full: Pattern;      // every thread found in the image
let pattern: Pattern;   // without the threads the user skipped
let skipped = new Set<string>();
let highlight: string | null = null;
let view: View = 'stitched';
let viewer: Viewer | null = null;
let rebuild = 0;

const canvasOptions = (): CanvasOptions => ({
  mesh: Number(selected('mesh')),
  thickness: Number(selected('thickness')),
  style: selected('style') as CanvasStyle,
});

// ---- Loading images

function toPixels(image: CanvasImageSource, width: number, height: number): Pixels {
  // Patterns are at most 200 stitches on a side, so more detail than this is wasted.
  const scale = Math.min(1, 1600 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

async function load(file: File) {
  const problem = $('problem');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    // An SVG without a size reports 0.
    source = toPixels(image, image.naturalWidth || 800, image.naturalHeight || 800);
    title = file.name.replace(/\.[^.]+$/, '') || 'Pattern';
    skipped = new Set();
    problem.hidden = true;
    $('pick-label').textContent = 'Choose another image';
    $('file-hint').textContent = file.name;
    update();
  } catch {
    problem.textContent = `This browser can't open ${file.name}. Try a JPG or PNG.`;
    problem.hidden = false;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---- Drawing

function update() {
  full = convert(source, {
    cols: Number(cols.value), maxColors: Number(colors.value), smooth: smooth.checked,
  });
  refresh();
}

function refresh() {
  pattern = withoutThreads(full, skipped);
  if (highlight && !pattern.threads.some((t) => t.code === highlight)) highlight = null;
  $('cols-out').textContent = cols.value;
  $('colors-out').textContent = colors.value;
  drawThreads();
  drawFacts();
  void drawView();
}

function showCanvas() {
  const o = canvasOptions();
  viewer?.show(buildCanvas(pattern, o), canvasSize(pattern.cols, pattern.rows, o, pattern.threads.length));
}

async function drawView() {
  const is3d = view === 'canvas';
  paper.hidden = is3d;
  viewerHost.hidden = !is3d;
  if (is3d) {
    if (!viewer) {
      const { Viewer } = await import('./viewer3d');
      viewer ??= new Viewer(viewerHost);
    }
    // Large canvases take a moment to build, so wait for a slider to settle.
    clearTimeout(rebuild);
    rebuild = window.setTimeout(showCanvas, 120);
    return;
  }
  const pad = parseFloat(getComputedStyle(stage).paddingLeft) * 2;
  const w = stage.clientWidth - pad, h = stage.clientHeight - 24;
  if (view === 'stitched') {
    const cell = Math.max(2, Math.min(w / (pattern.cols + 4), h / (pattern.rows + 4), 24));
    drawStitched(paper, pattern, { cell, highlight });
  } else {
    // Symbols need room, so large charts scroll instead of shrinking.
    const cell = Math.max(13, Math.min((w - 34) / pattern.cols, (h - 34) / pattern.rows, 28));
    drawChart(paper, pattern, { cell, highlight });
  }
  paper.setAttribute('aria-label',
    `${title}, ${pattern.cols} by ${pattern.rows} stitches in ${pattern.threads.length} colors`);
}

function drawFacts() {
  const n = pattern.threads.length;
  $('facts').textContent =
    `${pattern.cols} × ${pattern.rows} stitches in ${n} ${n === 1 ? 'color' : 'colors'}, ${stitchTotal(pattern).toLocaleString()} to sew`;

  const inches = [pattern.cols, pattern.rows].map((c) => c / Number(selected('fabric')));
  $('paper-facts').textContent =
    `Finished size ${inches.map((i) => i.toFixed(1)).join(' × ')} in (${inches.map((i) => (i * 2.54).toFixed(1)).join(' × ')} cm)`;

  const o = canvasOptions();
  const size = canvasSize(pattern.cols, pattern.rows, o, n);
  const marking = {
    color: `Needs ${n + 1} filaments: one for the canvas and one per thread color.`,
    raised: `Each color sits one ${STEP} mm layer higher than the last, in thread list order.`,
    plain: 'Follow the paper chart while you stitch.',
  }[o.style];
  const tall = o.style === 'raised' && n > 8 ? ' With this many colors the steps get tall. Try 8 or fewer.' : '';
  $('canvas-facts').textContent =
    `${size.x.toFixed(0)} × ${size.y.toFixed(0)} × ${size.z.toFixed(1)} mm. ${marking}${tall}`;
  const bed = Number(selected('bed'));
  const over = Math.max(size.x, size.y) > bed;
  $('bed-problem').hidden = !over;
  $('bed-problem').firstElementChild!.textContent = `This is larger than a ${bed} mm bed.`;
  $('save-3d').textContent = o.style === 'color' ? 'Download 3MF' : 'Download STL';

  for (const id of ['save-pdf', 'save-3d']) $<HTMLButtonElement>(id).disabled = n === 0;
}

function drawThreads() {
  const list = $('threads');
  const focused = document.activeElement?.closest<HTMLElement>('#threads button')?.dataset;
  list.replaceChildren(...full.threads.map((t) => {
    const off = skipped.has(t.code);
    const row = document.createElement('li');
    row.classList.toggle('skipped', off);
    row.classList.toggle('found', highlight === t.code);

    const find = document.createElement('button');
    find.type = 'button';
    find.className = 'find';
    find.disabled = off;
    find.dataset.key = `find-${t.code}`;
    find.setAttribute('aria-pressed', String(highlight === t.code));
    const cell = (cls: string, text: string) => {
      const el = document.createElement('span');
      el.className = cls;
      el.textContent = text;
      return el;
    };
    const swatch = cell('swatch', t.symbol);
    swatch.style.background = t.hex;
    swatch.style.color = inkOn(t.hex);
    find.append(swatch, cell('code', t.code), cell('name', t.name), cell('count', t.count.toLocaleString()));
    find.onclick = () => { highlight = highlight === t.code ? null : t.code; refresh(); };

    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'link skip';
    skip.dataset.key = `skip-${t.code}`;
    skip.textContent = off ? 'Use' : 'Skip';
    skip.setAttribute('aria-label', `${off ? 'Use' : 'Skip'} ${t.code} ${t.name}`);
    skip.onclick = () => { if (!skipped.delete(t.code)) skipped.add(t.code); refresh(); };
    row.append(find, skip);
    return row;
  }));
  // The rows were rebuilt, so return keyboard focus to the same button.
  if (focused?.key) list.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused.key)}"]`)?.focus();
}

function setView(next: View) {
  view = next;
  document.querySelectorAll<HTMLElement>('[data-view]').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.view === next)));
  void drawView();
}

// ---- Saving

function save(blob: Blob, extension: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'pattern'}.${extension}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

async function busy(button: HTMLButtonElement, work: () => Promise<void> | void) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Preparing file…';
  await new Promise((r) => setTimeout(r, 30)); // let the label paint first
  try {
    await work();
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

$('save-pdf').onclick = (e) => busy(e.currentTarget as HTMLButtonElement, async () => {
  const { makePdf } = await import('./pdf');
  const doc = makePdf(pattern, {
    title,
    fabricCount: Number(selected('fabric')),
    paper: selected('paper-size') as 'letter' | 'a4',
    color: $<HTMLInputElement>('pdf-color').checked,
  });
  save(doc.output('blob'), 'pdf');
});

$('save-3d').onclick = (e) => busy(e.currentTarget as HTMLButtonElement, () => {
  const o = canvasOptions();
  const parts = buildCanvas(pattern, o);
  if (o.style === 'color') save(new Blob([to3mf(parts)], { type: 'model/3mf' }), '3mf');
  else save(new Blob([toStl(parts[0].mesh)], { type: 'model/stl' }), 'stl');
});

// ---- Controls

for (const input of [cols, colors, smooth]) input.oninput = update;
for (const id of ['fabric', 'bed']) $(id).onchange = drawFacts;
for (const id of ['mesh', 'thickness', 'style']) $(id).onchange = () => { drawFacts(); setView('canvas'); };
$('fit-bed').onclick = () => {
  const most = Math.floor(Number(selected('bed')) / pitchOf(canvasOptions().mesh)) - 2 * BORDER;
  let n = Math.min(most, Number(cols.max));
  while (n > Number(cols.min) && gridSize(source.width, source.height, n).rows > most) n--;
  cols.value = String(n);
  update();
};
document.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => {
  b.onclick = () => setView(b.dataset.view as View);
});

const picker = $<HTMLInputElement>('file');
picker.onchange = () => {
  if (picker.files?.[0]) void load(picker.files[0]);
  picker.value = ''; // so choosing the same file again still counts as a change
};
const mat = $('mat');
window.addEventListener('dragover', (e) => { e.preventDefault(); mat.classList.add('dropping'); });
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) mat.classList.remove('dropping'); });
window.addEventListener('drop', (e) => {
  e.preventDefault();
  mat.classList.remove('dropping');
  if (e.dataTransfer?.files[0]) void load(e.dataTransfer.files[0]);
});
window.addEventListener('paste', (e) => {
  const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
  if (file) void load(file);
});

$('brand').append(wordmark('Cross Stitch Maker'));
if (!/^en-(US|CA)$/.test(navigator.language)) $<HTMLSelectElement>('paper-size').value = 'a4';
const sample = sampleImage();
source = toPixels(sample, sample.width, sample.height);
update();
new ResizeObserver(() => { if (view !== 'canvas') void drawView(); }).observe(stage);
void document.fonts.load('600 12px "Familjen Grotesk Variable"').then(() => drawView());
