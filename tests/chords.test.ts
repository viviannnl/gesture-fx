import { describe, expect, it } from 'vitest';
import { buildChord, keyName, parseChord } from '../src/audio/chords';
import { CONFIG } from '../src/config';

const pcs = (notes: number[]) => [...new Set(notes.map((n) => n % 12))].sort((a, b) => a - b);

describe('chords', () => {
  it('names chords in C at each richness level', () => {
    expect(buildChord('I', 0, 0).name).toBe('C');
    expect(buildChord('I', 0, 1).name).toBe('Cmaj7');
    expect(buildChord('I', 0, 2).name).toBe('Cmaj9');
    expect(buildChord('ii', 0, 1).name).toBe('Dm7');
    expect(buildChord('iii', 0, 2).name).toBe('Em11');
    expect(buildChord('V', 0, 2).name).toBe('G9');
    expect(buildChord('vi', 0, 0).name).toBe('Am');
    expect(buildChord('bVII', 0, 0).name).toBe('B♭');
    expect(buildChord('Vsus', 0, 0).name).toBe('Gsus4');
    expect(buildChord('ii°', 0, 1).name).toBe('Dm7♭5');
    expect(buildChord('VI7', 0, 1).name).toBe('A7');
    expect(buildChord('IIadd', 0, 1).name).toBe('Dadd9');
  });

  it('shows roman numerals with proper accidentals', () => {
    expect(parseChord('bVII').roman).toBe('♭VII');
    expect(parseChord('IIadd').roman).toBe('II');
    expect(parseChord('Vsus').roman).toBe('Vsus');
  });

  it('contains exactly the right pitch classes', () => {
    const c = buildChord('I', 0, 1); // Cmaj7 = C E G B
    expect(pcs([c.bass, ...c.pad])).toEqual([0, 4, 7, 11]);
    const d = buildChord('ii', 0, 2); // Dm9 = D F A C E
    expect(pcs([d.bass, ...d.pad])).toEqual([0, 2, 4, 5, 9]);
  });

  it('transposes with the key and spells sharp keys with sharps', () => {
    expect(buildChord('I', 7, 1).name).toBe('Gmaj7');
    expect(buildChord('iii', 2, 0).name).toBe('F♯m');
    expect(buildChord('IV', 5, 0).name).toBe('B♭');
    expect(keyName(3)).toBe('E♭');
    expect(buildChord('I', 7, 0).bass % 12).toBe(7);
  });

  it('keeps the bass low and the upper voices inside one octave', () => {
    for (const set of CONFIG.harmony.sets) {
      for (const symbol of [...set.left, ...set.right]) {
        for (const level of [0, 1, 2] as const) {
          for (let key = 0; key < 12; key++) {
            const c = buildChord(symbol, key, level);
            expect(c.bass).toBeGreaterThanOrEqual(33);
            expect(c.bass).toBeLessThanOrEqual(44);
            const upper = c.pad.filter((n) => n >= 55);
            expect(Math.max(...upper) - Math.min(...upper)).toBeLessThan(12);
            expect(c.sparkle.length).toBeGreaterThanOrEqual(3);
          }
        }
      }
    }
  });

  it('holds common tones between related chords (voice leading)', () => {
    const c = buildChord('I', 0, 0).pad; // C E G
    const am = buildChord('vi', 0, 0).pad; // A C E
    expect(c.filter((n) => am.includes(n)).length).toBeGreaterThanOrEqual(2);
  });

  it('plays the Ditto loop as on the record', () => {
    const ditto = CONFIG.harmony.sets.find((s) => s.name.startsWith('Ditto'))!;
    const names = (hand: string[]) => hand.map((sym) => buildChord(sym, ditto.key!, ditto.level!).name);
    expect(names(ditto.left)).toEqual(['Dmaj7', 'C♯m7', 'F♯m7', 'Bm7']);
    expect(names(ditto.right)).toEqual(['E7', 'Amaj7', 'Dmaj7', 'F♯m7']);
  });

  it('rejects nonsense symbols', () => {
    expect(() => parseChord('Xyz')).toThrow();
  });
});
