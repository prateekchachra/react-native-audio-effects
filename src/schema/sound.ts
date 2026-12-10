/**
 * Sounds described in words, as data.
 *
 * A patch here is a {@link SoundSpec}: a generator plus a chain of
 * effects with parameter values. A *trait* is a named move on one —
 * "warm", "huge", "plucky" — expressed as deltas rather than absolute
 * values, so traits compose and, more importantly, so they work
 * **relative to whatever is playing now**. "Brighter" has to mean
 * brighter than this, not brighter than some factory default.
 *
 * ## Why the table is data and not a model
 *
 * A language model is good at "which effects, in what order, roughly
 * where" and mediocre at exact numbers. This table is the opposite: it
 * knows nothing about intent and is exact about what "warmer" does to a
 * cutoff. So the model's job is to choose traits and a base, and this
 * does the arithmetic — which also means the feature works with no model
 * and no API key at all, the same bargain `SampleAgent` strikes.
 *
 * ## `toward` rather than `set`
 *
 * Most moves ease a parameter a fraction of the way to a target instead
 * of assigning it. Three consequences, all of them wanted: saying
 * "warmer" twice is warmer than saying it once, it converges instead of
 * oscillating, and the result depends on where the parameter already
 * was — which is what makes the instruction *relative*.
 */

import { getEffect, getParam } from './effects';
import { ENVELOPE_PARAMS } from './generators';
import { quantize } from './taper';
import type { ChainStep } from './inputs';
import type { EffectType, Waveform } from './types';

// MARK: - The patch

/** Envelope times in milliseconds; sustain is a 0..1 level. */
export interface EnvelopeSpec {
  attack?: number;
  decay?: number;
  sustain?: number;
  release?: number;
}

/** The oscillator side of a patch. Mirrors `PolySynthOptions`. */
export interface GeneratorSpec {
  waveform: Waveform;
  /** Oscillators stacked per note. 1 disables unison. */
  unison?: number;
  /** Total detune across the stack, in cents. */
  unisonSpread?: number;
  /** How wide the stack sits in the stereo field, 0..1. */
  unisonPan?: number;
  amplitude?: number;
  envelope?: EnvelopeSpec;
}

/** A complete patch: what makes the tone, and what happens to it after. */
export interface SoundSpec {
  readonly name: string;
  readonly description?: string;
  /**
   * Other words that name this patch.
   *
   * Only patches need these. A trait's aliases are words for the same
   * adjustment; a patch's are words for the same instrument, which is
   * what someone types when they want a piano and do not care what the
   * synth calls its piano.
   */
  readonly aliases?: readonly string[];
  readonly generator: GeneratorSpec;
  /** Effects in signal order. */
  readonly chain: readonly ChainStep[];
  /** Traits that produced this, newest last. Provenance, not input. */
  readonly traits?: readonly string[];
}

/**
 * Bounds for the generator fields, which have no schema descriptor.
 *
 * Effect parameters are clamped by the schema; these are not effects.
 * Unison tops out at 8 because every voice is a native source and a
 * chord of four notes at 8 unison is already 32 oscillators.
 */
export const GENERATOR_BOUNDS = {
  unison: { min: 1, max: 8 },
  unisonSpread: { min: 0, max: 100 },
  unisonPan: { min: 0, max: 1 },
  amplitude: { min: 0, max: 1 },
} as const;

// MARK: - Moves

/**
 * A change to one parameter.
 *
 * Exactly one of `toward`, `add`, `scale` or `set` applies; `toward` is
 * the one to reach for, and `by` is how much of the distance to close.
 */
export interface ParamMove {
  readonly effect: EffectType;
  readonly key: string;
  /** Target to ease toward. */
  readonly toward?: number;
  /** Fraction of the remaining distance to close, 0..1. Default 0.5. */
  readonly by?: number;
  readonly add?: number;
  readonly scale?: number;
  readonly set?: number;
}

/** The same, for the generator's own fields. */
export interface GeneratorMove {
  readonly key:
    | 'unison'
    | 'unisonSpread'
    | 'unisonPan'
    | 'amplitude'
    | 'attack'
    | 'decay'
    | 'sustain'
    | 'release';
  readonly toward?: number;
  readonly by?: number;
  readonly add?: number;
  readonly set?: number;
}

