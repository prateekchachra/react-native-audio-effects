---
name: sound-design
description: Add or refine the sound-design vocabulary in react-native-audio-effects — traits, adjustments, base patches, sampled instruments, chord qualities and progressions. Use when asked to make a word sound like what it means ("warmer should do X"), to add a new descriptive word, to add a base patch, an adjustable parameter, a sampled instrument or a progression, or when a word does the wrong thing. Covers which parameter produces which perception, and the discipline that keeps traits composable.
---

# Sound design

The vocabulary lives in `src/schema/`. Everything here is pure data and
pure functions — no engine, no native code, no device needed. A change
can be made and tested in seconds, and only the **sound** needs Prateek.

| File                        | Holds                                                          |
| --------------------------- | -------------------------------------------------------------- |
| `src/schema/sound.ts`       | `SOUND_TRAITS`, `BASE_PATCHES`, `applyTraits`, `validateSound` |
| `src/schema/chords.ts`      | `CHORD_QUALITIES`, `PROGRESSIONS`, parsing                     |
| `src/schema/effects.ts`     | The parameter schema. **The only source of truth for ranges.** |
| `src/sound/query.ts`        | The words the parser recognises                                |
| `src/schema/instruments.ts` | Instruments that need a sample, and their fallbacks            |
| `src/schema/adjustments.ts` | Named parameters and directions: "less decay"                  |
| `src/api/voicePool.ts`      | How the source budget is split between notes and detune        |

Never hard-code a parameter range. `getParam(type, key)` has it, and
`quantize()` clamps to it — which is why a trait cannot write an illegal
value even when its target is wrong.

## 1. Sound words are ambiguous. Pick one mechanism.

Every English sound word maps to more than one mechanism. Before adding
a trait: decide **which** mechanism it is, implement only that, and name
its siblings in the `description` so the next person does not collapse
them.

| Word     | Mechanisms                                                                             |
| -------- | -------------------------------------------------------------------------------------- |
| brighter | a higher ceiling (`bright`), resonance near the top (`airy`), 3–5 kHz edge (`present`) |
| fatter   | low shelf up, more unison, or saturation adding harmonics                              |
| wider    | stereo spread of the unison stack, or chorus/delay decorrelation                       |
| harder   | drive, compression ratio, or attack time                                               |
| thinner  | high-pass up, or low shelf down — not the same thing                                   |
| warmer   | ceiling down, air down, or second-harmonic saturation                                  |

This is not pedantry. A trait that does all of a word's mechanisms at
once **cannot be said twice usefully and cannot be opposed by
anything** — which is the failure that shipped once: `airy` was a plain
alias of `bright`, so asking for sheen opened the filter instead.

## 2. Which layer does the word live in?

Before anything else, decide which of three layers the word is about.
Choosing wrong is the usual reason a word "doesn't work" — it was
implemented in a layer that cannot express it.

| Layer          | Changes                   | Applies           | Words                           |
| -------------- | ------------------------- | ----------------- | ------------------------------- |
| **Effects**    | chain parameters          | live, instantly   | brighter, wider, spacey, gritty |
| **Oscillator** | waveform, unison count    | needs a new synth | soothing, glassy, hollow        |
| **Instrument** | the actual recorded sound | needs a sampler   | piano, guitar, violin, voice    |

**Effects** is where almost every trait belongs. `toward`/`by` on chain
parameters, plus the envelope and unison fields, all take effect on the
next buffer.

**Oscillator.** A trait may set `waveform`, but `PolySynth`'s waveform and
unison count are constructor-only — each voice is a native source — so
this forces the agent to build a new synth. Few traits should. Do it only
when the word is about the tone itself rather than what is done to it:
`soothing` sets `sine`, because no amount of filtering makes a sawtooth
restful, it only makes a quiet sawtooth.

**Instrument.** A word naming a real instrument is not a synth word at
all. Subtractive synthesis is one oscillator shape through a filter; a
piano is a hundred-odd inharmonic strings struck by hammers, and no
filter reaches it from a sawtooth. These words live in
`SAMPLED_INSTRUMENTS` and route to the sampler, which is a single native
node with its own voice allocation — so unlike the synth it plays a
chord for the price of one note, and none of the unison vocabulary
applies to it.

