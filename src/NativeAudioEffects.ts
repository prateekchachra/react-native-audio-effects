/**
 * TurboModule specification.
 *
 * This file is consumed by React Native's codegen, which generates the
 * `NativeAudioEffectsSpec` base class on both platforms. It is deliberately
 * low-level: every type here has to survive codegen's restrictions (no unions,
 * no generics, no enums, no index signatures), so the friendly API lives in
 * `src/api/` and this stays a thin, literal description of the wire format.
 *
 * ## Design notes
 *
 * **Handles, not a declarative graph.** Sources and effects are addressed by
 * opaque integer ids. Both backends model audio as long-lived native objects
 * (AudioKit nodes, Klarinet `AudioEffect`s), so handles map onto them directly.
 * A "replace the whole graph" API would force native-side diffing and tear
 * down nodes that only needed a parameter change.
 *
 * **Parameter writes are synchronous `void` methods.** Under the New
 * Architecture a `void` TurboModule method is dispatched straight over JSI
 * with no serialisation or thread hop, so a knob dragged at 60 fps costs
 * essentially nothing. Making these promises would put a round-trip in the
 * middle of every frame.
 *
 * **`setParameters` exists for atomicity, not just batching.** Klarinet's
 * `applyBatch` commits a group of changes within one audio cycle. Writing an
 * XY pad's two axes or recalling a preset one parameter at a time lets the
 * audio thread observe a half-applied state, which zippers audibly.
 *
 * @see src/api for the wrapper most consumers should use.
 */

import {
  TurboModuleRegistry,
  type CodegenTypes,
  type TurboModule,
} from 'react-native';

/** Engine configuration. All fields optional; native picks sane defaults. */
export type EngineOptions = {
  /** Preferred sample rate in hertz. Defaults to the device's native rate. */
  sampleRate?: number;
  /**
   * Preferred buffer size in frames. Smaller means lower latency and a higher
   * risk of dropouts. Defaults to the device's optimal burst size.
   */
  bufferFrames?: number;
  /**
   * iOS `AVAudioSession` category: `'playback'` or `'playAndRecord'`.
   * Ignored on Android.
   */
  category?: string;
};

/** Metadata returned after decoding and caching an audio file. */
export type LoadedSource = {
  sourceId: number;
  durationSec: number;
  sampleRate: number;
  channelCount: number;
  /**
   * Interleaved min/max pairs for drawing a waveform, normalised to -1..1.
   * Computed once at load time; never streamed.
   */
  peaks: number[];
};

/** Oscillator configuration. */
export type OscillatorOptions = {
  frequency?: number;
  amplitude?: number;
  /** PolyBLEP band limiting for saw and square. Android only. */
  antialias?: boolean;
};

/** Sampler configuration. */
export type SamplerOptions = {
  /**
   * The MIDI note the sample was recorded at. Default 60 (middle C).
   *
   * Everything else is this sample resampled: a note an octave up plays
   * it at twice the rate. Get this wrong and the whole instrument is
   * transposed, which sounds like a tuning problem rather than a bug.
   */
  rootNote?: number;
  /** Lowest MIDI note to map. Default 0. */
  lowNote?: number;
  /** Highest MIDI note to map. Default 127. */
  highNote?: number;
};

/** What a loaded sample turned out to be. */
export type SamplerSample = {
  durationSec: number;
  sampleRate: number;
  channels: number;
  /** The root note actually used, after defaulting. */
  rootNote: number;
};

/** One entry in a {@link Spec.setParameters} batch. */
export type ParameterChange = {
  effectId: number;
  key: string;
  value: number;
};

/** Periodic level report for meters. Emitted at the configured interval. */
export type LevelsEvent = {
  sourceId: number;
  peakLeft: number;
  peakRight: number;
  rmsLeft: number;
  rmsRight: number;
};

/**
 * Detected pitch of a source. Emitted at the configured interval.
 *
 * `frequency` is 0 and `confidence` low on an unvoiced frame — silence,
 * breath, a consonant. **Reject on confidence before drawing anything**:
 * a detector handed room noise reports a number, and without the
 * threshold a tuner needle jumps around while nobody is playing.
 */
export type PitchEvent = {
  sourceId: number;
  /** Hertz. 0 when nothing pitched was found. */
  frequency: number;
  /** Fractional MIDI note, so 69.5 is half a semitone above A4. */
  midi: number;
  /** Distance from the nearest semitone, -50..+50. */
  cents: number;
  /** 0..1. Below about 0.5 the reading is not worth showing. */
  confidence: number;
};

/** Playback position report. Emitted at a low rate; interpolate for display. */
export type ProgressEvent = {
  sourceId: number;
  positionSec: number;
  durationSec: number;
  isPlaying: boolean;
};