export interface SoundTrait {
  readonly name: string;
  /** Words that mean the same thing, for the request parser. */
  readonly aliases: readonly string[];
  readonly description: string;
  /**
   * Effects this trait needs in the chain, appended with these values if
   * absent. A trait that moves a cutoff is useless without a filter.
   */
  readonly requires?: readonly ChainStep[];
  readonly moves?: readonly ParamMove[];
  readonly generator?: readonly GeneratorMove[];
  /** Replace the waveform outright. Few traits should. */
  readonly waveform?: Waveform;
  /**
   * The trait that undoes this one, where there is one.
   *
   * What "less bright" is answered with. Without it the negation is
   * dropped and the word applies forwards, so asking for less of
   * something gives you more of it. Only declare a genuine inverse: a
   * near-enough opposite is worse than admitting there is none, because
   * the caller can say so instead of quietly doing the wrong thing.
   */
  readonly opposite?: string;
}

export const SOUND_TRAITS: readonly SoundTrait[] = [
  {
    name: 'warm',
    aliases: ['warmer', 'mellow', 'round', 'soft-top', 'smooth'],
    description: 'Top end rolled off and the air shelf pulled down.',
    requires: [
      { type: 'lowPassFilter', params: { cutoff: 12000 } },
      { type: 'parametricEq', params: {} },
    ],
    moves: [
      { effect: 'lowPassFilter', key: 'cutoff', toward: 2500, by: 0.5 },
      { effect: 'parametricEq', key: 'band3Gain', add: -2 },
    ],
  },
  {
    name: 'bright',
    opposite: 'dark',
    aliases: ['brighter', 'crisp', 'open'],
    description:
      'Ceiling removed: the filter opens and the top broadens. The ' +
      'blunt instrument of the three — see airy and present for the ' +
      'other two ways a sound gets brighter.',
    requires: [
      { type: 'lowPassFilter', params: { cutoff: 8000 } },
      { type: 'parametricEq', params: {} },
    ],
    moves: [
      { effect: 'lowPassFilter', key: 'cutoff', toward: 15000, by: 0.6 },
      { effect: 'parametricEq', key: 'band3Gain', add: 2 },
      // Wide, so this reads as a shelf rather than a peak. Narrowing it
      // is what `airy` does instead.
      { effect: 'parametricEq', key: 'band3Q', toward: 0.7, by: 0.5 },
    ],
  },
  {
    name: 'airy',
    aliases: ['air', 'sheen', 'sparkle', 'sizzle', 'shimmer'],
    description:
      'Resonance up in the air band — a peak around 11 kHz rather than ' +
      'an open filter. This is the other thing people mean by ' +
      '"brighter": not a higher ceiling but something ringing near it.',
    requires: [{ type: 'parametricEq', params: {} }],
    moves: [
      { effect: 'parametricEq', key: 'band3Frequency', toward: 11000, by: 0.6 },
      { effect: 'parametricEq', key: 'band3Gain', add: 3 },
      // Narrow enough to ring, wide enough not to whistle. A Q past
      // about 4 up here stops being air and starts being a tone.
      { effect: 'parametricEq', key: 'band3Q', toward: 2.5, by: 0.6 },
    ],
  },
  {
    name: 'present',
    aliases: ['presence', 'forward', 'cutting', 'upfront', 'edge'],
    description:
      'The 3–5 kHz band, where consonants and pick attack live. Makes a ' +
      'sound closer rather than brighter — the third mechanism, and the ' +
      'one that gets confused with volume.',
    requires: [{ type: 'parametricEq', params: {} }],
    moves: [
      { effect: 'parametricEq', key: 'band2Frequency', toward: 3800, by: 0.6 },
      { effect: 'parametricEq', key: 'band2Gain', add: 3 },
      { effect: 'parametricEq', key: 'band2Q', toward: 1.2, by: 0.5 },
    ],
  },
  {
    name: 'dark',
    opposite: 'bright',
    aliases: ['darker', 'muffled', 'closed', 'dull'],
    description: 'Filter well down — further than warm goes.',
    requires: [{ type: 'lowPassFilter', params: { cutoff: 8000 } }],
    moves: [{ effect: 'lowPassFilter', key: 'cutoff', toward: 700, by: 0.5 }],
  },
  {
    name: 'huge',
    opposite: 'tight',
    aliases: ['big', 'massive', 'epic', 'wall', 'enormous'],
    description:
      'More oscillators, wider apart, in a bigger room. Detune alone ' +
      'only beats in mono, so the stereo width moves with it.',
    requires: [{ type: 'reverb', params: { roomSize: 0.6, mix: 0.25 } }],
    generator: [
      { key: 'unison', toward: 7, by: 0.8 },
      { key: 'unisonSpread', toward: 35, by: 0.6 },
      { key: 'unisonPan', toward: 1, by: 0.7 },
    ],
    moves: [
      { effect: 'reverb', key: 'roomSize', toward: 0.85, by: 0.6 },
      { effect: 'reverb', key: 'mix', toward: 0.4, by: 0.5 },
    ],
  },
  {
    name: 'tight',
    opposite: 'huge',
    aliases: ['dry', 'focused', 'close', 'small'],
    description: 'Room and tail pulled back in.',
    moves: [
      { effect: 'reverb', key: 'mix', toward: 0.05, by: 0.7 },
      { effect: 'delay', key: 'mix', toward: 0.05, by: 0.7 },
    ],
    generator: [{ key: 'release', toward: 150, by: 0.6 }],
  },
  {
    name: 'plucky',
    aliases: ['pluck', 'short', 'staccato', 'percussive', 'snappy'],
    description: 'Instant attack, quick decay, nothing held.',
    generator: [
      { key: 'attack', toward: 2, by: 0.9 },
      { key: 'decay', toward: 180, by: 0.7 },
      { key: 'sustain', toward: 0, by: 0.8 },
    ],
  },
  {
    name: 'lush',
    aliases: ['pad', 'sustained', 'slow', 'dreamy', 'ambient'],
    description: 'Slow in, held, long out, with movement on top.',
    requires: [{ type: 'chorus', params: { rate: 0.5, depth: 0.4 } }],
    generator: [
      { key: 'attack', toward: 600, by: 0.6 },
      { key: 'sustain', toward: 0.9, by: 0.7 },
      { key: 'release', toward: 1400, by: 0.6 },
    ],
    moves: [{ effect: 'chorus', key: 'mix', toward: 0.4, by: 0.6 }],
  },
  {
    name: 'gritty',
    opposite: 'clean',
    aliases: ['dirty', 'crunchy', 'saturated', 'driven', 'fuzzy'],
    description: 'Soft clipping, pushed.',
    requires: [{ type: 'distortion', params: { drive: 8, mix: 1 } }],
    moves: [{ effect: 'distortion', key: 'drive', toward: 24, by: 0.5 }],
  },
  {
    name: 'clean',
    opposite: 'gritty',
    aliases: ['pure', 'hifi', 'undistorted'],
    description: 'Drive backed out.',
    moves: [
      { effect: 'distortion', key: 'drive', toward: 0, by: 0.8 },
      { effect: 'bitCrusher', key: 'mix', toward: 0, by: 0.8 },
    ],
  },
  {
    name: 'wide',
    aliases: ['stereo', 'spread', 'wider'],
    description: 'Chorus up and the unison stack pushed outward.',
    requires: [{ type: 'chorus', params: { rate: 0.6, depth: 0.3 } }],
    moves: [
      { effect: 'chorus', key: 'depth', toward: 0.6, by: 0.5 },
      { effect: 'chorus', key: 'mix', toward: 0.45, by: 0.5 },
    ],
    generator: [{ key: 'unisonPan', toward: 1, by: 0.6 }],
  },
  {
    name: 'resonant',
    aliases: ['squelchy', 'acid', 'peaky', 'nasal'],
    description: 'Filter resonance up, so the cutoff sings.',
    requires: [{ type: 'lowPassFilter', params: { cutoff: 2000 } }],
    moves: [{ effect: 'lowPassFilter', key: 'resonance', toward: 8, by: 0.6 }],
  },
  {
    name: 'thin',
    opposite: 'fat',
    aliases: ['thinner', 'telephone', 'lofi-thin'],
    description: 'Bottom removed.',
    requires: [{ type: 'highPassFilter', params: { cutoff: 120 } }],
    moves: [{ effect: 'highPassFilter', key: 'cutoff', toward: 500, by: 0.6 }],
  },
  {
    name: 'fat',
    opposite: 'thin',
    aliases: ['fatter', 'thick', 'weighty', 'beefy'],
    description: 'Low shelf lifted and the stack thickened.',
    requires: [{ type: 'parametricEq', params: {} }],
    moves: [{ effect: 'parametricEq', key: 'band0Gain', add: 3 }],
    generator: [
      { key: 'unison', toward: 5, by: 0.7 },
      { key: 'unisonSpread', toward: 20, by: 0.5 },
    ],
  },
  {
    name: 'aggressive',
    opposite: 'gentle',
    aliases: ['angry', 'harsh', 'brutal', 'hard'],
    description: 'Driven and squashed.',
    requires: [
      { type: 'distortion', params: { drive: 12, mix: 1 } },
      { type: 'compressor', params: { threshold: -18, ratio: 4 } },
    ],
    moves: [
      { effect: 'distortion', key: 'drive', toward: 30, by: 0.5 },
      { effect: 'compressor', key: 'ratio', toward: 8, by: 0.5 },
    ],
  },
  {
    name: 'gentle',
    opposite: 'aggressive',
    aliases: ['polite', 'light', 'easy'],
    description: 'Compression and drive eased off.',
    moves: [
      { effect: 'compressor', key: 'ratio', toward: 2, by: 0.6 },
      { effect: 'distortion', key: 'drive', toward: 2, by: 0.6 },
    ],
  },
  {
    name: 'soothing',
    aliases: ['calm', 'soothe', 'restful', 'tender'],
    description:
      'A band of midrange kept and the edges taken off: the strike ' +
      'softened, the tail lengthened, the level eased back. One of the ' +
      'few traits that replaces the waveform, because the word is about ' +
      'the tone itself and no amount of filtering makes a sawtooth ' +
      'restful -- it only makes it a quiet sawtooth.',
    waveform: 'sine',
    requires: [
      { type: 'bandPassFilter', params: { center: 1200, bandwidth: 2.5 } },
    ],
    moves: [
      { effect: 'bandPassFilter', key: 'center', toward: 800, by: 0.5 },
      { effect: 'bandPassFilter', key: 'bandwidth', toward: 2.8, by: 0.5 },
    ],
    generator: [
      { key: 'attack', toward: 80, by: 0.5 },
      { key: 'release', toward: 900, by: 0.5 },
      { key: 'amplitude', toward: 0.45, by: 0.4 },
    ],
  },
  {
    name: 'spacey',
    aliases: ['echoey', 'cavernous', 'distant', 'washy'],
    description: 'Long repeats into a big tail.',
    requires: [
      { type: 'delay', params: { time: 400, feedback: 0.3, mix: 0.25 } },
      { type: 'reverb', params: { roomSize: 0.7, mix: 0.3 } },
    ],
    moves: [
      { effect: 'delay', key: 'feedback', toward: 0.45, by: 0.5 },
      { effect: 'delay', key: 'mix', toward: 0.35, by: 0.5 },
      { effect: 'reverb', key: 'mix', toward: 0.35, by: 0.5 },
    ],
  },
  {
    name: 'wobbly',
    aliases: ['vibrato', 'warped', 'unstable', 'tape'],
    description: 'Pitch and amplitude movement, slow and uneven.',
    requires: [{ type: 'flanger', params: { rate: 0.3, depth: 0.3 } }],
    moves: [
      { effect: 'flanger', key: 'depth', toward: 0.6, by: 0.5 },
      { effect: 'flanger', key: 'feedback', toward: -0.5, by: 0.5 },
    ],
  },
];

