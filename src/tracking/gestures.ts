// Gesture recognition. Pure logic (no DOM) so it can be unit-tested with synthetic landmarks.
// Input landmarks are in screen space (0..1, y down); distances are aspect-corrected and
// divided by the hand size, so they do not depend on how far the hand is from the camera.

import { CONFIG, FINGERS, type Finger } from '../config';
import type { TrackedHand, Side } from './hands';
import type { Vec3 } from './smoothing';

export interface Point {
  x: number;
  y: number;
}

export interface PinchEvent {
  side: Side;
  finger: Finger;
  /** Midpoint between thumb tip and fingertip, screen space. */
  pos: Point;
}

export interface GestureEvents extends Record<string, unknown> {
  pinchStart: PinchEvent;
  /** Fired once when a pinch has been held for `pinch.holdMs`. */
  pinchHold: PinchEvent;
  /** `tap` = released within `pinch.tapMaxMs`. `cancelled` = the hand was lost. */
  pinchEnd: PinchEvent & { durationMs: number; tap: boolean; cancelled: boolean };
  fist: { side: Side; pos: Point };
  /** Fist quickly opened into a flat hand. */
  openPalm: { side: Side; pos: Point };
}

export class EventBus<E extends Record<string, unknown>> {
  private handlers = new Map<keyof E, Set<(payload: never) => void>>();

  on<K extends keyof E>(type: K, fn: (payload: E[K]) => void): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(fn as (payload: never) => void);
    return () => set.delete(fn as (payload: never) => void);
  }

  emit<K extends keyof E>(type: K, payload: E[K]): void {
    this.handlers.get(type)?.forEach((fn) => (fn as (p: E[K]) => void)(payload));
  }
}

const TIP: Record<Finger, number> = { index: 8, middle: 12, ring: 16, pinky: 20 };
const KNUCKLE: Record<Finger, number> = { index: 5, middle: 9, ring: 13, pinky: 17 };
const THUMB_TIP = 4;
const WRIST = 0;
/** Palm width (5-17) is ~1/1.4 of palm length (0-9); used when the hand is tilted. */
const PALM_WIDTH_TO_LENGTH = 1.4;

export interface HandState {
  side: Side;
  present: boolean;
  lastSeen: number;
  landmarks: Vec3[];
  /** Hand size in aspect-corrected screen units (fractions of screen height). */
  size: number;
  palm: Point;
  indexTip: Point;
  /** Normalized thumb-to-fingertip distances. */
  pinchDist: Record<Finger, number>;
  /** dist(tip, wrist) / dist(knuckle, wrist): ~1 curled, ~1.8 straight. */
  curl: Record<Finger, number>;
  pinch: Finger | null;
  pinchPos: Point;
  pinchStartedAt: number;
  pinchHoldFired: boolean;
  cooldownUntil: Record<Finger, number>;
  fist: boolean;
  fistCandidateSince: number;
  fistEndedAt: number;
  lastFistEvent: number;
  burstArmed: boolean;
  open: boolean;
  /** Index straight, other three fingers curled. */
  pointing: boolean;
}

function emptyHand(side: Side): HandState {
  return {
    side,
    present: false,
    lastSeen: -1e9,
    landmarks: [],
    size: 0.1,
    palm: { x: 0.5, y: 0.5 },
    indexTip: { x: 0.5, y: 0.5 },
    pinchDist: { index: 9, middle: 9, ring: 9, pinky: 9 },
    curl: { index: 2, middle: 2, ring: 2, pinky: 2 },
    pinch: null,
    pinchPos: { x: 0.5, y: 0.5 },
    pinchStartedAt: 0,
    pinchHoldFired: false,
    cooldownUntil: { index: 0, middle: 0, ring: 0, pinky: 0 },
    fist: false,
    fistCandidateSince: -1,
    fistEndedAt: -1e9,
    lastFistEvent: -1e9,
    burstArmed: false,
    open: false,
    pointing: false,
  };
}

