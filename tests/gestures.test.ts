import { describe, expect, it } from 'vitest';
import { CONFIG, FINGERS, type Finger } from '../src/config';
import { GestureEngine, type GestureEvents, type Point } from '../src/tracking/gestures';
import type { Side, TrackedHand } from '../src/tracking/hands';
import type { Vec3 } from '../src/tracking/smoothing';
import { fingersInWater } from '../src/tracking/fingers';
import { FrameDetector, frameArea, frameOutline, handFrames, isBowTie } from '../src/tracking/frame';

// A crude synthetic hand, palm facing the camera, fingers pointing up.
const KNUCKLES: Record<Finger, Point> = {
  index: { x: -0.04, y: -0.18 },
  middle: { x: 0, y: -0.2 },
  ring: { x: 0.04, y: -0.18 },
  pinky: { x: 0.08, y: -0.15 },
};
const FIRST: Record<Finger, number> = { index: 5, middle: 9, ring: 13, pinky: 17 };
const THUMB_REST: Point = { x: -0.14, y: -0.14 };

interface Pose {
  /** 1 = straight, 0 = curled into the palm. */
  ext?: Partial<Record<Finger, number>>;
  /** Thumb tip touches this fingertip. */
  pinch?: Finger;
  center?: Point;
  scale?: number;
}

function makeHand(side: Side, pose: Pose = {}): TrackedHand {
  const { center = { x: 0.5, y: 0.8 }, scale = 1 } = pose;
  const pts: Point[] = Array.from({ length: 21 }, () => ({ x: 0, y: 0 }));
  for (const f of FINGERS) {
    const k = KNUCKLES[f];
    const ext = pose.ext?.[f] ?? 1;
    // curled fingertips sit just below the knuckle, straight ones well above it
    let tip = { x: k.x, y: k.y + 0.03 - 0.21 * ext };
    if (pose.pinch === f) tip = { x: k.x - 0.03, y: k.y - 0.07 }; // bent forward to meet the thumb
    for (let j = 0; j < 4; j++) {
      const t = j / 3;
      pts[FIRST[f] + j] = { x: k.x + (tip.x - k.x) * t, y: k.y + (tip.y - k.y) * t };
    }
  }
  const pinched = pose.pinch ? pts[FIRST[pose.pinch] + 3] : null;
  const thumbTip = pinched ? { x: pinched.x - 0.01, y: pinched.y + 0.01 } : THUMB_REST;
  for (let j = 1; j <= 4; j++) pts[j] = { x: (thumbTip.x * j) / 4, y: (thumbTip.y * j) / 4 };
  const landmarks: Vec3[] = pts.map((p) => ({ x: center.x + p.x * scale, y: center.y + p.y * scale, z: 0 }));
  return { side, landmarks };
}

const FIST: Pose = { ext: { index: 0, middle: 0, ring: 0, pinky: 0 } };

class Sim {
  engine = new GestureEngine();
  t = 1000;
  log: { type: keyof GestureEvents; payload: Record<string, unknown> }[] = [];

  constructor() {
    for (const type of ['pinchStart', 'pinchHold', 'pinchEnd', 'fist', 'openPalm'] as const) {
      this.engine.bus.on(type, (payload) => this.log.push({ type, payload: payload as Record<string, unknown> }));
    }
  }

  /** Hold the given hands for `ms`, stepping at ~60 fps. */
  run(hands: TrackedHand[], ms: number): this {
    const end = this.t + ms;
    while (this.t < end) {
      this.t += 16;
      this.engine.update(hands, this.t, 1);
    }
    return this;
  }

  count(type: keyof GestureEvents): number {
    return this.log.filter((e) => e.type === type).length;
  }
}

