import { describe, expect, it } from '@jest/globals';

import { centsOffset, midiToFrequency, readPitch } from '../index';

describe('cents from a frequency', () => {
  it('is zero on the note itself', () => {
    for (const midi of [45, 57, 69, 81]) {
      expect(centsOffset(midiToFrequency(midi))).toBeCloseTo(0, 6);
    }
  });

  it('is signed: sharp is positive, flat negative', () => {
    // A4 is 440; a little above it is sharp.
    expect(centsOffset(445)).toBeGreaterThan(0);
    expect(centsOffset(435)).toBeLessThan(0);
  });

  it('matches the definition of a cent', () => {
    // A cent is a hundredth of a semitone, so a ratio of 2^(25/1200) is
    // 25 cents by construction. This pins the maths, not a magic number.
    expect(centsOffset(440 * Math.pow(2, 25 / 1200))).toBeCloseTo(25, 4);
    expect(centsOffset(440 * Math.pow(2, -40 / 1200))).toBeCloseTo(-40, 4);
  });

  it('never leaves the half-semitone window', () => {
    // Past ±50 it is nearer the next note, and the note name moves with
    // it — a tuner that reports 70 cents sharp is naming the wrong note.
    for (let hz = 80; hz < 2000; hz += 7) {
      expect(Math.abs(centsOffset(hz))).toBeLessThanOrEqual(50.000001);
    }
  });

  it('treats an unvoiced frame as zero rather than -Infinity', () => {
    // The detector reports 0 Hz on silence, and log2(0) is -Infinity.
    expect(centsOffset(0)).toBe(0);
    expect(centsOffset(-1)).toBe(0);
  });
});

describe('reading a frequency as a note', () => {
  it('names the note and how far out it is', () => {
    const reading = readPitch(440);
    expect(reading.note).toBe('A4');
    expect(reading.cents).toBeCloseTo(0, 6);
    expect(reading.inTune).toBe(true);
  });

  it('keeps the note name when slightly flat', () => {
    // 15 cents flat of A4 is still an A4, sung badly.
    const reading = readPitch(440 * Math.pow(2, -15 / 1200));
    expect(reading.note).toBe('A4');
    expect(reading.cents).toBeCloseTo(-15, 3);
    expect(reading.inTune).toBe(false);
  });

  it('moves to the next note past the halfway point', () => {
    const reading = readPitch(midiToFrequency(69.6));
    expect(reading.note).toBe('A#4');
    expect(reading.cents).toBeLessThan(0);
  });

  it('reports nothing for an unvoiced frame', () => {
    const reading = readPitch(0);
    expect(reading).toEqual({
      hz: 0,
      midi: 0,
      note: '',
      cents: 0,
      inTune: false,
    });
  });

  it('round-trips every piano note', () => {
    const wrong: string[] = [];
    for (let midi = 21; midi <= 108; midi++) {
      const reading = readPitch(midiToFrequency(midi));
      if (
        Math.round(reading.midi) !== midi ||
        Math.abs(reading.cents) > 0.001
      ) {
        wrong.push(`${midi} -> ${reading.note} ${reading.cents}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