/** Look a trait up by name or alias, case-insensitively. */
export function getTrait(word: string): SoundTrait | undefined {
  const wanted = word.trim().toLowerCase();
  return SOUND_TRAITS.find(
    (trait) =>
      trait.name === wanted ||
      trait.aliases.some((alias) => alias.toLowerCase() === wanted)
  );
}

// MARK: - Base patches

const DEFAULT_ENVELOPE: EnvelopeSpec = {
  attack: 10,
  decay: 200,
  sustain: 0.7,
  release: 300,
};

/**
 * Starting points a trait can be applied to.
 *
 * Deliberately plain. A base should be a recognisable instrument with
 * room to move in every direction, not a finished sound — traits do the
 * finishing, and a base that is already extreme has nowhere to go.
 */
export const BASE_PATCHES: readonly SoundSpec[] = [
  {
    name: 'supersaw',
    description:
      'Seven detuned saws, hard across the stereo field. The trance ' +
      'sound, and the reason unison pan exists.',
    generator: {
      waveform: 'sawtooth',
      unison: 7,
      unisonSpread: 30,
      unisonPan: 1,
      amplitude: 0.7,
      envelope: { attack: 20, decay: 300, sustain: 0.8, release: 500 },
    },
    chain: [
      { type: 'lowPassFilter', params: { cutoff: 9000, resonance: 0.9 } },
      { type: 'reverb', params: { roomSize: 0.5, mix: 0.2 } },
    ],
  },
  {
    name: 'pad',
    description: 'Slow, wide and held. Sits under everything.',
    generator: {
      waveform: 'triangle',
      unison: 5,
      unisonSpread: 18,
      unisonPan: 0.8,
      amplitude: 0.6,
      envelope: { attack: 500, decay: 400, sustain: 0.9, release: 1200 },
    },
    chain: [
      { type: 'lowPassFilter', params: { cutoff: 6000, resonance: 0.7 } },
      { type: 'chorus', params: { rate: 0.4, depth: 0.4, mix: 0.35 } },
      { type: 'reverb', params: { roomSize: 0.75, mix: 0.3 } },
    ],
  },
  {
    name: 'pluck',
    description: 'Short and percussive, nothing held.',
    generator: {
      waveform: 'square',
      unison: 2,
      unisonSpread: 8,
      unisonPan: 0.4,
      amplitude: 0.7,
      envelope: { attack: 2, decay: 180, sustain: 0, release: 200 },
    },
    chain: [
      { type: 'lowPassFilter', params: { cutoff: 5000, resonance: 1.5 } },
      { type: 'delay', params: { time: 250, feedback: 0.2, mix: 0.15 } },
    ],
  },
  {
    name: 'bass',
    description: 'One octave down, mono, and not a millisecond late.',
    generator: {
      waveform: 'sawtooth',
      unison: 1,
      unisonSpread: 0,
      unisonPan: 0,
      amplitude: 0.8,
      envelope: { attack: 5, decay: 250, sustain: 0.6, release: 150 },
    },
    chain: [
      { type: 'lowPassFilter', params: { cutoff: 1800, resonance: 1.2 } },
      {
        type: 'compressor',
        params: { threshold: -18, ratio: 4, attack: 8, release: 120 },
      },
    ],
  },
  {
    name: 'lead',
    description: 'Forward and cutting, with a trail behind it.',
    generator: {
      waveform: 'sawtooth',
      unison: 3,
      unisonSpread: 12,
      unisonPan: 0.5,
      amplitude: 0.7,
      envelope: { attack: 8, decay: 200, sustain: 0.85, release: 250 },
    },
    chain: [
      { type: 'lowPassFilter', params: { cutoff: 11000, resonance: 1 } },
      { type: 'delay', params: { time: 330, feedback: 0.25, mix: 0.2 } },
      { type: 'reverb', params: { roomSize: 0.4, mix: 0.15 } },
    ],
  },
  {
    name: 'epiano',
    aliases: ['electric piano', 'piano', 'rhodes', 'wurli', 'keys'],
    description:
      'Struck and decaying, with the tine wobble that makes it read as ' +
      'jazz. Not a piano -- a subtractive synth cannot be one, since a ' +
      'piano is a hundred inharmonic strings -- but it is what a piano ' +
      'asked of an oscillator should sound like. For the real thing, ' +
      'load a sample.',
    generator: {
      waveform: 'sine',
      unison: 2,
      unisonSpread: 5,
      unisonPan: 0.3,
      amplitude: 0.6,
      // Struck, not blown: no attack to speak of, a long fall, and a
      // sustain floor low enough that a held chord thins out the way a
      // real one does rather than sitting there like an organ.
      envelope: { attack: 3, decay: 1600, sustain: 0.2, release: 500 },
    },
    chain: [
      { type: 'lowPassFilter', params: { cutoff: 4000, resonance: 0.8 } },
      { type: 'tremolo', params: { rate: 4.5, depth: 0.2 } },
      { type: 'reverb', params: { roomSize: 0.45, mix: 0.18 } },
    ],
  },
  {
    name: 'bell',
    description: 'Sine, struck. Decays and does not come back.',
    generator: {
      waveform: 'sine',
      unison: 2,
      unisonSpread: 4,
      unisonPan: 0.3,
      amplitude: 0.6,
      envelope: { attack: 1, decay: 900, sustain: 0, release: 900 },
    },
    chain: [{ type: 'reverb', params: { roomSize: 0.7, mix: 0.3 } }],
  },
];

