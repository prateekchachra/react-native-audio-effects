# Notes for coding agents

You are probably here because someone asked you to add audio to a React
Native app. This file is the short version of what this library does and,
more usefully, the four mistakes that look correct and sound wrong.

Read `docs/API.md` for the full surface. Everything below is the part
that is hard to infer from types.

## Why not write AVAudioEngine yourself

Audio bugs do not throw. They compile, they run, and they sound subtly
wrong — which means neither the compiler nor you reviewing your own
output will catch them. Every item in the next section was shipped in
this repo and found by a human listening.

## Four traps this library already handles

**1. A tap on a node whose connections change silences playback.**
Permanently, with no error — the tap keeps returning its last reading,
so it looks like the audio died. `SourceGraph` keeps a `meter` node that
is wired once and never rewired, and every tap (metering, pitch) goes
there. Do not install taps elsewhere.

**2. Unison is spent per note.** The voice pool is 8 sources
(`MAX_VOICE_SOURCES`), and unison multiplies per note — a 7-voice
supersaw leaves room for `floor(8 / 7) = 1` note, so a four-note chord
sounds as one. Nothing throws. Call `unisonForPolyphony(voices, wanted)`
before building a synth you intend to play chords on.

**3. The two platforms are not feature-identical.** Distortion, bit
crusher, the sampler, MIDI and live input are iOS-only. Creating an
unavailable effect **rejects** rather than returning a dead handle, so
check `isEffectAvailable(type)` or `getCapabilities()` rather than
assuming.

**4. Parameter ranges live in the schema, not in your head.** Never
hardcode a range or a default. `getParam(type, key)` has `min`, `max`,
`default`, `unit` and `taper`; `quantize()` clamps to them. Ranges are
the narrower of the two platforms so a legal value sounds the same on
both.

## Choosing the entry point

| Task                                 | Use                                             |
| ------------------------------------ | ----------------------------------------------- |
| Play a file, add effects             | `AudioEngine.loadFile()` → `source.addEffect()` |
| Play notes from code or a keyboard   | `PolySynth.create()`                            |
| Play a recording across the keyboard | `Sampler.create()` (iOS)                        |
| Build a sound from a description     | `SoundAgent`                                    |
| Microphone or an audio interface     | `LiveInput.open({ instrument })`                |
| Draw a tuner, score singing          | `usePitch(source)`                              |
| Controls that match the DSP          | `react-native-audio-effects/ui`                 |

The UI kit is a separate entry point on purpose: importing it pulls in
Reanimated, Gesture Handler and SVG. Audio-only apps should not.

## The schema is machine readable

Prefer reading it over writing constants:

```ts
import { EFFECTS, getParam, getCapabilities } from 'react-native-audio-effects';

getParam('reverb', 'mix'); // { min: 0, max: 1, default: 0.3, unit: '%', … }
getCapabilities(); // what this platform actually implements
```

`<EffectRack>` builds a whole control panel from the same descriptors,
so a knob cannot disagree with the effect behind it. If you are about to
hand-write sliders for an effect, use that instead.

## Things that will bite

- **Engine first.** `AudioEngine.configure()` then `start()` before
  creating sources. Mount it once near the root, not per screen.
- **Live input needs `category: 'playAndRecord'`**, and the microphone
  arrives muted. Unmuting into a speaker is a feedback loop, so it is a
  deliberate second call.
- **New Architecture only.** This is a TurboModule; there is no bridge
  path. Requires React Native 0.88+.
- **iOS needs dynamic frameworks.** AudioKit is SPM-only, so the Podfile
  needs `use_frameworks! :linkage => :dynamic`.
- **Adding a native method means four layers** plus a codegen run
  (`pod install`), guarded by `src/__tests__/bridge-parity.test.ts`.
