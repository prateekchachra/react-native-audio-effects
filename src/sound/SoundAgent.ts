/**
 * Type what you want; the synth becomes it, and plays.
 *
 * Two capabilities over one text box. "Warmer" moves the parameters of
 * whatever is sounding right now. "Play a ii-V-I in F" performs on it.
 * "A nice jazz progression on a supersaw" does both.
 *
 * ```ts
 * const agent = new SoundAgent({ synth });
 *
 * await agent.run('warm huge supersaw');   // the patch moves
 * await agent.run('play A#7');             // it plays
 * await agent.run('brighter');             // relative to what it is now
 * await agent.run('jazz progression in F at 120');
 * ```
 *
 * ## Nothing is saved
 *
 * There is no preset here on purpose. The instruction applies to the
 * live patch and the result is the sound, not a file — which is what
 * makes "brighter" meaningful twice in a row.
 *
 * ## Two kinds of change
 *
 * `PolySynth` can be retuned while it plays — unison spread, stereo
 * width, envelope, level, and every effect parameter are live writes
 * over JSI. Its **waveform and unison count are constructor options**:
 * each voice is a native source, and changing how many oscillators a
 * note uses means building new ones.
 *
 * So a request that only colours the sound never interrupts it, and one
 * that changes the oscillators needs a new synth. The agent will do
 * that if it was given a `rebuild` function, and otherwise reports the
 * change as refused rather than pretending to have made it. Either way
 * the result says which happened.
 *
 * ## Timing
 *
 * Progressions are scheduled with JavaScript timers, which jitter by a
 * few milliseconds. Inaudible on held chords, which is what this plays;
 * a tight arpeggio would need scheduling the engine does not expose yet.
 */

import {
  applyAdjustments,
  applyTraits,
  chooseInstrument,
  chordNotes,
  getBasePatch,
  voiceLead,
  realiseProgression,
  validateSound,
  type Chord,
  type EffectType,
  type GeneratorSpec,
  type InstrumentChoice,
  type ProgressionStep,
  type SampledInstrument,
  type SoundSpec,
  type Voicing,
} from '../schema';
import { isEffectAvailable } from '../api/capabilities';
import type { PolySynth, PolySynthOptions } from '../api/PolySynth';
import type { Sampler } from '../api/Sampler';
import { unisonForPolyphony } from '../api/voicePool';
import { parseSoundRequest, type SoundRequest } from './query';

/** What one run did. */
export interface SoundAgentResult {
  readonly request: SoundRequest;
  /** The patch as it now stands. */
  readonly spec: SoundSpec;
  /** Changes made, in words, for showing the user. */
  readonly changes: readonly string[];
  /** Effects the patch wanted that this platform does not implement. */
  readonly skipped: readonly EffectType[];
  /**
   * Set when the request needed new oscillators and no `rebuild` was
   * available, so the waveform or unison count was left alone.
   */
  readonly needsRebuild?: PolySynthOptions;
  /** Which instrument played, and why. */
  readonly instrument?: InstrumentChoice;
  /** What it started playing, if anything. */
  readonly performance?: {
    readonly chords: readonly string[];
    readonly tempo: number;
    readonly voicing: Voicing;
    readonly loop: boolean;
    /** True when this was the remembered performance, played again. */
    readonly replayed?: boolean;
  };
}

