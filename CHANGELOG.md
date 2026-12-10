# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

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

[2.2.0]: https://github.com/prateekchachra/react-native-audio-effects/releases/tag/v2.2.0
