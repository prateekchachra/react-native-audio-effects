/**
 * What can be tested about a sound without hearing it.
 *
 * Not whether "warm" sounds warm — only an ear settles that. What is
 * testable is that the machinery is wired the way the table says: that
 * warm moves the cutoff *down*, that saying it twice moves it further,
 * that it converges rather than overshooting, and that no trait can
 * produce a patch the engine would reject. Those are the failures that
 * would otherwise be mistaken for bad taste.
 */

import { describe, expect, it } from '@jest/globals';
import {
  BASE_PATCHES,
  SOUND_TRAITS,
  applyTraits,
  getBasePatch,
  getTrait,
  validateSound,
  type SoundSpec,
} from '../index';

const supersaw = getBasePatch('supersaw')!;

const cutoff = (spec: SoundSpec) =>
  spec.chain.find((step) => step.type === 'lowPassFilter')?.params.cutoff;

describe('base patches', () => {
  it('are all valid', () => {
    for (const patch of BASE_PATCHES) {
      expect(validateSound(patch)).toEqual([]);
    }
  });

  it('includes the supersaw, detuned and spread', () => {
    expect(supersaw.generator.waveform).toBe('sawtooth');
    expect(supersaw.generator.unison).toBe(7);
    expect(supersaw.generator.unisonSpread).toBeGreaterThan(20);
    // Detune alone only beats in mono; the width is the point.
    expect(supersaw.generator.unisonPan).toBe(1);
  });
});