Each entry names a `fallbackPatch` for when there is no sampler (Android
has none) or no sample was found. `chooseInstrument()` is the rule, and
it is pure so the decision is tested without an engine. The fallback must
**say that it is one**: the agent reports "stands in for it" rather than
quietly sounding like a synth, because a silent near miss is how "why
does my piano sound like a saw" happens.

Where a synth approximation is worth having in its own right, ship it as
a patch that is honest about what it is — `epiano` is the Rhodes-shaped
answer to "piano", and its `description` says outright that it is not a
piano. Note that `piano` is deliberately both: an alias of the `epiano`
patch _and_ a sampled instrument. The sampler wins when there is one;
the patch is what is left when there is not.

The giveaway that a word is in the wrong layer: it needs more and more
effects to get closer, and still does not arrive.

## 3. Two kinds of word: adjectives and parameters

Not every instruction is an adjective. There are two shapes, and they
want different machinery.

|            | Trait                            | Adjustment                         |
| ---------- | -------------------------------- | ---------------------------------- |
| Looks like | "warmer", "airy"                 | "less decay", "faster tremolo"     |
| Says       | what it should sound like        | which control, and which way       |
| Moves      | several parameters, chosen by us | exactly one, chosen by the speaker |
| Lives in   | `SOUND_TRAITS`                   | `ADJUSTABLES`                      |

A trait bundles moves because the adjective is a judgement about what
the word means. An adjustment must bundle **nothing**: the player has
already said which control they want, and adding anything to "less
decay" is putting words in their mouth.

They share one application path. An adjustment is turned into a
one-move synthetic trait by `adjustmentTrait()` and goes through
`applyTraitObjects()`, so it inherits clamping, `requires`, envelope
handling and convergence for free. Do not write a second applier.

**A step is a ratio where the parameter says it is.** `toward`/`by` is
linear, and on a logarithmic parameter that is wrong in a way that is
not subtle: attack runs to four seconds, so closing half the distance
from 3 ms lands on two seconds and one word has made the patch
unplayable. Where `taper === 'log'`, the step is a **factor** — an
octave of cutoff, a doubling of decay — which is both how the parameter
is heard and what keeps the step meaningful anywhere in the range.

**Never add an effect in order to turn it down** applies with force
here. "More reverb" on a dry patch adds a reverb; "less reverb" and "no
reverb" on the same patch do nothing at all. There is a test.

**"Faster" is not "more".** Where a word has both an amount and a speed,
declare `speed` beside `target`: "more tremolo" is its depth, "faster
tremolo" is its rate. Guessing from one target gets one of them wrong.

### Asking for less of an adjective

"Less bright" must not apply `bright`. Dropping the negation and running
the word forwards gives the **opposite of what was asked**, which is the
one failure worse than not understanding at all — it shipped, and the
test for it is in `adjustments.test.ts`.

The answer is `opposite` on the trait. Declare it only where there is a
genuine inverse (`bright`↔`dark`, `fat`↔`thin`, `gritty`↔`clean`,
`huge`↔`tight`, `aggressive`↔`gentle`) and in **both** directions; a
test asserts pairs agree. Where no opposite exists, the word is reported
in `understood.ignored` and nothing is applied, because admitting it is
better than a near-enough opposite.

## 4. Frequency → perception

> Drafted from standard engineering ranges. **Prateek's corrections are
> authoritative** — where this disagrees with how he hears it, his
> numbers win and this table gets edited, not worked around.

| Band           | Called    | Raise it for                       | Cut it for                       |
| -------------- | --------- | ---------------------------------- | -------------------------------- |
| < 60 Hz        | sub       | weight on a bass or kick           | rumble, plosives, subsonic waste |
| 60–120 Hz      | bottom    | power, the note under the note     | boom                             |
| 120–250 Hz     | body      | warmth, fullness                   | thickness on a dense mix         |
| 250–500 Hz     | mud       | nothing, usually                   | mud — the most-cut band in music |
| 300–600 Hz     | boxy      | —                                  | the DI/soundhole honk            |
| 800 Hz–1.5 kHz | nasal     | growl on a bass                    | honk, telephone quality          |
| 2–4 kHz        | harsh     | attack, aggression                 | listening fatigue, harshness     |
| 3–5 kHz        | presence  | closeness, consonants, pick attack | sibilance, edge                  |
| 6–8 kHz        | sibilance | —                                  | ess sounds, fizz on distortion   |
| 8–12 kHz       | air       | sheen, sparkle, expensiveness      | tape-like softness               |

