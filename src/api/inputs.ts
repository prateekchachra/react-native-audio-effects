/**
 * Where the signal comes from.
 *
 * The microphone API answers "give me live audio". This answers "from
 * which of the four things currently plugged in", which is the question
 * the moment anyone attaches an interface: a phone with a Focusrite on
 * USB-C has a built-in microphone, a headset microphone, and two
 * interface channels, and nothing in `createMicrophone()` chooses
 * between them.
 *
 * ```ts
 * await AudioEngine.configure({ category: 'playAndRecord' });
 *
 * const inputs = await listAudioInputs();
 * const interface_ = inputs.find((input) => input.kind === 'audioInterface');
 * if (interface_) {
 *   await selectAudioInput(interface_);
 *   await selectInputChannel(2); // the guitar, not the mic
 * }
 * ```
 *
 * ## Inputs are enumerated, not opened
 *
 * Selecting an input is a request to the system's router, not a handle
 * on a device. It can be refused — the port was unplugged between the
 * list and the tap — so a selection reads the route back rather than
 * assuming, and a stale id rejects with `INPUT_NOT_FOUND` instead of
 * silently keeping the old input.
 */

import NativeAudioEffects, {
  type AudioRouteEvent,
} from '../NativeAudioEffects';
import {
  getInputKind,
  type InputKind,
  type InputKindDescriptor,
} from '../schema';
import { rethrowNativeError } from './errors';

type Unsubscribe = () => void;

/** An input the system can route from, classified. */
export interface AudioInput {
  /** Stable while the device stays attached. */
  readonly id: string;
  /** What the hardware calls itself, e.g. `'Scarlett 2i2 USB'`. */
  readonly name: string;
  readonly kind: InputKind;
  /** The schema entry for {@link kind}: label, latency, feedback risk. */
  readonly kindInfo: InputKindDescriptor;
  /** The platform's own port type, for cases the classification misses. */
  readonly portType: string;
  /** Hardware channels this port offers. A 2i2 reports 2. */
  readonly channelCount: number;
  /** Whether the session is taking input from this port right now. */
  readonly isSelected: boolean;
  /**
   * Selectable positions on a multi-element microphone — `'Front'`,
   * `'Back'`, `'Bottom'`. Empty for everything else.
   */
  readonly positions: readonly string[];
  /** The active position, or undefined when the port has none. */
  readonly position?: string;
}

/** How playable a round-trip latency figure is. */
export type LatencyVerdict = 'tight' | 'playable' | 'noticeable' | 'unplayable';

/**
 * Every input the system can currently offer.
 *
 * Empty until the engine has been configured with
 * `category: 'playAndRecord'` — iOS does not enumerate inputs for a
 * playback-only session, and an empty list in that state means "not
 * asked yet" rather than "nothing attached".
 */
export async function listAudioInputs(): Promise<AudioInput[]> {
  try {
    const inputs = await NativeAudioEffects.listAudioInputs();
    return inputs.map(toAudioInput);
  } catch (error) {
    return rethrowNativeError(error);
  }
}

/** The input currently being routed, if any. */
export async function currentAudioInput(): Promise<AudioInput | undefined> {
  const inputs = await listAudioInputs();
  return inputs.find((input) => input.isSelected);
}

/**
 * Route input from a specific port.
 *
 * Applies to a live source that is already open as well as to sources
 * created afterwards: the session swaps the input underneath the engine.
 *
 * @throws when the port is no longer attached (`INPUT_NOT_FOUND`).
 */
export async function selectAudioInput(
  input: AudioInput | string
): Promise<void> {
  const id = typeof input === 'string' ? input : input.id;
  try {
    await NativeAudioEffects.selectAudioInput(id);
  } catch (error) {
    return rethrowNativeError(error);
  }
}

/**
 * Choose a position on a multi-element microphone, by one of the names in
 * {@link AudioInput.positions} — typically `'Front'`, `'Back'` or
 * `'Bottom'`.
 *
 * Only built-in microphones offer these. The bottom element is the one
 * phone calls use and is the most directional; the front element is the
 * one to pick for someone facing the screen.
 */
