// Breath detection from the microphone, for the foggy mirror.
//
// Blowing (or breathing "haaa") at the screen reaches the mic as noise: much louder than the
// room, and with no pitch. Speech, singing and music have a pitch: the waveform repeats every
// period. So the gate asks for loud (relative to an adaptive noise floor) and unvoiced (no
// strong repeat in the autocorrelation), held for a moment, and lets go only after a pause.
// (Spectral flatness was tried first; on a laptop mic breath is mostly low-frequency rumble, so
// its spectrum is steep and its flatness hardly differs from speech.)
// It is a heuristic: a hiss or a fan close to the mic can still pass for breath.

import * as Tone from 'tone';
import { CONFIG } from '../config';

export interface BreathFeatures {
  /** Root mean square of the waveform, 0..1. */
  rms: number;
  /** Voicing: the strongest normalised autocorrelation at a pitch period (70-500 Hz), after
   *  flattening the spectrum. ~0-0.3 for breath and noise, 0.5-1 for a voice or an instrument. */
  voicing: number;
  /** Spectral flatness over the speech band, 0 (tone) .. 1 (white noise). Debug only. */
  flatness: number;
}

/** Pitch periods searched for voicing (Hz). */
const PITCH: [number, number] = [70, 500];

/** Strongest normalised autocorrelation over pitch lags, on a pre-emphasised copy (which flattens
 *  the rumble-heavy spectrum of breath, so plain noise doesn't look periodic). */
export function voicing(samples: Float32Array, sampleRate: number, scratch?: Float32Array): number {
  const n = samples.length;
  const x = scratch && scratch.length >= n ? scratch : new Float32Array(n);
  x[0] = 0;
  for (let i = 1; i < n; i++) x[i] = samples[i] - 0.97 * samples[i - 1];
  const minLag = Math.floor(sampleRate / PITCH[1]);
  const maxLag = Math.min(Math.ceil(sampleRate / PITCH[0]), Math.floor(n / 2));
  let best = 0;
  for (let lag = minLag; lag <= maxLag; lag += 2) {
    let xy = 0;
    let xx = 0;
    let yy = 0;
    for (let i = 0; i + lag < n; i++) {
      const a = x[i];
      const b = x[i + lag];
      xy += a * b;
      xx += a * a;
      yy += b * b;
    }
    const r = xy / Math.sqrt(xx * yy + 1e-12);
    if (r > best) best = r;
  }
  return best;
}

/** Band the flatness is measured over (Hz). Below it is mostly rumble, above it little energy. */
const BAND: [number, number] = [150, 6000];

/** Features from one block of samples and its spectrum (dB per bin, as AnalyserNode gives). */
export function breathFeatures(samples: Float32Array, spectrumDb: Float32Array, sampleRate: number, scratch?: Float32Array): BreathFeatures {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = Math.sqrt(sum / Math.max(1, samples.length));

  const binHz = sampleRate / 2 / spectrumDb.length;
  const lo = Math.max(1, Math.floor(BAND[0] / binHz));
  const hi = Math.min(spectrumDb.length - 1, Math.ceil(BAND[1] / binHz));
  let logSum = 0;
  let linSum = 0;
  let n = 0;
  for (let i = lo; i <= hi; i++) {
    // dB -> power, floored so silent bins don't send the geometric mean to zero.
    const p = Math.max(1e-12, Math.pow(10, spectrumDb[i] / 10));
    logSum += Math.log(p);
    linSum += p;
    n++;
  }
  const flatness = n > 0 && linSum > 0 ? Math.exp(logSum / n) / (linSum / n) : 0;
  return { rms, flatness, voicing: rms > 1e-4 ? voicing(samples, sampleRate, scratch) : 0 };
}

/** Turns features into "blowing or not" plus a 0..1 strength, with hysteresis. */
export class BreathGate {
  /** Room noise level (RMS). */
  floor = 0.002;
  on = false;
  /** 0..1, how hard: drives how fast fog builds. */
  strength = 0;
  /** Seconds the current breath has lasted (0 when off). */
  heldS = 0;
  private candidateMs = 0;
  private quietMs = 0;