/** Look a base patch up by name. */
export function getBasePatch(name: string): SoundSpec | undefined {
  const wanted = name.trim().toLowerCase();
  return BASE_PATCHES.find((patch) => patch.name === wanted);
}

// MARK: - Applying traits

const ENVELOPE_KEYS = new Set(['attack', 'decay', 'sustain', 'release']);

/** A chain step under construction. `ChainStep` itself is read-only. */
interface MutableStep {
  type: EffectType;
  params: Record<string, number>;
}

function ease(current: number, target: number, by: number): number {
  return current + (target - current) * Math.min(1, Math.max(0, by));
}

function moveValue(
  current: number,
  move: {
    toward?: number;
    by?: number;
    add?: number;
    scale?: number;
    set?: number;
  }
): number {
  if (move.set !== undefined) {
    return move.set;
  }
  if (move.add !== undefined) {
    return current + move.add;
  }
  if (move.scale !== undefined) {
    return current * move.scale;
  }
  if (move.toward !== undefined) {
    return ease(current, move.toward, move.by ?? 0.5);
  }
  return current;
}

function clampGenerator(key: string, value: number): number {
  if (ENVELOPE_KEYS.has(key)) {
    const param = ENVELOPE_PARAMS.find((candidate) => candidate.key === key);
    return param ? quantize(param, value) : value;
  }
  const bounds = GENERATOR_BOUNDS[key as keyof typeof GENERATOR_BOUNDS];
  if (!bounds) {
    return value;
  }
  const clamped = Math.min(bounds.max, Math.max(bounds.min, value));
  return key === 'unison' ? Math.round(clamped) : clamped;
}

