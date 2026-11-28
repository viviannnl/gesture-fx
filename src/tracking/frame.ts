// A hand frame: on each hand, two neighbouring fingertips (index and middle for the main
// frame, middle and ring for the second), whatever the other fingers are doing, as long as
// those two are out straight. Four lines join the tips: the two first fingers, the two second
// fingers, and each hand's own pair. Hands held the same way (say both Vs
// pointing inward, index fingers on top) give a four-sided frame; turn one hand over and the
// index and middle lines cross, so the frame becomes two triangles meeting at the crossing.
// Whatever is inside gets the effect. Pure logic, unit-tested with synthetic hands.

import { CONFIG } from '../config';
import type { Point } from './gestures';
import type { Vec3 } from './smoothing';

const WRIST = 0;
/** Knuckle and tip landmark ids per finger. */
const LM: Record<FrameFinger, { knuckle: number; tip: number }> = {
  index: { knuckle: 5, tip: 8 },
  middle: { knuckle: 9, tip: 12 },
  ring: { knuckle: 13, tip: 16 },
};
export type FrameFinger = 'index' | 'middle' | 'ring';
export type FingerPair = [FrameFinger, FrameFinger];

/**
 * One hand's half of a frame: both fingers of the pair out straight. The other fingers don't
 * matter (open hand, V, three fingers all count). Hysteresis: `wasOn` hands get a looser
 * threshold, so the frame doesn't flicker.
 * @param lm 21 landmarks in screen space (0..1, y down) · aspect = screen width / height
 */
export function handFrames(lm: readonly Vec3[], aspect: number, wasOn: boolean, pair: FingerPair = ['index', 'middle']): boolean {
  const d = (a: number, b: number) => Math.hypot((lm[a].x - lm[b].x) * aspect, lm[a].y - lm[b].y);
  const straight = (f: FrameFinger) => d(LM[f].tip, WRIST) / Math.max(d(LM[f].knuckle, WRIST), 1e-4);
  const min = CONFIG.frame.straight[wasOn ? 1 : 0];
  return straight(pair[0]) > min && straight(pair[1]) > min;
}

/**
 * A frame's outline, joined in this order: left first finger, left second, right second,
 * right first (index-middle: left index, left middle, right middle, right index).
 */
export function frameOutline(left: readonly Vec3[], right: readonly Vec3[], pair: FingerPair = ['index', 'middle']): Point[] {
  const [a, b] = pair.map((f) => LM[f].tip);
  return [left[a], left[b], right[b], right[a]].map((p) => ({ x: p.x, y: p.y }));
}

/** Where segments ab and cd cross (not at their ends), or null. */
function crossing(a: Point, b: Point, c: Point, d: Point, aspect: number): Point | null {
  const r = { x: (b.x - a.x) * aspect, y: b.y - a.y };
  const s = { x: (d.x - c.x) * aspect, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-12) return null;
  const q = { x: (c.x - a.x) * aspect, y: c.y - a.y };
  const t = (q.x * s.y - q.y * s.x) / den;
  const u = (q.x * r.y - q.y * r.x) / den;
  if (t <= 0 || t >= 1 || u <= 0 || u >= 1) return null;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function shoelace(q: Point[], aspect: number): number {
  let sum = 0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i];
    const b = q[(i + 1) % q.length];
    sum += a.x * aspect * b.y - b.x * aspect * a.y;
  }
  return Math.abs(sum) / 2;
}

/** True when the outline's sides cross, making two triangles (a bow tie). */
export function isBowTie(q: Point[], aspect: number): boolean {
  return !!(crossing(q[0], q[1], q[2], q[3], aspect) || crossing(q[1], q[2], q[3], q[0], aspect));
}

/**
 * Area inside the outline, in screen heights squared (aspect-corrected): the quad's, or when
 * its sides cross, the two triangles' together.
 */
export function frameArea(q: Point[], aspect: number): number {
  const x1 = crossing(q[0], q[1], q[2], q[3], aspect);
  if (x1) return shoelace([q[1], q[2], x1], aspect) + shoelace([q[3], q[0], x1], aspect);
  const x2 = crossing(q[1], q[2], q[3], q[0], aspect);
  if (x2) return shoelace([q[0], q[1], x2], aspect) + shoelace([q[2], q[3], x2], aspect);
  return shoelace(q, aspect);
}

export class FrameDetector {
  /** The frame is up (or was until moments ago, see `graceMs`). */
  active = false;
  /** Four points in screen space (y down), joined in order (see frameOutline). */
  corners: Point[] = [];
  private lastGoodMs = -Infinity;
  private on = { left: false, right: false };

  constructor(readonly pair: FingerPair = ['index', 'middle']) {}

  update(left: readonly Vec3[] | null, right: readonly Vec3[] | null, aspect: number, nowMs: number): void {
    const F = CONFIG.frame;
    this.on.left = !!left && left.length >= 21 && handFrames(left, aspect, this.on.left, this.pair);
    this.on.right = !!right && right.length >= 21 && handFrames(right, aspect, this.on.right, this.pair);
    if (left && right && this.on.left && this.on.right) {
      const outline = frameOutline(left, right, this.pair);
      const minArea = this.active ? F.minArea * 0.7 : F.minArea;
      if (frameArea(outline, aspect) > minArea) {
        this.corners = outline;
        this.active = true;
        this.lastGoodMs = nowMs;
        return;
      }
    }
    // A moment of bad tracking keeps the last frame in place instead of flickering off.
    if (nowMs - this.lastGoodMs > F.graceMs) this.active = false;
  }
}
