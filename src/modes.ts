// Wires gestures to actions, per focus (see CONFIG.focus):
//   frame    both hands frame part of the picture; that part gets the effect;
//            thumb touching pinky switches the effect
//   water    straightened fingers stir the water, a pinch drops a pebble
//   harmony  pinches play chords with both hands
//   speech   pinches say words ("I love you" / "so much"), the pinky bursts hearts

import { CONFIG, FINGERS, FOCUS, type Finger } from './config';
import { buildChord, keyName, type Chord, type Level } from './audio/chords';
import type { Harmony } from './audio/harmony';
import type { Sfx } from './audio/sfx';
import { speak } from './audio/speech';
import type { Overlay } from './render/overlay';
import type { Stage } from './render/scene';
import { viewport } from './render/viewport';
import type { GestureEngine, Point } from './tracking/gestures';
import { fingersInWater, TIP_IDS } from './tracking/fingers';
import { FrameDetector } from './tracking/frame';
import type { Side } from './tracking/hands';
import type { ChordCell, Hud } from './ui/hud';

interface Deps {
  gestures: GestureEngine;
  stage: Stage;
  overlay: Overlay;
  hud: Hud;
  sfx: Sfx;
  harmony: Harmony;
}


export class Controller {
  /** Index into CONFIG.effects: what the hand frame shows. */
  effect = 0;
  /** Effect strength the renderer reads every frame. */
  intensity = CONFIG.frame.intensity;
  readonly frame = new FrameDetector(['index', 'middle']);
  private frameAlpha = 0;
  /** The second frame, middle and ring fingers, with a random effect unlike the first's. */
  readonly frame2 = new FrameDetector(['middle', 'ring']);
  private frame2Alpha = 0;
  effect2 = 1;
  /** Frame focus: one frame (index-middle) or two (plus middle-ring). A fist switches. */
  doubleFrame = CONFIG.frame.startDouble;

  /** Harmony: which chord set, which key, and each hand's richness level (from its height). */
  chordSet = 0;
  key = CONFIG.harmony.sets[0].key ?? CONFIG.harmony.key;
  private levels: Record<Side, Level> = { left: 1, right: 1 };
  /** Water focus: which look is applied, and where each fingertip was last frame. */
  look = 0;
  dropSound = CONFIG.water.dropSound;
  private tipsLast: Record<Side, Point[] | null> = { left: null, right: null };
  /** Which fingertips (thumb..pinky) were in the water last frame, per hand. */
  private inWater: Record<Side, boolean[]> = { left: [false, false, false, false, false], right: [false, false, false, false, false] };

  private now = 0;
  /** Thumb-to-pinky switch: touching now (per hand), and when the next switch may happen. */
  private pinkyTouch: Record<Side, boolean> = { left: false, right: false };
  private switchReadyAt = 0;

  constructor(private d: Deps) {
    const bus = d.gestures.bus;

    if (FOCUS === 'frame') {
      // The frame and the thumb-to-pinky switch are handled in update();
      // a fist (either hand) switches between one frame and two.
      d.stage.setFrameEffect(CONFIG.effects[this.effect]);
      this.rollEffect2();
      d.hud.setMode(this.frameModeName());
      bus.on('fist', () => this.toggleDoubleFrame());
      d.hud.setEffect(CONFIG.effects[this.effect].name);
      // (see pinkySwitch, called from update)
      return;
    }

    if (FOCUS === 'water') {
      // Water only: fingertips leave wakes (see update), a pinch drops a pebble.
      d.hud.setMode('Water · 水');
      bus.on('pinchStart', (e) => {
        const P = CONFIG.water.pinch;
        d.stage.waterDrop(e.pos, P.radius, P.strength);
        if (this.dropSound) d.sfx.drip();
      });
      return;
    }

    if (FOCUS === 'harmony') {
      // Chords only: both hands play, nothing else reacts.
      bus.on('pinchStart', (e) => this.chordOn(e.side, e.finger, e.pos));
      bus.on('pinchEnd', (e) => d.harmony.release(e.side));
      this.syncHud();
      return;
    }

    // Speech: index, middle and ring say that hand's words, the pinky bursts hearts.
    d.hud.setMode('Speech · 说话');
    bus.on('pinchStart', (e) => {
      if (e.finger === 'pinky') {
        const style = CONFIG.speech.heartStyle[e.side];
        d.overlay.addHearts(e.pos, this.now, style);
        d.sfx.sparkle(style === 'cloud');
      } else {
        this.say(e.side, e.finger, e.pos);
      }
    });
  }

  // ---- actions (also reachable from the keyboard) ------------------------------------

