// Cloud hearts for the speech focus: a fluffy pastel heart built from many soft puffs, lit warm
// from above and lilac-pink underneath, in a faint pink-and-sky haze, with small cloud hearts
// drifting off. The clouds are painted once into offscreen sprites; only motion is live.

import { CONFIG } from '../config';
import type { Point } from '../tracking/gestures';
import { viewport } from './viewport';

/** Point on the classic parametric heart, scaled to about 1 unit across, y down. */
function heartPoint(t: number): [number, number] {
  const x = 16 * Math.sin(t) ** 3;
  const y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
  return [(x / 16) * 0.5, (-(y + 2.5) / 14.5) * 0.44];
}

/** Seeded random so every sprite of one variant looks the same. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SPRITE = 512;
/** Heart size inside the sprite; the rest is room for the puffs that spill over the edge. */
const SPRITE_HEART = SPRITE * 0.72;

/** One fluffy heart. `seed` gives a different arrangement of puffs. */
function makeCloudSprite(seed: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = SPRITE;
  const g = c.getContext('2d')!;
  const s = SPRITE_HEART;
  const rand = rng(seed);
  g.translate(SPRITE / 2, SPRITE / 2);

  // Billows around the edge give the scalloped outline; a few inside give volume.
  const puffs: { x: number; y: number; r: number }[] = [];
  for (let i = 0; i < 26; i++) {
    const t = (i / 26) * Math.PI * 2 + rand() * 0.1;
    const [x, y] = heartPoint(t);
    const k = 0.86 + rand() * 0.06;
    // Smaller billows toward the point so it stays a heart, not a blob.
    const tip = Math.min(1, Math.abs(t - Math.PI) / 0.9);
    puffs.push({ x: x * k, y: y * k, r: (0.085 + rand() * 0.05) * (0.45 + 0.55 * tip) });
  }
  const inner: { x: number; y: number; r: number }[] = [];
  for (let i = 0; i < 9; i++) {
    const [x, y] = heartPoint(rand() * Math.PI * 2);
    const k = 0.25 + rand() * 0.45;
    inner.push({ x: x * k, y: y * k, r: 0.12 + rand() * 0.08 });
  }

  // Body: one shape (heart plus billows), lit top to bottom: warm white, blush, dusky mauve.
  const body = g.createLinearGradient(0, -0.55 * s, 0, 0.55 * s);
  body.addColorStop(0, 'rgb(255, 244, 238)');
  body.addColorStop(0.45, 'rgb(250, 218, 222)');
  body.addColorStop(1, 'rgb(214, 172, 196)');
  g.fillStyle = body;
  g.filter = 'blur(2px)';
  g.beginPath();
  for (let i = 0; i <= 64; i++) {
    const [x, y] = heartPoint((i / 64) * Math.PI * 2);
    if (i === 0) g.moveTo(x * 0.88 * s, y * 0.88 * s);
    else g.lineTo(x * 0.88 * s, y * 0.88 * s);
  }
  g.fill();
  for (const p of puffs) {
    g.beginPath();
    g.arc(p.x * s, p.y * s, p.r * s, 0, Math.PI * 2);
    g.fill();
  }
  g.filter = 'none';

  // Shading, kept inside the body: each billow gets a lit top and a soft shadow under it.
  g.globalCompositeOperation = 'source-atop';
  for (const p of [...inner, ...puffs].sort((a, b) => b.y - a.y)) {
    const x = p.x * s;
    const y = p.y * s;
    const r = p.r * s;
    const shade = g.createRadialGradient(x - r * 0.1, y + r * 0.55, 0, x, y + r * 0.55, r * 0.9);
    shade.addColorStop(0, 'rgba(190, 150, 182, 0.3)');
    shade.addColorStop(1, 'rgba(190, 150, 182, 0)');
    g.fillStyle = shade;
    g.fillRect(x - r * 2, y - r * 2, r * 4, r * 4);
    const lit = g.createRadialGradient(x + r * 0.15, y - r * 0.35, 0, x, y - r * 0.2, r * 0.85);
    // Billows higher up the heart catch more light.
    const lift = Math.min(1, Math.max(0.25, 0.5 - p.y * 1.2));
    lit.addColorStop(0, `rgba(255, 251, 245, ${0.75 * lift})`);
    lit.addColorStop(1, 'rgba(255, 246, 240, 0)');
    g.fillStyle = lit;
    g.fillRect(x - r * 2, y - r * 2, r * 4, r * 4);
  }
  g.globalCompositeOperation = 'source-over';

  // Soften everything a touch: copy back through a blur.
  const soft = document.createElement('canvas');
  soft.width = soft.height = SPRITE;
  const sg = soft.getContext('2d')!;
  sg.filter = 'blur(2px)';
  sg.drawImage(c, 0, 0);
  return soft;
}