  /** Time since the mic opened (ms). */
  private ageMs = 0;

  update(f: BreathFeatures, dtMs: number): void {
    const M = CONFIG.mirror.mic;
    // Warm-up: for the first seconds, only learn the room (quickly, up or down) and never
    // report breath. Right after the mic opens the floor isn't known yet, so ordinary room
    // noise used to pass for breath.
    this.ageMs += dtMs;
    if (this.ageMs < M.warmupS * 1000) {
      const k = 1 - Math.exp(-dtMs / 300);
      this.floor += (f.rms - this.floor) * k;
      this.on = false;
      this.strength = 0;
      this.heldS = 0;
      this.candidateMs = 0;
      return;
    }
    const threshold = Math.max(M.minRms, this.floor * M.floorRatio);
    const breathy = f.rms > threshold && f.voicing < M.maxVoicing;

    if (breathy) {
      this.candidateMs += dtMs;
      this.quietMs = 0;
    } else {
      this.candidateMs = 0;
      this.quietMs += dtMs;
    }
    if (!this.on && this.candidateMs >= M.onMs) this.on = true;
    if (this.on && this.quietMs >= M.offMs) this.on = false;

    // The floor follows the room only while nobody is blowing (and never jumps up fast).
    if (!this.on && !breathy) {
      const k = 1 - Math.exp(-dtMs / 1000 / M.floorTauS);
      this.floor += (Math.min(f.rms, this.floor * 2 + 1e-4) - this.floor) * k;
    }
    // Nobody breathes out for this long: a steady noise (a fan switched on) is the room now.
    if (this.on && this.heldS > M.maxBreathS) {
      const k = 1 - Math.exp(-dtMs / 1000);
      this.floor += (f.rms - this.floor) * k;
    }

    // Strength on a log scale: just over the threshold already fogs visibly (0.45),
    // ten times louder is full strength.
    const target = this.on ? Math.min(1, 0.45 + 0.55 * Math.log10(Math.max(1, f.rms / threshold))) : 0;
    this.strength += (target - this.strength) * (1 - Math.exp(-dtMs / 120));
    this.heldS = this.on ? this.heldS + dtMs / 1000 : 0;
  }
}

/** The microphone, analysed on Tone's audio context (never connected to the speakers). */
export class BreathMic {
  readonly gate = new BreathGate();
  private samples: Float32Array<ArrayBuffer>;
  private spectrum: Float32Array<ArrayBuffer>;
  private scratch: Float32Array<ArrayBuffer>;
  /** The latest features, for the debug panel. */
  last: BreathFeatures = { rms: 0, voicing: 0, flatness: 0 };
  private constructor(
    private stream: MediaStream,
    private analyser: AnalyserNode,
  ) {
    this.samples = new Float32Array(analyser.fftSize);
    this.spectrum = new Float32Array(analyser.frequencyBinCount);
    this.scratch = new Float32Array(analyser.fftSize);
  }

  /** Ask for the mic. Echo cancellation and noise suppression are off: they remove breath. */
  static async open(): Promise<BreathMic> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const ctx = Tone.getContext().rawContext as AudioContext;
    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048; // ~43 ms at 48 kHz: room for two periods of a low voice
    analyser.smoothingTimeConstant = 0.3;
    source.connect(analyser);
    return new BreathMic(stream, analyser);
  }

  /** Read the latest audio and update the gate. Call once per frame. */
  update(dtMs: number): BreathGate {
    this.analyser.getFloatTimeDomainData(this.samples);
    this.analyser.getFloatFrequencyData(this.spectrum);
    this.last = breathFeatures(this.samples, this.spectrum, this.analyser.context.sampleRate, this.scratch);
    this.gate.update(this.last, dtMs);
    return this.gate;
  }

  stop(): void {
    for (const t of this.stream.getTracks()) t.stop();
  }
}
