import { describe, expect, it, vi } from 'vitest';

vi.mock('tone', () => ({}));
import { BreathGate, breathFeatures } from '../src/audio/breath';
import { CONFIG } from '../src/config';

const RATE = 48000;
const N = 2048;

/** Naive DFT magnitude in dB, like AnalyserNode.getFloatFrequencyData (N/2 bins). */
function spectrumDb(x: Float32Array): Float32Array {
  const out = new Float32Array(N / 2);
  for (let k = 0; k < N / 2; k++) {
    let re = 0;
    let im = 0;
    for (let n = 0; n < N; n++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (N - 1)); // Hann window
      re += x[n] * w * Math.cos((2 * Math.PI * k * n) / N);
      im -= x[n] * w * Math.sin((2 * Math.PI * k * n) / N);
    }
    out[k] = 20 * Math.log10(Math.hypot(re, im) / N + 1e-12);
  }
  return out;
}

function noise(amp: number, seed = 1): Float32Array {
  let s = seed;
  const x = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    s = (s * 16807) % 2147483647;
    x[i] = (s / 2147483647 - 0.5) * 2 * amp;
  }
  return x;
}

/** Breath on a laptop mic: rumble-heavy (integrated, "brown") noise. */
function rumble(amp: number, seed = 1): Float32Array {
  const w = noise(1, seed);
  const x = new Float32Array(N);
  let v = 0;
  let peak = 1e-9;
  for (let i = 0; i < N; i++) {
    v = v * 0.995 + w[i];
    x[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  for (let i = 0; i < N; i++) x[i] = (x[i] / peak) * amp;
  return x;
}

/** A voiced sound: a few harmonics of `f0`, like a sung or spoken vowel. */
function voice(amp: number, f0 = 180): Float32Array {
  const x = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let v = 0;
    for (let h = 1; h <= 5; h++) v += Math.sin((2 * Math.PI * f0 * h * i) / RATE) / h;
    x[i] = v * amp * 0.5;
  }
  return x;
}

const feat = (x: Float32Array) => breathFeatures(x, spectrumDb(x), RATE);

describe('breath features', () => {
  it('breath-like noise has no pitch, a voice does', () => {
    expect(feat(noise(0.3)).voicing).toBeLessThan(0.3);
    expect(feat(rumble(0.1, 5)).voicing).toBeLessThan(0.3);
    expect(feat(voice(0.3)).voicing).toBeGreaterThan(0.7);
    expect(feat(voice(0.3, 120)).voicing).toBeGreaterThan(0.7);
  });

  it('rms follows loudness', () => {
    expect(feat(noise(0.3)).rms).toBeGreaterThan(feat(noise(0.03)).rms * 5);
  });
});

describe('breath gate', () => {
  const run = (gate: BreathGate, x: Float32Array, ms: number) => {
    const f = feat(x);
    for (let t = 0; t < ms; t += 16) gate.update(f, 16);
  };

  it('turns on for sustained loud noise, only after onMs', () => {
    const gate = new BreathGate();
    run(gate, noise(0.004), 4000); // quiet room (past the warm-up)
    run(gate, noise(0.3, 7), CONFIG.mirror.mic.onMs - 40);
    expect(gate.on).toBe(false);
    run(gate, noise(0.3, 7), 80);
    expect(gate.on).toBe(true);
    run(gate, noise(0.3, 7), 300);
    expect(gate.strength).toBeGreaterThan(0.3);
  });

  it('ignores everything for the warm-up, and learns the room meanwhile', () => {
    const gate = new BreathGate();
    run(gate, noise(0.02, 6), CONFIG.mirror.mic.warmupS * 1000 - 100); // noisy start
    expect(gate.on).toBe(false);
    expect(gate.floor).toBeGreaterThan(0.008);
    run(gate, noise(0.02, 6), 1000); // same room noise after warm-up: still not breath
    expect(gate.on).toBe(false);
  });

  it('a gentle breath in a quiet room is enough (room ~0.001 rms, breath ~0.02)', () => {
    const gate = new BreathGate();
    run(gate, noise(0.0017), 4000); // rms ~0.001
    run(gate, rumble(0.06, 4), 400); // rumble, rms a few hundredths
    expect(feat(rumble(0.06, 4)).rms).toBeLessThan(0.035);
    expect(gate.on).toBe(true);
    expect(gate.strength).toBeGreaterThan(0.4);
  });

  it('ignores a loud voice and a quiet room', () => {
    const gate = new BreathGate();
    run(gate, noise(0.004), 4000);
    run(gate, voice(0.4), 1000);
    expect(gate.on).toBe(false);
    run(gate, noise(0.005, 3), 1000);
    expect(gate.on).toBe(false);
  });

  it('stays on through a short dip, turns off after offMs', () => {
    const gate = new BreathGate();
    run(gate, noise(0.004), 4000);
    run(gate, noise(0.3, 9), 500);
    run(gate, noise(0.004, 5), CONFIG.mirror.mic.offMs - 60);
    expect(gate.on).toBe(true);
    run(gate, noise(0.004, 5), 120);
    expect(gate.on).toBe(false);
  });

  it('a noisier room raises the floor, so its noise is not breath', () => {
    const gate = new BreathGate();
    run(gate, noise(0.03, 2), 15000); // fan / traffic, steady
    expect(gate.floor).toBeGreaterThan(0.01);
    expect(gate.on).toBe(false);
  });
});