/** A MIDI input the system can see. */
export type MidiDeviceInfo = {
  /** Stable for as long as the device stays attached. */
  id: string;
  name: string;
  manufacturer: string;
  /** `'usb'`, `'bluetooth'`, `'network'`, `'virtual'` or `'unknown'`. */
  transport: string;
  /** Whether this library currently has the device open. */
  isConnected: boolean;
};

/**
 * Raw bytes from a MIDI device.
 *
 * Undecoded on purpose. One chunk is whatever the transport delivered
 * together — possibly several messages, possibly half of one — and
 * `src/midi` reassembles them. Decoding natively would mean writing that
 * reassembly twice, once per platform.
 */
export type MidiDataEvent = {
  deviceId: string;
  data: number[];
  /** Host time in milliseconds, for ordering and jitter measurement. */
  timestamp: number;
};

/** Emitted when a device is attached, removed, or changes name. */
export type MidiDevicesChangedEvent = {
  deviceCount: number;
};

/**
 * An audio input the system can see.
 *
 * One entry per *port* — a USB interface is one input with several
 * channels, not several inputs.
 */
export type AudioInputInfo = {
  /** Stable while the device stays attached. The platform's port UID. */
  id: string;
  /** What the hardware calls itself, e.g. `'Scarlett 2i2 USB'`. */
  name: string;
  /**
   * Classification: `'builtInMic'`, `'headsetMic'`, `'audioInterface'`,
   * `'bluetooth'`, `'lineIn'`, `'carAudio'`, `'virtual'` or `'unknown'`.
   * See `INPUT_KINDS` in the schema.
   */
  kind: string;
  /** The platform's own port type, unmodified, for cases this misses. */
  portType: string;
  /** Hardware channels the port offers. A 2i2 reports 2. */
  channelCount: number;
  /** Whether the session is currently taking input from this port. */
  isSelected: boolean;
  /**
   * Selectable positions on a multi-element microphone — `'Front'`,
   * `'Back'`, `'Bottom'`. Empty for everything else.
   */
  dataSources: string[];
  /** The active data source, or `''` when the port has none. */
  selectedDataSource: string;
};

/**
 * The route changed: something was plugged in, unplugged, or reconfigured.
 *
 * Carries the new state rather than just a notification, because every
 * consumer of this immediately asks the same two questions — what is the
 * input now, and is the output still private.
 */
export type AudioRouteEvent = {
  /**
   * Why it changed: `'newDeviceAvailable'`, `'oldDeviceUnavailable'`,
   * `'categoryChange'`, `'override'`, `'wakeFromSleep'`,
   * `'noSuitableRouteForCategory'`, `'routeConfigurationChange'` or
   * `'unknown'`.
   */
  reason: string;
  /** The output port type, as {@link Spec.getOutputRoute} reports it. */
  outputPort: string;
  /** The new input, or empty strings when there is none. */
  inputId: string;
  inputName: string;
  inputKind: string;
  inputChannelCount: number;
};

/** An error that happened on the audio thread, outside any pending promise. */
export type AudioErrorEvent = {
  /** Stable machine-readable code, e.g. `'STREAM_ERROR'`, `'UNDERRUN'`. */
  code: string;
  message: string;
  /** Zero when the error is not tied to a specific source. */
  sourceId: number;
};

export interface Spec extends TurboModule {
  // ---------------------------------------------------------------- engine

  /** Prepare the engine. Safe to call again to change configuration. */
  configure(options: EngineOptions): Promise<void>;
  /** Start the output stream. */
  start(): Promise<void>;
  /** Stop the output stream, keeping sources and effects allocated. */
  stop(): Promise<void>;
  /** Release every native resource. The engine must be reconfigured after. */
  teardown(): Promise<void>;

  // --------------------------------------------------------------- sources

  /**
   * Decode an audio file and make it playable.
   *
   * Accepts a `file://` path, an Android `content://` URI, or an absolute
   * path. The file is copied into the app cache and, where the platform
   * decoder cannot handle it natively, transcoded first — so the returned
   * source is always backed by a stable local file.
   */
  loadFile(uri: string): Promise<LoadedSource>;

  /**
   * Create a tone or noise generator.
   *
   * `waveform` is one of `sine`, `square`, `sawtooth`, `triangle`,
   * `whiteNoise`, `pinkNoise`, `brownNoise`.
   */
  createOscillator(
    waveform: string,
    options: OscillatorOptions
  ): Promise<number>;

  /**
   * Open the microphone as a source.
   *
   * Requires `configure({ category: 'playAndRecord' })` first, and raises
   * the system permission prompt on the first call — so an app that never
   * records never asks for it.
   *
   * The source arrives **muted**, at volume 0. A microphone routed to the
   * speaker is a feedback loop, so unmuting is a deliberate second call
   * once headphones are confirmed. Rejects with `MICROPHONE_DENIED` or
   * `MICROPHONE_UNAVAILABLE`.
   */
  createMicrophone(): Promise<number>;