export async function selectInputPosition(name: string): Promise<void> {
  try {
    await NativeAudioEffects.selectInputDataSource(name);
  } catch (error) {
    return rethrowNativeError(error);
  }
}

/**
 * Take a single hardware channel from a multi-channel input, counting
 * from 1. Zero restores the default of every channel summed.
 *
 * This is what a two-input interface needs. A microphone on input 1 and
 * a guitar on input 2 arrive as one two-channel stream, and summing
 * them puts both instruments through one chain.
 *
 * Bounces the engine, so it is not a per-frame call — and on iOS it
 * briefly stops audio, which is audible if something is playing.
 */
export async function selectInputChannel(channel: number): Promise<void> {
  try {
    await NativeAudioEffects.selectInputChannel(Math.max(0, channel));
  } catch (error) {
    return rethrowNativeError(error);
  }
}

/**
 * Hardware input gain, 0..1, or undefined where it cannot be read.
 *
 * Undefined is the common case on anything other than a built-in
 * microphone: interfaces have a gain knob, and iOS reports their gain as
 * not settable rather than lying about it.
 */
export function inputGain(): number | undefined {
  const gain = NativeAudioEffects.getInputGain();
  return gain < 0 ? undefined : gain;
}

/**
 * Set hardware input gain, 0..1.
 *
 * @throws `INPUT_GAIN_FIXED` on hardware that keeps gain in hardware,
 *   which is most interfaces. That is not a failure worth surfacing to a
 *   user — the knob on the box is the control.
 */
export async function setInputGain(gain: number): Promise<void> {
  try {
    await NativeAudioEffects.setInputGain(Math.min(1, Math.max(0, gain)));
  } catch (error) {
    return rethrowNativeError(error);
  }
}

/**
 * Measured round trip in milliseconds: input, output and one buffer.
 *
 * The number that decides whether live input is playable at all. Worth
 * measuring rather than inferring: the same interface reports different
 * figures depending on the buffer the session actually granted, which is
 * not always the one that was asked for.
 */
export function roundTripLatencyMs(): number {
  return NativeAudioEffects.getRoundTripLatencyMs();
}

/**
 * Turn a latency figure into something a UI can say.
 *
 * The boundaries are the conventional ones for live monitoring: under
 * 10 ms is indistinguishable from an acoustic path, 20 ms is where most
 * players stop noticing, past 40 ms rhythm starts to fight back, and
 * Bluetooth's 150 ms and up cannot be played against at all.
 */
export function latencyVerdict(ms = roundTripLatencyMs()): LatencyVerdict {
  if (ms <= 0) {
    return 'playable'; // Unknown — do not alarm anyone over a missing figure.
  }
  if (ms < 10) {
    return 'tight';
  }
  if (ms < 20) {
    return 'playable';
  }
  if (ms < 40) {
    return 'noticeable';
  }
  return 'unplayable';
}

/**
 * Subscribe to route changes: an interface attached, headphones pulled.
 *
 * The event carries the new state, so a listener does not have to go and
 * ask. Both questions it answers matter immediately — what the input is
 * now, and whether the output is still private enough to monitor
 * through.
 */
export function onAudioRouteChange(
  listener: (event: AudioRouteEvent) => void
): Unsubscribe {
  const subscription = NativeAudioEffects.onAudioRouteChanged(listener);
  return () => subscription.remove();
}

function toAudioInput(raw: {
  id: string;
  name: string;
  kind: string;
  portType: string;
  channelCount: number;
  isSelected: boolean;
  dataSources: string[];
  selectedDataSource: string;
}): AudioInput {
  const kindInfo = getInputKind(raw.kind);
  return {
    id: raw.id,
    name: raw.name,
    kind: kindInfo.kind,
    kindInfo,
    portType: raw.portType,
    channelCount: raw.channelCount,
    isSelected: raw.isSelected,
    positions: raw.dataSources ?? [],
    position:
      raw.selectedDataSource.length > 0 ? raw.selectedDataSource : undefined,
  };
}
