import '@fontsource-variable/familjen-grotesk/wght.css';
import { Cropper } from './cropper';
import { applyEdits, shapeCrop, WHOLE, type Crop } from './edit';
import {
  BORDER, buildCanvas, canvasSize, pitchOf, planFilaments, STEP, to3mf, toStl, type CanvasOptions, type CanvasStyle, type Filament,
} from './export3d';
import {
  gridSize, inkOn, match, MAX_COLORS, prepare, searchThreads, stitchTotal, suggestThreads, threadByCode,
  withoutThreads, type DmcColor, type Pattern, type Pixels, type Prepared, type Thread,
} from './pattern';
import { drawChart, drawStitched } from './render';
import { layoutOverlay, type Paper } from './sheets';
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

let original: Pixels;   // the image as loaded
let source: Pixels;     // after cropping and brightening
let crop: Crop = WHOLE;
let recrop = 0;
let title = 'Toadstool';
let full: Pattern;      // every thread found in the image
let pattern: Pattern;   // without the threads the user skipped
let prepared: Prepared;
let skipped = new Set<string>();
let added: string[] = [];
let highlight: string | null = null;
let view: View = 'stitched';
let page: 'image' | 'pattern' = 'pattern';
let viewer: Viewer | null = null;
let rebuild = 0;

