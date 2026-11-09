/**
 * Chord parsing has exactly one right answer, so this is where tests
 * actually settle something.
 *
 * Everything else about a sound is a matter of taste that only an ear can
 * judge. A♯7 is A♯, D, F, G♯ whatever anybody thinks of it.
 */

import { describe, expect, it } from '@jest/globals';
import {
  CHORD_QUALITIES,
  PROGRESSIONS,
  chordForNumeral,
  chordNotes,
  getProgression,
  noteName,
  parseChord,
  parseKey,
  realiseProgression,
} from '../index';

/** Names rather than numbers, so a failure is readable. */
const names = (midi: number[]) => midi.map(noteName);

describe('parseChord', () => {
  it('reads the user’s example', () => {
    const chord = parseChord('A#7');
    expect(chord?.root).toBe(10);
    expect(chord?.quality.label).toBe('Dominant 7th');
    expect(names(chordNotes(chord!, { octave: 3 }))).toEqual([
      'A#3',
      'D4',
      'F4',
      'G#4',
    ]);
  });

  it('matches the longest suffix, not the first', () => {
    // The bug this prevents: 'm7b5' read as 'm' plus junk, which parses
    // and sounds like the wrong chord.
    expect(parseChord('Dm7b5')?.quality.label).toBe('Half Diminished');
    expect(parseChord('Dm7')?.quality.label).toBe('Minor 7th');
    expect(parseChord('Dm')?.quality.label).toBe('Minor');
    expect(parseChord('Dmaj7')?.quality.label).toBe('Major 7th');
    expect(parseChord('D7sus4')?.quality.label).toBe('Dominant 7th Suspended');
  });

  it('keeps b meaning flat while ignoring case elsewhere', () => {
    expect(parseChord('Cb')?.root).toBe(11);
    expect(parseChord('CMaj7')?.quality.label).toBe('Major 7th');
    expect(parseChord('cmaj7')?.root).toBe(0);
    // Bb is B flat, not B with a bass note.
    expect(parseChord('Bb')?.root).toBe(10);
  });

  it('accepts unicode accidentals and jazz shorthand', () => {
    expect(parseChord('E♭maj7')?.root).toBe(3);
    expect(parseChord('C♯m7')?.root).toBe(1);
    expect(parseChord('Dø')?.quality.label).toBe('Half Diminished');
    expect(parseChord('CΔ')?.quality.label).toBe('Major 7th');
    expect(parseChord('A-7')?.quality.label).toBe('Minor 7th');
  });

  it('puts a slash bass below the chord', () => {
    const notes = chordNotes(parseChord('C/G')!, { octave: 4 });
    expect(names(notes)[0]).toBe('G3');
    expect(names(notes)).toContain('C4');
  });

  it('returns undefined rather than guessing', () => {
    expect(parseChord('')).toBeUndefined();
    expect(parseChord('H7')).toBeUndefined();
    expect(parseChord('Cmaj99')).toBeUndefined();
    expect(parseChord('wat')).toBeUndefined();
    expect(parseChord('C/H')).toBeUndefined();
  });

  it('round-trips every quality in the table', () => {
    for (const quality of CHORD_QUALITIES) {
      for (const written of [quality.name, ...quality.aliases]) {
        const parsed = parseChord(`C${written}`);
        expect(parsed?.quality.intervals).toEqual(quality.intervals);
      }
    }
  });

  it('has no two qualities with the same written form', () => {
    const written = CHORD_QUALITIES.flatMap((quality) => [
      quality.name,
      ...quality.aliases,
    ]);
    expect(new Set(written).size).toBe(written.length);
  });
});

describe('voicings', () => {
  const chord = parseChord('Dm9')!;

  it('stacks close voicing as written', () => {
    expect(names(chordNotes(chord, { octave: 4, voicing: 'close' }))).toEqual([
      'D4',
      'F4',
      'A4',
      'C5',
      'E5',
    ]);
  });

  it('drops the root and fifth for a rootless voicing', () => {
    const notes = names(chordNotes(chord, { octave: 4, voicing: 'rootless' }));
    expect(notes).not.toContain('D4'); // root
    expect(notes).not.toContain('A4'); // fifth
    expect(notes).toEqual(['F4', 'C5', 'E5']);
  });

  it('puts the root an octave down for a spread voicing', () => {
    expect(names(chordNotes(chord, { octave: 4, voicing: 'spread' }))[0]).toBe(
      'D3'
    );
  });

  it('never returns an empty voicing', () => {
    for (const quality of CHORD_QUALITIES) {
      for (const voicing of ['close', 'spread', 'rootless', 'shell'] as const) {
        const notes = chordNotes(parseChord(`C${quality.name}`)!, { voicing });
        expect(notes.length).toBeGreaterThan(0);
      }
    }
  });

  it('returns notes sorted and unique', () => {
    for (const quality of CHORD_QUALITIES) {
      const notes = chordNotes(parseChord(`G${quality.name}`)!);
      expect(notes).toEqual([...new Set(notes)].sort((a, b) => a - b));
    }
  });
});

describe('progressions', () => {
  it('reads a numeral in a key', () => {
    // ii-V-I in F: Gm7, C7, Fmaj7.
    const tonic = parseKey('F')!;
    expect(chordForNumeral('iim7', tonic)?.root).toBe(7); // G
    expect(chordForNumeral('V7', tonic)?.root).toBe(0); // C
    expect(chordForNumeral('Imaj7', tonic)?.root).toBe(5); // F
  });

  it('takes minor from the case when no quality is written', () => {
    expect(chordForNumeral('ii', 0)?.quality.label).toBe('Minor');
    expect(chordForNumeral('IV', 0)?.quality.label).toBe('Major');
    // An explicit suffix wins over the case.
    expect(chordForNumeral('iimaj7', 0)?.quality.label).toBe('Major 7th');
  });

  it('handles flat and sharp degrees', () => {
    expect(chordForNumeral('bVII7', 0)?.root).toBe(10);
    expect(chordForNumeral('#iv', 0)?.root).toBe(6);
  });

  it('realises ii-V-I in F as the chords a player would read', () => {
    const steps = realiseProgression(getProgression('ii-V-I')!, parseKey('F')!);
    expect(steps.map((step) => step.chord.root)).toEqual([7, 0, 5]);
    expect(steps.map((step) => step.beats)).toEqual([4, 4, 8]);
  });

  it('repeats a single beat value across every chord', () => {
    const blues = realiseProgression(getProgression('blues')!, 0);
    expect(blues).toHaveLength(12);
    expect(blues.every((step) => step.beats === 4)).toBe(true);
  });

  it('realises every stored progression in every key', () => {
    for (const progression of PROGRESSIONS) {
      for (let tonic = 0; tonic < 12; tonic++) {
        const steps = realiseProgression(progression, tonic);
        // Every numeral has to resolve. A silently dropped chord would
        // shorten the progression instead of failing.
        expect(steps).toHaveLength(progression.numerals.length);
        for (const step of steps) {
          expect(chordNotes(step.chord).length).toBeGreaterThan(1);
        }
      }
    }
  });

  it('finds a progression by name or label', () => {
    expect(getProgression('blues')?.numerals).toHaveLength(12);
    expect(getProgression('12-Bar Blues')?.name).toBe('blues');
    expect(getProgression('nope')).toBeUndefined();
  });
});
