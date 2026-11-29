// 2D canvas drawn above the WebGL stage: hand skeletons, and in the speech focus the words
// rising from the fingertips, the caption they build at the bottom, and bursts of hearts.

import { CONFIG, FOCUS } from '../config';
import type { HandState } from '../tracking/gestures';
import type { Point } from '../tracking/gestures';
import type { Side } from '../tracking/hands';
import { viewport } from './viewport';
import { BubbleHearts } from './bubbles';
import { CloudHearts } from './clouds';

const BONES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];
const TIP = { index: 8, middle: 12, ring: 16, pinky: 20 } as const;
/** Soft, low-chroma hand tints (mist blue, dusty rose), matching --left / --right in style.css. */
const SIDE_COLOR: Record<Side, string> = { left: '178, 202, 226', right: '228, 186, 184' };
/** Champagne accent (--accent) and warm white text. */
const ACCENT = '232, 218, 192';
const TEXT = '#f5f0e8';
const SERIF = `ui-serif, 'New York', 'Iowan Old Style', Georgia, serif`;

interface FloatingText {
  text: string;
  pos: Point;
  born: number;
}

export class Overlay {
  showSkeleton = true;
  /** Mirror: whether a hand is writing (the controller's pen state). */
  isWriting: (side: Side) => boolean = () => false;
  private ctx: CanvasRenderingContext2D;
  private texts: (FloatingText & { side: Side })[] = [];
  private bubbles = new BubbleHearts();
  private clouds = new CloudHearts();
  /** The sentence so far, and when its last word came. */
  private caption: { text: string; born: number }[] = [];
  private dpr = 1;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
  }

  resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(viewport.width * this.dpr);
    this.canvas.height = Math.round(viewport.height * this.dpr);
  }

  /** Floating text, e.g. a chord name. */
  addText(text: string, pos: Point, nowMs: number): void {
    this.texts.push({ text, pos, born: nowMs, side: 'left' });
  }

  /** A spoken word: rises from the fingertip and joins the caption. */
  addWord(word: string, side: Side, pos: Point, nowMs: number): void {
    this.texts.push({ text: word, pos, born: nowMs, side });
    const last = this.caption[this.caption.length - 1];
    if (last && nowMs - last.born > CONFIG.speech.captionMs) this.caption = [];
    this.caption.push({ text: word, born: nowMs });
    if (this.caption.length > CONFIG.speech.captionMax) this.caption.shift();
  }

  /** A burst of hearts at `pos`: soap bubbles in warm bokeh, or pastel clouds. */
  addHearts(pos: Point, nowMs: number, style: 'bubble' | 'cloud' = 'bubble'): void {
    (style === 'cloud' ? this.clouds : this.bubbles).burst(pos, nowMs);
  }

  draw(hands: Record<Side, HandState>, nowMs: number): void {
    const ctx = this.ctx;
    const w = viewport.width;
    const h = viewport.height;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (this.showSkeleton) {
      for (const side of ['left', 'right'] as Side[]) {
        const hand = hands[side];
        if (!hand.present || hand.landmarks.length < 21) continue;
        const rgb = SIDE_COLOR[side];
        const lm = hand.landmarks;
        ctx.lineWidth = 1.25;
        ctx.lineCap = 'round';
        ctx.strokeStyle = `rgba(${rgb}, 0.55)`;
        ctx.beginPath();
        for (const [a, b] of BONES) {
          ctx.moveTo(lm[a].x * w, lm[a].y * h);
          ctx.lineTo(lm[b].x * w, lm[b].y * h);
        }
        ctx.stroke();
        ctx.fillStyle = `rgba(${rgb}, 0.85)`;
        for (const p of lm) {
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, 1.75, 0, Math.PI * 2);
          ctx.fill();
        }
        if (hand.pinch) {
          const tip = lm[TIP[hand.pinch]];
          ctx.strokeStyle = `rgba(${ACCENT}, 0.9)`;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(lm[4].x * w, lm[4].y * h);
          ctx.lineTo(tip.x * w, tip.y * h);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(hand.pinchPos.x * w, hand.pinchPos.y * h, 10, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    if (FOCUS === 'mirror') this.drawMirrorCursors(hands, w, h);

    this.clouds.draw(ctx, nowMs, w, h);
    this.bubbles.draw(ctx, nowMs, w, h);

    // Words rise and fade out.
    const life = 1800;
    this.texts = this.texts.filter((t) => nowMs - t.born < life);
    for (const t of this.texts) {
      const k = (nowMs - t.born) / life;
      const size = Math.max(28, Math.min(w, h) * 0.07) * (0.7 + 0.3 * Math.min(1, k * 8));
      ctx.font = `italic 400 ${size}px ${SERIF}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const x = Math.min(Math.max(t.pos.x * w, w * 0.15), w * 0.85);
      const y = t.pos.y * h - 50 - k * 110;
      ctx.globalAlpha = 1 - k * k;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 18;
      ctx.fillStyle = TEXT;
      ctx.fillText(t.text, x, y);
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
    }

    this.drawCaption(nowMs, w, h);
  }

  /** The sentence so far, centred near the bottom; the newest word fades in. */
  private drawCaption(nowMs: number, w: number, h: number): void {
    if (!this.caption.length) return;
    const idle = nowMs - this.caption[this.caption.length - 1].born;
    const fadeOut = 450;
    if (idle > CONFIG.speech.captionMs + fadeOut) {
      this.caption = [];
      return;
    }
    const ctx = this.ctx;
    const alpha = 1 - Math.max(0, idle - CONFIG.speech.captionMs) / fadeOut;
    const size = Math.max(24, Math.min(w, h) * 0.056);
    ctx.font = `italic 400 ${size}px ${SERIF}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const space = ctx.measureText(' ').width;
    const widths = this.caption.map((c) => ctx.measureText(c.text).width);
    const total = widths.reduce((a, b) => a + b, 0) + space * (widths.length - 1);
    let x = (w - total) / 2;
    const y = h * 0.86;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 16;
    ctx.fillStyle = TEXT;
    this.caption.forEach((c, i) => {
      const k = Math.min(1, (nowMs - c.born) / 180);
      ctx.globalAlpha = alpha * k;
      ctx.fillText(c.text, x, y + (1 - k) * size * 0.35);
      x += widths[i] + space;
    });
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }

  /**
   * Mirror: a quiet hint of where the hand acts, instead of the skeleton. A small ring between
   * thumb and index (where a pinch would write), a dot while writing (thumb + index only), the wipe area for a fist.
   */
  private drawMirrorCursors(hands: Record<Side, HandState>, w: number, h: number): void {
    const ctx = this.ctx;
    const M = CONFIG.mirror;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = 4;
    for (const side of ['left', 'right'] as Side[]) {
      const hand = hands[side];
      if (!hand.present || hand.landmarks.length < 21) continue;
      const lm = hand.landmarks;
      if (hand.fist) {
        const r = Math.max(M.wipe.minRadius, hand.size * M.wipe.radius) * h;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(hand.palm.x * w, hand.palm.y * h, r, 0, Math.PI * 2);
        ctx.stroke();
      } else if (this.isWriting(side)) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
        ctx.beginPath();
        ctx.arc(((lm[4].x + lm[8].x) / 2) * w, ((lm[4].y + lm[8].y) / 2) * h, 3, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const x = ((lm[4].x + lm[8].x) / 2) * w;
        const y = ((lm[4].y + lm[8].y) / 2) * h;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(x, y, 7, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}
