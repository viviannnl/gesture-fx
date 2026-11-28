// Soap-bubble hearts for the speech focus: a clear heart with an iridescent rim, a bright edge,
// specular highlights and twinkling gold glitter, plus small bubble hearts and sparks thrown out.
// The bubble look is painted once into an offscreen sprite; only motion and glitter are live.

import { CONFIG } from '../config';
import type { Point } from '../tracking/gestures';
import { viewport } from './viewport';

/** A heart centred on the origin, about 1 unit across, point down (y down). */
export function heartPath(ctx: CanvasRenderingContext2D, s: number): void {
  // Plump, round lobes like a blown bubble.
  ctx.beginPath();
  ctx.moveTo(0, -0.27 * s);
  ctx.bezierCurveTo(-0.1 * s, -0.53 * s, -0.6 * s, -0.52 * s, -0.6 * s, -0.13 * s);
  ctx.bezierCurveTo(-0.6 * s, 0.15 * s, -0.28 * s, 0.32 * s, 0, 0.52 * s);
  ctx.bezierCurveTo(0.28 * s, 0.32 * s, 0.6 * s, 0.15 * s, 0.6 * s, -0.13 * s);
  ctx.bezierCurveTo(0.6 * s, -0.52 * s, 0.1 * s, -0.53 * s, 0, -0.27 * s);
  ctx.closePath();
}

/** Inside the heart drawn by heartPath(ctx, 1)? (Classic implicit heart, fitted to that path.) */
function insideHeart(x: number, y: number): boolean {
  const u = x / 0.6;
  const v = -(y - 0.02) / 0.5;
  const a = u * u + v * v - 1;
  return a * a * a - u * u * v * v * v <= 0;
}

/** Overshoots a little, then settles at 1. */
function easeOutBack(t: number): number {
  const c = 2.2;
  const u = t - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
}

const SPRITE = 512;
/** Heart size inside the sprite; the rest is room for the soft rim. */
const SPRITE_HEART = SPRITE * 0.82;

/** Pastel thin-film colours: pink, lilac, sky, mint, pale gold. */
const FILM = ['255, 182, 222', '206, 186, 255', '160, 214, 255', '170, 240, 220', '255, 226, 170'];

function makeBubbleSprite(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = SPRITE;
  const g = c.getContext('2d')!;
  const s = SPRITE_HEART;
  g.translate(SPRITE / 2, SPRITE / 2);

  // Inside: nearly clear, with faint swirls of film colour.
  g.save();
  heartPath(g, s);
  g.clip();
  g.fillStyle = 'rgba(255, 246, 238, 0.06)';
  g.fillRect(-SPRITE / 2, -SPRITE / 2, SPRITE, SPRITE);
  const blobs: [number, number, number, string][] = [
    [-0.28, -0.08, 0.26, FILM[0]],
    [0.24, -0.02, 0.24, FILM[2]],
    [-0.06, 0.24, 0.22, FILM[4]],
    [0.3, -0.26, 0.16, FILM[1]],
    [-0.36, -0.26, 0.14, FILM[3]],
  ];
  for (const [x, y, r, rgb] of blobs) {
    const gr = g.createRadialGradient(x * s, y * s, 0, x * s, y * s, r * s);
    gr.addColorStop(0, `rgba(${rgb}, 0.3)`);
    gr.addColorStop(1, `rgba(${rgb}, 0)`);
    g.fillStyle = gr;
    g.fillRect(-SPRITE / 2, -SPRITE / 2, SPRITE, SPRITE);
  }

  // Iridescent band just inside the edge (a stroke clipped to the inside shows only its inner half).
  let film: CanvasGradient;
  if (typeof g.createConicGradient === 'function') {
    film = g.createConicGradient(-0.8, 0, -0.05 * s);
    const ring = [...FILM, FILM[0]];
    ring.forEach((rgb, i) => film.addColorStop(i / (ring.length - 1), `rgba(${rgb}, 1)`));
  } else {
    film = g.createLinearGradient(-0.5 * s, -0.5 * s, 0.5 * s, 0.5 * s);
    FILM.forEach((rgb, i) => film.addColorStop(i / (FILM.length - 1), `rgba(${rgb}, 1)`));
  }
  g.strokeStyle = film;
  heartPath(g, s);
  g.filter = 'blur(10px)';
  g.globalAlpha = 0.68;
  g.lineWidth = s * 0.17;
  g.stroke();
  g.filter = 'blur(2px)';
  g.globalAlpha = 0.7;
  g.lineWidth = s * 0.045;
  g.stroke();
  g.filter = 'none';
  g.globalAlpha = 1;

  // The soft crease down the middle where the two lobes meet.
  g.strokeStyle = 'rgba(255, 250, 240, 0.22)';
  g.lineWidth = s * 0.008;
  g.beginPath();
  g.moveTo(0, -0.22 * s);
  g.bezierCurveTo(-0.05 * s, 0.02 * s, 0.05 * s, 0.28 * s, 0, 0.5 * s);
  g.stroke();

  // Specular highlights: a crescent on each lobe.
  g.lineCap = 'round';
  g.filter = 'blur(1.5px)';
  g.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  g.lineWidth = s * 0.022;
  g.beginPath();
  g.ellipse(-0.3 * s, -0.16 * s, 0.22 * s, 0.2 * s, 0, Math.PI * 1.08, Math.PI * 1.52);
  g.stroke();
  g.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  g.lineWidth = s * 0.014;
  g.beginPath();
  g.ellipse(0.3 * s, -0.16 * s, 0.22 * s, 0.2 * s, 0, Math.PI * 1.55, Math.PI * 1.8);
  g.stroke();
  g.filter = 'none';
  g.restore();

  // A thin bright edge, plus a soft warm glow just outside it.
  heartPath(g, s);
  g.filter = 'blur(6px)';
  g.strokeStyle = 'rgba(255, 228, 190, 0.35)';
  g.lineWidth = s * 0.03;
  g.stroke();
  g.filter = 'none';
  g.strokeStyle = 'rgba(255, 250, 242, 0.8)';
  g.lineWidth = Math.max(1.5, s * 0.004);
  g.stroke();
  return c;
}