describe('pinch', () => {
  it('fires once per pinch and reports a quick release as a tap', () => {
    const sim = new Sim();
    sim.run([makeHand('right')], 100);
    expect(sim.count('pinchStart')).toBe(0);
    sim.run([makeHand('right', { pinch: 'index' })], 150);
    expect(sim.count('pinchStart')).toBe(1);
    expect(sim.log[0].payload).toMatchObject({ side: 'right', finger: 'index' });
    sim.run([makeHand('right')], 100);
    expect(sim.count('pinchEnd')).toBe(1);
    expect(sim.log.at(-1)!.payload).toMatchObject({ tap: true, cancelled: false });
  });

  it('recognises each finger', () => {
    for (const finger of FINGERS) {
      const sim = new Sim();
      sim.run([makeHand('left', { pinch: finger })], 100);
      expect(sim.log[0]?.payload).toMatchObject({ finger, side: 'left' });
    }
  });

  it('uses hysteresis: hovering between the enter and exit thresholds does not retrigger', () => {
    const sim = new Sim();
    sim.run([makeHand('right', { pinch: 'index' })], 100);
    // Open the thumb slightly so the distance sits between enter (0.27) and exit (0.42).
    const hover = makeHand('right', { pinch: 'index' });
    hover.landmarks[4] = { ...hover.landmarks[4], x: hover.landmarks[4].x - 0.055 };
    const d = sim.run([hover], 16).engine.hands.right.pinchDist.index;
    expect(d).toBeGreaterThan(CONFIG.gestures.pinch.enter.index);
    expect(d).toBeLessThan(CONFIG.gestures.pinch.exit.index);
    for (let i = 0; i < 10; i++) sim.run([i % 2 ? hover : makeHand('right', { pinch: 'index' })], 48);
    expect(sim.count('pinchStart')).toBe(1);
    expect(sim.count('pinchEnd')).toBe(0);
  });

  it('enforces the cooldown between pinches', () => {
    const sim = new Sim();
    sim.run([makeHand('right', { pinch: 'index' })], 60);
    sim.run([makeHand('right')], 60);
    sim.run([makeHand('right', { pinch: 'index' })], 60); // still inside the 300 ms cooldown
    expect(sim.count('pinchStart')).toBe(1);
    sim.run([makeHand('right', { pinch: 'index' })], 400);
    expect(sim.count('pinchStart')).toBe(2);
  });

  it('fires hold once and then the release is not a tap', () => {
    const sim = new Sim();
    sim.run([makeHand('right', { pinch: 'pinky' })], 1500);
    expect(sim.count('pinchHold')).toBe(1);
    sim.run([makeHand('right')], 100);
    expect(sim.log.at(-1)!.payload).toMatchObject({ finger: 'pinky', tap: false });
  });

  it('is independent of hand size (distance from the camera)', () => {
    for (const scale of [0.4, 1, 1.8]) {
      const sim = new Sim();
      sim.run([makeHand('right', { scale, center: { x: 0.5, y: 0.6 } })], 100);
      expect(sim.count('pinchStart')).toBe(0);
      sim.run([makeHand('right', { scale, center: { x: 0.5, y: 0.6 }, pinch: 'middle' })], 100);
      expect(sim.count('pinchStart')).toBe(1);
    }
  });

  it('cancels the pinch when the hand disappears', () => {
    const sim = new Sim();
    sim.run([makeHand('right', { pinch: 'index' })], 100);
    sim.run([], 400);
    expect(sim.log.at(-1)).toMatchObject({ type: 'pinchEnd', payload: { cancelled: true, tap: false } });
    expect(sim.engine.hands.right.present).toBe(false);
  });
});

