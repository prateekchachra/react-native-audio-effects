/**
 * What is plugged in, and what to do about it.
 *
 * Two related tables live here. The first classifies **inputs** — the
 * built-in microphone, a headset, a USB interface — because an app that
 * wants to offer a picker needs a label and a latency expectation for
 * each, not a raw CoreAudio port constant.
 *
 * The second describes **input profiles**: a starting effect chain per
 * kind of instrument. A voice and a bass want opposite things from the
 * same signal path — one wants everything under 85 Hz gone, the other
 * keeps it as the point of the instrument — so "add a compressor" is not
 * a useful default on its own.
 *
 * ## Why profiles are schema, not presets
 *
 * A {@link ChainPreset} is a snapshot of a chain someone built. A profile
 * is a claim about what an instrument needs, written against the same
 * parameter schema as everything else, so the same parity test that keeps
 * the backends honest also catches a profile that names an effect or a
 * parameter that does not exist, or a value outside its range.
 *
 * The values are deliberately conservative. A profile should sound
 * immediately workable and leave room to push, rather than arrive at the
 * extreme of every range.
 */

import type { EffectType } from './types';

// MARK: - Input kinds

/**
 * How an input is attached. Derived natively from the platform's port
 * type, so the JS side never has to know what `AVAudioSessionPortUSBAudio`
 * means.
 */
export type InputKind =
  | 'builtInMic'
  | 'headsetMic'
  | 'audioInterface'
  | 'bluetooth'
  | 'lineIn'
  | 'carAudio'
  | 'virtual'
  | 'unknown';

/** What a kind of input means for latency and for feedback risk. */
export interface InputKindDescriptor {
  readonly kind: InputKind;
  readonly label: string;
  /**
   * Whether this input hears the room.
   *
   * A microphone does, so monitoring it on the speaker is a feedback
   * loop. A guitar on a jack does not, so monitoring it out loud is
   * merely loud.
   */
  readonly isAcoustic: boolean;
  /**
   * Rough latency expectation. `'low'` is playable, `'high'` is not —
   * Bluetooth adds 150–250 ms, which no amount of buffer tuning fixes.
   *
   * Advisory only. {@link roundTripLatencyMs} measures the real figure.
   */
  readonly latency: 'low' | 'high';
  readonly description: string;
}

export const INPUT_KINDS: readonly InputKindDescriptor[] = [
  {
    kind: 'builtInMic',
    label: 'Built-in Mic',
    isAcoustic: true,
    latency: 'low',
    description:
      'The device’s own microphone. Often several, selectable by ' +
      'position — see the input’s data sources.',
  },
  {
    kind: 'headsetMic',
    label: 'Headset Mic',
    isAcoustic: true,
    latency: 'low',
    description:
      'The microphone on wired headphones. The safest live-input setup ' +
      'there is: the output is already in your ears.',
  },
  {
    kind: 'audioInterface',
    label: 'Audio Interface',
    isAcoustic: false,
    latency: 'low',
    description:
      'A USB or Thunderbolt interface — a Focusrite, a Zoom, a mixer. ' +
      'Whatever is plugged into it decides whether the signal is ' +
      'acoustic, so this kind cannot know.',
  },
  {
    kind: 'bluetooth',
    label: 'Bluetooth',
    isAcoustic: true,
    latency: 'high',
    description:
      'A Bluetooth headset microphone. Works, but the round trip is far ' +
      'too long to play or sing against.',
  },
  {
    kind: 'lineIn',
    label: 'Line In',
    isAcoustic: false,
    latency: 'low',
    description: 'A line-level jack input.',
  },
  {
    kind: 'carAudio',
    label: 'Car Audio',
    isAcoustic: true,
    latency: 'high',
    description: 'A car’s hands-free microphone.',
  },
  {
    kind: 'virtual',
    label: 'Virtual',
    isAcoustic: false,
    latency: 'low',
    description:
      'A software input — a Continuity microphone, or another app ' +
      'feeding this one.',
  },
  {
    kind: 'unknown',
    label: 'Input',
    isAcoustic: true,
    latency: 'low',
    description:
      'Something this library does not recognise. Assumed acoustic, ' +
      'because that is the assumption that cannot cause a howl.',
  },
];

/** The descriptor for a kind. Falls back to `unknown`, never undefined. */
export function getInputKind(kind: string): InputKindDescriptor {
  return (
    INPUT_KINDS.find((candidate) => candidate.kind === kind) ??
    INPUT_KINDS[INPUT_KINDS.length - 1]!
  );
}

// MARK: - Input profiles

/** What is being plugged in. */
export type InstrumentType =
  | 'voice'
  | 'electricGuitar'
  | 'acousticGuitar'
  | 'bass'
  | 'keys'
  | 'drums'
  | 'line';