  /** Next effect for the hand frame. */
  nextEffect(): void {
    if (FOCUS !== 'frame') return;
    this.effect = (this.effect + 1) % CONFIG.effects.length;
    const fx = CONFIG.effects[this.effect];
    this.d.stage.setFrameEffect(fx);
    this.d.hud.setEffect(fx.name);
    this.rollEffect2();
    this.d.sfx.ding();
  }

  /** One frame or two (frame focus). Straight away, no title, like the effect switch. */
  toggleDoubleFrame(): void {
    if (FOCUS !== 'frame') return;
    this.doubleFrame = !this.doubleFrame;
    this.d.hud.setMode(this.frameModeName());
    this.d.sfx.modeChime(this.doubleFrame ? 1 : 0);
  }

  private frameModeName(): string {
    return this.doubleFrame ? 'Two · 双框' : 'One · 单框';
  }

  /** A random effect for the second frame, never the same as the first frame's. */
  private rollEffect2(): void {
    const n = CONFIG.effects.length;
    if (n < 2) return;
    this.effect2 = (this.effect + 1 + Math.floor(Math.random() * (n - 1))) % n;
    this.d.stage.setFrameEffect(CONFIG.effects[this.effect2], 1);
  }

  nextChordSet(): void {
    this.chordSet = (this.chordSet + 1) % CONFIG.harmony.sets.length;
    const set = CONFIG.harmony.sets[this.chordSet];
    if (set.key !== undefined) this.key = set.key;
    this.d.harmony.stopAll();
    this.syncHud();
    this.d.hud.toast(set.name, `chord set · key of ${keyName(this.key)}`);
  }

  transpose(semitones: number): void {
    this.key = (this.key + semitones + 12) % 12;
    this.d.harmony.stopAll();
    this.syncHud();
    this.d.hud.toast(`Key of ${keyName(this.key)}`, 'key');
  }

  toggleArpeggio(): void {
    this.d.harmony.arpeggio = !this.d.harmony.arpeggio;
    this.d.hud.toast(this.d.harmony.arpeggio ? 'Arpeggio on' : 'Arpeggio off', '');
  }

  nextLook(): void {
    const looks = CONFIG.water.looks;
    this.look = (this.look + 1) % looks.length;
    this.d.stage.setLook(looks[this.look]);
    this.d.hud.toast(looks[this.look].name, 'look');
  }

  toggleDropSound(): void {
    this.dropSound = !this.dropSound;
    this.d.hud.toast(this.dropSound ? 'Drop sound on' : 'Drop sound off', '');
  }

  /** A click or tap on the water drops a pebble there. */
  poke(pos: Point): void {
    if (FOCUS !== 'water') return;
    const C = CONFIG.water.click;
    this.d.stage.waterDrop(pos, C.radius, C.strength);
    if (this.dropSound) this.d.sfx.drip();
  }

  // ---- per-frame work ----------------------------------------------------------------

  update(dt: number, nowMs: number): void {
    this.now = nowMs;
    if (FOCUS === 'water') this.wakes(dt);
    else if (FOCUS === 'harmony') {
      this.d.harmony.update();
      this.updateChordStrip();
    } else if (FOCUS === 'frame') {
      this.updateFrame(dt, nowMs);
      this.pinkySwitch(nowMs);
    }
  }

  // ---- frame -------------------------------------------------------------------------

  /**
   * Thumb touching pinky, either hand: next effect, once per touch. Its own check rather than
   * the pinch detector, which wants the pinky clearly closer than the ring finger and often
   * isn't when the thumb reaches across.
   */
  private pinkySwitch(nowMs: number): void {
    const S = CONFIG.frame.switch;
    for (const side of ['left', 'right'] as Side[]) {
      const hand = this.d.gestures.hands[side];
      if (!hand.present) {
        this.pinkyTouch[side] = false;
        continue;
      }
      const dist = hand.pinchDist.pinky;
      if (this.pinkyTouch[side]) {
        if (dist > S.touch[1]) this.pinkyTouch[side] = false;
      } else if (dist < S.touch[0] && hand.curl.pinky > S.pinkyMin && !hand.fist && nowMs >= this.switchReadyAt) {
        this.pinkyTouch[side] = true;
        this.switchReadyAt = nowMs + S.cooldownMs;
        this.nextEffect();
      }
    }
  }

  private updateFrame(dt: number, nowMs: number): void {
    const { left, right } = this.d.gestures.hands;
    const l = left.present ? left.landmarks : null;
    const r = right.present ? right.landmarks : null;
    const step = dt / (CONFIG.frame.fadeMs / 1000);
    const fade = (alpha: number, on: boolean) => Math.min(1, Math.max(0, alpha + (on ? step : -step)));
    this.frame.update(l, r, viewport.aspect, nowMs);
    this.frameAlpha = fade(this.frameAlpha, this.frame.active);
    this.d.stage.setFrame(0, this.frame.corners, this.frameAlpha);
    // The second frame only in two-frame mode (otherwise it fades out and stays off).
    if (this.doubleFrame) this.frame2.update(l, r, viewport.aspect, nowMs);
    else this.frame2.active = false;
    // A fresh random effect each time the second frame appears.
    if (this.frame2.active && this.frame2Alpha === 0) this.rollEffect2();
    this.frame2Alpha = fade(this.frame2Alpha, this.frame2.active);
    this.d.stage.setFrame(1, this.frame2.corners, this.frame2Alpha);
  }