describe('fist and open palm', () => {
  it('a fist fires once and does not register as a pinch', () => {
    const sim = new Sim();
    sim.run([makeHand('right')], 100);
    sim.run([makeHand('right', FIST)], 600);
    expect(sim.count('fist')).toBe(1);
    expect(sim.count('pinchStart')).toBe(0);
    expect(sim.engine.hands.right.fist).toBe(true);
  });

  it('fist -> open fires the burst; a plain open hand does not', () => {
    const sim = new Sim();
    sim.run([makeHand('right')], 300);
    expect(sim.count('openPalm')).toBe(0);
    sim.run([makeHand('right', FIST)], 300);
    sim.run([makeHand('right')], 100);
    expect(sim.count('openPalm')).toBe(1);
    sim.run([makeHand('right')], 500);
    expect(sim.count('openPalm')).toBe(1);
  });

  it('detects pointing', () => {
    const sim = new Sim();
    sim.run([makeHand('right', { ext: { index: 1, middle: 0, ring: 0, pinky: 0 } })], 100);
    expect(sim.engine.hands.right.pointing).toBe(true);
    expect(sim.count('fist')).toBe(0);
  });
});

describe('two-hand intensity', () => {
  const pair = (gap: number) => [
    makeHand('left', { center: { x: 0.5 - gap / 2, y: 0.8 }, scale: 0.5 }),
    makeHand('right', { center: { x: 0.5 + gap / 2, y: 0.8 }, scale: 0.5 }),
  ];

  it('rises as the hands move apart and falls as they close', () => {
    const sim = new Sim();
    sim.run(pair(0.9), 1500);
    const far = sim.engine.intensity;
    sim.run(pair(0.2), 1500);
    const near = sim.engine.intensity;
    expect(far).toBeGreaterThan(0.9);
    expect(near).toBeLessThan(0.15);
  });

  it('drifts back to the default with one hand', () => {
    const sim = new Sim();
    sim.run(pair(0.9), 1000);
    sim.run([makeHand('right')], 8000);
    expect(sim.engine.intensity).toBeCloseTo(CONFIG.gestures.handsDistance.defaultIntensity, 1);
  });
});

describe('fingers in the water', () => {
  const none = [false, false, false, false, false];
  const wet = (pose: Pose, prev = none, pinching = -1) => fingersInWater(makeHand('right', pose).landmarks, 1, prev, pinching);

  it('counts straightened fingers and the open thumb', () => {
    expect(wet({})).toEqual([true, true, true, true, true]);
  });

  it('lifts curled fingers out: a fist makes no waves', () => {
    expect(wet(FIST).slice(1)).toEqual([false, false, false, false]);
    expect(wet({ ext: { index: 1, middle: 0, ring: 0, pinky: 0 } }).slice(1)).toEqual([true, false, false, false]);
  });

  it('ignores a relaxed, half-bent finger unless it was already in', () => {
    const half: Pose = { ext: { index: 0.6, middle: 0, ring: 0, pinky: 0 } };
    expect(wet(half)[1]).toBe(false);
    expect(wet(half, [false, true, false, false, false])[1]).toBe(true);
  });

  it('lifts the thumb and the pinching finger out during a pinch', () => {
    const w = wet({ pinch: 'index' }, none, 1);
    expect(w[0]).toBe(false);
    expect(w[1]).toBe(false);
    expect(w[2]).toBe(true);
  });
});

