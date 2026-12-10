import { describe, expect, it } from '@jest/globals';

import { unisonForPolyphony } from '../voicePool';

/**
 * The bug this guards against is silent and sounds like a bad chord
 * rather than a bug: the voice pool is a fixed budget of sources, unison
 * spends it per note, and when the two collide the pool quietly wins.
 * The supersaw is seven saws wide, so before this rule a four-note chord
 * on a supersaw came out as one note.
 */
describe('unison against polyphony', () => {
  it('leaves a single note its full detune', () => {
    expect(unisonForPolyphony(1, 7)).toBe(7);
  });

  it('thins the supersaw enough for a four-note chord', () => {
    expect(unisonForPolyphony(4, 7)).toBe(2);
  });

  it('never widens what was asked for', () => {
    expect(unisonForPolyphony(1, 3)).toBe(3);
    expect(unisonForPolyphony(2, 1)).toBe(1);
  });

  it('keeps the chord when the pool cannot stretch at all', () => {
    // Nine notes do not fit either way; drop the detune, not the notes.
    expect(unisonForPolyphony(9, 7)).toBe(1);
  });

  it('is monotonic: more notes never buys more unison', () => {
    let previous = Infinity;
    for (let voices = 1; voices <= 12; voices++) {
      const unison = unisonForPolyphony(voices, 8);
      expect(unison).toBeLessThanOrEqual(previous);
      expect(unison).toBeGreaterThanOrEqual(1);
      previous = unison;
    }
  });

  it('always leaves room for the notes it was asked about', () => {
    // The real invariant: after thinning, the pool can still sound every
    // note. 8 is MAX_VOICE_SOURCES; asserting the product here rather
    // than the number keeps this honest if the budget ever changes.
    for (let voices = 1; voices <= 8; voices++) {
      const unison = unisonForPolyphony(voices, 7);
      expect(voices * unison).toBeLessThanOrEqual(8);
    }
  });
});