const canvasOptions = (): CanvasOptions => ({
  mesh: Number(selected('mesh')),
  thickness: Number(selected('thickness')),
  style: selected('style') as CanvasStyle,
  filaments: Number(selected('filaments')),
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
    original = toPixels(image, image.naturalWidth || 800, image.naturalHeight || 800);
    title = file.name.replace(/\.[^.]+$/, '') || 'Pattern';
    skipped = new Set();
    added = [];
    resetEdits();
    problem.hidden = true;
    $('file-name').textContent = file.name;
    edit();
    location.hash = 'image'; // offer cropping before anything else
  } catch {
    problem.textContent = `This browser can't open ${file.name}. Try a JPG or PNG.`;
    problem.hidden = false;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---- Drawing

const tone = () => ({
  brightness: Number($<HTMLInputElement>('brightness').value),
  contrast: Number($<HTMLInputElement>('contrast').value),
});

/** Chosen shape as a ratio of image fractions, which is how crops are stored. */
function cropRatio(): number | null {
  const shape = Number(selected('shape'));
  return shape ? (shape * original.height) / original.width : null;
}

function resetEdits() {
  crop = WHOLE;
  for (const id of ['brightness', 'contrast']) $<HTMLInputElement>(id).value = '0';
  $<HTMLSelectElement>('shape').value = '';
}

/** Apply the crop and tone, then rebuild the pattern. */
function edit() {
  source = applyEdits(original, { crop, ...tone() });
  update();
}

function update() {
  prepared = prepare(source, { cols: Number(cols.value), smooth: smooth.checked });
  rematch();
}

/** Match colors again without going back to the image. */
function rematch() {
  full = match(prepared, { maxColors: Number(colors.value), smooth: smooth.checked, added });
  refresh();
}

function refresh() {
  pattern = withoutThreads(full, skipped);
  if (highlight && !pattern.threads.some((t) => t.code === highlight)) highlight = null;
  $('cols-out').textContent = cols.value;
  $('colors-out').textContent = colors.value;
  const { brightness, contrast } = tone();
  const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
  $('brightness-out').textContent = signed(brightness);
  $('contrast-out').textContent = signed(contrast);
  $<HTMLButtonElement>('reset-edits').disabled =
    !brightness && !contrast && !selected('shape') && crop.w === 1 && crop.h === 1;
  drawThreads();
  drawOffers();
  drawFacts();
  void drawView();
}

function showCanvas() {
  const o = canvasOptions();
  viewer?.show(buildCanvas(pattern, o), canvasSize(pattern.cols, pattern.rows, o, pattern.threads.length));
}

async function drawView() {
  const isImage = page === 'image';
  const is3d = !isImage && view === 'canvas';
  paper.hidden = is3d || isImage;
  $('cropper').hidden = !isImage;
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
  if (isImage) {
    cropper.show(applyEdits(original, { crop: WHOLE, ...tone() }), crop, cropRatio(), { w: w - 12, h: h - 16 }); // room for the handles
    const preview = $<HTMLCanvasElement>('preview');
    const width = preview.parentElement!.clientWidth;
    const cell = Math.min(width / (pattern.cols + 4), 220 / (pattern.rows + 4));
    drawStitched(preview, pattern, { cell, highlight: null });
    return;
  }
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
  const plan = o.style === 'color' ? planFilaments(pattern, o.filaments) : [];
  drawFilaments(plan);
  const shared = plan.some((f) => f.threads.length > (f.match ? 1 : 0));
  const marking = {
    color: `Uses ${plan.length} ${plan.length === 1 ? 'filament' : 'filaments'}.${shared ? ' Some threads look the same on the canvas, so keep the chart beside you.' : ''}`,
    raised: `Each color sits one ${STEP} mm layer higher than the last, in thread list order.`,
    plain: 'One filament in any color. Use the paper overlay below to see the pattern.',
  }[o.style];
  const tall = o.style === 'raised' && n > 8 ? ' With this many colors the steps get tall. Try 8 or fewer.' : '';
  $('canvas-facts').textContent =
    `${size.x.toFixed(0)} × ${size.y.toFixed(0)} × ${size.z.toFixed(1)} mm. ${marking}${tall}`;
  const bed = Number(selected('bed'));
  const over = Math.max(size.x, size.y) > bed;
  $('bed-problem').hidden = !over;
  $('bed-problem').firstElementChild!.textContent = `This is larger than a ${bed} mm bed.`;
  $('save-3d').textContent = o.style === 'color' ? 'Download 3MF' : 'Download STL';

  const { sheets } = layoutOverlay(pattern, o.mesh, selected('paper-size') as Paper);
  const paperName = selected('paper-size') === 'a4' ? 'A4' : 'Letter';
  $('overlay-facts').textContent =
    `${sheets.length} ${paperName} ${sheets.length === 1 ? 'sheet' : 'sheets to tape together'}, plus a thread key. Print at 100% scale.`;

  for (const id of ['save-pdf', 'save-3d', 'save-overlay']) $<HTMLButtonElement>(id).disabled = n === 0;
}

const listedCodes = () => [...new Set([...full.threads.map((t) => t.code), ...added])];

function offer(c: DmcColor) {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', `Add ${c.code} ${c.name}`);
  const swatch = document.createElement('span');
  swatch.className = 'swatch';
  swatch.style.background = c.hex;
  const text = document.createElement('span');
  text.textContent = `${c.code} ${c.name}`;
  button.append(swatch, text);
  button.onclick = () => {
    added.push(c.code);
    skipped.delete(c.code);
    $<HTMLInputElement>('search').value = '';
    rematch();
  };
  return button;
}

function drawResults() {
  const listed = listedCodes();
  const isFull = listed.length >= MAX_COLORS;
  const query = $<HTMLInputElement>('search').value;
  const found = isFull ? [] : searchThreads(query, 8);
  const fresh = found.filter((c) => !listed.includes(c.code));
  $('results').replaceChildren(...fresh.map(offer));
  if (query.trim() && !isFull && !fresh.length) {
    const none = document.createElement('p');
    none.className = 'hint';
    none.textContent = found.length ? 'Already in your thread list.' : 'No DMC thread matches. Try a number or a color word.';
    $('results').append(none);
  }
}

function drawOffers() {
  const listed = listedCodes();
  const isFull = listed.length >= MAX_COLORS;
  const suggestions = isFull ? [] : suggestThreads(prepared, listed, 6);
  $('suggested').hidden = suggestions.length === 0;
  $('suggestions').replaceChildren(...suggestions.map(offer));

  drawResults();

  const idle = added.filter((code) => !full.threads.some((t) => t.code === code));
  $('add-note').textContent = isFull
    ? `A pattern can have up to ${MAX_COLORS} colors. Remove one or lower the limit to add another.`
    : idle.length
      ? `No stitches for ${idle.join(', ')} yet. Every stitch is closer to another thread.`
      : 'Colors you add do not count toward the limit above.';
}

function drawFilaments(plan: Filament[]) {
  $('filaments-field').hidden = plan.length === 0;
  $('filament-list').replaceChildren(...plan.map((f) => {
    const row = document.createElement('li');
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.background = f.hex;
    const codes = f.threads.map((t) => t.code).join(', ');
    const text = document.createElement('span');
    text.textContent = f.match
      ? `${f.match.name}, for ${codes}`
      : `White canvas${codes ? `, also for ${codes}` : ''}`;
    row.append(swatch, text);
    return row;
  }));
}

function drawThreads() {
  const list = $('threads');
  const focused = document.activeElement?.closest<HTMLElement>('#threads button')?.dataset;
  // An added color may win no stitches, but still needs a row so it can be removed.
  const unused: Thread[] = added.filter((code) => !full.threads.some((t) => t.code === code))
    .map((code) => ({ ...threadByCode(code), symbol: '', count: 0 }));
  list.replaceChildren(...[...full.threads, ...unused].map((t) => {
    const mine = added.includes(t.code);
    const off = skipped.has(t.code);
    const row = document.createElement('li');
    row.classList.toggle('skipped', off);
    row.classList.toggle('found', highlight === t.code);

    const find = document.createElement('button');
    find.type = 'button';
    find.className = 'find';
    find.disabled = off || t.count === 0;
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
    skip.textContent = mine ? 'Remove' : off ? 'Use' : 'Skip';
    skip.setAttribute('aria-label', `${skip.textContent} ${t.code} ${t.name}`);
    skip.onclick = () => {
      if (mine) {
        added = added.filter((code) => code !== t.code);
        rematch();
      } else {
        if (!skipped.delete(t.code)) skipped.add(t.code);
        refresh();
      }
    };
    row.append(find, skip);
    return row;
  }));
  // The rows were rebuilt, so return keyboard focus to the same button.
  if (focused?.key) list.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused.key)}"]`)?.focus();
}

