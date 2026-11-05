/**
 * Live input, set up for what is plugged into it.
 *
 * `AudioEngine.createMicrophone()` is the primitive: it hands back a
 * muted source and nothing else. Everything a usable live input also
 * needs — the right session category, the right port out of the several
 * attached, a channel out of that port, a starting chain for the
 * instrument, and a monitor that mutes itself when the headphones come
 * out — is assembled here.
 *
 * ```ts
 * const guitar = await LiveInput.open({
 *   instrument: 'electricGuitar',
 *   channel: 2,
 * });
 *
 * if (guitar.canMonitor()) guitar.monitor(true);
 * ```
 *
 * ## Why this is a class and sources are not
 *
 * A {@link Source} is a handle: the native side owns the object and JS
 * holds its id. A live input is a small amount of state that only makes
 * sense in JS — which profile is applied, which port was chosen, whether
 * monitoring is on — plus one subscription that has to be cancelled.
 * That is an object's worth of work, and leaving it to callers means
 * every app rewrites the auto-mute.
 */

import {
  getInputProfile,
  type EffectType,
  type InputProfile,
  type InstrumentType,
} from '../schema';
import { AudioEngine } from './AudioEngine';
import { isEffectAvailable } from './capabilities';
import type { Effect } from './Effect';
import {
  listAudioInputs,
  roundTripLatencyMs,
  selectAudioInput,
  selectInputChannel,
  selectInputPosition,
  setInputGain,
  latencyVerdict,
  onAudioRouteChange,
  type AudioInput,
  type LatencyVerdict,
} from './inputs';
import { canMonitorSafely } from './monitoring';
import type { Source } from './Source';

type Unsubscribe = () => void;

/** What applying a profile actually achieved on this platform. */
export interface AppliedProfile {
  readonly profile: InputProfile;
  /** The effects created, in chain order. */
  readonly effects: readonly Effect[];
  /**
   * Effects the profile asked for that this platform does not implement
   * and were therefore left out.
   *
   * Reported rather than thrown: a guitar profile without its distortion
   * still works, and refusing to apply the other four links would be a
   * worse answer than saying which one is missing. Android has no
   * distortion, so the electric guitar profile always reports it there.
   */
  readonly skipped: readonly EffectType[];
}

/**
 * Build a profile's chain on a source.
 *
 * Replaces whatever chain the source has, unless `keepExisting` is set —
 * a profile is a starting point, and stacking two of them produces
 * something nobody asked for.
 *
 * Works on any source, not just a live one: the voice profile is a
 * reasonable thing to put on an imported vocal take.
 */
export async function applyInputProfile(
  source: Source,
  instrument: InstrumentType,
  options: { keepExisting?: boolean } = {}
): Promise<AppliedProfile> {
  const profile = getInputProfile(instrument);
  if (!options.keepExisting) {
    await source.clearEffects();
  }

  const effects: Effect[] = [];
  const skipped: EffectType[] = [];
  for (const step of profile.chain) {
    if (!isEffectAvailable(step.type)) {
      skipped.push(step.type);
      continue;
    }
    const effect = await source.addEffect(step.type);
    // One batch per link rather than a write per parameter: on Android
    // the batch lands within a single audio cycle, so a profile applied
    // to a running input does not zipper on the way in.
    effect.setMany(step.params);
    effects.push(effect);
  }

  return { profile, effects, skipped };
}

export interface LiveInputOptions {
  /** The instrument to set up for. Omit to open with no chain at all. */
  instrument?: InstrumentType;
  /** Port to route from. Defaults to whatever the system has chosen. */
  inputId?: string;
  /** Hardware channel, counting from 1. Omit for every channel summed. */
  channel?: number;
  /** Position on a multi-element microphone: `'Front'`, `'Bottom'`. */
  position?: string;
  /** Overrides the profile's buffer size. */
  bufferFrames?: number;
  sampleRate?: number;
}

export class LiveInput {
  readonly source: Source;

  private profileValue?: InputProfile;
  private applied?: AppliedProfile;
  private inputValue?: AudioInput;
  private monitoring = false;
  private unsubscribe: Unsubscribe;
  private listeners = new Set<(input: LiveInput) => void>();
  private closed = false;

  private constructor(source: Source) {
    this.source = source;

    // The reason this class exists. A route change can turn a safe
    // monitor into a feedback loop between one frame and the next, and
    // the only correct response is to drop the level first and tell
    // anyone who is listening afterwards.
    this.unsubscribe = onAudioRouteChange(() => {
      // Re-reading the port is async and the mute is not, so the mute
      // happens first and on the route the listener was woken for. A
      // feedback decision should never wait on an enumeration.
      if (this.monitoring && !this.canMonitor()) {
        this.applyMonitoring(false);
      }
      this.notify();
      this.refreshInput().then(
        () => this.notify(),
        () => undefined
      );
    });
  }

  /**
   * Open the input, configured for an instrument.
   *
   * Raises the microphone permission prompt the first time. The source
   * arrives muted — see {@link monitor}, which is the deliberate second
   * step, because a microphone into a speaker is a howl.
   */
  static async open(options: LiveInputOptions = {}): Promise<LiveInput> {
    const profile = options.instrument
      ? getInputProfile(options.instrument)
      : undefined;

    // playAndRecord is what makes the engine expose an input at all, and
    // what makes iOS enumerate the attached ports.
    await AudioEngine.configure({
      category: 'playAndRecord',
      bufferFrames: options.bufferFrames ?? profile?.bufferFrames,
      sampleRate: options.sampleRate,
    });

    // Routing happens before the source is created where possible: the
    // session picks up the preferred port when the input is connected,
    // which is one fewer graph rebuild than selecting afterwards.
    if (options.inputId) {
      await selectAudioInput(options.inputId);
    }
    if (options.position) {
      await selectInputPosition(options.position);
    }

    const source = await AudioEngine.createMicrophone();
    const live = new LiveInput(source);

    try {
      if (options.channel !== undefined) {
        await selectInputChannel(options.channel);
      }
      if (!AudioEngine.isStarted) {
        await AudioEngine.start();
      }
      await live.refreshInput();
      if (profile) {
        live.profileValue = profile;
        live.applied = await applyInputProfile(source, profile.instrument);
        await live.applyProfileGain(profile);
      }
    } catch (error) {
      await live.close();
      throw error;
    }

    return live;
  }