/**
 * Apply traits to a patch, in order, and return a new one.
 *
 * Order matters when two traits move the same parameter — "bright then
 * warm" does not land where "warm then bright" does, for the same reason
 * it would not on a real instrument. Unknown words are ignored rather
 * than thrown, because they arrive from a text box.
 */
export function applyTraits(
  spec: SoundSpec,
  words: readonly string[]
): SoundSpec {
  const traits: SoundTrait[] = [];
  for (const word of words) {
    const trait = getTrait(word);
    if (trait) {
      traits.push(trait);
    }
  }
  return applyTraitObjects(spec, traits);
}

/**
 * The same, for traits that were built rather than looked up.
 *
 * An adjustment ("less decay") becomes a one-move trait and comes
 * through here, so there is one application path: one place that clamps,
 * one place that honours `requires`, one place that knows an envelope
 * field is not a chain parameter.
 */
export function applyTraitObjects(
  spec: SoundSpec,
  traits: readonly SoundTrait[]
): SoundSpec {
  let generator: GeneratorSpec = {
    ...spec.generator,
    envelope: { ...DEFAULT_ENVELOPE, ...spec.generator.envelope },
  };
  const chain: MutableStep[] = spec.chain.map((step) => ({
    type: step.type,
    params: { ...step.params },
  }));
  const applied: string[] = [];

  for (const trait of traits) {
    applied.push(trait.name);

    // Add what the trait needs before moving anything, so a cutoff move
    // has a filter to land on.
    for (const required of trait.requires ?? []) {
      if (chain.some((step) => step.type === required.type)) {
        continue;
      }
      const descriptor = getEffect(required.type);
      if (!descriptor) {
        continue;
      }
      chain.push({ type: required.type, params: { ...required.params } });
    }

    for (const move of trait.moves ?? []) {
      const step = chain.find((candidate) => candidate.type === move.effect);
      const param = getParam(move.effect, move.key);
      if (!step || !param) {
        // Not an error: "clean" backs off a distortion that may not be
        // in the chain, and that is simply nothing to do.
        continue;
      }
      const current = step.params[move.key] ?? param.default;
      step.params = {
        ...step.params,
        [move.key]: quantize(param, moveValue(current, move)),
      };
    }

    for (const move of trait.generator ?? []) {
      if (ENVELOPE_KEYS.has(move.key)) {
        const envelope = generator.envelope ?? {};
        const current =
          envelope[move.key as keyof EnvelopeSpec] ??
          DEFAULT_ENVELOPE[move.key as keyof EnvelopeSpec] ??
          0;
        generator = {
          ...generator,
          envelope: {
            ...envelope,
            [move.key]: clampGenerator(move.key, moveValue(current, move)),
          },
        };
        continue;
      }
      const current =
        (generator[move.key as keyof GeneratorSpec] as number | undefined) ?? 0;
      generator = {
        ...generator,
        [move.key]: clampGenerator(move.key, moveValue(current, move)),
      };
    }

    if (trait.waveform) {
      generator = { ...generator, waveform: trait.waveform };
    }
  }

  return {
    ...spec,
    generator,
    chain,
    traits: [...(spec.traits ?? []), ...applied],
  };
}