const cropper = new Cropper($('cropper'), (next) => {
  crop = next;
  // Rebuilding the pattern on every pointer move would make dragging stutter.
  clearTimeout(recrop);
  recrop = window.setTimeout(edit, 100);
});

function setView(next: View) {
  view = next;
  document.querySelectorAll<HTMLElement>('[data-view]').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.view === next)));
  void drawView();
}

/** The address decides the page, so Back and Forward work. */
function openPage(moveFocus: boolean) {
  page = location.hash === '#image' ? 'image' : 'pattern';
  $('image-page').hidden = page !== 'image';
  $('pattern-page').hidden = page !== 'pattern';
  $('views').hidden = page !== 'pattern';
  if (moveFocus) {
    window.scrollTo(0, 0);
    document.querySelector('.panel')!.scrollTop = 0;
    if (page === 'image') $('image-page').querySelector('h2')!.focus({ preventScroll: true });
  }
  void drawView();
}
window.addEventListener('hashchange', () => openPage(true));

// ---- Saving

function save(blob: Blob, extension: string, suffix = '') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'pattern'}${suffix}.${extension}`;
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
    paper: selected('paper-size') as Paper,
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

$('save-overlay').onclick = (e) => busy(e.currentTarget as HTMLButtonElement, async () => {
  const { makeOverlay } = await import('./overlay');
  const doc = makeOverlay(pattern, {
    title, mesh: canvasOptions().mesh, paper: selected('paper-size') as Paper,
  });
  save(doc.output('blob'), 'pdf', ' overlay');
});

// ---- Controls

for (const id of ['brightness', 'contrast']) $(id).oninput = edit;
$('shape').onchange = () => {
  const ratio = cropRatio();
  if (ratio) crop = shapeCrop(crop, ratio);
  edit();
};
$('reset-edits').onclick = () => { resetEdits(); edit(); };
for (const input of [cols, smooth]) input.oninput = update;
colors.oninput = rematch;
$('search').oninput = drawResults;
for (const id of ['fabric', 'bed', 'paper-size']) $(id).onchange = drawFacts;
for (const id of ['mesh', 'thickness', 'style', 'filaments']) $(id).onchange = () => { drawFacts(); setView('canvas'); };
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

document.querySelectorAll<HTMLInputElement>('.file').forEach((picker) => {
  picker.onchange = () => {
    if (picker.files?.[0]) void load(picker.files[0]);
    picker.value = ''; // so choosing the same file again still counts as a change
  };
});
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
original = toPixels(sample, sample.width, sample.height);
$('file-name').textContent = 'Sample picture';
edit();
openPage(false);
new ResizeObserver(() => { if (view !== 'canvas') void drawView(); }).observe(stage);
void document.fonts.load('600 12px "Familjen Grotesk Variable"').then(() => drawView());