/** A faint pastel haze: blush, lilac and sky blobs. */
function makeHazeSprite(): HTMLCanvasElement {
  const n = 256;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const blobs: [number, number, number, string][] = [
    [0.4, 0.45, 0.5, '255, 196, 214'],
    [0.62, 0.38, 0.42, '214, 196, 255'],
    [0.55, 0.65, 0.4, '186, 222, 255'],
  ];
  for (const [x, y, r, rgb] of blobs) {
    const gr = g.createRadialGradient(x * n, y * n, 0, x * n, y * n, r * n);
    gr.addColorStop(0, `rgba(${rgb}, 0.55)`);
    gr.addColorStop(1, `rgba(${rgb}, 0)`);
    g.fillStyle = gr;
    g.fillRect(0, 0, n, n);
  }
  return c;
}

type Kind = 'big' | 'small' | 'haze';

interface Particle {
  kind: Kind;
  /** Start point (screen fraction), drift velocity (screen heights / s). */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Size in px, life and birth in ms, phase for the slow sway, which sprite. */
  size: number;
  life: number;
  born: number;
  phase: number;
  variant: number;
}

const VARIANTS = 4;

export class CloudHearts {
  private particles: Particle[] = [];
  private sprites: HTMLCanvasElement[] = [];
  private haze: HTMLCanvasElement | null = null;

  /** One big cloud heart billows up at `pos`; small cloud hearts drift away from it. */
  burst(pos: Point, nowMs: number): void {
    const unit = Math.min(viewport.width, viewport.height);
    const rand = () => Math.random();
    this.particles.push({ kind: 'haze', x: pos.x, y: pos.y - 0.1, vx: 0, vy: 0, size: unit * 1.1, life: 3800, born: nowMs, phase: 0, variant: 0 });
    this.particles.push({ kind: 'big', x: pos.x, y: pos.y - 0.1, vx: (rand() - 0.5) * 0.02, vy: -0.03, size: unit * 0.3, life: 3600, born: nowMs, phase: rand() * 6.28, variant: Math.floor(rand() * VARIANTS) });
    for (let i = 0; i < CONFIG.speech.clouds; i++) {
      const angle = -Math.PI / 2 + (rand() - 0.5) * Math.PI * 1.5;
      const speed = 0.06 + rand() * 0.08;
      const dist = 0.12 + rand() * 0.1;
      this.particles.push({
        kind: 'small',
        x: pos.x + Math.cos(angle) * dist,
        y: pos.y - 0.1 + Math.sin(angle) * dist,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.02,
        size: unit * (0.07 + rand() * 0.07),
        life: 2800 + rand() * 1200,
        born: nowMs + 120 + rand() * 500,
        phase: rand() * 6.28,
        variant: Math.floor(rand() * VARIANTS),
      });
    }
    if (this.particles.length > 120) this.particles.splice(0, this.particles.length - 120);
  }

  draw(ctx: CanvasRenderingContext2D, nowMs: number, w: number, h: number): void {
    this.particles = this.particles.filter((p) => nowMs - p.born < p.life);
    if (!this.particles.length) return;
    if (!this.sprites.length) for (let i = 0; i < VARIANTS; i++) this.sprites.push(makeCloudSprite(7 + i * 101));
    this.haze ??= makeHazeSprite();

    const order: Kind[] = ['haze', 'small', 'big'];
    for (const kind of order) {
      for (const p of this.particles) {
        if (p.kind !== kind) continue;
        const ms = nowMs - p.born;
        if (ms < 0) continue;
        const t = ms / 1000;
        const k = ms / p.life;
        ctx.save();
        if (kind === 'haze') this.drawHaze(ctx, p, ms, k, w, h);
        else this.drawCloud(ctx, p, ms, t, k, w, h);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawHaze(ctx: CanvasRenderingContext2D, p: Particle, ms: number, k: number, w: number, h: number): void {
    const alpha = Math.min(1, ms / 700) * (k < 0.5 ? 1 : 1 - (k - 0.5) / 0.5);
    const r = p.size * (1 + k * 0.15);
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = alpha * 0.4;
    ctx.drawImage(this.haze!, p.x * w - r, p.y * h - r, r * 2, r * 2);
  }

  private drawCloud(ctx: CanvasRenderingContext2D, p: Particle, ms: number, t: number, k: number, w: number, h: number): void {
    // Billows in (grows from 80 %), drifts and sways slowly, then thins out and spreads as it dissolves.
    const grow = 1 - Math.exp(-ms / 260);
    const fadeIn = Math.min(1, ms / 450);
    const fadeOut = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
    const spread = k < 0.6 ? 1 : 1 + (k - 0.6) * 0.3;
    const breathe = 1 + Math.sin(t * 1.6 + p.phase) * 0.015;
    const x = p.x * w + p.vx * t * h + Math.sin(t * 0.9 + p.phase) * p.size * 0.05;
    const y = p.y * h + p.vy * t * h;
    const scale = (0.8 + 0.2 * grow) * spread * breathe;
    const size = ((p.size * scale) / SPRITE_HEART) * SPRITE;
    ctx.translate(x, y);
    ctx.rotate(Math.sin(t * 0.7 + p.phase) * 0.05);
    ctx.globalAlpha = Math.max(0, fadeIn * fadeOut);
    ctx.drawImage(this.sprites[p.variant], -size / 2, -size / 2, size, size * (1 - 0.02 * Math.sin(t * 1.3)));
  }
}