Resonance (`Q`) is as much of the perception as the gain. A broad lift
reads as _tone_; a narrow one reads as _a thing ringing_. Up in the air
band, Q past about 4 stops being air and becomes a sine tone riding the
signal — there is a test asserting repeated `airy` stays under it.

## 5. Trait discipline

A trait is a **move**, not a value.

- Prefer `toward` + `by`. It composes, converges, and is relative to
  wherever the parameter already was — which is the whole reason "brighter"
  is worth typing twice.
- `add` for dB offsets, where a fixed step is what a person means.
- `set` almost never. It throws away where the sound was, so the second
  invocation does nothing.
- `by` between 0.5 and 0.8. Below 0.4 the word feels broken; at 1.0 it is
  `set` wearing a hat.
- `requires` names the effects the moves need, added with sensible values
  when absent.
- **Never add an effect in order to turn it down.** `clean` reduces drive;
  on a patch with no distortion that is nothing to do, not a reason to
  insert one. There is a test for this.
- Every trait must leave every base patch valid. `validateSound()` is the
  gate, and the property test runs every trait against every base.

**Unison is spent per note.** The voice pool is a fixed budget of eight
sources (an AVAudioEngine node limit, not a musical one), and unison
multiplies it by note: at unison 7 the pool buys **one voice**, so a
four-note chord sounds as one note. This shipped once and was inaudible
as a bug — it just sounded like a bad chord.

- A patch meant for chords keeps unison at 2 or below. `epiano` does.
- `unisonForPolyphony()` in `src/api/voicePool.ts` is the rule, and the
  agent thins a patch automatically when it knows a chord is coming,
  reporting the trade in its change list.
- So a patch whose identity _is_ width will be narrowed when asked for a
  chord. That is correct — the right notes beat the lushest single note —
  but it means `supersaw` plus a chord is not the supersaw by itself.

## 6. Naming

Names and aliases share one namespace, and a collision is silent.

- An alias must not be an English word that is also a chord symbol. A bare
  `o` alias for diminished made `"do the thing"` parse as D°; `"go"` too.
- An alias must not be a base patch name. `pad` is a patch; the parser
  takes bases before traits, so a trait aliased `pad` would never fire.
- Opposites earn their keep: if a trait has no natural opposite, ask
  whether it is one word doing three jobs (section 1).
- Patches have aliases too, for the words people reach for instead of the
  patch's own name (`piano`, `rhodes`, `wurli` → `epiano`). They are
  matched **longest first**, or `electric piano` would be resolved by the
  `piano` inside it and the table's order would silently decide.
- Adjustable parameter words share that namespace too. `wide` already
  owns "spread" and "stereo", so the `detune` and `width` entries cannot
  have them — a test caught exactly that and is worth keeping.
- A test asserts names and aliases are globally unique. Keep it passing.

## 7. What tests settle, and what they cannot

Tests settle **wiring**: that warm lowers the cutoff, that twice lowers it
further, that ten times converges rather than overshooting, that no trait
can produce a patch the engine would reject, that the brightness
mechanisms stay distinct.

Tests cannot settle **taste**. Whether `warm` sounds warm is a question
for ears, and in this project that means Prateek's — automated audio
checks here have been wrong repeatedly, so do not add any. Chord parsing
is the exception: A♯7 has exactly one right answer, and that is where
tests are worth writing densely.

## 8. Workflow

1. Read the relevant table before editing it. The schema may have changed.
2. Make the change. One mechanism per trait.
3. Add the test that pins the _mechanism_, not the value — a test asserting
   a cutoff is exactly 2.8 kHz will break the first time the number is
   tuned, which is the opposite of useful.
4. `npx jest src/schema src/sound` and `npx tsc --noEmit`.
5. For a sampled instrument, check `rootNote` by ear before anything
   else. It is a declared assumption about a recording nobody has heard,
   and when it is wrong the instrument is transposed — which sounds like
   bad tuning, not like a bug, so it is the one thing that will not be
   noticed as a defect.
6. Hand over the diff with **what to listen for**: the word, the patch to
   try it on, and what should be different. "Try `airy` on the bell patch;
   the tail should sparkle without the body getting louder" is a question
   someone can answer. "Does this sound good?" is not.