export class GestureEngine {
  readonly bus = new EventBus<GestureEvents>();
  readonly hands: Record<Side, HandState> = { left: emptyHand('left'), right: emptyHand('right') };
  /** Palm-to-palm distance in hand sizes, or null unless both hands are visible. */
  handsDistance: number | null = null;
  /** Smoothed 0..1 effect intensity driven by the two-hand distance. */
  intensity = CONFIG.gestures.handsDistance.defaultIntensity;

  private lastUpdate = -1;
  private lastBothSeen = -1e9;

  update(tracked: TrackedHand[], nowMs: number, aspect: number): void {
    const dt = this.lastUpdate < 0 ? 16 : Math.max(1, nowMs - this.lastUpdate);
    this.lastUpdate = nowMs;
    for (const side of ['left', 'right'] as Side[]) {
      this.updateHand(this.hands[side], tracked.find((h) => h.side === side), nowMs, aspect);
    }
    this.updateIntensity(nowMs, dt, aspect);
  }

  private updateHand(s: HandState, hand: TrackedHand | undefined, now: number, aspect: number): void {
    const G = CONFIG.gestures;
    if (!hand) {
      if (s.present && now - s.lastSeen > CONFIG.tracking.lostGraceMs) {
        if (s.pinch) this.endPinch(s, now, true);
        s.present = false;
        s.fist = false;
        s.open = false;
        s.pointing = false;
        s.burstArmed = false;
        s.fistCandidateSince = -1;
      }
      return;
    }

    const lm = hand.landmarks;
    const d = (a: number, b: number) => Math.hypot((lm[a].x - lm[b].x) * aspect, lm[a].y - lm[b].y);
    s.present = true;
    s.lastSeen = now;
    s.landmarks = lm;
    s.size = Math.max(d(WRIST, 9), d(5, 17) * PALM_WIDTH_TO_LENGTH, 1e-4);
    s.palm = {
      x: (lm[0].x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) / 5,
      y: (lm[0].y + lm[5].y + lm[9].y + lm[13].y + lm[17].y) / 5,
    };
    s.indexTip = { x: lm[8].x, y: lm[8].y };

    let curledCount = 0;
    let uncurledCount = 0;
    let extendedCount = 0;
    for (const f of FINGERS) {
      s.pinchDist[f] = d(THUMB_TIP, TIP[f]) / s.size;
      const c = d(TIP[f], WRIST) / Math.max(d(KNUCKLE[f], WRIST), 1e-4);
      s.curl[f] = c;
      if (c < G.curl.curledBelow) curledCount++;
      if (c > G.curl.uncurlAbove) uncurledCount++;
      if (c > G.curl.extendedAbove) extendedCount++;
    }

    // ---- fist (toggle) -------------------------------------------------------------
    if (!s.fist) {
      // A thumb resting on a fingertip is a pinch, not a fist.
      let thumbTouching = false;
      for (const f of FINGERS) if (s.pinchDist[f] < G.pinch.enter[f]) thumbTouching = true;
      if (curledCount === 4 && !s.pinch && !thumbTouching) {
        if (s.fistCandidateSince < 0) s.fistCandidateSince = now;
        else if (now - s.fistCandidateSince >= G.fist.holdMs) {
          s.fist = true;
          s.burstArmed = true;
          if (now - s.lastFistEvent >= G.fist.cooldownMs) {
            s.lastFistEvent = now;
            this.bus.emit('fist', { side: s.side, pos: { ...s.palm } });
          }
        }
      } else {
        s.fistCandidateSince = -1;
      }
    } else if (uncurledCount >= 2) {
      s.fist = false;
      s.fistEndedAt = now;
      s.fistCandidateSince = -1;
    }

    // ---- open palm (burst when it follows a fist) -------------------------------------
    s.open = extendedCount === 4 && s.pinchDist.index > G.pinch.exit.index && !s.pinch;
    if (s.burstArmed && !s.fist && now - s.fistEndedAt > G.openWindowMs) s.burstArmed = false;
    if (s.open && s.burstArmed && !s.fist) {
      s.burstArmed = false;
      this.bus.emit('openPalm', { side: s.side, pos: { ...s.palm } });
    }

    // ---- pinches (hysteresis + cooldown, one finger per hand) --------------------------
    if (s.pinch) {
      const f = s.pinch;
      s.pinchPos = pinchPoint(lm, f);
      if (s.pinchDist[f] > G.pinch.exit[f]) {
        this.endPinch(s, now, false);
      } else if (!s.pinchHoldFired && now - s.pinchStartedAt >= G.pinch.holdMs) {
        s.pinchHoldFired = true;
        this.bus.emit('pinchHold', { side: s.side, finger: f, pos: { ...s.pinchPos } });
      }
    } else if (!s.fist) {
      let best: Finger = 'index';
      let second = Infinity;
      for (const f of FINGERS) if (s.pinchDist[f] < s.pinchDist[best]) best = f;
      for (const f of FINGERS) if (f !== best) second = Math.min(second, s.pinchDist[f]);
      // A closing fist also brings the thumb near the fingertips: reject when the
      // "pinching" finger is buried in the palm and every other finger is curled too.
      const othersCurled = curledCount - (s.curl[best] < G.curl.curledBelow ? 1 : 0);
      const fistLike = s.curl[best] < G.curl.pinchFingerMin && othersCurled === 3;
      if (
        s.pinchDist[best] < G.pinch.enter[best] &&
        second - s.pinchDist[best] >= G.pinch.margin &&
        now >= s.cooldownUntil[best] &&
        !fistLike
      ) {
        s.pinch = best;
        s.pinchStartedAt = now;
        s.pinchHoldFired = false;
        s.pinchPos = pinchPoint(lm, best);
        this.bus.emit('pinchStart', { side: s.side, finger: best, pos: { ...s.pinchPos } });
      }
    }

    s.pointing =
      !s.pinch &&
      !s.fist &&
      s.curl.index > G.curl.extendedAbove &&
      s.curl.middle < G.curl.uncurlAbove &&
      s.curl.ring < G.curl.uncurlAbove &&
      s.curl.pinky < G.curl.uncurlAbove;
  }

