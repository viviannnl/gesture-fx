// The chord instrument: pinches hold chords played by three layers (warm pad, soft
// electric-piano strum, bass) through chorus, echo and a long reverb.

import * as Tone from 'tone';
import { CONFIG } from '../config';
import type { Side } from '../tracking/hands';
import type { Chord } from './chords';
import { masterOut } from './sfx';

interface Held {
  side: Side;
  chord: Chord;
}

const note = (midi: number) => Tone.Frequency(midi, 'midi').toNote();

export class Harmony {
  /** Gentle high notes while a chord is held. */
  arpeggio = CONFIG.harmony.arpeggio;

  private pad: Tone.PolySynth;
  private keys: Tone.PolySynth<Tone.FMSynth>;
  private bass: Tone.Synth;
  private meter: Tone.Meter;
  /** Chords being pinched, oldest first; the last one is the one sounding. */
  private held: Held[] = [];
  private padNotes = new Set<number>();
  private bassOn = false;
  private arpNext = 0;
  private arpStep = 0;

  constructor() {
    const H = CONFIG.harmony;
    // Everything -> gentle compressor -> master. A long, dark reverb sits beside the dry signal.
    const glue = new Tone.Compressor({ threshold: -20, ratio: 3, attack: 0.03, release: 0.3 }).connect(masterOut());
    const bus = new Tone.Gain(1).connect(glue);
    const reverb = new Tone.Reverb({ decay: H.reverbDecaySec, preDelay: 0.03, wet: 1 }).connect(glue);
    const reverbTone = new Tone.Filter({ type: 'lowpass', frequency: 4500 }).connect(reverb);
    bus.connect(new Tone.Gain(H.reverbSend).connect(reverbTone));
    this.meter = new Tone.Meter({ normalRange: true, smoothing: 0.85 });
    glue.connect(this.meter);

    // Layer 1: warm pad. Detuned saws, low-passed, with the filter drifting slowly so
    // a held chord keeps moving, then a wide chorus.
    const padFilter = new Tone.Filter({ type: 'lowpass', frequency: 1100, Q: 0.6, rolloff: -24 });
    new Tone.LFO({ frequency: 0.11, min: 750, max: 1700 }).start().connect(padFilter.frequency);
    const chorus = new Tone.Chorus({ frequency: 0.5, delayTime: 4.5, depth: 0.6, spread: 180, wet: 0.6 }).start();
    this.pad = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'fatsawtooth', count: 3, spread: 20 },
      envelope: { attack: 0.45, decay: 0.8, sustain: 0.8, release: H.padReleaseSec },
      volume: -25,
    }).chain(padFilter, chorus, bus);
    // Long release tails overlap during quick chord changes, so allow plenty of voices.
    this.pad.maxPolyphony = 64;

    // Layer 2: soft electric-piano strum, with stereo tremolo and a ping-pong echo.
    const tremolo = new Tone.Tremolo({ frequency: 3.1, depth: 0.3, spread: 180 }).start().connect(bus);
    const echo = new Tone.PingPongDelay({ delayTime: 0.36, feedback: 0.35, wet: 1 }).connect(bus);
    tremolo.connect(new Tone.Gain(0.24).connect(echo));
    this.keys = new Tone.PolySynth(Tone.FMSynth, {
      harmonicity: 2,
      modulationIndex: 1.3,
      oscillator: { type: 'sine' },
      modulation: { type: 'sine' },
      envelope: { attack: 0.004, decay: 1.8, sustain: 0.12, release: 2.4 },
      modulationEnvelope: { attack: 0.002, decay: 0.45, sustain: 0.1, release: 1.2 },
      volume: -13,
    }).connect(tremolo);
    this.keys.maxPolyphony = 64;

    // Layer 3: a round bass on the root.
    const bassFilter = new Tone.Filter({ type: 'lowpass', frequency: 420 }).connect(bus);
    this.bass = new Tone.Synth({
      oscillator: { type: 'triangle' },
      portamento: 0.06,
      envelope: { attack: 0.05, decay: 0.5, sustain: 0.75, release: 2.0 },
      volume: -13,
    }).connect(bassFilter);
  }

  /** Current output level, 0..1 (shown in the debug panel). */
  get level(): number {
    const v = this.meter.getValue();
    return Math.min(1, (Array.isArray(v) ? v[0] : v) * 5);
  }

  /** The chord sounding now, if any. */
  get current(): Chord | null {
    return this.held.length ? this.held[this.held.length - 1].chord : null;
  }

  /** A hand pinched: its chord takes over (the newest pinch always wins). */
  press(side: Side, chord: Chord): void {
    this.held = this.held.filter((h) => h.side !== side);
    this.held.push({ side, chord });
    this.sound(chord, true);
  }

  /** A hand let go. If the other hand is still pinching, its chord comes back. */
  release(side: Side): void {
    const wasCurrent = this.held[this.held.length - 1]?.side === side;
    this.held = this.held.filter((h) => h.side !== side);
    if (!wasCurrent) return;
    const back = this.current;
    if (back) this.sound(back, false);
    else this.silence();
  }

  /** Call every frame: plays the arpeggio over a held chord. */
  update(): void {
    const chord = this.current;
    if (!chord || !this.arpeggio) return;
    const now = Tone.now();
    if (now < this.arpNext) return;
    this.arpNext = Math.max(this.arpNext, now - 0.05) + CONFIG.harmony.arpeggioSec;
    // Climb the chord, with the lowest note repeated an octave up at the top.
    const notes = [...chord.sparkle, chord.sparkle[0] + 12];
    const midi = notes[this.arpStep % notes.length] + (Math.random() < 0.12 ? 12 : 0);
    this.arpStep += Math.random() < 0.2 ? 2 : 1;
    try {
      this.keys.triggerAttackRelease(note(midi), 0.5, now, 0.14 + Math.random() * 0.1);
    } catch (err) {
      console.debug('arp skipped', err);
    }
  }

  private sound(chord: Chord, strum: boolean): void {
    try {
      const now = Tone.now();
      // Legato: notes shared with the previous chord keep ringing; only the others change.
      const next = new Set(chord.pad);
      const off = [...this.padNotes].filter((n) => !next.has(n));
      const on = chord.pad.filter((n) => !this.padNotes.has(n));
      if (off.length) this.pad.triggerRelease(off.map(note), now);
      on.forEach((n, i) => this.pad.triggerAttack(note(n), now + i * 0.02, 0.8));
      this.padNotes = next;

      if (this.bassOn) this.bass.setNote(note(chord.bass), now);
      else this.bass.triggerAttack(note(chord.bass), now);
      this.bassOn = true;

      if (strum) {
        const strummed = [...chord.pad.slice(1), chord.sparkle[chord.sparkle.length - 1]];
        strummed.forEach((n, i) =>
          this.keys.triggerAttackRelease(note(n), 1.6, now + i * CONFIG.harmony.strumSec, 0.5 - i * 0.03),
        );
      }
      this.arpStep = 0;
      this.arpNext = now + CONFIG.harmony.arpeggioSec * 3;
    } catch (err) {
      console.debug('chord skipped', err);
    }
  }

  private silence(): void {
    try {
      this.pad.releaseAll();
      if (this.bassOn) this.bass.triggerRelease();
    } catch (err) {
      console.debug('release skipped', err);
    }
    this.padNotes.clear();
    this.bassOn = false;
  }

  stopAll(): void {
    this.held = [];
    this.silence();
  }
}
