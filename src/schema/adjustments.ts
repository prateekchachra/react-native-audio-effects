/**
 * Naming a parameter and a direction: "less decay", "more reverb".
 *
 * ## Why this is not a trait
 *
 * A trait is an adjective that bundles several moves — `warm` pulls the
 * ceiling down *and* the air shelf with it. An adjustment is the other
 * kind of instruction: the player already knows which control they want
 * and only has to say which way. Keeping them apart matters because a
 * trait's bundle is a judgement about what the word means, while this is
 * not a judgement at all, and bundling anything extra into "less decay"
 * would be putting words in someone's mouth.
 *
 * They share the application machinery. An adjustment becomes a
 * synthetic `SoundTrait` and goes through `applyTraits`, so it inherits
 * clamping, `requires`, envelope handling and the convergence that makes
 * saying a thing twice work.
 *
 * ## Ranges come from the schema
 *
 * Nothing here holds a number. "less" means *toward the parameter's own
 * minimum*, read from the descriptor, which is why a word works on a
 * parameter whose range is later retuned.
 */

import { ENVELOPE_PARAMS } from './generators';
import { getEffect, getParam } from './effects';
import {
  GENERATOR_BOUNDS,
  applyTraitObjects,
  type SoundSpec,
  type SoundTrait,
} from './sound';
import type { EffectType } from './types';

/** Where an adjustable word points. */
export type AdjustmentTarget =
  | { readonly kind: 'generator'; readonly key: string }
  | {
      readonly kind: 'effect';
      readonly effect: EffectType;
      readonly param: string;
    };

export interface Adjustable {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly target: AdjustmentTarget;
  /**
   * Where "faster" and "slower" point, when that is a different control.
   *
   * "More tremolo" is depth; "faster tremolo" is rate. One word, two
   * parameters, chosen by the modifier rather than by guessing.
   */
  readonly speed?: AdjustmentTarget;
  readonly description: string;
}

/**
 * The parameters a person names out loud.
 *
 * Deliberately not every parameter in the schema. A word earns a place
 * here by being something someone says while playing; the rest are
 * reached with a knob, and inventing English for them would only make
 * the parser guess more often.
 *
 * Each word points at exactly one target. "Reverb" means its mix,
 * because that is what someone asking for more of it wants — not its
 * room size, which is `room`.
 */
export const ADJUSTABLES: readonly Adjustable[] = [
  {
    name: 'attack',
    aliases: ['attack time'],
    target: { kind: 'generator', key: 'attack' },
    description: 'How long the note takes to arrive.',
  },
  {
    name: 'decay',
    aliases: ['decay time'],
    target: { kind: 'generator', key: 'decay' },
    description: 'How long it takes to fall to the sustain level.',
  },
  {
    name: 'sustain',
    aliases: [],
    target: { kind: 'generator', key: 'sustain' },
    description: 'The level a held note settles at. A level, not a time.',
  },
  {
    name: 'release',
    aliases: ['release time', 'tail'],
    target: { kind: 'generator', key: 'release' },
    description: 'How long the sound takes to go after the key comes up.',
  },
  {
    name: 'detune',
    // Not "spread": the `wide` trait already owns that word, and names
    // share one namespace.
    aliases: ['detuning'],
    target: { kind: 'generator', key: 'unisonSpread' },
    description: 'How far apart the stacked voices are tuned.',
  },
  {
    name: 'width',
    aliases: ['stereo width'],
    target: { kind: 'generator', key: 'unisonPan' },
    description: 'How far across the field the stacked voices sit.',
  },
  {
    name: 'volume',
    aliases: ['level', 'loudness'],
    target: { kind: 'generator', key: 'amplitude' },
    description: 'Output level of the generator itself.',
  },
  {
    name: 'cutoff',
    aliases: ['filter'],
    target: { kind: 'effect', effect: 'lowPassFilter', param: 'cutoff' },
    description: 'Where the low-pass ceiling sits.',
  },
  {
    name: 'resonance',
    aliases: ['q'],
    target: { kind: 'effect', effect: 'lowPassFilter', param: 'resonance' },
    description: 'How much the filter rings at the cutoff.',
  },
  {
    name: 'reverb',
    aliases: ['verb'],
    target: { kind: 'effect', effect: 'reverb', param: 'mix' },
    description: 'How much reverb is heard.',
  },
  {
    name: 'room',
    aliases: ['room size'],
    target: { kind: 'effect', effect: 'reverb', param: 'roomSize' },
    description: 'How big the reverb sounds, as opposed to how loud.',
  },
  {
    name: 'delay',
    aliases: ['echo'],
    target: { kind: 'effect', effect: 'delay', param: 'mix' },
    speed: { kind: 'effect', effect: 'delay', param: 'time' },
    description: 'How much delay is heard.',
  },
  {
    name: 'feedback',
    aliases: ['repeats'],
    target: { kind: 'effect', effect: 'delay', param: 'feedback' },
    description: 'How many times the delay repeats.',
  },
  {
    name: 'delay time',
    aliases: ['echo time'],
    target: { kind: 'effect', effect: 'delay', param: 'time' },
    description: 'The gap between repeats.',
  },
  {
    name: 'chorus',
    aliases: [],
    target: { kind: 'effect', effect: 'chorus', param: 'mix' },
    speed: { kind: 'effect', effect: 'chorus', param: 'rate' },
    description: 'How much chorus is heard.',
  },
  {
    name: 'drive',
    aliases: ['distortion', 'dirt'],
    target: { kind: 'effect', effect: 'distortion', param: 'drive' },
    description: 'How hard the signal is pushed into the distortion.',
  },
  {
    name: 'tremolo',
    aliases: ['wobble'],
    target: { kind: 'effect', effect: 'tremolo', param: 'depth' },
    speed: { kind: 'effect', effect: 'tremolo', param: 'rate' },
    description: 'How deep the level wobble goes.',
  },
] as const;

