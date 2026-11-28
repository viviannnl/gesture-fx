// Chord theory, with no audio in it (unit-tested).
//
// A chord is written as a roman numeral relative to the key: "I", "vi", "bVII", "Vsus",
// "ii°", "VI7", "IIadd". Upper case is major, lower case minor. Each chord comes in three
// richness levels (plain triad, seventh, lush ninth/eleventh), chosen by hand height.
//
// Voicing follows two rules that make block chords sound smooth:
//   1. the bass plays the root, low;
//   2. the other notes are packed into one fixed octave window, so going from chord to
//      chord the shared notes stay put and the rest move by a step or two (voice leading).

export type Level = 0 | 1 | 2;
type Family = 'maj' | 'min' | 'min11' | 'dom' | 'sus' | 'dim' | 'add';

const FAMILIES: Record<Family, { suffix: string; intervals: number[] }[]> = {
  maj: [
    { suffix: '', intervals: [0, 4, 7] },
    { suffix: 'maj7', intervals: [0, 4, 7, 11] },
    { suffix: 'maj9', intervals: [0, 4, 7, 11, 14] },
  ],
  min: [
    { suffix: 'm', intervals: [0, 3, 7] },
    { suffix: 'm7', intervals: [0, 3, 7, 10] },
    { suffix: 'm9', intervals: [0, 3, 7, 10, 14] },
  ],
  // For minor chords whose ninth would leave the key (iii in major, v in minor).
  min11: [
    { suffix: 'm', intervals: [0, 3, 7] },
    { suffix: 'm7', intervals: [0, 3, 7, 10] },
    { suffix: 'm11', intervals: [0, 3, 7, 10, 17] },
  ],
  dom: [
    { suffix: '', intervals: [0, 4, 7] },
    { suffix: '7', intervals: [0, 4, 7, 10] },
    { suffix: '9', intervals: [0, 4, 7, 10, 14] },
  ],
  sus: [
    { suffix: 'sus4', intervals: [0, 5, 7] },
    { suffix: '7sus4', intervals: [0, 5, 7, 10] },
    { suffix: '9sus4', intervals: [0, 5, 7, 10, 14] },
  ],
  dim: [
    { suffix: 'dim', intervals: [0, 3, 6] },
    { suffix: 'm7♭5', intervals: [0, 3, 6, 10] },
    { suffix: 'm11♭5', intervals: [0, 3, 6, 10, 17] },
  ],
  add: [
    { suffix: '', intervals: [0, 4, 7] },
    { suffix: 'add9', intervals: [0, 4, 7, 14] },
    { suffix: '6/9', intervals: [0, 4, 7, 9, 14] },
  ],
};

const NUMERALS: Record<string, number> = { i: 0, ii: 2, iii: 4, iv: 5, v: 7, vi: 9, vii: 11 };
const FLAT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
/** Keys conventionally written with sharps. */
const SHARP_KEYS = new Set([2, 4, 7, 9, 11]);

/** Lowest note of the window the upper voices are packed into (55 = G3). */
const WINDOW_LOW = 55;

export interface ChordDef {
  /** Display form, e.g. "♭VII". */
  roman: string;
  /** Semitones from the key's tonic to the chord root. */
  semis: number;
  family: Family;
}

export interface Chord {
  /** e.g. "Dm9" */
  name: string;
  roman: string;
  /** MIDI notes. */
  bass: number;
  pad: number[];
  /** The pad notes an octave up, low to high, for strums and arpeggios. */
  sparkle: number[];
}

export function parseChord(symbol: string): ChordDef {
  const m = /^([b#]?)([ivIV]+)(°|sus|7|add)?$/.exec(symbol);
  const step = m ? NUMERALS[m[2].toLowerCase()] : undefined;
  if (!m || step === undefined) throw new Error(`Bad chord symbol "${symbol}"`);
  const [, accidental, numeral, suffix] = m;
  const minor = numeral === numeral.toLowerCase();
  const semis = (step + (accidental === 'b' ? -1 : accidental === '#' ? 1 : 0) + 12) % 12;

  let family: Family;
  if (suffix === '°') family = 'dim';
  else if (suffix === 'sus') family = 'sus';
  else if (suffix === 'add') family = 'add';
  else if (suffix === '7' || numeral === 'V') family = 'dom';
  else if (minor) family = !accidental && (numeral === 'iii' || numeral === 'v') ? 'min11' : 'min';
  else family = 'maj';

  const shown = suffix === 'add' ? '' : (suffix ?? '');
  return { roman: accidental.replace('b', '♭').replace('#', '♯') + numeral + shown, semis, family };
}

export function keyName(keyPc: number): string {
  return FLAT_NAMES[((keyPc % 12) + 12) % 12];
}

/** Build a playable chord. `keyPc` is the tonic's pitch class (0 = C). */
export function buildChord(symbol: string, keyPc: number, level: Level): Chord {
  const def = parseChord(symbol);
  const key = ((keyPc % 12) + 12) % 12;
  const rootPc = (key + def.semis) % 12;
  const { suffix, intervals } = FAMILIES[def.family][level];
  const names = SHARP_KEYS.has(key) ? SHARP_NAMES : FLAT_NAMES;

  // Bass: the root between A1 and G#2.
  let bass = 36 + rootPc;
  if (bass > 44) bass -= 12;

  // Upper voices: every chord tone folded into the window. Once there are four or more
  // tones the root is left to the bass (a "rootless" voicing), which keeps it from clumping.
  const tones = intervals.length >= 4 ? intervals.slice(1) : intervals;
  const upper = tones.map((iv) => {
    const pc = (rootPc + iv) % 12;
    return WINDOW_LOW + ((pc - WINDOW_LOW) % 12 + 12) % 12;
  });
  // An anchor root between the bass and the window.
  const anchor = bass + 12 >= 43 ? bass + 12 : bass + 24;
  const pad = [...new Set([anchor, ...upper])].sort((a, b) => a - b);
  const sparkle = [...new Set(upper)].sort((a, b) => a - b).map((n) => n + 12);

  return { name: names[rootPc] + suffix, roman: def.roman, bass, pad, sparkle };
}