  // ---- water -------------------------------------------------------------------------

  /**
   * Each straightened fingertip moving through the water pushes a trail of small dents along
   * its path. Curled fingers, a pinch, a resting hand or a tracker jump make no waves.
   */
  private wakes(dt: number): void {
    const W = CONFIG.water.wake;
    for (const side of ['left', 'right'] as Side[]) {
      const hand = this.d.gestures.hands[side];
      if (!hand.present || hand.landmarks.length < 21) {
        this.tipsLast[side] = null;
        this.inWater[side] = [false, false, false, false, false];
        continue;
      }
      const lm = hand.landmarks;
      const pinching = hand.pinch ? FINGERS.indexOf(hand.pinch) + 1 : -1;
      const wet = fingersInWater(lm, viewport.aspect, this.inWater[side], pinching);
      const tips = TIP_IDS.map((i) => ({ x: lm[i].x, y: lm[i].y }));
      const last = this.tipsLast[side];
      const wasWet = this.inWater[side];
      this.tipsLast[side] = tips;
      this.inWater[side] = wet;
      if (!last || dt <= 0) continue;
      tips.forEach((tip, k) => {
        // A finger has to be in the water on both frames: dipping in or lifting out is silent.
        if (!wet[k] || !wasWet[k]) return;
        const from = last[k];
        const moved = Math.hypot((tip.x - from.x) * viewport.aspect, tip.y - from.y);
        if (moved / dt < W.minSpeed || moved > W.maxJump) return;
        const strength = Math.min(W.maxStrength, moved * W.strength) * W.weights[k];
        // Spread along the path so a fast swipe leaves a smooth wake, not dots.
        const steps = Math.min(3, Math.max(1, Math.ceil(moved / (W.radius * 0.8))));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          this.d.stage.waterDrop({ x: from.x + (tip.x - from.x) * t, y: from.y + (tip.y - from.y) * t }, W.radius, strength / steps);
        }
      });
    }
  }

  // ---- chords ------------------------------------------------------------------------

  private chordFor(side: Side, finger: Finger, level: Level): Chord {
    const set = CONFIG.harmony.sets[this.chordSet];
    return buildChord(set[side][FINGERS.indexOf(finger)], this.key, level);
  }

  private chordOn(side: Side, finger: Finger, pos: Point): void {
    const chord = this.chordFor(side, finger, this.levels[side]);
    this.d.harmony.press(side, chord);
    this.d.overlay.addText(chord.name, pos, this.now);
  }

  /** The on-screen chord map: what each finger would play at the hand's current height. */
  private updateChordStrip(): void {
    const [lushAbove, plainBelow] = CONFIG.harmony.heightZones;
    const zone = (y: number): Level => (y < lushAbove ? 2 : y < plainBelow ? 1 : 0);
    const cells = {} as Record<Side, ChordCell[]>;
    for (const side of ['left', 'right'] as Side[]) {
      const hand = this.d.gestures.hands[side];
      // The level follows the hand's height (with a little hysteresis) and stays put during a pinch.
      const locked = CONFIG.harmony.sets[this.chordSet].level;
      if (locked !== undefined) {
        this.levels[side] = locked;
      } else if (hand.present && !hand.pinch) {
        const lo = zone(hand.palm.y + 0.03);
        const hi = zone(hand.palm.y - 0.03);
        if (this.levels[side] < lo || this.levels[side] > hi) this.levels[side] = zone(hand.palm.y);
      }
      cells[side] = FINGERS.map((finger) => {
        const chord = this.chordFor(side, finger, this.levels[side]);
        return { name: chord.name, roman: chord.roman, active: hand.present && hand.pinch === finger };
      });
    }
    this.d.hud.setChordStrip(cells.left, cells.right, this.levels.left, this.levels.right);
  }

  /** Speech: say this finger's word on this hand, and show it rising from the fingertip. */
  private say(side: Side, finger: Finger, pos: Point): void {
    const word = CONFIG.speech.words[side][FINGERS.indexOf(finger)];
    if (!word) return;
    speak(CONFIG.speech.pronounce[word] ?? word);
    this.d.overlay.addWord(word, side, pos, this.now);
  }

  private syncHud(): void {
    this.d.hud.setMode('Harmony · 和声');
    this.d.hud.setHarmony(CONFIG.harmony.sets[this.chordSet].name, keyName(this.key));
  }
}