  // ------------------------------------------------------------- what it is

  /** The profile in force, if one was applied. */
  get profile(): InputProfile | undefined {
    return this.profileValue;
  }

  /**
   * The chain, in signal order.
   *
   * The source's own chain rather than the profile's effects, because a
   * profile is a starting point: anything added afterwards belongs to
   * the chain too, and reporting only what the profile built would hide
   * it.
   */
  get effects(): readonly Effect[] {
    return this.source.effects;
  }

  /** Effects the profile wanted that this platform does not have. */
  get skipped(): readonly EffectType[] {
    return this.applied?.skipped ?? [];
  }

  /** The port being routed, as of the last route change. */
  get input(): AudioInput | undefined {
    return this.inputValue;
  }

  /** Measured round trip in milliseconds. */
  get latencyMs(): number {
    return roundTripLatencyMs();
  }

  get latency(): LatencyVerdict {
    return latencyVerdict();
  }

  get isMonitoring(): boolean {
    return this.monitoring;
  }

  // -------------------------------------------------------------- changing

  /**
   * Swap the profile, rebuilding the chain.
   *
   * The buffer size is *not* changed, although profiles carry one:
   * resizing it means reconfiguring the session under a live source.
   * Open with the profile if its latency target matters.
   */
  async setProfile(instrument: InstrumentType): Promise<AppliedProfile> {
    const profile = getInputProfile(instrument);
    this.applied = await applyInputProfile(this.source, instrument);
    this.profileValue = profile;
    await this.applyProfileGain(profile);
    if (this.monitoring && !this.canMonitor()) {
      this.applyMonitoring(false);
    }
    this.notify();
    return this.applied;
  }

  /** Route from a different port. */
  async setInput(input: AudioInput | string): Promise<void> {
    await selectAudioInput(input);
    await this.refreshInput();
    if (this.monitoring && !this.canMonitor()) {
      this.applyMonitoring(false);
    }
    this.notify();
  }

  /** Take one hardware channel, counting from 1. Zero sums them all. */
  async setChannel(channel: number): Promise<void> {
    await selectInputChannel(channel);
    await this.refreshInput();
    this.notify();
  }

  /** Choose a position on a multi-element microphone. */
  async setPosition(name: string): Promise<void> {
    await selectInputPosition(name);
    await this.refreshInput();
    this.notify();
  }

  // ------------------------------------------------------------ monitoring

  /**
   * Whether monitoring out loud is safe right now.
   *
   * True through headphones, and true for a signal path where nothing
   * hears the room — a guitar on an interface. False for a microphone on
   * the speaker, and false whenever that cannot be established.
   */
  canMonitor(): boolean {
    return canMonitorSafely({
      input: this.inputValue,
      profile: this.profileValue,
    });
  }

  /**
   * Turn monitoring on or off.
   *
   * @throws when turning it on would feed back, unless `force` is set.
   *   Thrown rather than ignored: a monitor button that does nothing is
   *   indistinguishable from a broken microphone, and this way the
   *   message says what to do about it.
   */
  monitor(on: boolean, options: { force?: boolean } = {}): void {
    if (on && !options.force && !this.canMonitor()) {
      throw new Error(
        'Monitoring would feed back: the input hears the room and the ' +
          'output is a speaker. Plug in headphones, or pass ' +
          '{ force: true } if you know the signal path is safe.'
      );
    }
    this.applyMonitoring(on);
    this.notify();
  }

  /**
   * Called when the route changes, the profile changes, or monitoring is
   * dropped automatically. Returns an unsubscribe function.
   */
  onChange(listener: (input: LiveInput) => void): Unsubscribe {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // --------------------------------------------------------------- cleanup

  /** Mute, stop listening to the route, and release the source. */
  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.applyMonitoring(false);
    this.unsubscribe();
    this.listeners.clear();
    await this.source.release();
  }

  get isClosed(): boolean {
    return this.closed;
  }

  // --------------------------------------------------------------- private

  private applyMonitoring(on: boolean): void {
    if (this.closed) {
      return;
    }
    this.source.setVolume(on ? 1 : 0);
    this.monitoring = on;
  }

  private async refreshInput(): Promise<void> {
    try {
      const inputs = await listAudioInputs();
      this.inputValue = inputs.find((input) => input.isSelected);
    } catch {
      // Enumeration failing is not a reason to tear down a working
      // input; it only means the label and the safety check fall back to
      // "unknown", which is the cautious answer anyway.
      this.inputValue = undefined;
    }
  }

  /**
   * Ask for the profile's input gain, and shrug when the hardware says no.
   *
   * Most interfaces keep gain in hardware and reject this. That is the
   * normal case, not an error — the knob on the box is the control.
   */
  private async applyProfileGain(profile: InputProfile): Promise<void> {
    try {
      await setInputGain(profile.inputGain);
    } catch {
      // Fixed-gain hardware. Nothing to do and nothing to report.
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener(this);
    }
  }
}