/**
 * Everything wrong with a patch, as sentences. Empty means valid.
 *
 * Strict on purpose. `Effect.setMany` silently drops parameters it does
 * not recognise, which is right for a preset saved by an older version
 * and wrong for a generated patch: the chain would apply, look correct,
 * and sound like something else.
 */
export function validateSound(spec: SoundSpec): string[] {
  const problems: string[] = [];

  if (!spec.name?.trim()) {
    problems.push('The patch has no name.');
  }

  for (const [key, bounds] of Object.entries(GENERATOR_BOUNDS)) {
    const value = spec.generator[key as keyof GeneratorSpec] as
      number | undefined;
    if (value === undefined) {
      continue;
    }
    if (value < bounds.min || value > bounds.max) {
      problems.push(
        `generator.${key} is ${value}, outside ${bounds.min}..${bounds.max}`
      );
    }
  }

  for (const [key, value] of Object.entries(spec.generator.envelope ?? {})) {
    const param = ENVELOPE_PARAMS.find((candidate) => candidate.key === key);
    if (!param) {
      problems.push(`envelope has no parameter "${key}"`);
      continue;
    }
    if (typeof value !== 'number' || value < param.min || value > param.max) {
      problems.push(
        `envelope.${key} is ${value}, outside ${param.min}..${param.max}`
      );
    }
  }

  spec.chain.forEach((step, index) => {
    if (!getEffect(step.type)) {
      problems.push(`chain[${index}] is not an effect: "${step.type}"`);
      return;
    }
    for (const [key, value] of Object.entries(step.params)) {
      const param = getParam(step.type, key);
      if (!param) {
        problems.push(`"${step.type}" has no parameter "${key}"`);
        continue;
      }
      if (value < param.min || value > param.max) {
        problems.push(
          `${step.type}.${key} is ${value}, outside ${param.min}..${param.max}`
        );
      }
    }
  });

  const types = spec.chain.map((step) => step.type);
  const duplicate = types.find((type, index) => types.indexOf(type) !== index);
  if (duplicate) {
    problems.push(`"${duplicate}" appears twice in the chain`);
  }

  return problems;
}