export interface SoundAgentOptions {
  /** The synth to drive. */
  synth: PolySynth;
  /**
   * A sampler to use when the request names a real instrument.
   *
   * Without one, "piano" falls back to the nearest patch and the result
   * says which substitution was made rather than quietly sounding like
   * a synth.
   */
  sampler?: Sampler;
  /**
   * Find a recording for an instrument. Returns a URI, or undefined when
   * nothing was found.
   *
   * A hook for the same reason `interpret` is one: fetching samples means
   * a network and a source, and the agent should not care which. The
   * example app wires this to the Openverse search already in
   * `src/samples`.
   */
  provideSample?: (
    instrument: SampledInstrument
  ) => Promise<string | undefined>;
  /**
   * Build a replacement synth when the waveform or unison count has to
   * change. Without it those changes are reported, not made.
   */
  rebuild?: (options: PolySynthOptions) => Promise<PolySynth>;
  /**
   * Replace the vocabulary parser — with a language model, typically.
   *
   * A hook rather than a dependency, for the reason `SampleAgent` gives:
   * every model needs a key, and the feature has to work without one.
   * A model mainly buys phrasings the vocabulary has no entry for.
   */
  interpret?: (prompt: string) => Promise<SoundRequest> | SoundRequest;
  /**
   * Called whenever the set of sounding notes changes.
   *
   * What a keyboard display hangs off. The agent plays through timers
   * rather than through the UI, so without this the on-screen keys stay
   * dark while a progression runs and there is no way to see whether
   * anything is being played at all — which makes silence impossible to
   * tell apart from a chord that never fired.
   */
  onNotes?: (notes: readonly number[]) => void;
  /** Fallback tempo when a request names none. */
  tempo?: number;
  /** Octave chords are played in. Scientific pitch notation. */
  octave?: number;
}

/** The patch the agent assumes when it has not been told otherwise. */
const STARTING_SPEC: SoundSpec = {
  name: 'current',
  generator: { waveform: 'sawtooth' },
  chain: [],
};

export class SoundAgent {
  private synthValue: PolySynth;
  private readonly options: SoundAgentOptions;
  private specValue: SoundSpec;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private playing = false;
  /** Which instrument the last run settled on. */
  private choice: InstrumentChoice = { kind: 'generator' };
  /** The instrument the sampler currently holds a recording for. */
  private loadedInstrument: SampledInstrument | undefined;
  /**
   * The last thing played, kept so that changing the sound can be heard.
   *
   * "brighter" names no notes, so without this it shapes the patch and
   * plays nothing -- which is indistinguishable from having lost the
   * chord. The sound was never lost; there was simply nothing sounding
   * to demonstrate it on.
   */
  private lastPerformed:
    | {
        steps: readonly ProgressionStep[];
        tempo: number;
        voicing: Voicing;
        loop: boolean;
      }
    | undefined;

  constructor(options: SoundAgentOptions) {
    this.options = options;
    this.synthValue = options.synth;
    this.specValue = {
      ...STARTING_SPEC,
      generator: {
        ...STARTING_SPEC.generator,
        unisonSpread: options.synth.unisonSpread,
        unisonPan: options.synth.unisonPan,
      },
      chain: options.synth.effects.map((effect) => ({
        type: effect.type,
        params: effect.getValues(),
      })),
    };
  }

  get synth(): PolySynth {
    return this.synthValue;
  }

