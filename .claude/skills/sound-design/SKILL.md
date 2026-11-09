---
name: sound-design
description: Add or refine the sound-design vocabulary in react-native-audio-effects — traits, base patches, chord qualities and progressions. Use when asked to make a word sound like what it means ("warmer should do X"), to add a new descriptive word, to add a base patch or progression, or when a trait does the wrong thing. Covers which parameter produces which perception, and the discipline that keeps traits composable.
---

# Sound design

The vocabulary lives in `src/schema/`. Everything here is pure data and
pure functions — no engine, no native code, no device needed. A change
can be made and tested in seconds, and only the **sound** needs Prateek.

| File                    | Holds                                                          |
| ----------------------- | -------------------------------------------------------------- |
| `src/schema/sound.ts`   | `SOUND_TRAITS`, `BASE_PATCHES`, `applyTraits`, `validateSound` |
| `src/schema/chords.ts`  | `CHORD_QUALITIES`, `PROGRESSIONS`, parsing                     |
| `src/schema/effects.ts` | The parameter schema. **The only source of truth for ranges.** |
| `src/sound/query.ts`    | The words the parser recognises                                |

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

## 2. Frequency → perception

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

## 3. Trait discipline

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

## 4. Naming

Names and aliases share one namespace, and a collision is silent.

- An alias must not be an English word that is also a chord symbol. A bare
  `o` alias for diminished made `"do the thing"` parse as D°; `"go"` too.
- An alias must not be a base patch name. `pad` is a patch; the parser
  takes bases before traits, so a trait aliased `pad` would never fire.
- Opposites earn their keep: if a trait has no natural opposite, ask
  whether it is one word doing three jobs (section 1).
- A test asserts names and aliases are globally unique. Keep it passing.

## 5. What tests settle, and what they cannot

Tests settle **wiring**: that warm lowers the cutoff, that twice lowers it
further, that ten times converges rather than overshooting, that no trait
can produce a patch the engine would reject, that the brightness
mechanisms stay distinct.

Tests cannot settle **taste**. Whether `warm` sounds warm is a question
for ears, and in this project that means Prateek's — automated audio
checks here have been wrong repeatedly, so do not add any. Chord parsing
is the exception: A♯7 has exactly one right answer, and that is where
tests are worth writing densely.

## 6. Workflow

1. Read the relevant table before editing it. The schema may have changed.
2. Make the change. One mechanism per trait.
3. Add the test that pins the _mechanism_, not the value — a test asserting
   a cutoff is exactly 2.8 kHz will break the first time the number is
   tuned, which is the opposite of useful.
4. `npx jest src/schema src/sound` and `npx tsc --noEmit`.
5. Hand over the diff with **what to listen for**: the word, the patch to
   try it on, and what should be different. "Try `airy` on the bell patch;
   the tail should sparkle without the body getting louder" is a question
   someone can answer. "Does this sound good?" is not.