/** One link in a profile's chain: an effect and the values to start it at. */
export interface ChainStep {
  readonly type: EffectType;
  /** Parameter overrides. Anything omitted keeps its schema default. */
  readonly params: Readonly<Record<string, number>>;
}

export interface InputProfile {
  readonly instrument: InstrumentType;
  readonly label: string;
  readonly description: string;
  /**
   * Whether the signal normally arrives through a microphone.
   *
   * Combined with the selected input's own `isAcoustic`, this is what
   * decides whether monitoring on the speaker is safe. A bass through an
   * interface is not a feedback risk; a bass cabinet in front of the
   * phone's microphone is.
   */
  readonly isAcoustic: boolean;
  /**
   * Buffer size to ask the engine for, in frames.
   *
   * Lower is more playable and more likely to glitch. A plucked string
   * exposes latency that a voice does not — you hear your own voice
   * through bone conduction at zero latency either way, but a guitar
   * gives you nothing to compare against except the amp.
   */
  readonly bufferFrames: number;
  /**
   * Suggested hardware input gain, 0..1, where the platform allows it to
   * be set at all. Most interfaces have a knob instead and will refuse.
   */
  readonly inputGain: number;
  /** The chain, in signal order: index 0 sees the signal first. */
  readonly chain: readonly ChainStep[];
}

/**
 * A four-band EQ curve, as the flat `band<N><Param>` keys the schema uses.
 *
 * Written out as a helper because a curve is the one part of a profile
 * that is unreadable as twelve separate keys, and because getting a band
 * index wrong is otherwise a silent mistake.
 */
function eq(
  bands: readonly [number, number, number][]
): Readonly<Record<string, number>> {
  const params: Record<string, number> = {};
  bands.forEach(([frequency, gain, q], index) => {
    params[`band${index}Frequency`] = frequency;
    params[`band${index}Gain`] = gain;
    params[`band${index}Q`] = q;
  });
  return params;
}

export const VOICE_PROFILE: InputProfile = {
  instrument: 'voice',
  label: 'Voice',
  description:
    'Singing or speech. High-passed against rumble and plosives, gated ' +
    'against room noise, then compressed and lifted where presence lives.',
  isAcoustic: true,
  bufferFrames: 256,
  inputGain: 0.7,
  chain: [
    { type: 'highPassFilter', params: { cutoff: 85, resonance: 0.707 } },
    {
      type: 'noiseGate',
      params: { threshold: -38, attack: 1, release: 180 },
    },
    {
      type: 'compressor',
      params: {
        threshold: -18,
        ratio: 3,
        attack: 5,
        release: 120,
        makeupGain: 4,
      },
    },
    {
      type: 'parametricEq',
      params: eq([
        [120, -2, 1],
        [320, -2.5, 1.2],
        [3000, 3, 0.9],
        [9000, 2, 0.7],
      ]),
    },
    { type: 'reverb', params: { roomSize: 0.35, damping: 0.6, mix: 0.18 } },
  ],
};

export const ELECTRIC_GUITAR_PROFILE: InputProfile = {
  instrument: 'electricGuitar',
  label: 'Electric Guitar',
  description:
    'A guitar straight into an interface. Gated for single-coil hum, ' +
    'driven, scooped where a direct signal sounds boxy, then given a ' +
    'slapback and a small room.',
  isAcoustic: false,
  bufferFrames: 128,
  inputGain: 0.8,
  chain: [
    {
      type: 'noiseGate',
      params: { threshold: -34, attack: 1, release: 120 },
    },
    { type: 'distortion', params: { drive: 14, mix: 1 } },
    {
      type: 'parametricEq',
      params: eq([
        [90, -4, 1],
        [420, -3, 1.2],
        [1600, 3, 1],
        [6500, -4, 0.8],
      ]),
    },
    {
      type: 'delay',
      params: { time: 380, feedback: 0.28, mix: 0.2, tone: 4500 },
    },
    { type: 'reverb', params: { roomSize: 0.4, damping: 0.5, mix: 0.15 } },
  ],
};

export const ACOUSTIC_GUITAR_PROFILE: InputProfile = {
  instrument: 'acousticGuitar',
  label: 'Acoustic Guitar',
  description:
    'A mic’d or piezo acoustic. The boom a soundhole adds around 180 Hz ' +
    'comes out, string detail goes up, and the room is left mostly alone.',
  isAcoustic: true,
  bufferFrames: 256,
  inputGain: 0.7,
  chain: [
    { type: 'highPassFilter', params: { cutoff: 70, resonance: 0.707 } },
    {
      type: 'compressor',
      params: {
        threshold: -16,
        ratio: 2.5,
        attack: 15,
        release: 200,
        makeupGain: 2,
      },
    },
    {
      type: 'parametricEq',
      params: eq([
        [180, -3, 1.4],
        [800, -1.5, 1],
        [2500, 2, 0.9],
        [8000, 2.5, 0.7],
      ]),
    },
    { type: 'reverb', params: { roomSize: 0.45, damping: 0.45, mix: 0.2 } },
  ],
};

