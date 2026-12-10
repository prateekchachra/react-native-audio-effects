/**
 * The agent's memory, tested against a synth made of plain objects.
 *
 * What is worth pinning here is not the audio — that needs ears — but
 * the bookkeeping: which sound a word starts from, and whether there is
 * anything sounding for it to be heard on.
 */

import { describe, expect, it, jest } from '@jest/globals';

import { SoundAgent } from '../SoundAgent';
import type { PolySynth } from '../../api/PolySynth';

// Hoisted above the imports by babel. The agent only asks capabilities
// whether an effect exists, and here everything does -- what is under
// test is the bookkeeping, not the platform.
jest.mock('../../api/capabilities', () => ({
  isEffectAvailable: () => true,
  isGeneratorAvailable: () => true,
}));

interface FakeEffect {
  type: string;
  values: Record<string, number>;
  get(key: string): number | undefined;
  setMany(params: Record<string, number>): void;
  getValues(): Record<string, number>;
}

function fakeSynth() {
  const notes: string[] = [];
  const effects: FakeEffect[] = [];
  return {
    notes,
    effects,
    unisonSpread: 14,
    unisonPan: 0,
    noteOn: (note: number) => notes.push(`on:${note}`),
    noteOff: (note: number) => notes.push(`off:${note}`),
    allNotesOff: () => notes.push('allOff'),
    setUnisonSpread: () => {},
    setUnisonPan: () => {},
    setAmplitude: () => {},
    setEnvelopeParam: () => {},
    removeEffect: async (effect: FakeEffect) => {
      effects.splice(effects.indexOf(effect), 1);
    },
    addEffect: async (type: string) => {
      const effect: FakeEffect = {
        type,
        values: {},
        get(key) {
          return this.values[key];
        },
        setMany(params) {
          Object.assign(this.values, params);
        },
        getValues() {
          return { ...this.values };
        },
      };
      effects.push(effect);
      return effect;
    },
  };
}

function makeAgent() {
  const synth = fakeSynth();
  const agent = new SoundAgent({
    synth: synth as unknown as PolySynth,
    octave: 4,
  });
  return { synth, agent };
}

function cutoffOf(agent: SoundAgent): number | undefined {
  return agent.spec.chain.find((step) => step.type === 'lowPassFilter')?.params
    .cutoff;
}

describe('the sound accumulates', () => {
  it('starts each word from where the last one left off', async () => {
    const { agent } = makeAgent();
    await agent.run('brighter');
    const once = cutoffOf(agent)!;
    await agent.run('brighter');
    const twice = cutoffOf(agent)!;

    // The whole reason "brighter" is worth typing twice.
    expect(twice).toBeGreaterThan(once);
  });

  it('converges instead of running away', async () => {
    const { agent } = makeAgent();
    for (let i = 0; i < 12; i++) {
      await agent.run('brighter');
    }
    expect(cutoffOf(agent)!).toBeLessThanOrEqual(20000);
  });
});

describe('the performance is remembered', () => {
  it('plays the last chord again when a word names no notes', async () => {
    // The bug this covers: "brighter" shaped the patch and played
    // nothing, so the change could not be heard and the chord looked
    // like it had been lost.
    const { synth, agent } = makeAgent();
    await agent.run('play a CM7 chord');
    agent.stop();
    synth.notes.length = 0;

    const result = await agent.run('warmer and brighter');
    agent.stop();

    expect(result.performance?.chords).toEqual(['CM7']);
    expect(result.performance?.replayed).toBe(true);
    expect(synth.notes.filter((note) => note.startsWith('on:'))).toEqual([
      'on:60',
      'on:64',
      'on:67',
      'on:71',
    ]);
  });

  it('does not interrupt something already sounding', async () => {
    // A live parameter change is already audible on a held chord;
    // restarting it would be worse than leaving it alone.
    const { agent } = makeAgent();
    await agent.run('loop a lush pad, play a CM7 chord');
    const result = await agent.run('brighter');
    agent.stop();

    expect(result.performance).toBeUndefined();
  });

  it('replaces the memory when new notes are named', async () => {
    const { agent } = makeAgent();
    await agent.run('play a CM7 chord');
    agent.stop();
    await agent.run('play a Dm7 chord');
    agent.stop();

    const result = await agent.run('brighter');
    agent.stop();
    expect(result.performance?.chords).toEqual(['Dm7']);
  });
});

