/**
 * react-native-audio-effects
 *
 * Real-time audio effects, generators and a plugin-style control kit for
 * React Native's New Architecture.
 *
 * ```ts
 * import { AudioEngine } from 'react-native-audio-effects';
 *
 * await AudioEngine.configure();
 * await AudioEngine.start();
 *
 * const source = await AudioEngine.loadFile(uri);
 * const delay = await source.addEffect('delay');
 * delay.set('time', 300);
 * delay.set('feedback', 0.4);
 * await source.play({ loop: true });
 * ```
 *
 * The UI components live in `react-native-audio-effects/ui` so that apps
 * which only need audio do not pull in Reanimated, Gesture Handler and SVG.
 */

export * from './api';
export * from './hooks';
export * from './schema';

export type {
  AudioErrorEvent,
  AudioInputInfo,
  AudioRouteEvent,
  EngineOptions,
  LevelsEvent,
  LoadedSource,
  OscillatorOptions,
  ParameterChange,
  ProgressEvent,
  SamplerOptions,
  SamplerSample,
} from './NativeAudioEffects';

export {
  MidiInput,
  MidiStream,
  channelLabel,
  normalizeBend,
  normalizeVelocity,
  MAX_VELOCITY,
  PITCH_BEND_CENTRE,
  PITCH_BEND_MAX,
} from './midi';
export type {
  MidiDeviceInfo,
  MidiListener,
  MidiMessage,
  RouteOptions,
  Unsubscribe,
} from './midi';

export { SoundAgent, parseSoundRequest, soundVocabulary } from './sound';
export type {
  SoundAgentOptions,
  SoundAgentResult,
  SoundRequest,
} from './sound';

export {
  SampleAgent,
  attributionFor,
  buildSearchParams,
  parseSampleRequest,
  search,
  SEARCH_BUDGET_MS,
} from './samples';
export type {
  LoadedSample,
  SampleAgentOptions,
  SampleQuery,
  SampleResult,
  SampleSearch,
  SearchOptions,
} from './samples';