export const BASS_PROFILE: InputProfile = {
  instrument: 'bass',
  label: 'Bass',
  description:
    'Subsonics removed, held steady by a firm compressor, weight and ' +
    'growl lifted, and a limiter at the end because a bass is what ' +
    'clips a monitor path.',
  isAcoustic: false,
  bufferFrames: 128,
  inputGain: 0.8,
  chain: [
    { type: 'highPassFilter', params: { cutoff: 35, resonance: 0.707 } },
    {
      type: 'compressor',
      params: {
        threshold: -20,
        ratio: 4,
        attack: 12,
        release: 150,
        makeupGain: 5,
      },
    },
    {
      type: 'parametricEq',
      params: eq([
        [70, 2.5, 0.8],
        [250, -2.5, 1.2],
        [900, 2, 1],
        [2500, 1.5, 0.8],
      ]),
    },
    { type: 'limiter', params: { threshold: -2, release: 80 } },
  ],
};

export const KEYS_PROFILE: InputProfile = {
  instrument: 'keys',
  label: 'Keys',
  description:
    'A keyboard or synth on a line input. Barely touched dynamically, ' +
    'then widened and given space — the signal is already finished.',
  isAcoustic: false,
  bufferFrames: 256,
  inputGain: 0.6,
  chain: [
    {
      type: 'compressor',
      params: {
        threshold: -18,
        ratio: 2,
        attack: 10,
        release: 150,
        makeupGain: 1,
      },
    },
    { type: 'chorus', params: { rate: 0.6, depth: 0.25, mix: 0.3 } },
    { type: 'delay', params: { time: 300, feedback: 0.2, mix: 0.15 } },
    { type: 'reverb', params: { roomSize: 0.5, damping: 0.5, mix: 0.22 } },
  ],
};

export const DRUMS_PROFILE: InputProfile = {
  instrument: 'drums',
  label: 'Drums',
  description:
    'Percussion through a microphone or a drum machine’s output. Gated ' +
    'fast, compressed harder than anything else here, and ceilinged.',
  isAcoustic: true,
  bufferFrames: 128,
  inputGain: 0.7,
  chain: [
    {
      type: 'noiseGate',
      params: { threshold: -30, attack: 0.5, release: 90 },
    },
    {
      type: 'compressor',
      params: {
        threshold: -14,
        ratio: 4,
        attack: 3,
        release: 90,
        makeupGain: 3,
      },
    },
    {
      type: 'parametricEq',
      params: eq([
        [80, 3, 0.9],
        [400, -3, 1.2],
        [3200, 2.5, 0.9],
        [10000, 2, 0.7],
      ]),
    },
    { type: 'limiter', params: { threshold: -1, release: 50 } },
  ],
};

export const LINE_PROFILE: InputProfile = {
  instrument: 'line',
  label: 'Line',
  description:
    'A finished signal — a mixer bus, another device’s output. A trim ' +
    'and nothing else, on purpose: anything already mixed does not want ' +
    'a second opinion.',
  isAcoustic: false,
  bufferFrames: 256,
  inputGain: 0.5,
  chain: [{ type: 'gain', params: { level: 0, fade: 20 } }],
};

/** Every profile, in the order a picker should show them. */
export const INPUT_PROFILES: readonly InputProfile[] = [
  VOICE_PROFILE,
  ELECTRIC_GUITAR_PROFILE,
  ACOUSTIC_GUITAR_PROFILE,
  BASS_PROFILE,
  KEYS_PROFILE,
  DRUMS_PROFILE,
  LINE_PROFILE,
];

/** Look a profile up by instrument. */
export function getInputProfile(instrument: InstrumentType): InputProfile {
  const profile = INPUT_PROFILES.find(
    (candidate) => candidate.instrument === instrument
  );
  if (!profile) {
    throw new Error(`Unknown instrument "${instrument}".`);
  }
  return profile;
}

/**
 * The profile to offer first for a given kind of input.
 *
 * A guess, and only about the default selection in a picker. A
 * microphone is nearly always a voice; an interface could be anything,
 * so it gets the profile that assumes the least.
 */
export function suggestedProfile(kind: InputKind): InstrumentType {
  switch (kind) {
    case 'builtInMic':
    case 'headsetMic':
    case 'bluetooth':
    case 'carAudio':
      return 'voice';
    case 'lineIn':
    case 'virtual':
      return 'line';
    case 'audioInterface':
    case 'unknown':
    default:
      return 'line';
  }
}
