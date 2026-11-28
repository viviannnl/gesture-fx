// Synthesised sound effects (no audio files). Call only after Tone.start().

import * as Tone from 'tone';
import { CONFIG } from '../config';

let output: Tone.Gain | null = null;
let reverb: Tone.Reverb | null = null;

/** Shared master chain: everything -> limiter -> speakers. */
export function masterOut(): Tone.Gain {
  if (!output) {
    const limiter = new Tone.Limiter(-2).toDestination();
    output = new Tone.Gain(Tone.dbToGain(CONFIG.audio.masterDb)).connect(limiter);
  }
  return output;
}

/** Shared reverb send. */
export function reverbSend(): Tone.Reverb {
  if (!reverb) reverb = new Tone.Reverb({ decay: 3.5, wet: 1 }).connect(masterOut());
  return reverb;
}

/** Tone throws if a mono synth is retriggered at the same instant; sound is never worth a crash. */
function safe(fn: () => void): void {
  try {
    fn();
  } catch (err) {
    console.debug('sfx skipped', err);
  }
}

export class Sfx {
  private drop: Tone.Synth;
  private bell: Tone.PolySynth<Tone.FMSynth>;
  private noise: Tone.NoiseSynth;
  private noiseFilter: Tone.Filter;
  private thump: Tone.MembraneSynth;
  private chime: Tone.PolySynth;

  constructor() {
    const out = masterOut();
    const wet = reverbSend();

    this.drop = new Tone.Synth({
      oscillator: { type: 'sine' },
      envelope: { attack: 0.002, decay: 0.16, sustain: 0, release: 0.05 },
      volume: -4,
    }).connect(out);
    this.drop.connect(new Tone.Gain(0.35).connect(wet));

    this.bell = new Tone.PolySynth(Tone.FMSynth, {
      harmonicity: 3.01,
      modulationIndex: 8,
      envelope: { attack: 0.001, decay: 0.5, sustain: 0, release: 0.4 },
      modulationEnvelope: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.2 },
      volume: -14,
    }).connect(out);
    this.bell.connect(new Tone.Gain(0.5).connect(wet));

    this.noiseFilter = new Tone.Filter({ type: 'bandpass', frequency: 800, Q: 1.2 }).connect(out);
    this.noiseFilter.connect(new Tone.Gain(0.3).connect(wet));
    this.noise = new Tone.NoiseSynth({
      noise: { type: 'pink' },
      envelope: { attack: 0.03, decay: 0.3, sustain: 0, release: 0.1 },
      volume: -8,
    }).connect(this.noiseFilter);

    this.thump = new Tone.MembraneSynth({ pitchDecay: 0.06, octaves: 5, volume: -8 }).connect(out);

    this.chime = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'triangle' },
      envelope: { attack: 0.005, decay: 0.3, sustain: 0.1, release: 0.6 },
      volume: -14,
    }).connect(out);
    this.chime.connect(new Tone.Gain(0.5).connect(wet));
  }

  /** Water drop: a short sine that swoops upward. */
  drip(): void {
    safe(() => {
      const now = Tone.now();
      const base = 420 + Math.random() * 220;
      this.drop.triggerAttackRelease(base, 0.14, now);
      this.drop.frequency.exponentialRampToValueAtTime(base * 2.6, now + 0.1);
    });
  }

  /** Effect switched. */
  ding(): void {
    safe(() => {
      const now = Tone.now();
      this.bell.triggerAttackRelease('E6', 0.3, now);
      this.bell.triggerAttackRelease('A6', 0.4, now + 0.07);
    });
  }

  /** Hearts: a quick, soft twinkle up a major chord; `soft` = lower and slower, for clouds. */
  sparkle(soft = false): void {
    safe(() => {
      const now = Tone.now();
      const notes = soft ? ['F5', 'A5', 'C6', 'E6'] : ['C6', 'E6', 'G6', 'C7'];
      const gap = soft ? 0.09 : 0.045;
      notes.forEach((n, i) => this.bell.triggerAttackRelease(n, soft ? 0.5 : 0.25, now + i * gap, (soft ? 0.35 : 0.5) - i * 0.06));
    });
  }

  /** Background switched: rising filtered noise. */
  swish(): void {
    this.sweep(400, 5000, 0.35);
  }

  /** Particle burst: falling noise plus a low thump. */
  whoosh(): void {
    this.sweep(4500, 250, 0.45);
    safe(() => this.thump.triggerAttackRelease('C2', 0.2, Tone.now() + 0.01));
  }

  freeze(on: boolean): void {
    safe(() => this.thump.triggerAttackRelease(on ? 'A1' : 'E2', 0.25));
    safe(() => this.bell.triggerAttackRelease(on ? 'C5' : 'G5', 0.3));
  }

  modeChime(modeIndex: number): void {
    const arps = [
      ['C5', 'E5', 'G5'],
      ['D5', 'G5', 'B5'],
      ['A4', 'C5', 'E5', 'A5'],
    ];
    safe(() => {
      const now = Tone.now();
      arps[modeIndex % arps.length].forEach((n, i) => this.chime.triggerAttackRelease(n, 0.25, now + i * 0.08));
    });
  }

  private sweep(from: number, to: number, seconds: number): void {
    safe(() => {
      const now = Tone.now();
      this.noiseFilter.frequency.cancelScheduledValues(now);
      this.noiseFilter.frequency.setValueAtTime(from, now);
      this.noiseFilter.frequency.exponentialRampToValueAtTime(to, now + seconds);
      this.noise.triggerAttackRelease(seconds, now);
    });
  }
}