  /** Release a source and every effect in its chain. */
  releaseSource(sourceId: number): Promise<void>;

  playSource(sourceId: number, loop: boolean): Promise<void>;
  pauseSource(sourceId: number): Promise<void>;
  stopSource(sourceId: number): Promise<void>;
  seekSource(sourceId: number, positionSec: number): Promise<void>;

  /** Set source level as linear amplitude, 0..1. Synchronous. */
  setSourceVolume(sourceId: number, volume: number): void;

  /** Stereo placement of a whole source. -1 hard left, 1 hard right. */
  setSourcePan(sourceId: number, pan: number): void;

  /**
   * Set a generator parameter — `frequency` or `amplitude` — while it runs.
   *
   * Separate from `setParameter`, which addresses effects: a generator is a
   * source, not a link in the chain, so it has no effect handle. Synchronous
   * for the same reason effect writes are: this is what a pitch knob drives.
   */
  setOscillatorParameter(sourceId: number, key: string, value: number): void;

  /**
   * Set an ADSR envelope parameter on a generator — `attack`, `decay`,
   * `sustain` or `release`. Times are milliseconds; sustain is a 0..1 level.
   */
  setEnvelopeParameter(sourceId: number, key: string, value: number): void;

  /**
   * Open or close a generator's envelope gate: note on, note off.
   *
   * Separate from `playSource` because the stream keeps running between
   * notes — restarting it per key press would click and add latency.
   */
  gateSource(sourceId: number, on: boolean): void;

  // -------------------------------------------------------------- sampler

  /**
   * Create a polyphonic sampler source.
   *
   * It arrives silent: a sampler with no sample has nothing to play, so
   * follow with {@link Spec.loadSamplerSample}. Separating the two is what
   * lets an app swap instruments without losing the effect chain, which is
   * the whole point of having a sampler to try samples in.
   *
   * Unlike an oscillator, one sampler source is polyphonic by itself —
   * voices are its own, not one native source per note — so a chord costs
   * one node rather than one per note. Rejects with `EFFECT_UNAVAILABLE`
   * on platforms with no sampler.
   */
  createSampler(options: SamplerOptions): Promise<number>;

  /**
   * Load (or replace) the sample a sampler plays across the keyboard.
   *
   * Accepts the same URIs as {@link Spec.loadFile}. Replacing a sample
   * leaves the source id, its chain and its envelope untouched.
   */
  loadSamplerSample(
    sourceId: number,
    uri: string,
    options: SamplerOptions
  ): Promise<SamplerSample>;

  /** Start a note. `velocity` is 0..127. Synchronous: this is a key press. */
  samplerNoteOn(sourceId: number, note: number, velocity: number): void;

  /** Release a note. Synchronous. */
  samplerNoteOff(sourceId: number, note: number): void;

  /** Release every sounding note at once. */
  samplerAllNotesOff(sourceId: number): void;

  // --------------------------------------------------------------- effects

  /**
   * Append an effect to a source's chain.
   *
   * Rejects with `EFFECT_UNAVAILABLE` when the running platform has no
   * implementation for `type`, rather than returning a handle that silently
   * does nothing.
   */
  createEffect(sourceId: number, type: string): Promise<number>;

  removeEffect(effectId: number): Promise<void>;

  /** Reorder a source's chain. `effectIds` must be a permutation of it. */
  reorderChain(sourceId: number, effectIds: number[]): Promise<void>;

  /** Bypass an effect without removing it. Synchronous. */
  setEffectEnabled(effectId: number, enabled: boolean): void;

  // ------------------------------------------------------------ parameters

  /** Write one parameter. Synchronous — safe to call every frame. */
  setParameter(effectId: number, key: string, value: number): void;

  /** Write several parameters atomically, within a single audio cycle. */
  setParameters(changes: ParameterChange[]): void;

  /** Read a parameter's current value. Synchronous. */
  getParameter(effectId: number, key: string): number;

  // ---------------------------------------------------------- capabilities

  /**
   * What this platform's backend actually implements, as a JSON string of
   * `{ effects: { [type]: string[] }, generators: string[] }`.
   *
   * Returned as JSON rather than a struct because codegen cannot express a
   * map with dynamic keys. It is read once at startup and compared against
   * the schema, so the parse cost is irrelevant.
   */
  getCapabilitiesJSON(): string;

  /**
   * The current audio output port, as the platform names it — e.g.
   * `'Speaker'`, `'Headphones'`, `'BluetoothA2DPOutput'`.
   *
   * Synchronous because it is a property read, and because the question
   * it answers — is it safe to monitor the microphone out loud — has to
   * be asked again every time the route changes.
   */
  getOutputRoute(): string;

