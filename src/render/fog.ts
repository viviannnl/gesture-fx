// The foggy mirror's fog: a low-resolution 2D mask whose alpha is the fog density (0 = clear
// glass, 1 = fully fogged). Breath adds fog in soft, uneven puffs; writing and wiping erase it.
// The shader (fxMirror in post.glsl) turns the mask into condensation over the camera image.
// Fog stays where it is until it is wiped: nothing evaporates.

import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Point } from '../tracking/gestures';

/** Uneven puff of fog: soft round falloff times blotchy noise, so breath never looks uniform. */
function makePuff(): HTMLCanvasElement {
  const n = 256;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  // Blotches: tiny random grids scaled up smoothly, two octaves.
  for (const [cells, alpha] of [
    [6, 0.65],
    [18, 0.35],
  ] as const) {
    const small = document.createElement('canvas');
    small.width = small.height = cells;
    const sg = small.getContext('2d')!;
    const img = sg.createImageData(cells, cells);
    for (let i = 0; i < cells * cells; i++) {
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255;
      img.data[i * 4 + 3] = 90 + Math.random() * 165;
    }
    sg.putImageData(img, 0, 0);
    g.globalAlpha = alpha;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(small, 0, 0, n, n);
  }
  g.globalAlpha = 1;
  // Round, soft-edged.
  g.globalCompositeOperation = 'destination-in';
  const r = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.55, 'rgba(255,255,255,0.75)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, n, n);
  return c;
}

/** A soft round eraser for wiping: clear in the middle, fading out at the edge. */
function makeWipeBrush(): HTMLCanvasElement {
  const n = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
  r.addColorStop(0, 'rgba(0,0,0,1)');
  r.addColorStop(0.55, 'rgba(0,0,0,0.9)');
  r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, n, n);
  return c;
}

export class FogField {
  readonly canvas = document.createElement('canvas');
  readonly texture: THREE.CanvasTexture;
  /** Roughly how much fog has ever been added (for onboarding hints). */
  totalAdded = 0;
  private ctx: CanvasRenderingContext2D;
  private puff = makePuff();
  private brush = makeWipeBrush();
  private dirty = true;

  constructor() {
    this.canvas.width = this.canvas.height = 2;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: false })!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
  }

  /** Match the screen's shape, keeping the fog that is already there. */
  resize(aspect: number): void {
    const long = CONFIG.mirror.maskSize;
    const w = Math.round(aspect >= 1 ? long : long * aspect);
    const h = Math.round(aspect >= 1 ? long / aspect : long);
    if (w === this.canvas.width && h === this.canvas.height) return;
    const old = document.createElement('canvas');
    old.width = this.canvas.width;
    old.height = this.canvas.height;
    old.getContext('2d')!.drawImage(this.canvas, 0, 0);
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx.drawImage(old, 0, 0, w, h);
    this.texture.dispose(); // the texture's size changed
    this.dirty = true;
  }

  /**
   * Breath for one frame: a few uneven puffs scattered over a patch around `centre`.
   * @param radius patch radius in screen heights · amount fog added at the middle (0..1)
   */
  breathe(centre: Point, radius: number, amount: number): void {
    if (amount <= 0) return;
    const { width: w, height: h } = this.canvas;
    const g = this.ctx;
    g.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 4; i++) {
      const a = Math.random() * Math.PI * 2;
      const dist = Math.sqrt(Math.random()) * radius * 0.65;
      const x = centre.x * w + Math.cos(a) * dist * h;
      const y = centre.y * h + Math.sin(a) * dist * h * 0.8;
      const size = radius * h * (1.1 + Math.random() * 0.9);
      g.globalAlpha = Math.min(1, amount * (0.6 + Math.random() * 0.6));
      g.save();
      g.translate(x, y);
      g.rotate(Math.random() * Math.PI * 2);
      // Slightly wider than tall, like breath on glass.
      g.drawImage(this.puff, -size * 0.6, -size * 0.5, size * 1.2, size);
      g.restore();
    }
    g.globalAlpha = 1;
    this.totalAdded += amount;
    this.dirty = true;
  }

  /** Fog the whole mirror at once (testing, and the F key held long enough). */
  fogAll(amount = 1): void {
    const g = this.ctx;
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = amount;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    g.globalAlpha = 1;
    this.totalAdded += amount * 4;
    this.dirty = true;
  }

  /** Clear glass everywhere. */
  clear(): void {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.dirty = true;
  }

  /** A fingertip line through the fog, from a to b (screen fractions). Width in screen heights. */
  write(a: Point, b: Point, width: number): void {
    const { width: w, height: h } = this.canvas;
    const g = this.ctx;
    g.globalCompositeOperation = 'destination-out';
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = '#000';
    // A faint wider pass thins the fog beside the line (the finger pushes water aside),
    // then the core clears it.
    for (const [scale, alpha] of [
      [1.9, 0.25],
      [1, 1],
    ] as const) {
      g.globalAlpha = alpha;
      g.lineWidth = Math.max(1.5, width * h * scale);
      g.beginPath();
      g.moveTo(a.x * w, a.y * h);
      g.lineTo(b.x * w, b.y * h);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    this.dirty = true;
  }

  /**
   * A hand wiping from a to b (screen fractions): soft, slightly irregular stamps along the
   * path. Each pass leaves a little residue, so a second pass makes it cleaner.
   */
  wipe(a: Point, b: Point, radius: number, strength: number): void {
    const { width: w, height: h } = this.canvas;
    const g = this.ctx;
    const r = radius * h;
    const dx = (b.x - a.x) * w;
    const dy = (b.y - a.y) * h;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (r * 0.3)));
    g.globalCompositeOperation = 'destination-out';
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = a.x * w + dx * t;
      const y = a.y * h + dy * t;
      // The palm, plus two smaller lobes: knuckles and the heel of the hand.
      for (let k = 0; k < 3; k++) {
        const ox = k === 0 ? 0 : (Math.random() - 0.5) * r * 0.7;
        const oy = k === 0 ? 0 : (Math.random() - 0.5) * r * 0.7;
        const rr = r * (k === 0 ? 1 : 0.65 + Math.random() * 0.2);
        g.globalAlpha = strength * (k === 0 ? 0.55 : 0.4);
        g.drawImage(this.brush, x + ox - rr, y + oy - rr, rr * 2, rr * 2);
      }
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    this.dirty = true;
  }

  /** Upload to the GPU if anything changed. Call once per frame before rendering. */
  sync(): void {
    if (!this.dirty) return;
    this.texture.needsUpdate = true;
    this.dirty = false;
  }
}
