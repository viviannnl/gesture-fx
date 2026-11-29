// Wires gestures to actions, per focus (see CONFIG.focus):
//   frame    both hands frame part of the picture; that part gets the effect;
//            thumb touching pinky switches the effect
//   water    straightened fingers stir the water, a pinch drops a pebble
//   harmony  pinches play chords with both hands
//   speech   pinches say words ("I love you" / "so much"), the pinky bursts hearts
//   mirror   breath fogs the mirror, a pinch writes through the fog, a fist wipes it

import { CONFIG, FINGERS, FOCUS, type Finger } from './config';
import { buildChord, keyName, type Chord, type Level } from './audio/chords';
import type { Harmony } from './audio/harmony';
import type { Sfx } from './audio/sfx';
import type { BreathMic } from './audio/breath';
import type { MouthTracker } from './tracking/face';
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

  /** Mirror: the microphone (null = denied or not asked), manual fog (F / Breathe button),
   *  each hand's pen point while writing and palm while wiping, the mouse pen, hints shown. */
  private breath: BreathMic | null = null;
  /** Mirror: finds the mouth, where breath lands (null = unavailable). */
  mouth: MouthTracker | null = null;
  private manualFog = false;
  private manualHeldS = 0;
  private pen: Record<Side, Point | null> = { left: null, right: null };
  private penDown: Record<Side, boolean> = { left: false, right: false };
  private wipeAt: Record<Side, Point | null> = { left: null, right: null };
  private mouse: { pos: Point; wipe: boolean } | null = null;
  private hinted = { write: false };

  /** Mirror: is this hand writing (for the cursor)? */
  isWriting(side: Side): boolean {
    return this.penDown[side];
  }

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

    if (FOCUS === 'mirror') {
      // Everything happens in update(): breath, writing and wiping are continuous.
      d.hud.setMode('Mirror · 雾镜');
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
    else if (FOCUS === 'mirror') this.updateMirror(dt);
    else if (FOCUS === 'harmony') {
      this.d.harmony.update();
      this.updateChordStrip();
    } else if (FOCUS === 'frame') {
      this.updateFrame(dt, nowMs);
      this.pinkySwitch(nowMs);
    }
  }

  // ---- mirror ------------------------------------------------------------------------

  /** The microphone for breath, once (and if) it was granted. */
  setBreathMic(mic: BreathMic | null): void {
    this.breath = mic;
    this.d.hud.setBreath(mic ? 'idle' : 'off');
    this.d.hud.toast('Breathe on the mirror', mic ? 'blow toward the screen' : 'no microphone · hold F to fog it', 3200);
  }

  /** Hold to fog the mirror by hand (F key, Breathe button, or when there is no microphone). */
  setManualFog(on: boolean): void {
    this.manualFog = on;
  }

  /** Fog the whole mirror at once (G). */
  fogAll(): void {
    this.d.stage.fog.fogAll(0.9);
  }

  /** Wipe the whole mirror clean (R, or the Clear button). */
  clearMirror(): void {
    this.d.stage.fog.clear();
  }

  /** Mouse or touch: drag to write, with Shift (or a second button) to wipe. */
  pointer(kind: 'down' | 'move' | 'up', pos: Point, wipe = false): void {
    if (FOCUS !== 'mirror') return;
    const fog = this.d.stage.fog;
    const M = CONFIG.mirror;
    if (kind === 'up') {
      this.mouse = null;
      return;
    }
    if (kind === 'down') this.mouse = { pos, wipe };
    if (!this.mouse) return;
    if (this.mouse.wipe) fog.wipe(this.mouse.pos, pos, M.wipe.minRadius * 1.4, M.wipe.strength);
    else fog.write(this.mouse.pos, pos, M.write.width);
    this.mouse.pos = pos;
  }

  private updateMirror(dt: number): void {
    const M = CONFIG.mirror;
    const fog = this.d.stage.fog;

    // Breath: the microphone, or fog held by hand. The patch spreads the longer it lasts.
    let amount = 0;
    let heldS = 0;
    if (this.breath) {
      const gate = this.breath.update(dt * 1000);
      amount = gate.strength;
      heldS = gate.heldS;
      this.d.hud.setBreath(gate.on ? 'on' : 'idle');
    }
    if (this.manualFog) {
      this.manualHeldS += dt;
      amount = Math.max(amount, M.breath.manual);
      heldS = Math.max(heldS, this.manualHeldS);
    } else {
      this.manualHeldS = 0;
    }
    if (amount > 0.01) {
      const B = M.breath;
      const spread = Math.min(1, heldS / B.spreadS);
      let radius = B.radius[0] + (B.radius[1] - B.radius[0]) * spread;
      // On the mouth if a face was seen recently (bigger when the face is closer).
      let centre = B.centre;
      const mouth = this.mouth?.mouth;
      if (mouth && this.now - mouth.seenAt < 1500) {
        centre = { x: mouth.pos.x, y: mouth.pos.y + B.belowMouth };
        radius *= Math.min(B.faceScale[1], Math.max(B.faceScale[0], mouth.faceSize / B.faceSizeRef));
      }
      fog.breathe(centre, radius, amount * B.rate * dt);
    }

    // Hands: a fist wipes; thumb + index (only) writes. The pen has its own, stricter
    // thresholds (mirror.write.enter / exit), and a fist always wins.
    const W = M.write;
    for (const side of ['left', 'right'] as Side[]) {
      const hand = this.d.gestures.hands[side];
      if (!hand.present) {
        this.penDown[side] = false;
        this.pen[side] = null;
        this.wipeAt[side] = null;
        continue;
      }
      if (hand.fist) {
        this.penDown[side] = false;
        this.pen[side] = null;
        const at = { ...hand.palm };
        const radius = Math.max(M.wipe.minRadius, hand.size * M.wipe.radius);
        fog.wipe(this.wipeAt[side] ?? at, at, radius, M.wipe.strength);
        this.wipeAt[side] = at;
        continue;
      }
      this.wipeAt[side] = null;

      const dist = hand.pinchDist.index;
      if (this.penDown[side]) {
        if (dist > W.exit) this.penDown[side] = false;
      } else {
        // The index must be the finger touching the thumb, not just the nearest of several.
        const others = Math.min(hand.pinchDist.middle, hand.pinchDist.ring, hand.pinchDist.pinky);
        if (dist < W.enter && dist < others) this.penDown[side] = true;
      }
      if (!this.penDown[side] || hand.landmarks.length < 21) {
        this.pen[side] = null;
        continue;
      }
      const lm = hand.landmarks;
      const target = { x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 };
      const last = this.pen[side];
      const k = 1 - W.smoothing;
      const next = last ? { x: last.x + (target.x - last.x) * k, y: last.y + (target.y - last.y) * k } : target;
      fog.write(last ?? next, next, W.width);
      this.pen[side] = next;
    }

    // Once there is fog to play with, say how.
    if (!this.hinted.write && fog.totalAdded > 1.5) {
      this.hinted.write = true;
      this.d.hud.toast('Pinch to write', 'make a fist to wipe', 3200);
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