  // -------------------------------------------------------------- metering

  /**
   * Enable level reporting. Native coalesces to `intervalMs` — levels are
   * never emitted per audio buffer, which would flood the JS thread.
   */
  setMeteringEnabled(enabled: boolean, intervalMs: number): void;

  /**
   * Start or stop pitch detection, and set how often it reports.
   *
   * Off by default: it installs a tap and runs a detector per buffer, so
   * an app that does not draw a tuner should not pay for one. A tuner
   * needs about 15 reports a second; the detector runs per buffer
   * regardless and the interval only throttles what crosses the bridge.
   */
  setPitchEnabled(enabled: boolean, intervalMs: number): void;

  // ------------------------------------------------------------------ midi

  /**
   * Open or close the MIDI client.
   *
   * Nothing is enumerated or delivered until this is on, so an app that
   * never asks for MIDI pays nothing — and on iOS does not trip the
   * Bluetooth permission prompt that creating a client can provoke.
   */
  setMidiEnabled(enabled: boolean): Promise<void>;

  /**
   * Every MIDI input the system can currently see.
   *
   * USB and network devices appear on their own. Bluetooth devices only
   * appear once paired, which is what {@link presentBluetoothMidiPairing}
   * is for.
   */
  listMidiDevices(): Promise<MidiDeviceInfo[]>;

  /** Start receiving from a device. Rejects if it has gone away. */
  connectMidiDevice(deviceId: string): Promise<void>;

  disconnectMidiDevice(deviceId: string): Promise<void>;

  /**
   * Show the system's Bluetooth MIDI pairing sheet.
   *
   * iOS only, and the only way to pair a BLE MIDI device: there is no
   * Settings pane for them, so every app that wants one presents this
   * same system view. Rejects with `MIDI_UNSUPPORTED` elsewhere.
   */
  presentBluetoothMidiPairing(): Promise<void>;

  // ----------------------------------------------------------------- input

  /**
   * Every audio input the system can currently offer.
   *
   * Only populated once the session is configured for recording — iOS
   * does not enumerate inputs for a playback-only session — so this
   * returns an empty list until `configure({ category: 'playAndRecord' })`
   * has run.
   */
  listAudioInputs(): Promise<AudioInputInfo[]>;

  /**
   * Route input from a specific port.
   *
   * Takes effect for sources created afterwards and, on iOS, for a live
   * microphone source already open — the session swaps underneath the
   * engine. Rejects with `INPUT_NOT_FOUND` when the port has gone away,
   * which is the normal outcome of a stale picker.
   */
  selectAudioInput(inputId: string): Promise<void>;

  /**
   * Choose a position on a multi-element microphone, by the name
   * reported in `dataSources` — `'Front'`, `'Back'`, `'Bottom'`.
   */
  selectInputDataSource(name: string): Promise<void>;

  /**
   * Take a single hardware channel from a multi-channel input, counting
   * from 1. Zero restores the default, which is every channel summed.
   *
   * This is the Focusrite case: a microphone on input 1 and a guitar on
   * input 2 arrive as one two-channel stream, and summing them is not
   * what anybody wants. Requires bouncing the engine, so it is a promise
   * rather than a synchronous write.
   */
  selectInputChannel(channel: number): Promise<void>;

  /** Hardware input gain, 0..1. Returns -1 where it cannot be read. */
  getInputGain(): number;

  /**
   * Set hardware input gain, 0..1.
   *
   * Rejects with `INPUT_GAIN_FIXED` on hardware that does not allow it,
   * which includes most interfaces — they have a knob instead, and the
   * knob wins.
   */
  setInputGain(gain: number): Promise<void>;

  /**
   * Measured round-trip latency in milliseconds: input, output and one
   * buffer.
   *
   * The number that decides whether live input is playable. Under about
   * 15 ms is comfortable, 30 ms is noticeable, and Bluetooth lands past
   * 150 ms where nothing can be played in time. Returns 0 before the
   * session is configured.
   */
  getRoundTripLatencyMs(): number;

  readonly onLevels: CodegenTypes.EventEmitter<LevelsEvent>;
  readonly onPitch: CodegenTypes.EventEmitter<PitchEvent>;
  readonly onProgress: CodegenTypes.EventEmitter<ProgressEvent>;
  readonly onError: CodegenTypes.EventEmitter<AudioErrorEvent>;
  readonly onMidiData: CodegenTypes.EventEmitter<MidiDataEvent>;
  readonly onMidiDevicesChanged: CodegenTypes.EventEmitter<MidiDevicesChangedEvent>;
  readonly onAudioRouteChanged: CodegenTypes.EventEmitter<AudioRouteEvent>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('AudioEffects');
