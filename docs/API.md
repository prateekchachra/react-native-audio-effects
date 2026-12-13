# API Reference

Everything on this page is public and exported from the package. Two entry
points:

```ts
import {
  AudioEngine,
  PolySynth,
  SampleAgent,
} from 'react-native-audio-effects';
import { Knob, EffectRack, LFOPanel } from 'react-native-audio-effects/ui';
```

The UI kit is a separate subpath so apps that only need audio do not pull in
Reanimated, Gesture Handler and SVG.

---

## Contents

- [AudioEngine](#audioengine) — lifecycle, loading, events
- [Source](#source) — one playable thing
- [Effect](#effect) — one node in a chain
- [PolySynth](#polysynth) — polyphonic voice pool
- [LFO](#lfo) — parameter modulation
- [PresetStore](#presetstore) — saving chains
- [SampleAgent](#sampleagent) — plain-English sample search
- [MidiInput](#midiinput) — hardware controllers
- [Live input](#live-input) — microphone, voice effects
- [Hooks](#hooks)
- [Schema](#schema) — the single source of truth
- [UI kit](#ui-kit)
- [Adding a method to the native module](#adding-a-method-to-the-native-module)
- [Errors](#errors)
- [Platform differences](#platform-differences)

---

## AudioEngine

A singleton. Everything starts here.

| Member             | Signature                                    | Notes                                                                   |
| ------------------ | -------------------------------------------- | ----------------------------------------------------------------------- |
| `configure`        | `(options?: EngineOptions) => Promise<void>` | Sample rate, buffer size, audio session category.                       |
| `start`            | `() => Promise<void>`                        |                                                                         |
| `stop`             | `() => Promise<void>`                        |                                                                         |
| `teardown`         | `() => Promise<void>`                        | Releases every source and the engine.                                   |
| `loadFile`         | `(uri: string) => Promise<Source>`           | Local path, `file://`, `content://`, bundle-relative, **or `http(s)`**. |
| `createOscillator` | `(waveform, options?) => Promise<Source>`    |                                                                         |
| `setMetering`      | `(enabled: boolean, intervalMs?) => void`    | Default 33 ms. Off by default.                                          |
| `onLevels`         | `(cb) => Unsubscribe`                        |                                                                         |
| `onProgress`       | `(cb) => Unsubscribe`                        | Low rate; interpolate in the UI.                                        |
| `onError`          | `(cb) => Unsubscribe`                        |                                                                         |
| `capabilities`     | getter                                       | What this platform actually supports.                                   |
| `isStarted`        | getter                                       |                                                                         |

`loadFile` accepts remote URLs directly — the native importer downloads into
the cache it already owns on both platforms, so a network sample behaves
exactly like one off disk. No JS-side filesystem dependency.

```ts
await AudioEngine.configure({ sampleRate: 48000 });
await AudioEngine.start();
const source = await AudioEngine.loadFile('https://example.com/loop.mp3');
```

---

## Source

One playable thing — a file or a generator — with its own effect chain.

| Member                   | Signature                                          | Notes                                                                       |
| ------------------------ | -------------------------------------------------- | --------------------------------------------------------------------------- |
| `play`                   | `(options?: { loop?: boolean }) => Promise<void>`  |                                                                             |
| `pause` / `stop`         | `() => Promise<void>`                              |                                                                             |
| `seek`                   | `(positionSec: number) => Promise<void>`           |                                                                             |
| `setVolume`              | `(volume: number) => void`                         | 0–1. Synchronous.                                                           |
| `setPan`                 | `(pan: number) => void`                            | −1 left, 1 right. Applied **after** the chain, so it survives effect edits. |
| `setOscillatorParam`     | `(key: 'frequency' \| 'amplitude', value) => void` | Generators only.                                                            |
| `setEnvelopeParam`       | `(key, value) => void`                             | ADSR.                                                                       |
| `gate`                   | `(on: boolean) => void`                            | Note on/off against the envelope.                                           |
| `addEffect`              | `(type: EffectType) => Promise<Effect>`            |                                                                             |
| `removeEffect`           | `(effect: Effect) => Promise<void>`                |                                                                             |
| `reorder`                | `(order: readonly Effect[]) => Promise<void>`      | Must be a permutation.                                                      |
| `clearEffects`           | `() => Promise<void>`                              |                                                                             |
| `release`                | `() => Promise<void>`                              |                                                                             |
| `effects` / `isReleased` | getters                                            |                                                                             |

### Why some methods are sync and others return promises

Anything that **mutates the graph** is async — it crosses to the audio queue,
rebuilds nodes and re-applies stored parameters. Anything that **writes a
value** is a synchronous `void` TurboModule call, which under JSI dispatches
with no serialisation and no round-trip. That is what makes a 60 fps knob drag
free. Do not `await` `setVolume`; there is nothing to await.

---

## Effect

| Member      | Signature                                  |
| ----------- | ------------------------------------------ |
| `set`       | `(key: string, value: number) => void`     |
| `get`       | `(key: string) => number`                  |
| `setMany`   | `(values: Record<string, number>) => void` |
| `getValues` | `() => Record<string, number>`             |
| `reset`     | `() => void`                               |
| `enabled`   | `boolean` (get/set) — bypass               |
| `params`    | `readonly ParamDescriptor[]`               |

`setMany` exists because Android's backend applies a batch atomically within
one audio cycle. XY pads and preset recalls zipper audibly without it. On iOS
it loops.

Values are always in the schema's canonical units — **milliseconds, hertz,
0–1 for mixes**. Each native side converts to whatever its DSP wants. That
conversion layer is the single most bug-prone part of a two-backend audio
library, which is why it is centralised rather than done at call sites.

### `EffectLike`

`Effect` and `VoiceStackEffect` both satisfy this, so `EffectRack` renders
either without caring which it has. Use it as the parameter type if you write
your own controls.

---

## PolySynth

A voice pool over generator sources.

| Member               | Signature                                            | Notes                     |
| -------------------- | ---------------------------------------------------- | ------------------------- |
| `PolySynth.create`   | `(options?: PolySynthOptions) => Promise<PolySynth>` |                           |
| `noteOn` / `noteOff` | `(midi: number) => void`                             |                           |
| `allNotesOff`        | `() => void`                                         |                           |
| `activeNotes`        | `number[]`                                           |                           |
| `setUnisonSpread`    | `(cents: number) => void`                            | Live; affects held notes. |
| `setUnisonPan`       | `(width: number) => void`                            | 0–1. Live.                |
| `setAmplitude`       | `(amplitude: number) => void`                        |                           |
| `setEnvelopeParam`   | `(key, value) => void`                               |                           |
| `addEffect`          | `(type) => Promise<VoiceStackEffect>`                | Fans across every voice.  |
| `removeEffect`       | `(stack) => Promise<void>`                           |                           |
| `effects`            | `readonly VoiceStackEffect[]`                        |                           |
| `dispose`            | `() => Promise<void>`                                |                           |

### Play modes

`poly` · `mono` · `legato` · `portamento`

- **poly** — notes stack. Re-pressing a held note releases it, which is what
  makes a touchscreen chord builder work.
- **mono** — one note, re-attacks every time.
- **legato** — one note, envelope keeps running.
- **portamento** — legato plus a glide, interpolated in log space so the slide
  is even in pitch rather than in hertz.

### Unison

`unison` stacks oscillators per note; `unisonSpread` detunes them in cents and
`unisonPan` spreads them across the stereo field. The two are **paired by
index** — the flattest voice sits furthest left. That correlation is what makes
a stack read as _wide_; detune alone just beats in the middle.

Both are live: `setUnisonSpread` and `setUnisonPan` affect notes already held.

**Unison divides polyphony, it does not multiply voices.** Asking for 8 voices
at 4× unison gives you 2 notes of real polyphony, not 32 sources. This is a
hard limit (8 sources) rather than a preference: each source is roughly six
native nodes before any effect is attached, every effect adds one _per voice_,
and AVAudioEngine stops working somewhere past a hundred attached nodes —
measured, it died at 106. Hardware synths behave the same way for the same
reason. `maxVoices` is lowered to match so the voice allocator never promises
a note the pool cannot supply.

---

## LFO

Timer-driven, runs in JS. Parameter writes are synchronous `void` calls, so a
60 Hz timer costs no bridge traffic. It is **not** audio-rate modulation — the
ceiling is 20 Hz. Chorus and phaser keep their own internal LFOs for that
reason.

| Member                     | Signature                                            |
| -------------------------- | ---------------------------------------------------- |
| `add`                      | `(target: LFOTarget) => this`                        |
| `addParam`                 | `(effect: EffectLike, key: string, bounds?) => this` |
| `clear`                    | `() => this` — drop targets, keep running            |
| `start` / `stop`           | `() => this`                                         |
| `dispose`                  | `() => void`                                         |
| `rate` / `depth` / `shape` | mutable fields                                       |
| `isRunning`                | getter                                               |

Shapes: `sine` · `triangle` · `square` · `sawtooth` · `random`.

`addParam` defaults its bounds to the parameter's own schema range, so
`lfo.addParam(filter, 'cutoff')` sweeps the whole filter without restating what
that means.

---

## PresetStore

Saves a whole chain: which effects, in what order, their values, and whether
each is bypassed.

| Member                  | Signature                                                              |
| ----------------------- | ---------------------------------------------------------------------- |
| `save`                  | `(name: string, chain: readonly EffectLike[]) => Promise<ChainPreset>` |
| `apply`                 | `(name: string, chain) => Promise<number[]>`                           |
| `list`                  | `() => Promise<ChainPreset[]>`                                         |
| `delete` / `rename`     |                                                                        |
| `toJSON` / `importJSON` | export and merge                                                       |

Also exported standalone: `captureChain(chain)` and `applyChain(chain, preset)`.

```ts
import AsyncStorage from '@react-native-async-storage/async-storage';
const presets = new PresetStore({ storage: AsyncStorage, namespace: 'synth' });
```

Storage is **injected, not depended on** — two methods (`getItem`, `setItem`)
which AsyncStorage already satisfies. Default is in-memory. The library does not
force a storage dependency on apps that keep presets on a server.

`apply` returns the indices it **could not fill** rather than writing values
into the wrong effect: `mix` on a reverb and `mix` on a distortion are not the
same control. A preset saved before a parameter existed simply has no opinion
about it and leaves it alone.

---

## SampleAgent

| Member  | Signature                                                                  |
| ------- | -------------------------------------------------------------------------- |
| `find`  | `(prompt: string, signal?) => Promise<SampleSearch>`                       |
| `load`  | `(result: SampleResult) => Promise<LoadedSample>`                          |
| `fetch` | `(prompt: string, signal?) => Promise<LoadedSample>` — find + load top hit |

`find` takes a third argument, `onProgress(terms)`, called with each query
variant as it is tried — worth wiring to a status line, because a search can
legitimately take a few seconds.

`SampleAgentOptions.budgetMs` caps a whole search; the default is
`SEARCH_BUDGET_MS` (12s).

### Why the search is shaped the way it is

Openverse does not degrade, it stalls: measured, a healthy response is ~60ms
and an unhealthy one hangs until the client gives up. There is no slow-but-
working middle to wait for. So requests are **hedged** — if one has not
answered in 400ms a second goes out alongside it and the first to return wins.
That turned 12-second timeouts into ~100ms responses against the same API in
the same minute.

Openverse also **ANDs** its search terms, so every extra word is a filter that
can empty the result set. `search` therefore walks from the most specific
phrasing to the least until something comes back, dropping terms in order of
how little they carry:

1. everything the user said, plus tempo and key
2. the same without tempo and key
3. without texture adjectives — `gritty`, `warm`, `dusty`
4. without genre — `ambient`, `lofi`, `jazz`

Genre goes last on purpose. To a producer it often carries more of the request
than the instrument does.

Words that map to a structured field — tempo, key, `loop`/`one shot` — are
**removed from the text query** once captured, or they would AND against
untagged results. A stated one-shot also implies a 3-second length cap, since
length is the only signal that reliably separates a one-shot from a loop.

Standalone: `parseSampleRequest(prompt)`, `search(query, options)`,
`buildSearchParams(terms, options)`, `attributionFor(result)`.

Searches **Openverse, which needs no API key**. Splice has no public API and
Freesound's requires a registered token; Openverse indexes Freesound among
others and serves direct CDN URLs, so this works on a fresh install.

The default parser is a vocabulary plus regexes — it reads tempo, key, duration
and loop-vs-one-shot. Pass `interpret` to put a model in front of it:

```ts
new SampleAgent({
  interpret: async (prompt) => ({ terms: await llm(prompt), understood: {} }),
});
```

A hook rather than a dependency, because every free model needs a key and the
feature has to work without one.

### Licensing

Most results are **CC-BY — attribution is a licence condition, not a
courtesy.** Every result carries its licence and creator; `attributionFor()`
formats a credit line. `publicDomainOnly: true` restricts to CC0 and PDM.

---

## MidiInput

Play the synth from a hardware controller. **iOS only** for now; the Android
methods exist and reject with `MIDI_UNSUPPORTED` rather than being absent, so
shared JavaScript does not crash on the call.

```ts
import { MidiInput } from 'react-native-audio-effects';

await MidiInput.setEnabled(true);
const devices = await MidiInput.list();
await MidiInput.connect(devices[0].id);

const stop = MidiInput.routeTo(synth); // notes, velocity, bend, panic
```

`routeTo` is the whole feature in one call: note on and off with velocity,
pitch bend, and All Notes Off (CC 120/123) so a controller's panic button
works. The returned function unsubscribes **and releases anything still
held** — a controller unplugged mid-chord otherwise leaves notes sounding
with no key left to lift.

| Method                           | Notes                                                                         |
| -------------------------------- | ----------------------------------------------------------------------------- |
| `setEnabled(on)`                 | Opens the MIDI client. Nothing is seen or delivered until this runs.          |
| `list()`                         | Every input, with `transport` of `usb` / `bluetooth` / `network` / `virtual`. |
| `connect(id)` / `disconnect(id)` |                                                                               |
| `presentBluetoothPairing()`      | The system BLE sheet. iOS only.                                               |
| `addListener(fn)`                | Every decoded message, from every device.                                     |
| `onDevicesChanged(fn)`           | Hot-plug.                                                                     |
| `routeTo(synth, options?)`       | `channel`, `velocityCurve`, `bendSemitones`, `onControlChange`.               |

### Decoding happens in JavaScript

Native reports raw bytes; `MidiStream` reassembles them. One decoder instead
of one per platform, and it is tested exhaustively without hardware — which
matters, because **a simulator cannot see USB or Bluetooth MIDI at all**.
Neither is passed through to it, so this needs a real device. Network MIDI
does reach the simulator.

`MidiStream` is exported if you want messages without a synth. It handles the
parts that bite: running status, note-on with velocity 0 meaning note off, and
real-time bytes arriving _inside_ another message.

### Bluetooth needs a usage description

Add to `Info.plist`, or the pairing sheet opens and finds nothing:

```xml
<key>NSBluetoothAlwaysUsageDescription</key>
<string>Connect a Bluetooth MIDI keyboard.</string>
```

### Velocity and retrigger

`synth.noteOn(midi, { velocity, retrigger })`. `routeTo` passes
`retrigger: true`, because hardware sends its own note off: during a fast
trill the previous note off can land _after_ the next note on, and the
touchscreen default of tap-to-release would silence a key still held.

---

## Live input

Process the microphone in real time. **iOS only**; the Android methods
reject with `MICROPHONE_UNAVAILABLE` rather than being absent.

```ts
await engine.configure({ category: 'playAndRecord', bufferFrames: 256 });
const mic = await engine.createMicrophone();

await mic.addEffect('pitchCorrect');
if (isUsingHeadphones()) mic.setVolume(1); // it arrives muted
```

### It arrives muted, and that is not an oversight

A microphone routed to the speaker is a feedback loop. The speaker's
output reaches the microphone, goes round again a few milliseconds later,
and within about a second it is a howl at whatever volume the phone can
manage. Gain, a long reverb tail or a resonant filter make it faster and
louder.

Nothing inside the audio graph can prevent that, so live sources start at
volume 0 and unmuting is a separate, deliberate call. `isUsingHeadphones()`
is the check it is waiting for — true for wired and Bluetooth headphones,
line out and USB; false for the speaker and receiver.

Re-check it rather than caching: unplugging headphones mid-session is both
the moment it matters and the moment a cached answer is wrong.

### The simulator cannot do this

`AVAudioSession.setActive(true)` with `.playAndRecord` can block forever in
the iOS Simulator — not fail, block — which surfaces as a promise that
never settles. A process sample shows every sample inside that one call.

It is a host problem rather than a library one: the Simulator needs
macOS microphone permission (System Settings → Privacy & Security →
Microphone) and a usable input device. Even once it activates, the
simulator has no real microphone and its timings say nothing useful about
latency. **Test live input on a device.**

### Latency

Round-trip is the I/O buffer plus the device's own input and output
offsets, so `bufferFrames` helps but cannot remove it. Expect 20–40 ms on
a recent iPhone with wired headphones. **Bluetooth adds 150–250 ms**,
which is far too much to sing against — safe from feedback and still
unusable for monitoring, which are different questions.

### Voice effects

| Effect          | What it does                                                                                          |
| --------------- | ----------------------------------------------------------------------------------------------------- |
| `pitchCorrect`  | Snaps to the nearest note of a key. `amount` is how far, `speed` is how fast. Hard and fast is robot. |
| `vocoder`       | Your formants over a synth carrier.                                                                   |
| `talkbox`       | Coarser cousin of the vocoder.                                                                        |
| `formantFilter` | Vowel-like resonant peaks.                                                                            |
| `pitchShift`    | Transpose without changing tempo.                                                                     |

**No pitch-detection tap.** `pitchCorrect` detects _and_ corrects inside
the DSP node. That is why it is used instead of `PitchTap` feeding a
shifter: taps installed on a live `AVAudioEngine` graph have silenced
playback twice in this project, and a correction loop would need one on
every frame.

### The carrier

A vocoder needs two signals — the voice shapes the sound, a carrier
supplies it — but the effect chain is one-in-one-out. So the carrier
lives _inside_ the effect, which is also how a hardware vocoder with a
built-in oscillator works.

`CARRIER_VOICES` are the presets: Robot, Choir, Strings, Bass, Glass,
Buzz. They differ in waveform, how many oscillators are stacked and how
far apart — one saw is a robot, five a few cents apart is a choir.

Set `pitchSource` to `1` and the carrier follows MIDI, which is how a
vocoder is actually played: sing into the microphone, play the notes you
want it to sing. That needs nothing native — the MIDI layer writes
`carrierFrequency`, and parameter writes are synchronous over JSI, so a
key press costs no more than turning a knob.

### Choosing the input

A phone with an interface on USB-C has four plausible inputs, and
`createMicrophone()` takes whichever one the system router picked.

```ts
await AudioEngine.configure({ category: 'playAndRecord' });

const inputs = await listAudioInputs();
// → [{ name: 'Scarlett 2i2 USB', kind: 'audioInterface', channelCount: 2, … }]

const box = inputs.find((input) => input.kind === 'audioInterface');
if (box) {
  await selectAudioInput(box);
  await selectInputChannel(2); // the guitar on input 2, not the mic on 1
}
```

| Function                         | Notes                                                                                          |
| -------------------------------- | ---------------------------------------------------------------------------------------------- |
| `listAudioInputs()`              | Empty until the session is `playAndRecord` — iOS does not enumerate inputs for playback.       |
| `currentAudioInput()`            | The port being routed.                                                                         |
| `selectAudioInput(input)`        | A request to the router, not a device handle. Rejects `INPUT_NOT_FOUND` on a stale id.         |
| `selectInputPosition(n)`         | Front / Back / Bottom on a built-in mic.                                                       |
| `selectInputChannel(n)`          | One hardware channel, counting from 1. `0` sums them all.                                      |
| `inputGain()` / `setInputGain()` | Built-in mics only; interfaces reject with `INPUT_GAIN_FIXED` because the knob is the control. |
| `roundTripLatencyMs()`           | Measured: input + output + one buffer.                                                         |
| `latencyVerdict(ms)`             | `tight` / `playable` / `noticeable` / `unplayable`.                                            |
| `onAudioRouteChange(fn)`         | Interface attached, headphones pulled.                                                         |

`kind` is one of `builtInMic`, `headsetMic`, `audioInterface`,
`bluetooth`, `lineIn`, `carAudio`, `virtual`, `unknown`. Each carries an
`isAcoustic` flag, which is what decides feedback risk: a guitar on a
jack into the speaker is loud, a microphone into the speaker is a howl.
`unknown` is treated as acoustic, because that is the assumption that
cannot cost you a room full of feedback.

**Channel selection is unverified on hardware.** It sets the input unit's
`channelMap` and bounces the engine, because that changes the node's
output format. It is Apple's documented mechanism and what multi-input
iOS recorders use, but the simulator has no multi-channel input, so if a
2i2's second input still arrives summed with its first, this is the thing
to doubt.

### Input profiles

A voice and a bass want opposite things from the same path — one wants
everything under 85 Hz gone, the other keeps it as the point of the
instrument. So the schema carries a starting chain per instrument.

```ts
const guitar = await LiveInput.open({
  instrument: 'electricGuitar',
  channel: 2,
});

if (guitar.canMonitor()) guitar.monitor(true);
```

`LiveInput.open()` does the whole setup: `playAndRecord`, the port, the
profile's buffer, the profile's chain, the input gain where the hardware
allows it — and one subscription that **mutes the source on a route
change** before telling anyone, so pulling the headphones cannot leave a
microphone monitoring into the speaker.

| Profile          | Chain                                                      |
| ---------------- | ---------------------------------------------------------- |
| `voice`          | HPF 85 → gate → comp 3:1 → EQ (presence) → small room      |
| `electricGuitar` | gate → distortion → EQ (scooped) → slapback → room         |
| `acousticGuitar` | HPF 70 → gentle comp → EQ (soundhole boom out) → room      |
| `bass`           | HPF 35 → comp 4:1 → EQ (weight + growl) → limiter          |
| `keys`           | light comp → chorus → delay → room                         |
| `drums`          | fast gate → comp 4:1 → EQ (kick + snap) → limiter          |
| `line`           | trim only — anything already mixed wants no second opinion |

`applyInputProfile(source, instrument)` works on any source, not just a
live one, and replaces the chain rather than stacking on it.

Effects the platform lacks are reported in `skipped`, not thrown: a
guitar profile without its distortion still works, and refusing the other
four links would be a worse answer than naming the missing one. Android
has no distortion, so `electricGuitar` always reports it there.

Profiles are schema, not presets — written against the same
`ParamDescriptor` table as everything else, so the test suite catches a
profile naming a parameter that does not exist or a value outside its
range. It caught a 192-frame buffer on the way in.

### Permission

```xml
<key>NSMicrophoneUsageDescription</key>
<string>Process your voice through effects in real time.</string>
```

Without it the app is _terminated_ on first access rather than denied.
The prompt is raised by `createMicrophone()`, not at configure time, so
an app that never records never asks.

---

## Sampler

A recording played across the keyboard. iOS only — `Sampler.create()`
rejects with `EFFECT_UNAVAILABLE` on Android, where there is no sampler
to build on.

```ts
import { Sampler } from 'react-native-audio-effects';

const sampler = await Sampler.create({ uri, rootNote: 60 });

sampler.noteOn(64, { velocity: 100 });
sampler.noteOff(64);
sampler.allNotesOff();

await sampler.loadSample(otherUri, { rootNote: 48 });
```

| Member                                   | Does                                            |
| ---------------------------------------- | ----------------------------------------------- |
| `Sampler.create(options?)`               | allocates one; `uri` loads a sample immediately |
| `loadSample(uri, options?)`              | replaces the sample, keeping the chain          |
| `noteOn(note, { velocity? })`            | starts a note. Synchronous: it is a key press   |
| `noteOff(note)` / `allNotesOff()`        | releases                                        |
| `setEnvelopeParam(key, value)`           | ADSR, in milliseconds (sustain is a level)      |
| `setAmplitude(level)`                    | output level, 0..1                              |
| `addEffect` / `removeEffect` / `effects` | the chain, as on any source                     |
| `loaded`                                 | what the current sample turned out to be        |
| `source`                                 | the underlying `Source`, for volume and pan     |

**`rootNote` is the tuning of the whole instrument**, not metadata. Every
other note is that recording resampled, so a sample recorded at C3 and
declared as C4 plays an octave out everywhere. A sample fetched from a
library arrives with no reliable pitch information, which is why this is
a declared assumption you can correct rather than something guessed.

### Why it is not a PolySynth

`PolySynth` makes polyphony out of one native source per voice, and each
source is about six AVAudioEngine nodes. The pool is capped at eight
sources because sixteen reached 106 attached nodes and the next
`addEffect` killed the engine.

The sampler is a single audio unit that allocates its own voices, so a
ten-note chord costs the same as one note. None of the unison vocabulary
applies to it: width comes from the recording and from the chain.

### The voice pool

```ts
import {
  unisonForPolyphony,
  MAX_VOICE_SOURCES,
} from 'react-native-audio-effects';

unisonForPolyphony(4, 7); // 2 — four notes will not fit seven-voice unison
```

Unison is spent **per note**. `MAX_VOICE_SOURCES` is 8, so a seven-voice
supersaw leaves room for one note and a four-note chord sounds as one —
silently, because nothing throws. `unisonForPolyphony(voices, wanted)`
returns the widest unison that still leaves room for `voices` notes, and
`SoundAgent` applies it automatically when it knows a chord is coming,
reporting the trade in `result.changes`.

---

## SoundAgent (`sound-design`)

Type what you want; the synth becomes it, and plays.

```ts
const agent = new SoundAgent({ synth, rebuild });

await agent.run('warm huge supersaw'); // the patch moves
await agent.run('play a A#7 chord'); // it plays
await agent.run('brighter'); // relative to what it is now
await agent.run('jazz progression in F at 120');
```

| Option            | Does                                                       |
| ----------------- | ---------------------------------------------------------- |
| `synth`           | the `PolySynth` to drive (required)                        |
| `sampler`         | a `Sampler`, for words naming a real instrument            |
| `rebuild`         | builds a new synth when the waveform or unison must change |
| `provideSample`   | finds a recording for an instrument                        |
| `onNotes`         | called whenever the sounding notes change                  |
| `interpret`       | replaces the vocabulary parser with a model                |
| `octave`, `tempo` | defaults for what gets played                              |

```ts
agent.stop(); // release everything now
await agent.reset(); // empty the chain, forget the patch and the chord
```

**It remembers what it last played.** An instruction naming no notes
("brighter") replays the last chord, so the change can be heard rather
than merely reported — `result.performance.replayed` marks it. Something
already sounding is left alone, because a live parameter write is
already audible on it.

**`reset()` exists because the words are relative.** "Brighter" means
brighter than it is now, which is what makes it worth typing twice and
also means no phrase gets you back. Typing `reset`, `start over`,
`clean slate`, `plain` or `from scratch` does the same thing. The
pattern is anchored to the whole prompt: `reset the delay a bit` is a
sentence about a delay and leaves the patch alone.

**Nothing is saved.** There is no preset here on purpose: the
instruction applies to the live patch, which is what makes "brighter"
worth typing twice. Say it again and it goes further.

### Traits are moves, not values

A trait is a named delta — `warm`, `huge`, `plucky`, `gritty`, `spacey`
— and most moves ease a parameter a fraction of the way toward a target
rather than assigning it. Three consequences, all wanted: repeating a
word means it more, it converges instead of oscillating, and the result
depends on where the parameter already was. That last one is what makes
the instruction relative.

A trait declares the effects it needs (`requires`), so "warmer" on a
patch with no filter adds one. It will not add an effect merely to turn
it down: "clean" on a patch with no distortion is nothing to do.

`SOUND_TRAITS`, `BASE_PATCHES` (`supersaw`, `pad`, `pluck`, `bass`,
`lead`, `bell`) and `applyTraits()` are pure schema — no engine — so
`validateSound()` catches a patch that names a parameter that does not
exist or a value out of range before it reaches the DSP.

### No model required

`parseSoundRequest()` is a vocabulary parser: traits, patch names, chord
symbols, named progressions, keys, tempos, voicings. `interpret` replaces
it with a language model, the same bargain `SampleAgent` strikes — a hook
rather than a dependency, because every model needs a key and the feature
has to work without one. A model mainly buys phrasings the vocabulary has
no entry for.

Everything recognised comes back in `request.understood`, so a UI can
show what it heard instead of silently doing something else.

### Two kinds of change

`PolySynth` can be retuned while it sounds — unison spread, stereo width,
envelope, level and every effect parameter are live writes over JSI. Its
**waveform and unison count are constructor options**: each voice is a
native source, so changing how many oscillators a note uses means
building new ones.

So "warmer" never interrupts the sound and "make it a supersaw" needs a
new synth. Pass `rebuild` and the agent does it; without one the change
is reported in `needsRebuild` rather than silently skipped. Either way
`result.changes` says what actually happened, in words.

### Naming a parameter

A trait is an adjective that moves several things. An adjustment names
**one** control and a direction, and bundles nothing else — the player
has already said what they want, and adding anything to "less decay"
puts words in their mouth.

```ts
import {
  parseAdjustments,
  applyAdjustments,
  ADJUSTABLES,
} from 'react-native-audio-effects';

await agent.run('less decay');
await agent.run('more reverb, faster tremolo');
await agent.run('no delay');

parseAdjustments('a bit less decay'); // [{ adjustable, target, direction: 'down', … }]
applyAdjustments(spec, parseAdjustments('less decay')); // a new SoundSpec
```

`ADJUSTABLES` holds the 17 parameters worth saying out loud: `attack`,
`decay`, `sustain`, `release`, `detune`, `width`, `volume`, `cutoff`,
`resonance`, `reverb`, `room`, `delay`, `feedback`, `delay time`,
`chorus`, `drive`, `tremolo`. Modifiers: `more`, `less`, `no`, `higher`,
`lower`, `longer`, `shorter`, `faster`, `slower`, `remove`, `kill`.

Four rules it follows:

- **A step is a ratio where the parameter says it is.** Attack runs to
  four seconds, so easing half the distance from 3 ms lands on two
  seconds. Where the schema's `taper` is `log` the step is a factor
  instead — `more attack` is 3 → 6 ms, `higher cutoff` is an octave.
- **"Faster" is not "more".** Where a word has both a speed and an
  amount, `speed` names the other target: `more tremolo` is its depth,
  `faster tremolo` its rate.
- **Nothing is added in order to turn it down.** `more reverb` on a dry
  patch adds a reverb; `less reverb` and `no reverb` on that patch do
  nothing.
- **A bare parameter is not an instruction.** "a patch with reverb" says
  nothing about direction, so it changes nothing.

Asking for less of an _adjective_ works too: `less bright` applies the
trait's declared `opposite` (`dark`). Where a trait has no genuine
inverse the word is reported in `understood.ignored` and nothing is
applied, because admitting it beats a near-enough opposite.

### Instruments the synth cannot be

`piano` is not a tone, it is an object — a hundred inharmonic strings
struck by hammers, which no filter reaches from a sawtooth. Those words
route to the sampler.

```ts
import {
  chooseInstrument,
  SAMPLED_INSTRUMENTS,
} from 'react-native-audio-effects';

chooseInstrument('a jazzy piano', { samplerAvailable: true });
// { kind: 'sampler', instrument: { name: 'piano', query: 'piano single note C4', … } }

chooseInstrument('a jazzy piano', { samplerAvailable: false });
// { kind: 'generator', substituteFor: …, patch: 'epiano' }
```

`SAMPLED_INSTRUMENTS` covers `piano`, `rhodes`, `guitar`, `strings`,
`flute`, `brass` and `voice`. Each names a `query` for a sample library,
an assumed `rootNote`, and the `fallbackPatch` that stands in where
there is no sampler. **The fallback says that it is one** —
`result.changes` carries "piano: none found, using epiano" rather than
quietly sounding like a synth.

The agent fetches through a hook, so the library does not choose a
sample source for you:

```ts
new SoundAgent({
  synth,
  sampler,
  provideSample: async (instrument) => findMeOne(instrument.query),
});
```

### Chords and progressions

`parseChord()` reads the notation people write: `A#7`, `Dm7b5`, `CΔ`,
`E♭maj7`, `A-7`, `C/G`, `C6/9`. Case is load-bearing — `m7` and `M7` are
a minor and a major seventh — so ambiguous suffixes demand exact case
while everything else stays forgiving.

`PROGRESSIONS` are stored as roman numerals so one entry works in every
key: `ii-V-I`, `turnaround`, `minor-ii-V-i`, `blues`, `coltrane`, `pop`,
`circle`. A genre word implies one, and a tempo and a voicing with it.

Voicings: `close`, `spread`, `rootless`, `shell`. **No genre defaults to
`rootless`**, though a jazz pianist voices a ii-V-I that way: a rootless
voicing is two guide tones and works because a bass player holds the
root. Nothing here plays bass, so on its own it is two floating notes,
quiet enough to be mistaken for silence. Ask for it by name and you get
it.

**Progressions are voice-led.** `chordNotes()` stacks a chord from its
own root in a fixed octave, which is right for one chord and wrong for a
sequence — a ii-V-I comes out with its guide tones leaping an octave
between chords. `voiceLead(notes, previous)` moves each note by whole
octaves to sit nearest where the last chord was, so the line steps
instead of jumping; `voiceMovement(from, to)` measures the distance, and
is what the tests assert against. Only octaves move, so the chord is
never changed into another one.

**Timing.** Progressions are scheduled with JavaScript timers, which
jitter by a few milliseconds. Inaudible on held chords, which is what
this plays; a tight arpeggio would need scheduling the engine does not
expose yet.

---

## Hooks

| Hook                               | Returns                            |
| ---------------------------------- | ---------------------------------- |
| `useAudioEngine(options?)`         | `{ isReady, error, capabilities }` |
| `useSource(uri)`                   | a `Source` for a URI               |
| `useOscillator(waveform, options)` | a generator `Source`               |
| `useLevels(source, intervalMs?)`   | live meter values                  |
| `useProgress(source)`              | playhead                           |
| `useEffectParam(effect, key)`      | `[value, setValue]`                |
| `useEffectChain(source)`           | chain with add/remove/reorder      |
| `useAudioErrors(listener)`         | engine-level errors                |

---

## Schema

One TypeScript declaration drives the wire format, both native adapters, and
the UI. A CI test parses the Swift **and** Kotlin registries and fails if
either drifts.

| Export                                                                        | Purpose        |
| ----------------------------------------------------------------------------- | -------------- |
| `EFFECTS`, `GENERATORS`                                                       | the catalogues |
| `getEffect(type)`, `getParam(type, key)`, `getGenerator(w)`                   | lookup         |
| `ENVELOPE_PARAMS`, `envelopeDefaults`                                         | ADSR           |
| `toNormalized`, `fromNormalized`, `quantize`                                  | taper maths    |
| `formatValue`, `formatNumber`, `unitLabel`                                    | display        |
| `midiToFrequency`, `frequencyToMidi`, `noteName`, `isBlackKey`, `octaveStart` | pitch          |
| `detune`, `unisonOffsets`, `unisonPans`                                       | unison         |
| `isEffectSupported`, `effectsForPlatform`, `expectedCapabilities`             | platform       |

Tapers are `linear` · `log` · `exp` · `stepped`. `toNormalized ∘ fromNormalized`
round-trips to identity — there are tests asserting exactly that.

Building your own control? Take a `ParamDescriptor` and you inherit its range,
curve, unit and formatting for free. Never hard-code a min and max.

---

## UI kit

From `react-native-audio-effects/ui`:

`Knob` · `EffectSlider` · `XYPad` · `LevelMeter` · `WaveformView` · `Keyboard`
(88-key, scrollable) · `EnvelopeEditor` (draggable ADSR) · `EffectRack` /
`EffectPanel` · `LFOPanel` · `PresetBar` (session A/B) · `PresetPanel`
(persistent saving) · `ThemeProvider` · `useAudioTheme` · `darkTheme` ·
`lightTheme`

Every control takes a `ParamDescriptor`. `EffectRack` generates an entire
plugin panel from the schema — that is the payoff for one source of truth.

Knob gestures run on the **UI thread** via Reanimated worklets, so the control
stays smooth while JS is busy, and writes coalesce to one call per frame.

### `EnvelopeEditor`

```tsx
<EnvelopeEditor values={envelope} onChange={(key, value) => ...} />
```

Four handles over the ADSR shape: attack and release drag horizontally,
decay horizontally, sustain vertically. Values come straight from
`ENVELOPE_PARAMS`, so the ranges and tapers match the knobs they replace.

Two deliberate departures from `Knob`. It runs on the **JS thread**, because
the geometry needs `toNormalized`/`fromNormalized` from the schema and those
are not worklets — see the trap below. And each stage is drawn proportional
to its _tapered_ position in its own range rather than on a shared time axis,
because attack spans 1 ms to 4 s and a 1 ms attack on a linear axis is a
subpixel sliver you cannot grab.

Built on `react-native-svg`, which the kit already depends on. An envelope
redraws only when a handle moves, so it does not need a canvas renderer; a
live oscilloscope or spectrum view would, and that is where something like
Skia would earn its place.

> One trap, learned the hard way: a `'worklet'` that calls another worklet
> crashes with `undefined is not a function` when the same function is also
> invoked during JS render. `Knob`'s geometry helpers are deliberately
> self-contained — `Math` only, no calls out. Keep it that way if you edit it.

---

## Adding a method to the native module

Five layers, and the fifth is the one that bites:

1. `src/NativeAudioEffects.ts` — the spec
2. `ios/AudioEffects.mm` — the Objective-C++ bridge
3. `ios/AudioEffectsImpl.swift` — the Swift implementation
4. `android/.../AudioEffectsModule.kt` — the Kotlin module
5. **`pod install`** — regenerates the protocol codegen emits from the spec

Step 5 runs at `pod install` time, _not_ during `xcodebuild`. Add a method,
rebuild, and the generated protocol is still stale — the method is invisible
to JS even though all four hand-written layers are correct. It fails as
`undefined is not a function`, exactly like a missing bridge method.

`src/__tests__/bridge-parity.test.ts` covers layers 1–4. If it passes and the
call still fails at runtime, you are looking at step 5.

## Visualisers (`react-native-audio-effects/scope`)

```tsx
import { OscillatorScope } from 'react-native-audio-effects/scope';

<OscillatorScope waveform="sawtooth" frequency={440} active={isPlaying} />;
```

Draws the shape the oscillator is making, scrolling, with a neon glow. A
saw looks like a saw. Pitch is visible too: the higher the note, the more
cycles fit across the view.

It draws the oscillator's **own** waveform, computed from the type and
frequency. For a generator that is the truth, since the DSP synthesises
exactly that shape. It is **not** a scope on the engine's output — adding
distortion will not change the picture, because samples never leave the
audio thread. A real scope needs a tap streaming frames to JS, which this
library does not expose and which has a poor history here: taps on a live
AVAudioEngine graph have silenced playback more than once.

### Why this is a separate entry point

It needs `@shopify/react-native-skia`, which is an **optional peer
dependency**. The rest of the UI kit draws with `react-native-svg`, right
for controls that redraw when a value changes. This redraws every frame,
several hundred points at a time, which is the case a canvas handles and
SVG does not. Keeping it behind its own subpath means apps that only want
knobs never import Skia and never have to install it.

```sh
yarn add @shopify/react-native-skia   # only if you want the scope
```

## Errors

`AudioEffectsError` with a typed `code`, plus `AudioFileError` and
`EffectUnavailableError`.

Codes include `NOT_CONFIGURED`, `SOURCE_NOT_FOUND`, `EFFECT_NOT_FOUND`,
`EFFECT_UNAVAILABLE`, `UNKNOWN_EFFECT`, `UNKNOWN_WAVEFORM`, `FILE_NOT_FOUND`,
`DOWNLOAD_FAILED`, `DECODE_FAILED`, `INVALID_CHAIN_ORDER`, `ENGINE_FAILED`.

Creating an unavailable effect **rejects** rather than silently no-opping. A
silent no-op is the worst failure mode in an audio app: you hear nothing and
have no idea why.

---

## Platform differences

iOS runs AudioKit; Android runs Klarinet over Oboe. They are structurally
opposite — a node graph with typed Swift properties versus a linear chain with
integer parameter IDs — so parity is reported, not assumed.

|                            | iOS                        | Android                   |
| -------------------------- | -------------------------- | ------------------------- |
| MIDI input                 | ✅ USB, Bluetooth, network | ❌ not yet                |
| Microphone input           | ✅                         | ❌ not yet                |
| Voice effects              | ✅                         | ❌ no Soundpipe           |
| `distortion`, `bitcrusher` | ✅                         | ❌                        |
| delay `tone`               | ✅                         | ❌ no damping stage       |
| per-source pan             | ✅ any source              | generators only           |
| metering a file source     | post-chain                 | **pre-chain** (see below) |

Call `getCapabilities()` or check a descriptor's `platforms` before offering
something. `EffectRack` greys unavailable effects out on its own.

### Metering goes stale after a chain change (iOS)

`onLevels` stops updating for a source after an effect is added or removed.
AVAudioEngine drops installed taps when the graph is reconfigured.

Re-arming the tap is the obvious fix and it is the wrong one: doing so silences
playback outright. That is a known hazard in this codebase with its own earlier
fix, and it was reintroduced and reverted again today. A correct fix needs a
metering path that does not install or remove taps on a live graph.

Levels are correct until the first structural edit. Do not build anything
load-bearing on them after that.

### Android file metering reads pre-effect

`onLevels` for an Android **file** source reports the signal as it comes
off the decoder, before the effect chain. Measured on an API 36 emulator:
a gain set to −60 dB leaves the reported level unchanged. Generators are
unaffected.

This is a Klarinet gap — there is no exposed tap between the chain and the
output — not a tweakable line. Do not build a gain-reduction readout or an
effect-is-working indicator on Android file levels. Peak/RMS for a file
source is still correct as a _source_ level, which is what a load meter or
an input VU wants.

Generators also differ by construction: iOS uses AudioKit wavetables, Android
uses PolyBLEP. They anti-alias differently at high frequencies and **will not
be bit-identical**. That is a documented trade, not a bug.
