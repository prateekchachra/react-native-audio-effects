import { describe, expect, it } from '@jest/globals';

import {
  PROGRESSIONS,
  chordNotes,
  noteName,
  parseKey,
  realiseProgression,
  voiceLead,
  voiceMovement,
  type Voicing,
} from '../index';

const VOICINGS: readonly Voicing[] = ['close', 'rootless', 'shell', 'spread'];

/** Play a progression through, with and without voice leading. */
function movementFor(
  progressionName: string,
  voicing: Voicing,
  key: number
): { led: number; raw: number } {
  const progression = PROGRESSIONS.find((p) => p.name === progressionName)!;
  const steps = realiseProgression(progression, key);
  let led = 0;
  let raw = 0;
  let previousLed: number[] | undefined;
  let previousRaw: number[] | undefined;

  for (const step of steps) {
    const bare = chordNotes(step.chord, { octave: 4, voicing });
    const placed = voiceLead(bare, previousLed);
    if (previousLed) led += voiceMovement(previousLed, placed);
    if (previousRaw) raw += voiceMovement(previousRaw, bare);
    previousLed = placed;
    previousRaw = bare;
  }
  return { led, raw };
}

describe('voice leading', () => {
  it('leaves the first chord alone', () => {
    const notes = [60, 64, 67, 71];
    expect(voiceLead(notes, undefined)).toEqual(notes);
    expect(voiceLead(notes, [])).toEqual(notes);
  });

  it('never changes which notes the chord is', () => {
    // The one thing it must not do. Moving a note by an octave is voice
    // leading; moving it by anything else is a different chord.
    const chord = [67, 70, 74, 77];
    const led = voiceLead(chord, [60, 64, 67]);
    const classes = (notes: readonly number[]) =>
      [...new Set(notes.map((note) => ((note % 12) + 12) % 12))].sort();
    expect(classes(led)).toEqual(classes(chord));
  });

  it('keeps the same number of notes, with no duplicates', () => {
    const led = voiceLead([67, 70, 74, 77], [60, 62, 64]);
    expect(led).toHaveLength(4);
    expect(new Set(led).size).toBe(4);
  });

  it('returns them in order', () => {
    const led = voiceLead([67, 70, 74, 77], [60, 64, 67]);
    expect([...led].sort((a, b) => a - b)).toEqual(led);
  });

  it('moves the hand less, on every progression and voicing', () => {
    // The property that matters, stated as a property rather than as a
    // number, so retuning a voicing cannot quietly break it.
    const worse: string[] = [];
    for (const progression of PROGRESSIONS) {
      for (const voicing of VOICINGS) {
        const { led, raw } = movementFor(progression.name, voicing, 5);
        if (led > raw) {
          worse.push(`${progression.name}/${voicing}: ${raw} -> ${led}`);
        }
      }
    }
    expect(worse).toEqual([]);
  });

  it('stays inside MIDI', () => {
    for (const progression of PROGRESSIONS) {
      const steps = realiseProgression(progression, 5);
      let previous: number[] | undefined;
      for (const step of steps) {
        const notes = voiceLead(
          chordNotes(step.chord, { octave: 4, voicing: 'close' }),
          previous
        );
        for (const note of notes) {
          expect(note).toBeGreaterThanOrEqual(0);
          expect(note).toBeLessThanOrEqual(127);
        }
        previous = notes;
      }
    }
  });

  it('does not drift octave by octave over a long progression', () => {
    // Each chord leads from the last, so an error that accumulates would
    // walk the whole thing off the keyboard. The blues is twelve bars.
    const blues = PROGRESSIONS.find((p) => p.name === 'blues')!;
    const steps = realiseProgression(blues, 5);
    let previous: number[] | undefined;
    const centres: number[] = [];
    for (const step of steps) {
      const notes = voiceLead(
        chordNotes(step.chord, { octave: 4, voicing: 'close' }),
        previous
      );
      centres.push(notes.reduce((a, b) => a + b, 0) / notes.length);
      previous = notes;
    }
    const drift = Math.max(...centres) - Math.min(...centres);
    expect(drift).toBeLessThan(12);
  });
});

describe('the ii-V-I guide tones', () => {
  it('resolve the way a player would voice them', () => {
    // This has one right answer. In F the rootless ii-V-I is Bb-F,
    // Bb-E, A-E: the seventh of Gm7 falling a semitone to the third of
    // C7, which is the whole sound of the cadence.
    const steps = realiseProgression(
      PROGRESSIONS.find((p) => p.name === 'ii-V-I')!,
      parseKey('F')!
    );
    let previous: number[] | undefined;
    const voiced = steps.map((step) => {
      const notes = voiceLead(
        chordNotes(step.chord, { octave: 4, voicing: 'rootless' }),
        previous
      );
      previous = notes;
      return notes.map(noteName);
    });

    expect(voiced).toEqual([
      ['A#4', 'F5'],
      ['A#4', 'E5'],
      ['A4', 'E5'],
    ]);
  });
});