describe('reset', () => {
  it('empties the chain and forgets the patch', async () => {
    const { synth, agent } = makeAgent();
    await agent.run('warm huge supersaw, brighter');
    expect(synth.effects.length).toBeGreaterThan(0);

    await agent.reset();

    expect(synth.effects).toHaveLength(0);
    expect(agent.spec.chain).toHaveLength(0);
  });

  it('forgets the chord too, so nothing replays', async () => {
    const { agent } = makeAgent();
    await agent.run('play a CM7 chord');
    agent.stop();
    await agent.reset();

    const result = await agent.run('brighter');
    agent.stop();
    expect(result.performance).toBeUndefined();
  });

  it('answers to the word, not to a sentence containing it', async () => {
    const { synth, agent } = makeAgent();
    await agent.run('warm huge supersaw');
    const before = synth.effects.length;

    // "reset the delay" is a sentence about a delay. Wiping the patch
    // because the word appeared would be the worst reading of it.
    await agent.run('reset the delay a bit');
    expect(synth.effects.length).toBeGreaterThanOrEqual(before);

    await agent.run('reset');
    expect(synth.effects).toHaveLength(0);
  });

  it('says what it did', async () => {
    const { agent } = makeAgent();
    await agent.run('warm huge supersaw');
    const result = await agent.reset();
    expect(result.changes).toContain('back to the starting sound');
  });
});

describe('a progression', () => {
  it('is named as the chords it is, not the numerals it came from', async () => {
    // The notes were always right; the label was the input echoed back,
    // which tells a player nothing about what their hands are doing.
    const { agent } = makeAgent();
    const result = await agent.run('jazz progression in F');
    agent.stop();

    expect(result.performance?.chords).toEqual(['Gm7', 'C7', 'Fmaj7']);
  });

  it('transposes with the key', async () => {
    const { agent } = makeAgent();
    const inC = await agent.run('play a ii-V-I');
    agent.stop();
    expect(inC.performance?.chords).toEqual(['Dm7', 'G7', 'Cmaj7']);
  });

  it('is remembered whole, and replayed whole', async () => {
    const { agent } = makeAgent();
    await agent.run('jazz progression in F');
    agent.stop();

    const result = await agent.run('brighter');
    agent.stop();

    expect(result.performance?.replayed).toBe(true);
    expect(result.performance?.chords).toEqual(['Gm7', 'C7', 'Fmaj7']);
    // The tempo and voicing the genre chose have to survive too, or the
    // replay is a different performance of the same chords.
    expect(result.performance?.tempo).toBe(120);
    expect(result.performance?.voicing).toBe('close');
  });

  it('plays every chord in order, not just the first', async () => {
    // The scheduler chains one timer per chord. Nothing else covers the
    // chaining, so a progression that stopped after chord one would look
    // exactly like a progression that was never scheduled.
    jest.useFakeTimers();
    try {
      const { synth, agent } = makeAgent();
      await agent.run('play a ii-V-I');

      // Pitch classes, not MIDI numbers: voice leading chooses the
      // octave each chord sits in, so asserting absolute pitches would
      // pin the voicing rather than the progression.
      const classes = () =>
        new Set(
          synth.notes
            .filter((note) => note.startsWith('on:'))
            .map((note) => Number(note.slice(3)) % 12)
        );

      expect(classes().has(2)).toBe(true); // Dm7 contains D
      jest.advanceTimersByTime(5000);
      expect(classes().has(7)).toBe(true); // G7 contains G
      jest.advanceTimersByTime(5000);
      expect(classes().has(0)).toBe(true); // Cmaj7 contains C

      agent.stop();
    } finally {
      jest.useRealTimers();
    }
  });

  it('releases each chord before the next takes the voices', async () => {
    jest.useFakeTimers();
    try {
      const { synth, agent } = makeAgent();
      await agent.run('play a ii-V-I');
      jest.advanceTimersByTime(5000);

      const firstOff = synth.notes.findIndex((note) => note.startsWith('off:'));
      const lastOn = synth.notes
        .map((note) => note.startsWith('on:'))
        .lastIndexOf(true);
      expect(firstOff).toBeGreaterThanOrEqual(0);
      expect(firstOff).toBeLessThan(lastOn);

      agent.stop();
    } finally {
      jest.useRealTimers();
    }
  });
});
