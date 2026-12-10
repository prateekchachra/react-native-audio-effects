import { describe, expect, it } from '@jest/globals';

import {
  ADJUSTABLES,
  BASE_PATCHES,
  SOUND_TRAITS,
  applyAdjustments,
  applyTraits,
  findAdjustable,
  getBasePatch,
  getEffect,
  getParam,
  parseAdjustments,
  type SoundSpec,
} from '../index';
import { ENVELOPE_PARAMS } from '../generators';

const epiano = () => getBasePatch('epiano')!;

function adjust(spec: SoundSpec, phrase: string): SoundSpec {
  return applyAdjustments(spec, parseAdjustments(phrase));
}

function envelope(spec: SoundSpec, key: 'attack' | 'decay' | 'release') {
  return spec.generator.envelope![key]!;
}

function param(spec: SoundSpec, type: string, key: string) {
  return spec.chain.find((step) => step.type === type)?.params[key];
}

describe('naming a parameter and a direction', () => {
  it('moves it the way the word says', () => {
    const before = envelope(epiano(), 'decay');
    expect(envelope(adjust(epiano(), 'less decay'), 'decay')).toBeLessThan(
      before
    );
    expect(envelope(adjust(epiano(), 'more decay'), 'decay')).toBeGreaterThan(
      before
    );
  });

  it('reads shorter and longer as the same instruction', () => {
    const shorter = envelope(adjust(epiano(), 'shorter release'), 'release');
    const less = envelope(adjust(epiano(), 'less release'), 'release');
    expect(shorter).toBe(less);
  });

  it('survives filler between the modifier and the parameter', () => {
    const plain = parseAdjustments('less decay');
    const padded = parseAdjustments('a bit less of the decay');
    expect(padded).toHaveLength(1);
    expect(padded[0]!.direction).toBe(plain[0]!.direction);
  });

  it('reads several instructions in one phrase', () => {
    const found = parseAdjustments('less decay and more reverb');
    expect(found.map((a) => a.adjustable.name)).toEqual(['decay', 'reverb']);
  });

  it('is not triggered by a parameter named without a direction', () => {
    // "reverb" alone says nothing about which way, and treating it as an
    // instruction is how a word the user only mentioned changes a patch.
    expect(parseAdjustments('a patch with reverb')).toEqual([]);
  });
});

describe('a step is a ratio where the parameter is', () => {
  it('does not throw a short attack at the far end of its range', () => {
    // Attack runs to four seconds. Closing half that distance from 3 ms
    // lands on two seconds, and one word has made the patch unplayable.
    const after = envelope(adjust(epiano(), 'more attack'), 'attack');
    const max = ENVELOPE_PARAMS.find((p) => p.key === 'attack')!.max;
    expect(after).toBeLessThan(max / 10);
  });

  it('moves a logarithmic parameter by a factor', () => {
    const before = param(epiano(), 'lowPassFilter', 'cutoff')!;
    const up = param(
      adjust(epiano(), 'higher cutoff'),
      'lowPassFilter',
      'cutoff'
    )!;
    const down = param(
      adjust(epiano(), 'lower cutoff'),
      'lowPassFilter',
      'cutoff'
    )!;
    expect(up / before).toBeCloseTo(before / down, 5);
  });

  it('stays inside the range however often it is said', () => {
    let spec = epiano();
    for (let i = 0; i < 20; i++) {
      spec = adjust(spec, 'more cutoff');
    }
    const descriptor = getParam('lowPassFilter', 'cutoff')!;
    expect(param(spec, 'lowPassFilter', 'cutoff')!).toBeLessThanOrEqual(
      descriptor.max
    );
  });

  it('is worth saying twice', () => {
    const once = adjust(epiano(), 'less decay');
    const twice = adjust(once, 'less decay');
    expect(envelope(twice, 'decay')).toBeLessThan(envelope(once, 'decay'));
  });
});

describe('asking for none of something', () => {
  it('takes it to zero rather than easing toward it', () => {
    expect(param(adjust(epiano(), 'no reverb'), 'reverb', 'mix')).toBe(0);
  });
});

