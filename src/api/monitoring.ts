/**
 * Is it safe to listen to the microphone out loud?
 *
 * Live input is the one feature in this library that can make a device
 * misbehave physically. Microphone into speaker is a feedback loop: the
 * speaker's output reaches the microphone, goes round again a few
 * milliseconds later, and within a second or so it is a howl at whatever
 * volume the phone can manage. Adding gain, a long reverb tail or a
 * resonant filter makes it faster and louder.
 *
 * There is no way to make that safe from inside the audio graph, so the
 * library does the next best thing: live sources start muted, and this
 * tells you whether unmuting is a reasonable idea.
 */

import NativeAudioEffects from '../NativeAudioEffects';

/** Outputs where monitoring will not feed back. */
const SAFE_OUTPUTS = [
  'Headphones',
  'HeadsetInOut',
  'BluetoothA2DPOutput',
  'BluetoothHFP',
  'BluetoothLE',
  'USBAudio',
  'LineOut',
  'CarAudio',
];

/**
 * Whether the current output route is private.
 *
 * True for wired and Bluetooth headphones, line out and USB audio. False
 * for the built-in speaker and receiver, which are the routes that feed
 * back.
 *
 * Note that Bluetooth headphones are *safe* but add 150–250 ms of
 * latency, which is far too much to sing against. Safe and usable are
 * different questions; this answers the first.
 */
export function isUsingHeadphones(): boolean {
  return SAFE_OUTPUTS.includes(currentOutputRoute());
}

/**
 * The current output port type, as iOS names it.
 *
 * Read through the audio session rather than cached, because the route
 * changes under you — unplugging headphones mid-session is exactly when
 * this matters, and it is also exactly when a cached answer is wrong.
 */
export function currentOutputRoute(): string {
  return NativeAudioEffects.getOutputRoute();
}

/**
 * Whether monitoring out loud is safe *for this signal path*.
 *
 * Headphones make it safe, as {@link isUsingHeadphones} says. Without
 * them it depends on whether anything in the path hears the room: a
 * guitar on an interface into the speaker is merely loud, while a
 * microphone into the speaker is a howl. Both halves have to be
 * non-acoustic — a guitar profile fed from the built-in microphone is
 * still a microphone.
 *
 * Unknown counts as acoustic. The wrong answer in one direction is a
 * quiet monitor; in the other it is a room full of feedback.
 *
 * ```ts
 * if (canMonitorSafely({ input, profile })) mic.setVolume(1);
 * ```
 */
export function canMonitorSafely(
  options: {
    input?: { readonly kindInfo: { readonly isAcoustic: boolean } };
    profile?: { readonly isAcoustic: boolean };
  } = {}
): boolean {
  if (isUsingHeadphones()) {
    return true;
  }
  const inputIsAcoustic = options.input?.kindInfo.isAcoustic ?? true;
  const profileIsAcoustic = options.profile?.isAcoustic ?? true;
  return !inputIsAcoustic && !profileIsAcoustic;
}