describe('traits', () => {
  it('have unique names and aliases', () => {
    const words = SOUND_TRAITS.flatMap((trait) => [
      trait.name,
      ...trait.aliases,
    ]);
    expect(new Set(words).size).toBe(words.length);
  });

  it('only move parameters that exist, in effects that exist', () => {
    // Every trait applied to every base: if a move names a parameter
    // wrongly, the result fails validation here rather than silently
    // doing nothing at runtime.
    const problems: string[] = [];
    for (const base of BASE_PATCHES) {
      for (const trait of SOUND_TRAITS) {
        const result = applyTraits(base, [trait.name]);
        for (const problem of validateSound(result)) {
          problems.push(`${base.name} + ${trait.name}: ${problem}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('survives every trait applied at once', () => {
    const everything = applyTraits(
      supersaw,
      SOUND_TRAITS.map((trait) => trait.name)
    );
    expect(validateSound(everything)).toEqual([]);
  });

  it('resolves aliases', () => {
    expect(getTrait('warmer')?.name).toBe('warm');
    expect(getTrait('MASSIVE')?.name).toBe('huge');
    expect(getTrait('vibrato')?.name).toBe('wobbly');
    expect(getTrait('nonsense')).toBeUndefined();
  });

  it('ignores words it does not know rather than throwing', () => {
    const result = applyTraits(supersaw, ['warm', 'banana']);
    expect(result.traits).toEqual(['warm']);
  });
});

describe('moves are relative and convergent', () => {
  it('warm lowers the cutoff, bright raises it', () => {
    expect(cutoff(applyTraits(supersaw, ['warm']))!).toBeLessThan(
      cutoff(supersaw)!
    );
    expect(cutoff(applyTraits(supersaw, ['bright']))!).toBeGreaterThan(
      cutoff(supersaw)!
    );
  });

  it('says it twice and means it more', () => {
    const once = applyTraits(supersaw, ['warm']);
    const twice = applyTraits(supersaw, ['warm', 'warm']);
    expect(cutoff(twice)!).toBeLessThan(cutoff(once)!);
  });

  it('converges on the target instead of overshooting', () => {
    // Ten "warmer"s must not walk past 2500 Hz and keep going.
    const insistent = applyTraits(supersaw, Array(10).fill('warm'));
    expect(cutoff(insistent)!).toBeGreaterThanOrEqual(2400);
    expect(cutoff(insistent)!).toBeLessThan(2600);
  });

  it('is relative to what is already there', () => {
    // The same instruction from a darker starting point lands lower.
    const fromBright = applyTraits(applyTraits(supersaw, ['bright']), ['warm']);
    const fromDark = applyTraits(applyTraits(supersaw, ['dark']), ['warm']);
    expect(cutoff(fromDark)!).toBeLessThan(cutoff(fromBright)!);
  });

  it('adds the effect a move needs when it is missing', () => {
    const bell = getBasePatch('bell')!;
    expect(bell.chain.some((step) => step.type === 'lowPassFilter')).toBe(
      false
    );
    const warmed = applyTraits(bell, ['warm']);
    expect(warmed.chain.some((step) => step.type === 'lowPassFilter')).toBe(
      true
    );
  });

  it('does not add an effect just to back it off', () => {
    // "clean" reduces drive. On a patch with no distortion there is
    // nothing to do, and inserting one to turn it down would be absurd.
    const cleaned = applyTraits(supersaw, ['clean']);
    expect(cleaned.chain.some((step) => step.type === 'distortion')).toBe(
      false
    );
  });

  it('keeps unison a whole number within its bounds', () => {
    const huge = applyTraits(getBasePatch('bass')!, ['huge', 'huge', 'fat']);
    expect(Number.isInteger(huge.generator.unison)).toBe(true);
    expect(huge.generator.unison).toBeLessThanOrEqual(8);
  });

  it('records provenance without mutating the base', () => {
    const before = JSON.stringify(supersaw);
    const result = applyTraits(supersaw, ['huge', 'gritty']);
    expect(result.traits).toEqual(['huge', 'gritty']);
    expect(JSON.stringify(supersaw)).toBe(before);
  });
});

/**
 * "Brighter" means at least three different things, and collapsing them
 * is a real mistake this table made once: `airy` shipped as a plain
 * alias of `bright`, so asking for sheen opened the filter instead.
 *
 * These assert the mechanisms stay distinct — not that any of them
 * sounds right, which is a question for ears.
 */
describe('the three mechanisms of brightness', () => {
  const eqBand = (spec: SoundSpec, key: string) =>
    spec.chain.find((step) => step.type === 'parametricEq')?.params[key];

  it('bright raises the ceiling; airy does not touch it', () => {
    expect(cutoff(applyTraits(supersaw, ['bright']))!).toBeGreaterThan(
      cutoff(supersaw)!
    );
    expect(cutoff(applyTraits(supersaw, ['airy']))).toBe(cutoff(supersaw));
  });

  it('airy puts a peak in the air band; bright broadens it', () => {
    const airy = applyTraits(supersaw, ['airy']);
    const bright = applyTraits(supersaw, ['bright']);
    expect(eqBand(airy, 'band3Frequency')!).toBeGreaterThan(9000);
    // Resonant, not shelved — the distinction the whole trait rests on.
    expect(eqBand(airy, 'band3Q')!).toBeGreaterThan(eqBand(bright, 'band3Q')!);
  });

  it('present works the 3–5 kHz band and leaves the air alone', () => {
    const present = applyTraits(supersaw, ['present']);
    expect(eqBand(present, 'band2Frequency')!).toBeGreaterThan(2500);
    expect(eqBand(present, 'band2Frequency')!).toBeLessThan(5000);
    // Absent rather than zero: a trait writes only the keys it moves,
    // and anything it leaves out keeps its schema default.
    expect(eqBand(present, 'band3Gain') ?? 0).toBe(0);
  });

  it('warm and airy oppose each other up top', () => {
    expect(eqBand(applyTraits(supersaw, ['warm']), 'band3Gain')!).toBeLessThan(
      eqBand(applyTraits(supersaw, ['airy']), 'band3Gain')!
    );
  });

  it('keeps resonance in the air band musical rather than whistling', () => {
    // Said five times over. Past about Q 4 up here it stops being air
    // and becomes a sine tone riding the signal.
    const insistent = applyTraits(supersaw, Array(5).fill('airy'));
    expect(eqBand(insistent, 'band3Q')!).toBeLessThan(4);
  });
});

describe('validateSound', () => {
  it('catches an unknown effect', () => {
    expect(
      validateSound({
        name: 'x',
        generator: { waveform: 'sine' },
        chain: [{ type: 'warpDrive' as never, params: {} }],
      })
    ).toEqual(['chain[0] is not an effect: "warpDrive"']);
  });

  it('catches a parameter the effect does not have', () => {
    expect(
      validateSound({
        name: 'x',
        generator: { waveform: 'sine' },
        chain: [{ type: 'reverb', params: { wetness: 0.5 } }],
      })
    ).toEqual(['"reverb" has no parameter "wetness"']);
  });

  it('catches an out-of-range value', () => {
    const problems = validateSound({
      name: 'x',
      generator: { waveform: 'sine' },
      chain: [{ type: 'delay', params: { feedback: 1.5 } }],
    });
    expect(problems[0]).toMatch(/delay.feedback is 1.5, outside 0..0.95/);
  });

  it('catches a duplicated effect and a bad envelope', () => {
    const problems = validateSound({
      name: 'x',
      generator: { waveform: 'sine', envelope: { sustain: 4 } },
      chain: [
        { type: 'reverb', params: {} },
        { type: 'reverb', params: {} },
      ],
    });
    expect(problems).toHaveLength(2);
    expect(problems.join(' ')).toMatch(/sustain/);
    expect(problems.join(' ')).toMatch(/twice/);
  });
});

describe('the piano problem', () => {
  const epiano = getBasePatch('epiano');

  it('answers to the words people actually type', () => {
    expect(epiano).toBeDefined();
    for (const word of ['piano', 'rhodes', 'electric piano', 'keys']) {
      expect(epiano!.aliases).toContain(word);
    }
  });

  it('is struck and decaying, not held', () => {
    // The thing that makes a key sound like a key rather than an organ:
    // it starts at once and falls away while the note is still down.
    const envelope = epiano!.generator.envelope!;
    expect(envelope.attack).toBeLessThanOrEqual(5);
    expect(envelope.decay).toBeGreaterThanOrEqual(1000);
    expect(envelope.sustain).toBeLessThan(0.5);
  });

  it('keeps the detune narrow enough to play chords', () => {
    // A piano part is chords. Seven saws would leave one voice.
    expect(epiano!.generator.unison ?? 1).toBeLessThanOrEqual(2);
  });
});

describe('soothing', () => {
  it('replaces the waveform, because the word is about the tone', () => {
    // No amount of filtering makes a sawtooth restful; it makes a quiet
    // sawtooth. This is one of the few traits allowed to do this.
    const out = applyTraits(getBasePatch('supersaw')!, ['soothing']);
    expect(out.generator.waveform).toBe('sine');
  });

  it('keeps a band of midrange rather than only cutting the top', () => {
    const out = applyTraits(getBasePatch('pad')!, ['soothing']);
    expect(out.chain.some((step) => step.type === 'bandPassFilter')).toBe(true);
  });

  it('softens the strike instead of just lowering the level', () => {
    const base = getBasePatch('pluck')!;
    const out = applyTraits(base, ['soothing']);
    const before = base.generator.envelope!.attack!;
    const after = out.generator.envelope!.attack!;
    expect(after).toBeGreaterThan(before);
  });

  it('answers to calm and restful', () => {
    for (const word of ['calm', 'soothe', 'restful', 'tender']) {
      expect(getTrait(word)?.name).toBe('soothing');
    }
  });
});
