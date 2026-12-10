/**
 * Instruments that have to be sampled, and what to do when they cannot be.
 *
 * ## Why this table exists
 *
 * A word like "piano" is not a description of a tone, it is the name of
 * an object. Subtractive synthesis is one oscillator shape through a
 * filter; a piano is a hundred-odd inharmonic strings struck by hammers.
 * No cutoff reaches it from a sawtooth, and every attempt to get closer
 * adds another effect and arrives no nearer.
 *
 * So these words route to the sampler. Each one also names the patch to
 * fall back to when no sampler is available — on Android, or before a
 * sample has been fetched — because a near miss that says it is a near
 * miss beats silence.
 *
 * `rootNote` is a declared assumption, not a measurement. A sample
 * fetched from a library arrives with no reliable pitch metadata, so
 * this is the note we assume it was recorded at and the tuning of the
 * whole instrument depends on it being right. Where it is wrong the
 * instrument is transposed, which sounds like bad tuning rather than
 * like a bug — so it is exposed for the player to correct.
 */

/** An instrument that wants a recording rather than an oscillator. */
export interface SampledInstrument {
  readonly name: string;
  /** Words that mean this instrument. */
  readonly aliases: readonly string[];
  /** What to ask a sample library for. */
  readonly query: string;
  /** The note the sample is assumed to be recorded at. 60 is middle C. */
  readonly rootNote: number;
  /** The patch to use when there is no sampler. Always a near miss. */
  readonly fallbackPatch: string;
  readonly description: string;
}

export const SAMPLED_INSTRUMENTS: readonly SampledInstrument[] = [
  {
    name: 'piano',
    aliases: ['grand piano', 'acoustic piano', 'upright piano'],
    query: 'piano single note C4',
    rootNote: 60,
    fallbackPatch: 'epiano',
    description:
      'Hammered strings. The canonical thing a synth cannot be, and the ' +
      'reason the sampler exists.',
  },
  {
    name: 'rhodes',
    aliases: ['electric piano', 'wurlitzer'],
    query: 'rhodes electric piano note',
    rootNote: 60,
    fallbackPatch: 'epiano',
    description:
      'Tines struck by hammers. The one instrument here a synth gets ' +
      'genuinely close to, which is why `epiano` is a fair substitute.',
  },
  {
    name: 'guitar',
    aliases: ['acoustic guitar', 'electric guitar', 'nylon guitar'],
    query: 'guitar single note pluck',
    rootNote: 52,
    fallbackPatch: 'pluck',
    description: 'Plucked string, inharmonic and body-resonant.',
  },
  {
    name: 'strings',
    aliases: ['violin', 'cello', 'viola', 'orchestra'],
    query: 'violin sustained note',
    rootNote: 60,
    fallbackPatch: 'pad',
    description: 'Bowed and continuously excited, unlike anything struck.',
  },
  {
    name: 'flute',
    aliases: ['woodwind', 'clarinet', 'recorder'],
    query: 'flute sustained note',
    rootNote: 72,
    fallbackPatch: 'bell',
    description: 'Breath noise over a nearly pure tone.',
  },
  {
    name: 'brass',
    aliases: ['trumpet', 'horn', 'saxophone', 'sax', 'trombone'],
    query: 'trumpet sustained note',
    rootNote: 58,
    fallbackPatch: 'lead',
    description: 'Lip-driven, with a spectrum that opens as it gets louder.',
  },
  {
    name: 'voice',
    aliases: ['choir', 'vocal', 'singer'],
    query: 'choir vocal sustained ah',
    rootNote: 60,
    fallbackPatch: 'pad',
    description: 'Formants, which a filter can only imitate one of.',
  },
] as const;

/** Every word naming a sampled instrument, longest first. */
const INSTRUMENT_WORDS: readonly {
  written: string;
  instrument: SampledInstrument;
}[] = SAMPLED_INSTRUMENTS.flatMap((instrument) =>
  [instrument.name, ...instrument.aliases].map((written) => ({
    written,
    instrument,
  }))
).sort((a, b) => b.written.length - a.written.length);

/**
 * The instrument a phrase names, if any.
 *
 * Longest match first, so "electric piano" is the Rhodes and not the
 * piano inside it.
 */
export function findInstrument(text: string): SampledInstrument | undefined {
  const lower = text.toLowerCase();
  return INSTRUMENT_WORDS.find(({ written }) => lower.includes(written))
    ?.instrument;
}

export function getInstrument(name: string): SampledInstrument | undefined {
  const lower = name.toLowerCase();
  return SAMPLED_INSTRUMENTS.find(
    (instrument) =>
      instrument.name === lower || instrument.aliases.includes(lower)
  );
}

/** What to play a request on. */
export type InstrumentChoice =
  | { readonly kind: 'sampler'; readonly instrument: SampledInstrument }
  | {
      readonly kind: 'generator';
      /** Set when a sampled instrument was asked for and substituted. */
      readonly substituteFor?: SampledInstrument;
      readonly patch?: string;
    };

/**
 * Choose between the sampler and the oscillators.
 *
 * Pure, so the rule can be tested without an engine: naming a real
 * instrument asks for the sampler, and the answer when there is no
 * sampler is a named substitution rather than a refusal or a silence.
 */
export function chooseInstrument(
  text: string,
  options: { samplerAvailable: boolean }
): InstrumentChoice {
  const instrument = findInstrument(text);
  if (!instrument) {
    return { kind: 'generator' };
  }
  if (options.samplerAvailable) {
    return { kind: 'sampler', instrument };
  }
  return {
    kind: 'generator',
    substituteFor: instrument,
    patch: instrument.fallbackPatch,
  };
}
