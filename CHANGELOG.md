# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [2.3.0] — 2026-12-14

### Added

- **Pitch detection.** `usePitch(source)` reports what note is sounding
  and how many cents out of tune it is — the primitive behind a tuner, a
  singing trainer or karaoke scoring. `AudioEngine.setPitchDetection()`
  and the `onPitch` event sit underneath it, and `centsOffset()` /
  `readPitch()` do the arithmetic as pure functions.

  The detector taps the same never-rewired `meter` node the level meter
  uses. That is deliberate: a tap on a node whose connections change
  stops updating and has silenced playback in this project twice.

  `confidence` is the detection amplitude rather than a certainty score —
  Soundpipe reports level, not conviction. It is the right signal for the
  job it does, which is rejecting silence, breath and room noise before
  anything is drawn, and `usePitch` filters on it by default.

  Off unless asked for: it installs a tap and runs a detector, which an
  app without a tuner should not pay for. iOS only; Android no-ops.

- **`AGENTS.md` and `llms.txt`, both shipped in the package.** Audio bugs
  compile, run and sound wrong, so a model writing fresh DSP has no
  feedback loop that catches them. These files tell one what this library
  already solves: taps that silence playback, unison starving polyphony,
  platform gaps, and the parameter schema it should read instead of
  hardcoding ranges.

- A copy-paste quickstart at the top of the README, and `description` and
  `keywords` widened to match what the library actually does.

## [2.2.2] — 2026-12-13

### Fixed

- **`react` and `react-native` peer ranges were `*`.** The library is a
  TurboModule built against the New Architecture and needs React Native
  0.88 or newer, but it told npm that any version would do — so it
  installed cleanly on an old release and failed later in the native
  build, where the error says nothing about the cause. Now
  `react >=19.0.0` and `react-native >=0.88.0`, which is what the
  optional peers already declared for themselves.

  Installing on an older React Native will now warn at install time.
  Those installs could not have worked; they just failed later and less
  clearly.

## [2.2.1] — 2026-12-11

A readability release. No API changed; what changed is how much the
agent says about itself.

### Changed

- **`SoundAgentResult.changes` reports values, not sentences.** The
  entries were written as explanations — "unison 7 -> 4: 2 notes at once
  will not fit the voice pool otherwise" — which read well in a log and
  turned a panel into a wall of prose. They are now `key: value`
  ("unison: 7 → 4 (2 notes)"), which is what a display can lay out.
- **Loading a base patch no longer lists every parameter it set.** A
  patch moves everything it owns, so naming each one buried the single
  line that mattered. A patch load reports the patch, any rebuild and
  the effects added; a nudge still reports the value it moved.
- **Effect parameters drop the effect prefix** — `cutoff: 5.8k` rather
  than `lowPassFilter.cutoff: 5.8k`. The label was longer than the value
  and the chain beside it already names the effect.

### Example app

- Understood and Changed sit side by side instead of stacked.
- Fewer, shorter example prompts: two rows that use the full width.
- Changed collapses to one summary chip — structural changes named, the
  rest counted ("supersaw · sawtooth ×7 · 3 fx"). One or two changes
  still show verbatim, because those are already a summary.
- A skeleton placeholder while the agent works, in the shape of the
  chips that are coming, so the layout does not jump when they land.
  It earns its keep on a request that names a real instrument, which
  goes out to a sample library before it can answer.

## [2.2.0] — 2026-12-10

No API was removed or changed in this release: every export and signature
from 2.1.0 still exists and still takes the same arguments. Several
things **sound** different, though, and those are listed under Changed —
a patch built with 2.1.0 will play, but not always identically.

### Added

- **Sampler (iOS).** `Sampler` plays a recording across the keyboard,
  backed by a single native audio unit with its own voice allocation —
  so a chord costs one node rather than one per note. `createSampler`,
  `loadSamplerSample` and the note calls are on the TurboModule spec;
  a sample can be swapped without losing the effect chain.
  Android rejects with `EFFECT_UNAVAILABLE` rather than no-op'ing.
- **Sampled instruments.** `SAMPLED_INSTRUMENTS` and `chooseInstrument()`
  decide when a word names a real instrument ("piano", "guitar") rather
  than a tone, and route it to the sampler. Each instrument names the
  patch that stands in for it where there is no sampler, and the
  substitution is reported rather than made silently.
- **Parameter adjustments.** "less decay", "more reverb", "faster
  tremolo", "no delay". `ADJUSTABLES` holds the 17 parameters that can be
  named out loud; `parseAdjustments()` and `applyAdjustments()` apply
  them. Steps are ratios on logarithmic parameters, so "more attack" on a
  3 ms attack gives 6 ms rather than two seconds.
- **Trait opposites.** `SoundTrait.opposite`, so "less bright" applies
  `dark`. Where no genuine inverse exists the word is reported in
  `understood.ignored` instead of being applied.
- **Voice leading.** `voiceLead()` places each chord in the register
  nearest the one before it, and `voiceMovement()` measures the distance.
- **Agent memory and reset.** A trait-only instruction replays the last
  chord, so a change to the sound can be heard. `SoundAgent.reset()` and
  the words "reset", "start over", "clean slate" return to the starting
  patch.
- **`SoundAgentOptions.onNotes`**, called whenever the sounding notes
  change, for lighting up a keyboard display.
- **`epiano` base patch** and the **`soothing`** trait.
- **`unisonForPolyphony()`** in `src/api/voicePool.ts`: the rule that
  divides the voice pool between notes and detune.
- `soundVocabulary()` gained a `parameters` field. The existing three
  fields are unchanged.

### Fixed

- **CoreMIDI blocked the main thread.** `MIDIClientCreateWithBlock` does
  not return until the MIDI server answers, and the TurboModule called it
  on React Native's thread — so when the server was slow or absent the
  whole app froze at launch and no screen ever mounted. All four CoreMIDI
  entry points now run on their own queue.
- **Unison starved polyphony.** The voice pool is eight sources and
  unison spends it per note, so a seven-voice supersaw left room for one
  note and a four-note chord sounded as one. Unison is now thinned to fit
  the chord, and the trade is reported.
- **"less bright" made the sound brighter.** The negation was dropped and
  the trait applied forwards.
- **Chords realised from a progression were labelled with their numerals**
  ("iim7" rather than "Gm7"). The notes were always right.

### Changed

These change what you hear. None of them change an API.

- **A jazz progression is voiced `close`, not `rootless`.** A rootless
  voicing is two guide tones and works because a bass player holds the
  root; nothing here plays bass, so it came out as two floating notes.
  `rootless` is still available by name.
- **Progressions are voice-led.** Chords are placed near the chord before
  them instead of being stacked from their own root in a fixed octave, so
  a ii-V-I moves by a step rather than leaping an octave.
- **A trait-only instruction now replays the last chord** instead of
  changing the patch silently.
- **`Source.kind`** gained `'sampler'`. Reading it is unaffected; an
  exhaustive `switch` over the old three values will need a fourth arm.

[2.3.0]: https://github.com/prateekchachra/react-native-audio-effects/releases/tag/v2.3.0
[2.2.2]: https://github.com/prateekchachra/react-native-audio-effects/releases/tag/v2.2.2
[2.2.1]: https://github.com/prateekchachra/react-native-audio-effects/releases/tag/v2.2.1
[2.2.0]: https://github.com/prateekchachra/react-native-audio-effects/releases/tag/v2.2.0