  private endPinch(s: HandState, now: number, cancelled: boolean): void {
    const finger = s.pinch!;
    const durationMs = now - s.pinchStartedAt;
    s.pinch = null;
    s.cooldownUntil[finger] = now + CONFIG.gestures.pinch.cooldownMs;
    this.bus.emit('pinchEnd', {
      side: s.side,
      finger,
      pos: { ...s.pinchPos },
      durationMs,
      tap: !cancelled && durationMs <= CONFIG.gestures.pinch.tapMaxMs,
      cancelled,
    });
  }

  private updateIntensity(now: number, dt: number, aspect: number): void {
    const H = CONFIG.gestures.handsDistance;
    const { left, right } = this.hands;
    let target: number | null = null;
    if (left.present && right.present) {
      const dist = Math.hypot((left.palm.x - right.palm.x) * aspect, left.palm.y - right.palm.y);
      this.handsDistance = dist / ((left.size + right.size) / 2);
      this.lastBothSeen = now;
      target = clamp01((this.handsDistance - H.min) / (H.max - H.min));
    } else {
      this.handsDistance = null;
      // With one hand (or none) keep the last value for a moment, then drift to the default.
      if (now - this.lastBothSeen > H.holdMs) target = H.defaultIntensity;
    }
    if (target !== null) {
      const tau = this.handsDistance === null ? H.smoothingMs * 6 : H.smoothingMs;
      this.intensity += (target - this.intensity) * (1 - Math.exp(-dt / tau));
    }
  }
}

function pinchPoint(lm: Vec3[], finger: Finger): Point {
  const tip = lm[TIP[finger]];
  const thumb = lm[THUMB_TIP];
  return { x: (tip.x + thumb.x) / 2, y: (tip.y + thumb.y) / 2 };
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}
