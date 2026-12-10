/**
 * A polyphonic sampler: one recording played across the keyboard.
 *
 * ## Why this is not a `PolySynth`
 *
 * `PolySynth` builds polyphony out of one native source per voice, and
 * the pool is capped at eight sources because the graph cannot carry
 * more (see `voicePool.ts`). The native sampler is a single audio unit
 * that allocates its own voices, so a ten-note chord costs one node —
 * which is the difference between an instrument that can play piano
 * chords and one that cannot.
 *
 * It follows that none of the unison vocabulary applies here. There is
 * no detune to spend, because there are no stacked oscillators: width
 * comes from the recording and from the chain.
 *
 * ## Why a synth cannot do this instead
 *
 * Subtractive synthesis is one oscillator shape through a filter. A
 * piano is a hundred-odd inharmonic strings struck by hammers, and no
 * filter reaches that from a sawtooth. Words naming a real instrument
 * belong here; words describing a tone belong to the synth.
 *
 * iOS only for now: `createSampler` rejects with `EFFECT_UNAVAILABLE`
 * on Android, where there is no sampler to build on.
 */

import NativeAudioEffects, {
  type SamplerSample,
  type SamplerOptions,
} from '../NativeAudioEffects';
import type { EffectType } from '../schema';
import type { Effect } from './Effect';
import { Source } from './Source';

export interface SamplerCreateOptions extends SamplerOptions {
  /** A sample to load immediately. Without one the sampler is silent. */
  uri?: string;
}

export class Sampler {
  /** The underlying source: its chain, volume and pan are the sampler's. */
  readonly source: Source;

  private sample: SamplerSample | undefined;
  private sounding = new Set<number>();
  private disposed = false;

  private constructor(source: Source) {
    this.source = source;
  }

  /**
   * Allocate a sampler, optionally loading a sample into it.
   *
   * Rejects on a platform with no sampler rather than returning one that
   * never makes a sound.
   */
  static async create(options: SamplerCreateOptions = {}): Promise<Sampler> {
    const { uri, ...samplerOptions } = options;
    const id = await NativeAudioEffects.createSampler(samplerOptions);
    const sampler = new Sampler(
      new Source(id, 'sampler', {
        durationSec: 0,
        sampleRate: 0,
        channelCount: 0,
        peaks: [],
      })
    );
    if (uri) {
      await sampler.loadSample(uri, samplerOptions);
    }
    return sampler;
  }

  /**
   * Load, or replace, the sample.
   *
   * The chain and the envelope survive, so auditioning one instrument
   * after another does not mean rebuilding the sound around it — which
   * is the entire point of being able to try samples.
   */
  async loadSample(
    uri: string,
    options: SamplerOptions = {}
  ): Promise<SamplerSample> {
    this.assertLive();
    this.allNotesOff();
    this.sample = await NativeAudioEffects.loadSamplerSample(
      this.source.id,
      uri,
      options
    );
    return this.sample;
  }

  /** What is loaded, or undefined while the sampler is still empty. */
  get loaded(): SamplerSample | undefined {
    return this.sample;
  }

  // ------------------------------------------------------------- playing

  noteOn(note: number, options: { velocity?: number } = {}): void {
    if (this.disposed) {
      return;
    }
    this.sounding.add(note);
    NativeAudioEffects.samplerNoteOn(
      this.source.id,
      note,
      options.velocity ?? 100
    );
  }

  noteOff(note: number): void {
    if (this.disposed) {
      return;
    }
    this.sounding.delete(note);
    NativeAudioEffects.samplerNoteOff(this.source.id, note);
  }

  allNotesOff(): void {
    if (this.disposed) {
      return;
    }
    this.sounding.clear();
    NativeAudioEffects.samplerAllNotesOff(this.source.id);
  }

  get activeNotes(): number[] {
    return [...this.sounding].sort((a, b) => a - b);
  }

  // -------------------------------------------------------------- shaping

  /**
   * Set an ADSR parameter. Times in milliseconds, sustain a 0..1 level.
   *
   * The same call a generator takes: natively it is routed to the
   * sampler's own per-voice envelope rather than to a shared envelope
   * node, because one envelope over a polyphonic instrument would make
   * the second note of a chord cut the first.
   */
  setEnvelopeParam(
    key: 'attack' | 'decay' | 'sustain' | 'release',
    value: number
  ): void {
    this.source.setEnvelopeParam(key, value);
  }

  /** Output level, 0..1. */
  setAmplitude(amplitude: number): void {
    this.source.setVolume(amplitude);
  }

  // -------------------------------------------------------------- effects

  get effects(): readonly Effect[] {
    return this.source.effects;
  }

  async addEffect(type: EffectType): Promise<Effect> {
    return this.source.addEffect(type);
  }

  async removeEffect(effect: Effect): Promise<void> {
    return this.source.removeEffect(effect);
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.allNotesOff();
    this.disposed = true;
    await this.source.release();
  }

  private assertLive(): void {
    if (this.disposed) {
      throw new Error('This sampler has been disposed.');
    }
  }
}