  /** The patch as the agent understands it. */
  get spec(): SoundSpec {
    return this.specValue;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  /**
   * Interpret one instruction and carry it out.
   *
   * Everything happens in one pass: the patch moves first, then the
   * performance starts, so a chord is played through the sound that was
   * asked for in the same sentence.
   */
  async run(prompt: string): Promise<SoundAgentResult> {
    const request = await Promise.resolve(
      (this.options.interpret ?? parseSoundRequest)(prompt)
    );

    if (request.reset) {
      return { ...(await this.reset()), request };
    }

    // Decide what is playing before shaping it: a request for a piano is
    // a request for a different instrument, not a different filter, and
    // the patch work below is only meaningful for the oscillators.
    this.choice = chooseInstrument(prompt, {
      samplerAvailable: this.options.sampler !== undefined,
    });

    const sampled = await this.prepareSampler();
    const sound = await this.applySound(request, sampled);
    const performance = this.perform(request);

    return { ...sound, request, performance, instrument: this.choice };
  }

  /**
   * Forget everything and go back to the starting sound.
   *
   * Stops what is playing, empties the effect chain, drops the
   * accumulated patch and forgets the remembered chord. The traits are
   * deliberately relative — "brighter" means brighter *than it is now* —
   * which is what makes them worth typing twice, and also what makes a
   * way back necessary: after enough of them there is no phrase that
   * means "as it was".
   *
   * The oscillators are left alone unless a `rebuild` was supplied,
   * since waveform and unison count cannot change without a new synth.
   */
  async reset(): Promise<SoundAgentResult> {
    this.stop();
    this.lastPerformed = undefined;
    this.loadedInstrument = undefined;
    this.choice = { kind: 'generator' };

    const changes: string[] = [];

    // Remove in reverse: each removal rebuilds the chain, and walking
    // backwards means the indices ahead of the one being removed have
    // not moved.
    const chain = [...this.synthValue.effects].reverse();
    for (const effect of chain) {
      await this.synthValue.removeEffect(effect);
      changes.push(`removed: ${effect.type}`);
    }

    const generator = STARTING_SPEC.generator;
    if (this.options.rebuild && this.needsNewOscillators(generator)) {
      this.synthValue = await this.options.rebuild({
        waveform: generator.waveform,
        unison: generator.unison ?? 1,
      });
      changes.push(`rebuilt: ${generator.waveform ?? 'same wave'} ×1`);
    }

    this.specValue = { ...STARTING_SPEC };
    changes.push('reset: starting sound');

    return {
      request: { traits: [], understood: {} },
      spec: this.specValue,
      changes,
      skipped: [],
      instrument: this.choice,
    };
  }

  /** Whether the current spec's oscillators differ from `wanted`. */
  private needsNewOscillators(wanted: GeneratorSpec): boolean {
    const current = this.specValue.generator;
    return (
      wanted.waveform !== current.waveform ||
      (wanted.unison ?? 1) !== (current.unison ?? 1)
    );
  }

  /** Stop a running progression and release every note. */
  stop(): void {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers = [];
    this.playing = false;
    this.voice.allNotesOff();
    this.options.onNotes?.([]);
  }

  // ------------------------------------------------------------ the sound

  /**
   * Make sure the sampler holds the instrument that was asked for.
   *
   * Returns the words to report. Fetching is the host's job through
   * `provideSample`; when it finds nothing the run falls back to the
   * oscillators rather than playing silence, and says so.
   */
  private async prepareSampler(): Promise<string[]> {
    if (this.choice.kind !== 'sampler') {
      return [];
    }
    const { instrument } = this.choice;
    const sampler = this.options.sampler;
    if (!sampler) {
      return [];
    }
    if (this.loadedInstrument?.name === instrument.name) {
      return [];
    }
    if (!this.options.provideSample) {
      this.choice = {
        kind: 'generator',
        substituteFor: instrument,
        patch: instrument.fallbackPatch,
      };
      return [
        `${instrument.name}: no fetcher, using ${instrument.fallbackPatch}`,
      ];
    }

    const uri = await this.options.provideSample(instrument);
    if (!uri) {
      this.choice = {
        kind: 'generator',
        substituteFor: instrument,
        patch: instrument.fallbackPatch,
      };
      return [
        `${instrument.name}: none found, using ${instrument.fallbackPatch}`,
      ];
    }

    await sampler.loadSample(uri, { rootNote: instrument.rootNote });
    this.loadedInstrument = instrument;
    return [`sampled: ${instrument.name}`];
  }

  /** Whatever is sounding: the sampler when one is chosen, else the synth. */
  private get voice(): {
    noteOn(note: number): void;
    noteOff(note: number): void;
    allNotesOff(): void;
  } {
    const sampler = this.options.sampler;
    if (this.choice.kind === 'sampler' && sampler) {
      return {
        noteOn: (note) => sampler.noteOn(note),
        noteOff: (note) => sampler.noteOff(note),
        allNotesOff: () => sampler.allNotesOff(),
      };
    }
    return this.synthValue;
  }

  private async applySound(
    request: SoundRequest,
    sampled: readonly string[] = []
  ): Promise<Omit<SoundAgentResult, 'request' | 'performance'>> {
    const changes: string[] = [...sampled];
    const skipped: EffectType[] = [];

    // A substituted instrument starts from its fallback patch, so
    // "piano" with no sampler still lands somewhere piano-shaped.
    if (this.choice.kind === 'generator' && this.choice.patch) {
      request = { ...request, base: request.base ?? this.choice.patch };
    }

    // A named base replaces the patch; anything else moves the one that
    // is already sounding. That is what makes "brighter" relative.
    const start = request.base
      ? (getBasePatch(request.base) ?? this.specValue)
      : this.specValue;
    if (request.base) {
      changes.push(`patch: ${request.base}`);
    }

    // Traits first, then adjustments: an adjective sets the shape and a
    // named parameter corrects it, which is the order they are said in
    // ("warmer, but less decay") and the only order where the correction
    // is not immediately overwritten.
    const widened = applyAdjustments(
      applyTraits(start, request.traits),
      request.adjustments ?? []
    );

    // Unison is spent per note, so a wide patch and a chord compete for
    // the same voice pool: the supersaw's seven saws leave room for one
    // note, which turns a four-note chord into a one-note chord with no
    // warning. Notes win -- a thinner chord is still the chord that was
    // asked for, while the lushest possible single note is not.
    const polyphony = this.polyphonyFor(request);
    const next = this.fitUnison(widened, polyphony);
    const askedFor = widened.generator.unison ?? 1;
    const fitted = next.generator.unison ?? 1;
    if (fitted !== askedFor) {
      changes.push(`unison: ${askedFor} → ${fitted} (${polyphony} notes)`);
    }

    if (request.understood.ignored) {
      changes.push(request.understood.ignored);
    }

    const problems = validateSound(next);
    if (problems.length > 0) {
      // The trait table is tested against every base, so this means a
      // caller supplied the spec. Refuse rather than write nonsense to
      // the DSP.
      throw new Error(`The resulting patch is not valid: ${problems[0]}`);
    }

    const needsRebuild = this.oscillatorChange(next);
    if (needsRebuild) {
      if (this.options.rebuild) {
        const previousEffects = this.synthValue.effects.map(
          (effect) => effect.type
        );
        this.synthValue = await this.options.rebuild(needsRebuild);
        changes.push(
          `rebuilt: ${needsRebuild.waveform ?? 'same wave'} ×${needsRebuild.unison}`
        );
        // A new synth has no chain, so anything the old one carried has
        // to be rebuilt before the parameter pass below.
        for (const type of previousEffects) {
          if (
            isEffectAvailable(type) &&
            !next.chain.some((step) => step.type === type)
          ) {
            await this.synthValue.addEffect(type);
          }
        }
      } else {
        changes.push('oscillators: unchanged, no rebuild hook');
      }
    }

    // A whole patch moves every parameter it owns, and naming each one
    // buries the single line that matters. Detail is for the times
    // something was nudged, not replaced.
    const detailed = !request.base;
    changes.push(...this.writeGenerator(next, detailed));
    changes.push(...(await this.writeChain(next, skipped, detailed)));

    this.specValue = next;
    return {
      spec: next,
      changes,
      skipped,
      needsRebuild:
        needsRebuild && !this.options.rebuild ? needsRebuild : undefined,
    };
  }

  /**
   * The constructor-only options a patch wants, if they differ.
   *
   * Compared against the spec rather than the synth, because `PolySynth`
   * does not report its own waveform or unison count — there is no
   * setter, so there is nothing to read back.
   */
  private oscillatorChange(next: SoundSpec): PolySynthOptions | undefined {
    const current = this.specValue.generator;
    const wanted = next.generator;
    const waveformChanged = wanted.waveform !== current.waveform;
    const unisonChanged = (wanted.unison ?? 1) !== (current.unison ?? 1);
    if (!waveformChanged && !unisonChanged) {
      return undefined;
    }
    return {
      waveform: wanted.waveform,
      unison: wanted.unison ?? 1,
      unisonSpread: wanted.unisonSpread,
      unisonPan: wanted.unisonPan,
      amplitude: wanted.amplitude,
    };
  }

  private writeGenerator(next: SoundSpec, report = true): string[] {
    const changes: string[] = [];
    const synth = this.synthValue;
    const generator = next.generator;

    if (
      generator.unisonSpread !== undefined &&
      generator.unisonSpread !== this.specValue.generator.unisonSpread
    ) {
      synth.setUnisonSpread(generator.unisonSpread);
      if (report) {
        changes.push(`detune: ${generator.unisonSpread.toFixed(0)}¢`);
      }
    }
    if (
      generator.unisonPan !== undefined &&
      generator.unisonPan !== this.specValue.generator.unisonPan
    ) {
      synth.setUnisonPan(generator.unisonPan);
      if (report) {
        changes.push(`width: ${generator.unisonPan.toFixed(2)}`);
      }
    }
    if (
      generator.amplitude !== undefined &&
      generator.amplitude !== this.specValue.generator.amplitude
    ) {
      synth.setAmplitude(generator.amplitude);
    }

    const envelope = generator.envelope ?? {};
    const before = this.specValue.generator.envelope ?? {};
    for (const key of ['attack', 'decay', 'sustain', 'release'] as const) {
      const value = envelope[key];
      if (value === undefined || value === before[key]) {
        continue;
      }
      synth.setEnvelopeParam(key, value);
      if (report) {
        changes.push(
          `${key}: ${key === 'sustain' ? value.toFixed(2) : `${value.toFixed(0)} ms`}`
        );
      }
    }
    return changes;
  }

  private async writeChain(
    next: SoundSpec,
    skipped: EffectType[],
    report = true
  ): Promise<string[]> {
    const changes: string[] = [];

    for (const step of next.chain) {
      if (!isEffectAvailable(step.type)) {
        skipped.push(step.type);
        continue;
      }
      let effect = this.synthValue.effects.find(
        (candidate) => candidate.type === step.type
      );
      if (!effect) {
        effect = await this.synthValue.addEffect(step.type);
        changes.push(`added: ${step.type}`);
      }

      // One batch per effect: on Android the whole group lands within a
      // single audio cycle, so a patch change does not zipper while a
      // chord is held.
      const moved = Object.entries(step.params).filter(
        ([key, value]) => effect!.get(key) !== value
      );
      if (moved.length === 0) {
        continue;
      }
      effect.setMany(step.params);
      if (!report) {
        continue;
      }
      for (const [key, value] of moved) {
        changes.push(`${key}: ${format(value)}`);
      }
    }
    return changes;
  }

  // ----------------------------------------------------------- the playing

  private perform(
    request: SoundRequest
  ): SoundAgentResult['performance'] | undefined {
    const steps = this.stepsFor(request);
    if (steps.length === 0) {
      // Nothing new to play. If something is still sounding, the change
      // has already been heard on it -- parameters are live. Otherwise
      // play the last thing again, so "brighter" is audible rather than
      // merely reported.
      if (this.playing || !this.lastPerformed) {
        return undefined;
      }
      const { steps: last, tempo, voicing, loop } = this.lastPerformed;
      this.playing = true;
      this.schedule(last, tempo, voicing, loop);
      return {
        chords: last.map((step) => step.chord.symbol),
        tempo,
        voicing,
        loop,
        replayed: true,
      };
    }

    const tempo = request.tempo ?? this.options.tempo ?? 100;
    const voicing = request.voicing ?? 'close';
    const loop = request.loop ?? false;

    this.stop();
    this.playing = true;
    this.lastPerformed = { steps, tempo, voicing, loop };
    this.schedule(steps, tempo, voicing, loop);

    return {
      chords: steps.map((step) => step.chord.symbol),
      tempo,
      voicing,
      loop,
    };
  }

  /**
   * The most notes that will sound at once for this request.
   *
   * Zero when nothing is going to be played, which leaves the patch's own
   * unison alone: a lead played by hand is entitled to all seven saws.
   */
  private polyphonyFor(request: SoundRequest): number {
    const steps = this.stepsFor(request);
    if (steps.length === 0) {
      return 0;
    }
    const voicing = request.voicing ?? 'close';
    return steps.reduce(
      (most, step) => Math.max(most, this.notesFor(step.chord, voicing).length),
      0
    );
  }

  /** The same patch, detuned only as wide as `polyphony` notes allow. */
  private fitUnison(spec: SoundSpec, polyphony: number): SoundSpec {
    const wanted = spec.generator.unison ?? 1;
    if (polyphony < 2 || wanted <= 1) {
      return spec;
    }
    const allowed = unisonForPolyphony(polyphony, wanted);
    if (allowed === wanted) {
      return spec;
    }
    return { ...spec, generator: { ...spec.generator, unison: allowed } };
  }

  private stepsFor(request: SoundRequest): ProgressionStep[] {
    if (request.chords && request.chords.length > 0) {
      return request.chords.map((chord) => ({ chord, beats: 4 }));
    }
    if (request.progression) {
      return realiseProgression(request.progression, request.key ?? 0);
    }
    if (request.chord) {
      return [{ chord: request.chord, beats: 4 }];
    }
    return [];
  }

  /**
   * Chain one timer per chord rather than scheduling them all up front,
   * so `stop()` has one pending timer to cancel and a loop needs no
   * special case.
   */
  private schedule(
    steps: readonly ProgressionStep[],
    tempo: number,
    voicing: Voicing,
    loop: boolean,
    index = 0,
    previous?: readonly number[]
  ): void {
    if (!this.playing) {
      return;
    }
    const step = steps[index];
    if (!step) {
      if (loop) {
        // Carry the last chord forward so the loop point leads as
        // smoothly as every other bar line.
        this.schedule(steps, tempo, voicing, loop, 0, previous);
      } else {
        this.playing = false;
      }
      return;
    }

    const beatMs = 60000 / tempo;
    const holdMs = step.beats * beatMs;
    const notes = this.notesFor(step.chord, voicing, previous);
    const voice = this.voice;
    for (const note of notes) {
      voice.noteOn(note);
    }
    this.options.onNotes?.(notes);

    this.timers.push(
      setTimeout(
        () => {
          for (const note of notes) {
            voice.noteOff(note);
          }
          this.options.onNotes?.([]);
          this.schedule(steps, tempo, voicing, loop, index + 1, notes);
          // A hair of gap rather than note-off and note-on in the same
          // tick: the release has to start before the next chord takes the
          // voices, or a held pad swallows the change.
        },
        Math.max(60, holdMs - 40)
      )
    );
  }

  /**
   * The notes of one chord, placed near the chord before it.
   *
   * Without `previous` every chord is stacked from its own root in a
   * fixed octave, so a progression leaps an octave between chords
   * instead of moving by a semitone — right notes, wrong music.
   */
  private notesFor(
    chord: Chord,
    voicing: Voicing,
    previous?: readonly number[]
  ): number[] {
    return voiceLead(
      chordNotes(chord, {
        octave: this.options.octave ?? 4,
        voicing,
      }),
      previous
    );
  }
}

function format(value: number): string {
  if (Math.abs(value) >= 1000) {
    return `${(value / 1000).toFixed(1)}k`;
  }
  return Number.isInteger(value) ? `${value}` : value.toFixed(2);
}