describe('what an effect-less patch does', () => {
  const bare: SoundSpec = {
    name: 'bare',
    generator: { waveform: 'sawtooth' },
    chain: [],
  };

  it('adds the effect when asked for more of it', () => {
    const after = adjust(bare, 'more reverb');
    expect(after.chain.some((step) => step.type === 'reverb')).toBe(true);
  });

  it('does not add one in order to turn it down', () => {
    // The worst possible reading of "less reverb" is to insert a reverb.
    for (const phrase of ['less reverb', 'no reverb']) {
      expect(adjust(bare, phrase).chain).toHaveLength(0);
    }
  });
});

describe('faster means speed, not amount', () => {
  it('moves the rate rather than the depth', () => {
    const after = adjust(epiano(), 'faster tremolo');
    expect(param(after, 'tremolo', 'rate')!).toBeGreaterThan(
      param(epiano(), 'tremolo', 'rate')!
    );
    expect(param(after, 'tremolo', 'depth')).toBe(
      param(epiano(), 'tremolo', 'depth')
    );
  });

  it('still reads "more" as the amount', () => {
    const after = adjust(epiano(), 'more tremolo');
    expect(param(after, 'tremolo', 'depth')!).toBeGreaterThan(
      param(epiano(), 'tremolo', 'depth')!
    );
    expect(param(after, 'tremolo', 'rate')).toBe(
      param(epiano(), 'tremolo', 'rate')
    );
  });
});

describe('the table is wired to the schema', () => {
  it('points every word at a parameter that exists', () => {
    const envelopeKeys = new Set(ENVELOPE_PARAMS.map((p) => p.key));
    const generatorKeys = new Set([
      ...envelopeKeys,
      'unison',
      'unisonSpread',
      'unisonPan',
      'amplitude',
    ]);
    const broken: string[] = [];

    for (const adjustable of ADJUSTABLES) {
      for (const target of [adjustable.target, adjustable.speed]) {
        if (!target) continue;
        if (target.kind === 'generator') {
          if (!generatorKeys.has(target.key)) {
            broken.push(`${adjustable.name} -> generator.${target.key}`);
          }
        } else if (!getEffect(target.effect)) {
          broken.push(`${adjustable.name} -> ${target.effect}`);
        } else if (!getParam(target.effect, target.param)) {
          broken.push(`${adjustable.name} -> ${target.effect}.${target.param}`);
        }
      }
    }
    expect(broken).toEqual([]);
  });

  it('uses each word once', () => {
    const words = ADJUSTABLES.flatMap((a) => [a.name, ...a.aliases]);
    expect(new Set(words).size).toBe(words.length);
  });

  it('does not take a word a trait or a patch already owns', () => {
    // Names share one namespace and a collision is silent: a word that
    // is both would be resolved by whichever table is consulted first.
    const taken = new Set([
      ...SOUND_TRAITS.flatMap((t) => [t.name, ...t.aliases]),
      ...BASE_PATCHES.flatMap((p) => [p.name, ...(p.aliases ?? [])]),
    ]);
    const clashes = ADJUSTABLES.flatMap((a) => [a.name, ...a.aliases]).filter(
      (word) => taken.has(word)
    );
    expect(clashes).toEqual([]);
  });

  it('finds a word by any of its names', () => {
    expect(findAdjustable('room size')?.name).toBe('room');
    expect(findAdjustable('verb')?.name).toBe('reverb');
  });
});

describe('asking for less of a trait', () => {
  it('applies the opposite instead of the word itself', () => {
    // "less bright" used to apply `bright`, so asking for less gave more.
    const after = applyTraits(epiano(), ['dark']);
    const viaWords = param(after, 'lowPassFilter', 'cutoff')!;
    expect(viaWords).toBeLessThan(param(epiano(), 'lowPassFilter', 'cutoff')!);
  });

  it('declares opposites in pairs', () => {
    const problems: string[] = [];
    for (const trait of SOUND_TRAITS) {
      if (!trait.opposite) continue;
      const other = SOUND_TRAITS.find((t) => t.name === trait.opposite);
      if (!other) {
        problems.push(`${trait.name} -> ${trait.opposite} does not exist`);
      } else if (other.opposite !== trait.name) {
        problems.push(`${trait.name} and ${other.name} disagree`);
      }
    }
    expect(problems).toEqual([]);
  });
});
