import * as Tone from 'tone';
import { CONFIG } from '../config';
import { masterOut } from './sfx';

// Words play from clips recorded ahead of time (public/speech/<word>.wav, made by
// scripts/make-speech.sh) through Web Audio, which works wherever the sound effects do.
// speechSynthesis is only the fallback for words without a clip; in some browsers it stays silent.

const clips = new Map<string, AudioBuffer>();
/** When the last queued clip ends (audio-context seconds), so words follow instead of overlapping. */
let clipEnd = 0;
let lastSource: Tone.ToneBufferSource | null = null;

/** Fetch and decode the clips for these spoken words. Missing files just fall back to TTS. */
export async function loadSpeechClips(words: string[]): Promise<void> {
  const ctx = Tone.getContext().rawContext as AudioContext;
  await Promise.all(
    [...new Set(words)].filter(Boolean).map(async (w) => {
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}speech/${encodeURIComponent(w.toLowerCase())}.wav`);
        if (!res.ok) return;
        clips.set(w, await ctx.decodeAudioData(await res.arrayBuffer()));
      } catch (err) {
        console.debug('no speech clip for', w, err);
      }
    }),
  );
  console.info('[speech] clips:', [...clips.keys()].join(', ') || 'none (using browser voice)');
}

/** Play a recorded word: right away, or straight after the one still playing. If words pile up
 *  more than ~0.8 s ahead, the backlog is cut and this one starts now. */
function playClip(buffer: AudioBuffer): void {
  const now = Tone.now();
  let at = Math.max(now, clipEnd - 0.06);
  if (at - now > 0.8) {
    lastSource?.stop(now);
    at = now;
  }
  const rate = CONFIG.speech.rate;
  const src = new Tone.ToneBufferSource(buffer).connect(masterOut());
  src.playbackRate.value = rate;
  src.start(at);
  lastSource = src;
  clipEnd = at + buffer.duration / rate;
}


// Chrome's speechSynthesis has several quirks this works around:
// - speak() straight after cancel() is often dropped, so a word waits a tick after a cancel;
// - the queue can get stuck "paused", so resume() is called before every speak();
// - an utterance can be garbage-collected mid-speech (and go silent), so the current one is kept;
// - with no voice set it may pick the system voice (e.g. Chinese) and read English badly or not
//   at all, so an English voice is chosen explicitly once the voice list loads.

let voice: SpeechSynthesisVoice | null = null;
let current: SpeechSynthesisUtterance | null = null;
const alive = new Set<SpeechSynthesisUtterance>(); // queued utterances, kept from GC
let pendingTimer = 0;

function pickVoice(): void {
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return;
  const lang = CONFIG.speech.lang.toLowerCase();
  const base = lang.split('-')[0];
  const english = voices.filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(base));
  voice =
    // Samantha (macOS) first; Google's network voices go silent offline and cut out after ~15 s.
    english.find((v) => /samantha/i.test(v.name)) ??
    english.find((v) => v.lang.toLowerCase().replace('_', '-') === lang && v.localService) ??
    english.find((v) => v.lang.toLowerCase().replace('_', '-') === lang) ??
    english[0] ??
    null;
  console.info('[speech] voice:', voice?.name ?? 'browser default', `(${voices.length} voices)`);
}

if ('speechSynthesis' in window) {
  pickVoice();
  window.speechSynthesis.addEventListener?.('voiceschanged', pickVoice);
}

function utter(text: string): void {
  const synth = window.speechSynthesis;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = CONFIG.speech.lang;
  if (voice) u.voice = voice;
  u.rate = CONFIG.speech.rate;
  u.pitch = CONFIG.speech.pitch;
  u.volume = 1;
  u.onend = () => {
    alive.delete(u);
  };
  u.onerror = (e) => {
    alive.delete(u);
    if (e.error !== 'interrupted' && e.error !== 'canceled') console.warn('speech error:', e.error, text);
  };
  current = u;
  alive.add(u);
  synth.resume();
  synth.speak(u);
}

/** Words still to finish (speaking or waiting) before a new pinch flushes the queue. Each word
 *  takes about 0.4 to 0.9 s, so 3 lets a whole phrase play while keeping the lag short. */
const MAX_BACKLOG = 3;

/** Speak a word: its recorded clip if there is one, else the browser's voice. Words queue so a phrase plays in full;
 *  if pinches run far ahead of the voice the backlog is dropped and the newest word starts. */
export function speak(text: string): void {
  const clip = clips.get(text);
  if (clip) {
    try {
      playClip(clip);
      return;
    } catch (err) {
      console.debug('clip failed, using browser voice', err);
    }
  }
  if (!('speechSynthesis' in window)) return;
  const synth = window.speechSynthesis;
  clearTimeout(pendingTimer);
  if (!synth.speaking && !synth.pending) alive.clear();
  if (alive.size >= MAX_BACKLOG) {
    alive.clear();
    synth.cancel();
    pendingTimer = window.setTimeout(() => utter(text), 60);
    return;
  }
  utter(text);
}

/** Speech must be unlocked inside a user gesture (Safari, and Chrome's autoplay policy). */
export function primeSpeech(): void {
  if (!('speechSynthesis' in window)) return;
  pickVoice();
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  current = u;
  window.speechSynthesis.speak(u);
}

/** For the debug console: what the synthesiser is doing. */
export function speechState(): { clips: string[]; voice: string | null; voices: number; speaking: boolean; pending: boolean; paused: boolean; last: string | null } {
  const s = window.speechSynthesis;
  return { clips: [...clips.keys()], voice: voice?.name ?? null, voices: s.getVoices().length, speaking: s.speaking, pending: s.pending, paused: s.paused, last: current?.text ?? null };
}