/** Which way a modifier points, before the parameter is known. */
type Sense = 'up' | 'down' | 'floor' | 'longer' | 'shorter';

/**
 * Words that say which way.
 *
 * `longer`/`shorter` are held back from a plain direction because they
 * depend on what is being measured: a slower attack is a *longer* one,
 * while a slower tremolo is a *lower* rate. The parameter's own unit
 * settles it — see {@link senseToDirection}.
 */
const MODIFIERS: readonly { written: string; sense: Sense }[] = [
  { written: 'more', sense: 'up' },
  { written: 'increase', sense: 'up' },
  { written: 'raise', sense: 'up' },
  { written: 'higher', sense: 'up' },
  { written: 'bigger', sense: 'up' },
  { written: 'deeper', sense: 'up' },
  { written: 'up', sense: 'up' },
  { written: 'less', sense: 'down' },
  { written: 'lower', sense: 'down' },
  { written: 'reduce', sense: 'down' },
  { written: 'smaller', sense: 'down' },
  { written: 'down', sense: 'down' },
  { written: 'longer', sense: 'longer' },
  { written: 'slower', sense: 'longer' },
  { written: 'shorter', sense: 'shorter' },
  { written: 'faster', sense: 'shorter' },
  { written: 'quicker', sense: 'shorter' },
  { written: 'no', sense: 'floor' },
  { written: 'remove', sense: 'floor' },
  { written: 'kill', sense: 'floor' },
  { written: 'without', sense: 'floor' },
  { written: 'zero', sense: 'floor' },
];

export type Direction = 'up' | 'down' | 'floor';

export interface Adjustment {
  readonly adjustable: Adjustable;
  /** The parameter this landed on, which "faster" can change. */
  readonly target: AdjustmentTarget;
  readonly direction: Direction;
  /** The words that produced this, for showing the user. */
  readonly written: string;
}

/** The range and unit behind a target, read from the schema. */
function rangeFor(
  target: AdjustmentTarget
): { min: number; max: number; unit: string; taper: string } | undefined {
  if (target.kind === 'generator') {
    const envelope = ENVELOPE_PARAMS.find((p) => p.key === target.key);
    if (envelope) {
      return {
        min: envelope.min,
        max: envelope.max,
        unit: envelope.unit,
        taper: envelope.taper,
      };
    }
    const bounds =
      GENERATOR_BOUNDS[target.key as keyof typeof GENERATOR_BOUNDS];
    return bounds
      ? { min: bounds.min, max: bounds.max, unit: '', taper: 'linear' }
      : undefined;
  }
  const param = getParam(target.effect, target.param);
  return param
    ? { min: param.min, max: param.max, unit: param.unit, taper: param.taper }
    : undefined;
}

/** Whether "slower" means a bigger number for this parameter. */
function isTimeLike(unit: string): boolean {
  return unit === 'ms' || unit === 's';
}

function senseToDirection(sense: Sense, unit: string): Direction {
  switch (sense) {
    case 'longer':
      return isTimeLike(unit) ? 'up' : 'down';
    case 'shorter':
      return isTimeLike(unit) ? 'down' : 'up';
    default:
      return sense;
  }
}

/** Every adjustable word, longest first so "delay time" beats "delay". */
const WORDS: readonly { written: string; adjustable: Adjustable }[] =
  ADJUSTABLES.flatMap((adjustable) =>
    [adjustable.name, ...adjustable.aliases].map((written) => ({
      written,
      adjustable,
    }))
  ).sort((a, b) => b.written.length - a.written.length);

const MODIFIER_PATTERN = MODIFIERS.map((m) => m.written)
  .sort((a, b) => b.length - a.length)
  .join('|');
const WORD_PATTERN = WORDS.map((w) => w.written.replace(/ /g, '\\s+')).join(
  '|'
);

