import { moveCrop, resizeCrop, type Crop, type Handle } from './edit';
import type { Pixels } from './pattern';

const HANDLES: [string, Handle][] = [
  ['nw', { h: -1, v: -1 }], ['n', { h: 0, v: -1 }], ['ne', { h: 1, v: -1 }], ['e', { h: 1, v: 0 }],
  ['se', { h: 1, v: 1 }], ['s', { h: 0, v: 1 }], ['sw', { h: -1, v: 1 }], ['w', { h: -1, v: 0 }],
];

/** The picture with a crop box that can be dragged, resized, or moved with the arrow keys. */
export class Cropper {
  private canvas = document.createElement('canvas');
  private shade = document.createElement('div');
  private box = document.createElement('div');
  private crop: Crop = { x: 0, y: 0, w: 1, h: 1 };
  private ratio: number | null = null;

  constructor(private host: HTMLElement, private onChange: (crop: Crop) => void) {
    const clip = document.createElement('div');
    clip.className = 'crop-clip';
    this.shade.className = 'crop-shade';
    clip.append(this.canvas, this.shade);
    this.box.className = 'crop-box';
    this.box.tabIndex = 0;
    this.box.setAttribute('role', 'group');
    this.box.setAttribute('aria-label', 'Crop area. Arrow keys move it, Shift and arrow keys resize it.');
    this.track(this.box, null);
    for (const [name, handle] of HANDLES) {
      const el = document.createElement('div');
      el.className = `crop-handle ${name}`;
      this.track(el, handle);
      this.box.append(el);
    }
    this.box.addEventListener('keydown', (e) => this.key(e));
    host.append(clip, this.box);
  }

  /** `ratio` is the crop's width over height as fractions of the image, or null for any shape. */
  show(image: Pixels, crop: Crop, ratio: number | null, room: { w: number; h: number }) {
    if (this.canvas.width !== image.width) this.canvas.width = image.width;
    if (this.canvas.height !== image.height) this.canvas.height = image.height;
    const data = new ImageData(image.width, image.height);
    data.data.set(image.data);
    this.canvas.getContext('2d')!.putImageData(data, 0, 0);
    const scale = Math.min(room.w / image.width, room.h / image.height, 6);
    this.host.style.width = `${image.width * scale}px`;
    this.host.style.height = `${image.height * scale}px`;
    this.ratio = ratio;
    this.box.classList.toggle('locked', ratio !== null);
    this.place(crop);
  }

  private place(crop: Crop) {
    this.crop = crop;
    for (const el of [this.box, this.shade]) {
      el.style.left = `${crop.x * 100}%`;
      el.style.top = `${crop.y * 100}%`;
      el.style.width = `${crop.w * 100}%`;
      el.style.height = `${crop.h * 100}%`;
    }
  }

  private change(crop: Crop) {
    this.place(crop);
    this.onChange(crop);
  }

  private track(el: HTMLElement, handle: Handle | null) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const from = this.crop, { width, height } = this.host.getBoundingClientRect();
      const move = (m: PointerEvent) => {
        if (m.pointerId !== e.pointerId) return;
        const dx = (m.clientX - e.clientX) / width, dy = (m.clientY - e.clientY) / height;
        this.change(handle ? resizeCrop(from, handle, dx, dy, this.ratio) : moveCrop(from, dx, dy));
      };
      const stop = (m: PointerEvent) => {
        if (m.pointerId !== e.pointerId) return;
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', stop);
        el.removeEventListener('pointercancel', stop);
      };
      el.setPointerCapture(e.pointerId);
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', stop);
      el.addEventListener('pointercancel', stop);
    });
  }

  private key(e: KeyboardEvent) {
    const steps: Record<string, [number, number]> = {
      ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01],
    };
    const step = steps[e.key];
    if (!step) return;
    e.preventDefault();
    if (!e.shiftKey) return this.change(moveCrop(this.crop, ...step));
    // With a fixed shape, either direction has to resize both sides.
    const [dx, dy] = this.ratio === null ? step
      : step[0] ? [step[0], step[0] / this.ratio] : [step[1] * this.ratio, step[1]];
    this.change(resizeCrop(this.crop, { h: 1, v: 1 }, dx, dy, this.ratio));
  }
}
