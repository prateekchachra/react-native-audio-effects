/**
 * Input profiles have to be valid against the parameter schema.
 *
 * A profile is written by hand as effect types and parameter keys, which
 * is exactly the kind of thing that goes stale silently: rename a
 * parameter and the profile still "applies", it just quietly drops that
 * link's settings, because `Effect.setMany` skips what it does not
 * recognise. The chain looks right and sounds wrong.
 *
 * So every value in every profile is checked against the same schema the
 * UI and both backends read.
 */

import { describe, expect, it } from '@jest/globals';
import {
  INPUT_KINDS,
  INPUT_PROFILES,
  getInputKind,
  getInputProfile,
  suggestedProfile,
} from '../inputs';
import { getEffect, getParam } from '../effects';

describe('input profiles', () => {
  it('has profiles at all, so the checks cannot pass vacuously', () => {
    expect(INPUT_PROFILES.length).toBeGreaterThanOrEqual(7);
  });

  it.each(INPUT_PROFILES)('$instrument names a real chain', (profile) => {
    expect(profile.chain.length).toBeGreaterThan(0);
    for (const step of profile.chain) {
      expect(getEffect(step.type)).toBeDefined();
    }
  });

  /**
   * One test over every profile rather than one per profile: the failure
   * message is the list of everything wrong, which is what you want when
   * a parameter has been renamed under all seven of them.
   */
  it('sets only parameters that exist, within their ranges', () => {
    const problems: string[] = [];
    for (const profile of INPUT_PROFILES) {
      for (const step of profile.chain) {
        for (const [key, value] of Object.entries(step.params)) {
          const param = getParam(step.type, key);
          if (!param) {
            problems.push(
              `${profile.instrument}: "${step.type}" has no parameter "${key}"`
            );
            continue;
          }
          if (value < param.min || value > param.max) {
            problems.push(
              `${profile.instrument}: ${step.type}.${key} is ${value}, ` +
                `outside ${param.min}..${param.max}`
            );
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it.each(INPUT_PROFILES)('$instrument asks for a sane buffer', (profile) => {
    // Powers of two between 64 and 1024: below that nothing survives a
    // JS thread hiccup, above it the latency is the problem rather than
    // the dropouts.
    expect(profile.bufferFrames).toBeGreaterThanOrEqual(64);
    expect(profile.bufferFrames).toBeLessThanOrEqual(1024);
    expect(Math.log2(profile.bufferFrames) % 1).toBe(0);
    expect(profile.inputGain).toBeGreaterThanOrEqual(0);
    expect(profile.inputGain).toBeLessThanOrEqual(1);
  });

  it('does not repeat an effect within one chain', () => {
    // Two compressors in a starting chain is a mistake, not a choice.
    for (const profile of INPUT_PROFILES) {
      const types = profile.chain.map((step) => step.type);
      expect(new Set(types).size).toBe(types.length);
    }
  });

  it('looks a profile up by instrument', () => {
    expect(getInputProfile('bass').label).toBe('Bass');
    expect(() =>
      // @ts-expect-error — deliberately not an instrument
      getInputProfile('tuba')
    ).toThrow(/Unknown instrument/);
  });
});

describe('input kinds', () => {
  it('describes every kind a suggestion can name', () => {
    for (const kind of INPUT_KINDS) {
      const instrument = suggestedProfile(kind.kind);
      expect(getInputProfile(instrument)).toBeDefined();
    }
  });

  it('falls back to unknown rather than undefined', () => {
    const fallback = getInputKind('something-new-from-apple');
    expect(fallback.kind).toBe('unknown');
    // The fallback has to be the cautious one: assuming an unrecognised
    // input cannot feed back is how a room ends up howling.
    expect(fallback.isAcoustic).toBe(true);
  });

  it('treats microphones as acoustic and jacks as not', () => {
    expect(getInputKind('builtInMic').isAcoustic).toBe(true);
    expect(getInputKind('headsetMic').isAcoustic).toBe(true);
    expect(getInputKind('lineIn').isAcoustic).toBe(false);
    expect(getInputKind('audioInterface').isAcoustic).toBe(false);
  });

  it('knows Bluetooth cannot be played against', () => {
    expect(getInputKind('bluetooth').latency).toBe('high');
    expect(getInputKind('audioInterface').latency).toBe('low');
  });
});