/**
 * A modifier, then optionally some filler, then a parameter.
 *
 * The filler allows "a bit less decay" and "less of the reverb" without
 * a separate rule for each. It is bounded to two words so a modifier
 * cannot reach across a clause and claim a parameter from the next
 * instruction.
 */
const ADJUSTMENT_PATTERN = new RegExp(
  `\\b(${MODIFIER_PATTERN})\\s+(?:(?:a|the|of|bit|little|much|lot|some)\\s+){0,2}(${WORD_PATTERN})\\b`,
  'gi'
);

export function findAdjustable(word: string): Adjustable | undefined {
  const lower = word.toLowerCase().replace(/\s+/g, ' ').trim();
  return WORDS.find((entry) => entry.written === lower)?.adjustable;
}

/**
 * Read every "<modifier> <parameter>" in a phrase.
 *
 * A parameter word on its own is not an adjustment — "reverb" alone says
 * nothing about which way — which is also what keeps this out of the
 * traits' way: `wide` stays a trait, while "more stereo" is an
 * adjustment, and neither has to know about the other.
 */
export function parseAdjustments(text: string): Adjustment[] {
  const found: Adjustment[] = [];
  const seen = new Set<string>();

  for (const match of text.matchAll(ADJUSTMENT_PATTERN)) {
    const sense = MODIFIERS.find(
      (m) => m.written === match[1]!.toLowerCase()
    )?.sense;
    const adjustable = findAdjustable(match[2]!);
    if (!sense || !adjustable) {
      continue;
    }
    // "faster tremolo" is its rate; "more tremolo" is its depth.
    const isSpeed = sense === 'longer' || sense === 'shorter';
    const target =
      isSpeed && adjustable.speed ? adjustable.speed : adjustable.target;
    const range = rangeFor(target);
    if (!range) {
      continue;
    }
    // One instruction per parameter per phrase: "less decay, less decay"
    // is someone repeating themselves, not asking for twice as much.
    if (seen.has(adjustable.name)) {
      continue;
    }
    seen.add(adjustable.name);
    found.push({
      adjustable,
      target,
      direction: senseToDirection(sense, range.unit),
      written: match[0]!.toLowerCase().replace(/\s+/g, ' '),
    });
  }
  return found;
}

/**
 * How much of the remaining distance one word closes.
 *
 * Inside the 0.5–0.8 the traits use, at the bottom of it: a named
 * parameter is a more precise instruction than an adjective, so it
 * should take a smaller step and be worth saying again.
 */
const STEP = 0.5;

/**
 * What "more" multiplies a logarithmic parameter by.
 *
 * A log parameter cannot be walked linearly toward its end: attack runs
 * to four seconds, so closing half the distance from 3 ms lands on two
 * seconds, and one word has made the patch unplayable. These parameters
 * are heard in ratios — an octave of cutoff, a doubling of decay — so
 * the step is a factor, which is also why it stays meaningful wherever
 * in the range it is applied.
 */
const FACTOR = 2;

/**
 * An adjustment as a trait, so it goes through the same application.
 *
 * `requires` is populated only when the direction is up. Asking for less
 * of an effect that is not there is nothing to do — adding one in order
 * to turn it down would be the worst possible reading of "less reverb".
 */
export function adjustmentTrait(adjustment: Adjustment): SoundTrait {
  const { adjustable, target, direction } = adjustment;
  const range = rangeFor(target)!;
  const move =
    direction === 'floor'
      ? { set: range.min }
      : range.taper === 'log'
        ? { scale: direction === 'up' ? FACTOR : 1 / FACTOR }
        : { toward: direction === 'up' ? range.max : range.min, by: STEP };

  if (target.kind === 'generator') {
    return {
      name: adjustment.written,
      aliases: [],
      description: adjustable.description,
      generator: [{ key: target.key as never, ...move }],
    };
  }

  const { effect, param } = target;
  const descriptor = getEffect(effect);
  return {
    name: adjustment.written,
    aliases: [],
    description: adjustable.description,
    requires:
      direction === 'up' && descriptor
        ? [{ type: effect, params: {} }]
        : undefined,
    moves: [{ effect, key: param, ...move }],
  };
}

/**
 * Apply adjustments to a patch, in the order they were said.
 *
 * Goes through the trait machinery, so these compose with traits and
 * with each other: "warmer, less decay" is one pass over one patch, and
 * "less decay" twice halves it twice.
 */
export function applyAdjustments(
  spec: SoundSpec,
  adjustments: readonly Adjustment[]
): SoundSpec {
  return applyTraitObjects(spec, adjustments.map(adjustmentTrait));
}

/** Whether a word asks for less of whatever follows it. */
export function isReducingWord(word: string): boolean {
  const sense = MODIFIERS.find(
    (modifier) => modifier.written === word.toLowerCase()
  )?.sense;
  return sense === 'down' || sense === 'floor' || sense === 'shorter';
}
