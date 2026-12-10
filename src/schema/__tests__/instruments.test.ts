import { describe, expect, it } from '@jest/globals';

import {
  BASE_PATCHES,
  SAMPLED_INSTRUMENTS,
  chooseInstrument,
  findInstrument,
  getInstrument,
} from '../index';

describe('naming a real instrument', () => {
  it('routes to the sampler when there is one', () => {
    const choice = chooseInstrument('a jazzy piano', {
      samplerAvailable: true,
    });
    expect(choice.kind).toBe('sampler');
  });

  it('substitutes a named patch when there is not', () => {
    // The important part is that it says what it did. A silent near miss
    // is how "why does my piano sound like a saw" happens.
    const choice = chooseInstrument('a jazzy piano', {
      samplerAvailable: false,
    });
    expect(choice.kind).toBe('generator');
    if (choice.kind !== 'generator') return;
    expect(choice.substituteFor?.name).toBe('piano');
    expect(choice.patch).toBe('epiano');
  });

  it('leaves synth words to the oscillators', () => {
    for (const text of ['warm huge supersaw', 'loop a lush pad', 'brighter']) {
      const choice = chooseInstrument(text, { samplerAvailable: true });
      expect(choice.kind).toBe('generator');
      if (choice.kind !== 'generator') return;
      expect(choice.substituteFor).toBeUndefined();
    }
  });

  it('prefers the longer instrument name', () => {
    // "electric piano" contains "piano"; the Rhodes has to win.
    expect(findInstrument('on an electric piano')?.name).toBe('rhodes');
    expect(findInstrument('on a piano')?.name).toBe('piano');
  });

  it('answers to the words people use for a section', () => {
    expect(getInstrument('violin')?.name).toBe('strings');
    expect(getInstrument('sax')?.name).toBe('brass');
  });
});

describe('the instrument table', () => {
  it('names a fallback patch that exists', () => {
    // A substitution pointing at a patch that was renamed is a crash in
    // the one code path that only runs on the platform without a sampler.
    const patches = new Set(BASE_PATCHES.map((patch) => patch.name));
    const missing = SAMPLED_INSTRUMENTS.filter(
      (instrument) => !patches.has(instrument.fallbackPatch)
    ).map((instrument) => `${instrument.name} -> ${instrument.fallbackPatch}`);
    expect(missing).toEqual([]);
  });

  it('keeps every root note inside MIDI', () => {
    for (const instrument of SAMPLED_INSTRUMENTS) {
      expect(instrument.rootNote).toBeGreaterThanOrEqual(0);
      expect(instrument.rootNote).toBeLessThanOrEqual(127);
    }
  });

  it('has something to search for', () => {
    for (const instrument of SAMPLED_INSTRUMENTS) {
      expect(instrument.query.trim().length).toBeGreaterThan(0);
    }
  });

  it('uses each word once', () => {
    const words = SAMPLED_INSTRUMENTS.flatMap((instrument) => [
      instrument.name,
      ...instrument.aliases,
    ]);
    expect(new Set(words).size).toBe(words.length);
  });
});