/** A four-pointed glint with a warm core, drawn additively. */
function makeStarSprite(): HTMLCanvasElement {
  const n = 64;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const m = n / 2;
  const core = g.createRadialGradient(m, m, 0, m, m, m * 0.45);
  core.addColorStop(0, 'rgba(255, 252, 240, 1)');
  core.addColorStop(0.25, 'rgba(255, 225, 160, 0.7)');
  core.addColorStop(1, 'rgba(255, 200, 130, 0)');
  g.fillStyle = core;
  g.fillRect(0, 0, n, n);
  for (const vertical of [false, true]) {
    const ray = vertical ? g.createLinearGradient(m, 0, m, n) : g.createLinearGradient(0, m, n, m);
    ray.addColorStop(0, 'rgba(255, 230, 180, 0)');
    ray.addColorStop(0.5, 'rgba(255, 250, 235, 0.95)');
    ray.addColorStop(1, 'rgba(255, 230, 180, 0)');
    g.fillStyle = ray;
    g.beginPath();
    if (vertical) g.ellipse(m, m, n * 0.03, m, 0, 0, Math.PI * 2);
    else g.ellipse(m, m, m, n * 0.03, 0, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

/** An out-of-focus light: a soft disc with a slightly brighter rim. */
function makeBokehSprite(): HTMLCanvasElement {
  const n = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const g = c.getContext('2d')!;
  const m = n / 2;
  const disc = g.createRadialGradient(m, m, 0, m, m, m);
  disc.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
  disc.addColorStop(0.72, 'rgba(255, 255, 255, 0.62)');
  disc.addColorStop(0.86, 'rgba(255, 255, 255, 0.8)');
  disc.addColorStop(1, 'rgba(255, 255, 255, 0)');
  g.fillStyle = disc;
  g.fillRect(0, 0, n, n);
  return c;
}

/** Warm bokeh tints: gold, peach, apricot, blush, cream. */
const BOKEH = ['255, 214, 150', '255, 196, 160', '255, 182, 120', '255, 190, 196', '255, 236, 200'];

type Kind = 'big' | 'bubble' | 'spark' | 'bokeh' | 'wash';
/** Drawn first, behind the hearts. */
const BACK: Kind[] = ['wash', 'bokeh'];

interface Particle {
  kind: Kind;
  /** Start point (screen fraction), initial velocity (screen heights / s). */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Size in px, life and birth in ms, phase for wobble and twinkle. */
  size: number;
  life: number;
  born: number;
  phase: number;
  /** Bokeh only: tint. */
  rgb?: string;
  /** Big heart only: glitter inside it, in heart units, each with its own twinkle rate. */
  glitter?: { x: number; y: number; r: number; rate: number; phase: number }[];
}

export class BubbleHearts {
  private particles: Particle[] = [];
  private bubble: HTMLCanvasElement | null = null;
  private star: HTMLCanvasElement | null = null;
  private bokeh: HTMLCanvasElement | null = null;
  private tinted = new Map<string, HTMLCanvasElement>();

  /** One big bubble heart pops at `pos`; small bubbles and gold sparks fly out and drift up. */
  burst(pos: Point, nowMs: number): void {
    const unit = Math.min(viewport.width, viewport.height);
    const glitter = [];
    while (glitter.length < 42) {
      const x = (Math.random() - 0.5) * 1.1;
      const y = (Math.random() - 0.5) * 1.05;
      if (insideHeart(x / 0.92, y / 0.92)) {
        glitter.push({ x, y, r: 0.5 + Math.random(), rate: 3 + Math.random() * 6, phase: Math.random() * 6.28 });
      }
    }
    this.particles.push({ kind: 'big', x: pos.x, y: pos.y, vx: 0, vy: -0.045, size: unit * 0.28, life: 2600, born: nowMs, phase: Math.random() * 6.28, glitter });

    const { bubbles, sparks } = CONFIG.speech.hearts;
    for (let i = 0; i < bubbles + sparks; i++) {
      const spark = i >= bubbles;
      // Mostly upwards, fanned out to the sides.
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * (spark ? 1.8 : 1.3);
      const speed = (spark ? 0.25 : 0.3) + Math.random() * 0.55;
      this.particles.push({
        kind: spark ? 'spark' : 'bubble',
        x: pos.x,
        y: pos.y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: spark ? 8 + Math.random() * 16 : unit * (0.035 + Math.random() * 0.04),
        life: spark ? 900 + Math.random() * 1100 : 1500 + Math.random() * 900,
        born: nowMs + Math.random() * 80,
        phase: Math.random() * 6.28,
      });
    }
    // Warm light: a golden wash around the heart and out-of-focus discs across the screen.
    this.particles.push({ kind: 'wash', x: pos.x, y: pos.y, vx: 0, vy: 0, size: Math.max(viewport.width, viewport.height), life: 3400, born: nowMs, phase: 0 });
    for (let i = 0; i < CONFIG.speech.bokeh; i++) {
      // Half cluster around the heart, half anywhere.
      const near = i % 2 === 0;
      const x = near ? pos.x + (Math.random() - 0.5) * 0.6 : Math.random();
      const y = near ? pos.y - 0.1 + (Math.random() - 0.5) * 0.6 : Math.random();
      this.particles.push({
        kind: 'bokeh',
        x,
        y,
        vx: (Math.random() - 0.5) * 0.02,
        vy: -0.01 - Math.random() * 0.025,
        size: unit * (0.02 + Math.random() ** 2 * 0.09),
        life: 2400 + Math.random() * 1600,
        born: nowMs + Math.random() * 500,
        phase: Math.random() * 6.28,
        rgb: BOKEH[i % BOKEH.length],
      });
    }
    if (this.particles.length > 400) this.particles.splice(0, this.particles.length - 400);
  }

  draw(ctx: CanvasRenderingContext2D, nowMs: number, w: number, h: number): void {
    this.particles = this.particles.filter((p) => nowMs - p.born < p.life);
    if (!this.particles.length) return;
    this.bubble ??= makeBubbleSprite();
    this.star ??= makeStarSprite();
    this.bokeh ??= makeBokehSprite();

    const back = this.particles.filter((p) => BACK.includes(p.kind));
    const front = this.particles.filter((p) => !BACK.includes(p.kind));
    for (const p of [...back, ...front]) {
      const ms = nowMs - p.born;
      if (ms < 0) continue;
      const t = ms / 1000;
      const k = ms / p.life;
      ctx.save();
      if (p.kind === 'wash') this.drawWash(ctx, p, ms, k, w, h);
      else if (p.kind === 'bokeh') this.drawBokeh(ctx, p, ms, t, k, w, h);
      else if (p.kind === 'big') this.drawBig(ctx, p, ms, t, k, w, h);
      else this.drawSmall(ctx, p, ms, t, k, w, h);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** A tinted copy of the bokeh disc, made once per colour. */
  private bokehIn(rgb: string): HTMLCanvasElement {
    let c = this.tinted.get(rgb);
    if (!c) {
      c = document.createElement('canvas');
      c.width = c.height = this.bokeh!.width;
      const g = c.getContext('2d')!;
      g.drawImage(this.bokeh!, 0, 0);
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = `rgb(${rgb})`;
      g.fillRect(0, 0, c.width, c.height);
      this.tinted.set(rgb, c);
    }
    return c;
  }

  private drawWash(ctx: CanvasRenderingContext2D, p: Particle, ms: number, k: number, w: number, h: number): void {
    const alpha = Math.min(1, ms / 350) * (k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45);
    const cx = p.x * w;
    const cy = p.y * h - h * 0.12;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, p.size * 0.75);
    g.addColorStop(0, 'rgba(255, 214, 160, 0.26)');
    g.addColorStop(0.45, 'rgba(255, 196, 150, 0.1)');
    g.addColorStop(1, 'rgba(255, 190, 150, 0)');
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = alpha;
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  private drawBokeh(ctx: CanvasRenderingContext2D, p: Particle, ms: number, t: number, k: number, w: number, h: number): void {
    const fadeIn = Math.min(1, ms / 600);
    const fadeOut = k < 0.55 ? 1 : 1 - (k - 0.55) / 0.45;
    // Bigger discs are fainter, like real out-of-focus lights.
    const unit = Math.min(w, h);
    const base = 0.55 - (p.size / unit) * 2.6;
    const breathe = 0.85 + 0.15 * Math.sin(t * 2 + p.phase);
    const x = p.x * w + p.vx * t * h;
    const y = p.y * h + p.vy * t * h;
    const r = p.size * (0.9 + 0.1 * fadeIn);
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = Math.max(0, base * fadeIn * fadeOut * breathe);
    ctx.drawImage(this.bokehIn(p.rgb!), x - r, y - r, r * 2, r * 2);
  }

  private drawBig(ctx: CanvasRenderingContext2D, p: Particle, ms: number, t: number, k: number, w: number, h: number): void {
    // Pops in with an overshoot, floats up wobbling like a bubble, and pops (swells, vanishes) at the end.
    const popIn = ms < 320 ? easeOutBack(ms / 320) : 1;
    const popOut = k > 0.9 ? 1 + (k - 0.9) * 2.5 : 1;
    const alpha = k > 0.9 ? 1 - (k - 0.9) / 0.1 : Math.min(1, ms / 120);
    const wob = Math.sin(t * 5.5 + p.phase) * 0.03;
    const x = p.x * w + Math.sin(t * 1.7 + p.phase) * p.size * 0.04;
    const y = p.y * h - h * 0.08 + p.vy * t * h;
    const s = p.size * popIn * popOut;
    ctx.translate(x, y);
    ctx.rotate(Math.sin(t * 1.3 + p.phase) * 0.06);

    // Warm glow behind.
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.28 * alpha;
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, s * 0.85);
    glow.addColorStop(0, 'rgba(255, 214, 160, 0.6)');
    glow.addColorStop(1, 'rgba(255, 214, 160, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-s, -s, s * 2, s * 2);

    // The bubble.
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = alpha;
    const sw = (s / SPRITE_HEART) * SPRITE * (1 + wob);
    const sh = (s / SPRITE_HEART) * SPRITE * (1 - wob);
    ctx.drawImage(this.bubble!, -sw / 2, -sh / 2, sw, sh);

    // Glitter inside, and two big glints: the upper right lobe and the tip.
    ctx.globalCompositeOperation = 'lighter';
    for (const gl of p.glitter ?? []) {
      const tw = 0.5 + 0.5 * Math.sin(t * gl.rate + gl.phase);
      const r = (3 + gl.r * 5) * (0.4 + tw * 0.8) * (s / 300);
      ctx.globalAlpha = alpha * tw * 0.9;
      ctx.drawImage(this.star!, gl.x * s - r, gl.y * s - r - t * s * 0.02, r * 2, r * 2);
    }
    const glints: [number, number, number][] = [
      [0.36, -0.37, 0.2],
      [0, 0.5, 0.17],
    ];
    for (const [gx, gy, gs] of glints) {
      const pulse = 0.75 + 0.25 * Math.sin(t * 4 + gx * 9 + p.phase);
      const r = s * gs * pulse;
      ctx.globalAlpha = alpha * 0.9;
      ctx.drawImage(this.star!, gx * s - r, gy * s - r, r * 2, r * 2);
    }
  }

  private drawSmall(ctx: CanvasRenderingContext2D, p: Particle, ms: number, t: number, k: number, w: number, h: number): void {
    // Thrown out, slowed by drag, then floating up and swaying.
    const drag = 3;
    const travel = (1 - Math.exp(-drag * t)) / drag;
    const x = p.x * w + p.vx * travel * h + Math.sin(t * 4 + p.phase) * 6;
    const y = p.y * h + p.vy * travel * h - (p.kind === 'spark' ? 0.04 : 0.09) * t * h;
    const fade = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
    const grow = Math.min(1, ms / 140);
    ctx.translate(x, y);
    if (p.kind === 'spark') {
      ctx.globalCompositeOperation = 'lighter';
      const tw = 0.55 + 0.45 * Math.sin(t * 9 + p.phase);
      const r = p.size * grow * (0.6 + tw * 0.5);
      ctx.globalAlpha = Math.max(0, fade) * tw;
      ctx.drawImage(this.star!, -r, -r, r * 2, r * 2);
    } else {
      const wob = Math.sin(t * 6 + p.phase) * 0.04;
      const base = ((p.size * grow) / SPRITE_HEART) * SPRITE;
      ctx.rotate(Math.sin(t * 2 + p.phase) * 0.2);
      ctx.globalAlpha = Math.max(0, fade);
      ctx.drawImage(this.bubble!, (-base * (1 + wob)) / 2, (-base * (1 - wob)) / 2, base * (1 + wob), base * (1 - wob));
    }
  }
}