describe('hand frame', () => {
  /**
   * A V hand (index and middle spread, ring and pinky folded), half size, pointing sideways
   * toward the middle of the screen. `indexUp`: index finger on the upper side.
   */
  function vHand(side: Side, center: Point, indexUp = true, opts: Pose = {}): Vec3[] {
    const local = makeHand(side, { center: { x: 0, y: 0 }, ext: { ring: 0, pinky: 0 }, ...opts }).landmarks;
    // Spread index and middle apart into a V.
    for (let j = 1; j <= 3; j++) {
      local[5 + j].x -= 0.02 * j;
      local[9 + j].x += 0.02 * j;
    }
    const pointsRight = side === 'left';
    return local.map((p) => {
      let x = -p.y; // fingers up -> pointing right, index on top
      let y = p.x;
      if (!pointsRight) x = -x; // mirror image for the other hand
      if (!indexUp) y = -y;
      return { x: center.x + x * 0.5, y: center.y + y * 0.5, z: 0 };
    });
  }
  const L = (indexUp = true) => vHand('left', { x: 0.05, y: 0.5 }, indexUp);
  const R = (indexUp = true) => vHand('right', { x: 0.95, y: 0.5 }, indexUp);

  it('uses index and middle whenever both are out, whatever the other fingers do', () => {
    expect(handFrames(L(), 1, false)).toBe(true); // V
    expect(handFrames(makeHand('left').landmarks, 1, false)).toBe(true); // open hand
    expect(handFrames(vHand('left', { x: 0.2, y: 0.5 }, true, { ext: { ring: 1, pinky: 1 } }), 1, false)).toBe(true);
    // index or middle folded: no frame from this hand
    expect(handFrames(makeHand('left', { ext: { middle: 0 } }).landmarks, 1, false)).toBe(false);
    expect(handFrames(makeHand('left', { ext: { index: 0 } }).landmarks, 1, false)).toBe(false);
    expect(handFrames(makeHand('left', FIST).landmarks, 1, false)).toBe(false);
  });

  it('both hands the same way up: one four-sided frame between them', () => {
    const f = new FrameDetector();
    f.update(L(), R(), 1, 0);
    expect(f.active).toBe(true);
    expect(isBowTie(f.corners, 1)).toBe(false);
    // index-to-index on top, middle-to-middle below
    expect(f.corners[0].y).toBeLessThan(f.corners[1].y);
    expect(f.corners[3].y).toBeLessThan(f.corners[2].y);
  });

  it('one hand upside down: the lines cross into two triangles', () => {
    const f = new FrameDetector();
    f.update(L(true), R(false), 1, 0);
    expect(f.active).toBe(true);
    expect(isBowTie(f.corners, 1)).toBe(true);
    // two triangles have less area than the four-sided frame the same hands would make
    expect(frameArea(f.corners, 1)).toBeLessThan(frameArea(frameOutline(L(), R()), 1));
  });

  it('second frame: middle and ring, only while the ring finger is out too', () => {
    const f2 = new FrameDetector(['middle', 'ring']);
    f2.update(L(), R(), 1, 0); // ring folded
    expect(f2.active).toBe(false);
    const open = (side: Side, x: number) => {
      // all fingers out, the ring finger spread away from the middle too
      const lm = makeHand(side, { center: { x: 0, y: 0 } }).landmarks;
      for (let j = 1; j <= 3; j++) {
        lm[5 + j].x -= 0.02 * j;
        lm[9 + j].x += 0.0 * j;
        lm[13 + j].x += 0.04 * j;
      }
      return lm.map((p) => {
        const px = side === 'left' ? -p.y : p.y;
        return { x: x + px * 0.5, y: 0.5 + p.x * 0.5, z: 0 };
      });
    };
    const [a, b] = [open('left', 0.05), open('right', 0.95)];
    f2.update(a, b, 1, 0);
    expect(f2.active).toBe(true);
    // it shares the middle-finger line with the main frame
    const f1 = frameOutline(a, b);
    expect(f2.corners[0]).toEqual(f1[1]);
    expect(f2.corners[3]).toEqual(f1[2]);
  });

  it('needs both hands, but rides out a brief tracking dropout', () => {
    const f = new FrameDetector();
    f.update(L(), null, 1, 0);
    expect(f.active).toBe(false);
    f.update(L(), R(), 1, 0);
    f.update(L(), null, 1, CONFIG.frame.graceMs - 50);
    expect(f.active).toBe(true);
    f.update(L(), null, 1, CONFIG.frame.graceMs + 50);
    expect(f.active).toBe(false);
  });

  it('ignores a frame too small to matter', () => {
    const f = new FrameDetector();
    const a = vHand('left', { x: 0.3, y: 0.5 });
    const b = vHand('right', { x: 0.7, y: 0.5 });
    expect(frameArea(frameOutline(a, b), 1)).toBeLessThan(CONFIG.frame.minArea);
    f.update(a, b, 1, 0);
    expect(f.active).toBe(false);
  });
});
