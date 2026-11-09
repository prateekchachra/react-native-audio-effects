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
  applyTraits,
  chordNotes,
  getBasePatch,
  realiseProgression,
  validateSound,
  type Chord,
  type EffectType,
  type ProgressionStep,
  type SoundSpec,
  type Voicing,
} from '../schema';
import { isEffectAvailable } from '../api/capabilities';
import type { PolySynth, PolySynthOptions } from '../api/PolySynth';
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
  /** What it started playing, if anything. */
  readonly performance?: {
    readonly chords: readonly string[];
    readonly tempo: number;
    readonly voicing: Voicing;
    readonly loop: boolean;
  };
}

export interface SoundAgentOptions {
  /** The synth to drive. */
  synth: PolySynth;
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

    const sound = await this.applySound(request);
    const performance = this.perform(request);

    return { ...sound, request, performance };
  }

  /** Stop a running progression and release every note. */
  stop(): void {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers = [];
    this.playing = false;
    this.synthValue.allNotesOff();
  }

  // ------------------------------------------------------------ the sound

  private async applySound(
    request: SoundRequest
  ): Promise<Omit<SoundAgentResult, 'request' | 'performance'>> {
    const changes: string[] = [];
    const skipped: EffectType[] = [];

    // A named base replaces the patch; anything else moves the one that
    // is already sounding. That is what makes "brighter" relative.
    const start = request.base
      ? (getBasePatch(request.base) ?? this.specValue)
      : this.specValue;
    if (request.base) {
      changes.push(`patch: ${request.base}`);
    }

    const next = applyTraits(start, request.traits);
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
          `rebuilt: ${needsRebuild.waveform ?? 'same wave'}, unison ` +
            `${needsRebuild.unison}`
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
        changes.push(
          'left the oscillators alone: changing the waveform or unison ' +
            'count needs a new synth'
        );
      }
    }

    changes.push(...this.writeGenerator(next));
    changes.push(...(await this.writeChain(next, skipped)));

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

  private writeGenerator(next: SoundSpec): string[] {
    const changes: string[] = [];
    const synth = this.synthValue;
    const generator = next.generator;

    if (
      generator.unisonSpread !== undefined &&
      generator.unisonSpread !== this.specValue.generator.unisonSpread
    ) {
      synth.setUnisonSpread(generator.unisonSpread);
      changes.push(`detune: ${generator.unisonSpread.toFixed(0)}¢`);
    }
    if (
      generator.unisonPan !== undefined &&
      generator.unisonPan !== this.specValue.generator.unisonPan
    ) {
      synth.setUnisonPan(generator.unisonPan);
      changes.push(`width: ${generator.unisonPan.toFixed(2)}`);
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
      changes.push(
        `${key}: ${key === 'sustain' ? value.toFixed(2) : `${value.toFixed(0)} ms`}`
      );
    }
    return changes;
  }

  private async writeChain(
    next: SoundSpec,
    skipped: EffectType[]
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
        changes.push(`added ${step.type}`);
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
      for (const [key, value] of moved) {
        changes.push(`${step.type}.${key}: ${format(value)}`);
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
      return undefined;
    }

    const tempo = request.tempo ?? this.options.tempo ?? 100;
    const voicing = request.voicing ?? 'close';
    const loop = request.loop ?? false;

    this.stop();
    this.playing = true;
    this.schedule(steps, tempo, voicing, loop);

    return {
      chords: steps.map((step) => step.chord.symbol),
      tempo,
      voicing,
      loop,
    };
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
    index = 0
  ): void {
    if (!this.playing) {
      return;
    }
    const step = steps[index];
    if (!step) {
      if (loop) {
        this.schedule(steps, tempo, voicing, loop, 0);
      } else {
        this.playing = false;
      }
      return;
    }

    const beatMs = 60000 / tempo;
    const holdMs = step.beats * beatMs;
    const notes = this.notesFor(step.chord, voicing);
    for (const note of notes) {
      this.synthValue.noteOn(note);
    }

    this.timers.push(
      setTimeout(
        () => {
          for (const note of notes) {
            this.synthValue.noteOff(note);
          }
          this.schedule(steps, tempo, voicing, loop, index + 1);
          // A hair of gap rather than note-off and note-on in the same
          // tick: the release has to start before the next chord takes the
          // voices, or a held pad swallows the change.
        },
        Math.max(60, holdMs - 40)
      )
    );
  }

  private notesFor(chord: Chord, voicing: Voicing): number[] {
    return chordNotes(chord, {
      octave: this.options.octave ?? 4,
      voicing,
    });
  }
}

function format(value: number): string {
  if (Math.abs(value) >= 1000) {
    return `${(value / 1000).toFixed(1)}k`;
  }
  return Number.isInteger(value) ? `${value}` : value.toFixed(2);
}
