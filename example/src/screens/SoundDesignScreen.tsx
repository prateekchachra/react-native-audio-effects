/**
 * Describe a sound; the synth becomes it. Then ask it to play.
 *
 * No presets, no saving. The instruction applies to whatever is
 * sounding right now, which is what makes "brighter" worth typing twice.
 *
 * ## Why this screen owns its synth
 *
 * The Generators screen rebuilds its voice pool from React state, so the
 * waveform and unison count are owned by that effect. Here the agent
 * owns them: a request can change the oscillators, and the agent's
 * `rebuild` hook is what lets it.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  MidiInput,
  PolySynth,
  Sampler,
  SoundAgent,
  envelopeDefaults,
  search,
  soundVocabulary,
  type PolySynthOptions,
  type SampledInstrument,
  type SoundAgentResult,
  type VoiceStackEffect,
} from 'react-native-audio-effects';
import { EffectRack, Keyboard, darkTheme } from 'react-native-audio-effects/ui';

/** Phrasings worth trying first, and a hint of the range. */
const EXAMPLES = [
  'warm huge supersaw',
  'less decay',
  'brighter',
  'play a CM7 chord',
  'jazz progression in F',
];

/**
 * Find a recording for an instrument, through Openverse.
 *
 * Nothing pitched is bundled with this app — the sample files it ships
 * are performances and drum one-shots, and a 75-second piano piece
 * stretched across a keyboard is not an instrument. So the sampler is
 * fed from a search instead, which also means the licence is always
 * someone else's to state: `attributionFor` has it.
 *
 * Returning undefined is a normal outcome, not a failure. The agent
 * falls back to the nearest patch and reports the substitution.
 */
async function findSample(
  instrument: SampledInstrument
): Promise<string | undefined> {
  try {
    const results = await search({
      terms: instrument.query,
      // One-shots: a long loop mapped across the keys is a different
      // instrument on every note.
      maxDurationSec: 10,
      loop: false,
      understood: {},
    });
    return results[0]?.url;
  } catch {
    return undefined;
  }
}

/**
 * One line for everything a run did.
 *
 * Listing every change turned a patch load into a column of a dozen
 * chips taller than the controls underneath it. What someone wants at a
 * glance is what kind of thing happened, so structural changes are named
 * and the rest is counted.
 *
 * One or two changes are already a summary, so they pass through as they
 * are — "less decay" should say `decay: 800 ms`, not "1 param".
 */
const STRUCTURAL = /^(patch|rebuilt|unison|sampled|reset|oscillators):/;
const EFFECTS = /^(added|removed):/;

function summarise(changes: readonly string[]): string {
  if (changes.length <= 2) {
    return changes.join(' · ');
  }
  const parts: string[] = [];
  let effects = 0;
  let params = 0;

  for (const change of changes) {
    if (STRUCTURAL.test(change)) {
      parts.push(change.slice(change.indexOf(':') + 1).trim());
    } else if (EFFECTS.test(change)) {
      effects += 1;
    } else {
      params += 1;
    }
  }
  if (effects > 0) {
    parts.push(`${effects} fx`);
  }
  if (params > 0) {
    parts.push(`${params} params`);
  }
  return parts.join(' · ');
}

/**
 * A placeholder in the shape of the answer.
 *
 * The agent is usually instant, but a request naming a real instrument
 * goes out to a sample library first, and that is a network away. A
 * spinner there says "something is happening"; blocks where the chips
 * will be say *what* is about to appear, and stop the layout jumping
 * when it does.
 */
function SkeletonChip({ width }: { width: number }) {
  const pulse = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.75,
          duration: 650,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.35,
          duration: 650,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  return <Animated.View style={[styles.skeleton, { width, opacity: pulse }]} />;
}

export function SoundDesignScreen() {
  const [synth, setSynth] = useState<PolySynth>();
  const [agent, setAgent] = useState<SoundAgent>();
  const [prompt, setPrompt] = useState('');
  const [result, setResult] = useState<SoundAgentResult>();
  const [effects, setEffects] = useState<VoiceStackEffect[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [activeNotes, setActiveNotes] = useState<number[]>([]);

  // The agent replaces the synth when the oscillators have to change, so
  // the live one is read through a ref: the keyboard and the MIDI route
  // must not hold a stale pool.
  const synthRef = useRef<PolySynth | undefined>(undefined);
  synthRef.current = synth;

  // One sampler for the lifetime of the screen. It is created empty and
  // silent; the first request naming a real instrument fills it.
  const samplerRef = useRef<Sampler | undefined>(undefined);

  const rebuild = useCallback(
    async (options: PolySynthOptions): Promise<PolySynth> => {
      const created = await PolySynth.create({
        ...options,
        mode: 'poly',
        maxVoices: 6,
        amplitude: options.amplitude ?? 0.22,
      });
      for (const [key, value] of Object.entries(envelopeDefaults)) {
        created.setEnvelopeParam(
          key as 'attack' | 'decay' | 'sustain' | 'release',
          value
        );
      }
      const previous = synthRef.current;
      synthRef.current = created;
      setSynth(created);
      setEffects([]);
      setActiveNotes([]);
      // Disposed after the swap: releasing the old pool first would
      // leave a window with no synth at all.
      await previous?.dispose().catch(() => {});
      return created;
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    let created: PolySynth | undefined;

    (async () => {
      created = await PolySynth.create({
        waveform: 'sawtooth',
        mode: 'poly',
        unison: 1,
        maxVoices: 6,
        amplitude: 0.22,
      });
      if (cancelled) {
        await created.dispose();
        return;
      }
      synthRef.current = created;
      setSynth(created);

      // A sampler is iOS-only, so its absence is normal rather than an
      // error: without one the agent substitutes a patch and says so.
      let sampler: Sampler | undefined;
      try {
        sampler = await Sampler.create();
        if (cancelled) {
          await sampler.dispose();
          sampler = undefined;
        }
      } catch {
        sampler = undefined;
      }
      samplerRef.current = sampler;

      setAgent(
        new SoundAgent({
          synth: created,
          sampler,
          rebuild,
          octave: 4,
          provideSample: findSample,
          // Light the keys the agent is playing, so a progression can be
          // watched as well as heard.
          onNotes: (notes) => setActiveNotes([...notes]),
        })
      );
    })();

    return () => {
      cancelled = true;
      created?.dispose().catch(() => {});
      samplerRef.current?.dispose().catch(() => {});
      samplerRef.current = undefined;
    };
  }, [rebuild]);

  // A hardware controller plays whatever the agent has built.
  useEffect(
    () =>
      MidiInput.addListener((message) => {
        const live = synthRef.current;
        if (!live) return;
        if (message.type === 'noteOn') {
          live.noteOn(message.note, { velocity: message.velocity });
        } else if (message.type === 'noteOff') {
          live.noteOff(message.note);
        }
        setActiveNotes(live.activeNotes);
      }),
    []
  );

  const submit = useCallback(
    async (text: string) => {
      if (!agent || text.trim().length === 0) return;
      setBusy(true);
      setError(undefined);
      try {
        const next = await agent.run(text);
        setResult(next);
        setEffects([...agent.synth.effects]);
        setPrompt('');
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : String(caught));
      } finally {
        setBusy(false);
      }
    },
    [agent]
  );

  /**
   * Back to the starting sound.
   *
   * Worth a button of its own rather than only a typed word: the words
   * are relative, so after a dozen of them there is no phrase that means
   * "as it was", and hunting for one is exactly when you want a way out.
   */
  const reset = useCallback(async () => {
    if (!agent) return;
    setBusy(true);
    setError(undefined);
    try {
      const next = await agent.reset();
      setResult(next);
      setEffects([...agent.synth.effects]);
      setActiveNotes([]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }, [agent]);

  const vocabulary = useMemo(() => soundVocabulary(), []);

  if (!synth || !agent) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={darkTheme.accent} />
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={styles.heading}>Sound Design</Text>
      <Text style={styles.hint}>
        Say how it should sound, or what to play. Instructions are relative —
        "brighter" means brighter than it is now.
      </Text>

      <View style={styles.inputRow}>
        <TextInput
          value={prompt}
          onChangeText={setPrompt}
          onSubmitEditing={() => submit(prompt)}
          placeholder="warm huge supersaw"
          placeholderTextColor={darkTheme.textMuted}
          style={styles.input}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
        />
        <Pressable
          onPress={() => submit(prompt)}
          style={styles.go}
          disabled={busy}
          accessibilityRole="button"
        >
          {busy ? (
            <ActivityIndicator color={darkTheme.text} />
          ) : (
            <Text style={styles.goLabel}>Go</Text>
          )}
        </Pressable>
        <Pressable
          onPress={reset}
          style={styles.reset}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Back to the starting sound"
        >
          <Text style={styles.resetLabel}>Reset</Text>
        </Pressable>
      </View>

      <View style={styles.chips}>
        {EXAMPLES.map((example) => (
          <Pressable
            key={example}
            onPress={() => submit(example)}
            style={styles.chip}
          >
            <Text style={styles.chipLabel}>{example}</Text>
          </Pressable>
        ))}
      </View>

      {agent.isPlaying ? (
        <Pressable onPress={() => agent.stop()} style={styles.stop}>
          <Text style={styles.goLabel}>Stop</Text>
        </Pressable>
      ) : null}

      {error ? <Text style={styles.error}>{error}</Text> : null}

      {busy ? (
        <View style={styles.columns}>
          <View style={styles.column}>
            <Text style={styles.subheading}>Understood</Text>
            <View style={styles.chips}>
              <SkeletonChip width={104} />
              <SkeletonChip width={72} />
            </View>
          </View>
          <View style={styles.column}>
            <Text style={styles.subheading}>Changed</Text>
            <View style={styles.chips}>
              <SkeletonChip width={150} />
            </View>
          </View>
        </View>
      ) : result ? (
        <>
          <View style={styles.columns}>
            <View style={styles.column}>
              <Text style={styles.subheading}>Understood</Text>
              <View style={styles.chips}>
                {Object.entries(result.request.understood).map(
                  ([key, value]) => (
                    <View key={key} style={styles.readChip}>
                      <Text style={styles.readKey}>{key}</Text>
                      <Text style={styles.chipLabel}>{value}</Text>
                    </View>
                  )
                )}
                {Object.keys(result.request.understood).length === 0 ? (
                  <Text style={styles.hint}>
                    Nothing recognised. Try an example, or a word from the
                    vocabulary below.
                  </Text>
                ) : null}
              </View>

              {result.performance ? (
                <Text style={styles.playing}>
                  {result.performance.chords.join(' → ')} ·{' '}
                  {result.performance.tempo} bpm · {result.performance.voicing}
                  {result.performance.loop ? ' · looping' : ''}
                </Text>
              ) : null}
            </View>

            <View style={styles.column}>
              <Text style={styles.subheading}>Changed</Text>
              <View style={styles.chips}>
                {result.changes.length === 0 ? (
                  <Text style={styles.hint}>Nothing moved.</Text>
                ) : (
                  <View style={styles.readChip}>
                    <Text style={styles.chipLabel}>
                      {summarise(result.changes)}
                    </Text>
                  </View>
                )}
              </View>

              {result.skipped.length > 0 ? (
                <Text style={styles.hint}>
                  Not on this platform, so left out: {result.skipped.join(', ')}
                  .
                </Text>
              ) : null}
              {result.needsRebuild ? (
                <Text style={styles.hint}>
                  Oscillator change refused — no rebuild hook.
                </Text>
              ) : null}
            </View>
          </View>
        </>
      ) : null}

      <Text style={styles.subheading}>Chain</Text>
      {effects.length === 0 ? (
        <Text style={styles.hint}>Empty. A trait adds what it needs.</Text>
      ) : (
        <EffectRack effects={effects} />
      )}

      <Text style={styles.subheading}>Play it yourself</Text>
      <Keyboard
        activeNotes={activeNotes}
        onNoteOn={(midi) => {
          synth.noteOn(midi);
          setActiveNotes(synth.activeNotes);
        }}
        onNoteOff={(midi) => {
          synth.noteOff(midi);
          setActiveNotes(synth.activeNotes);
        }}
      />

      <Text style={styles.subheading}>Vocabulary</Text>
      <Text style={styles.hint}>
        {vocabulary.traits.join(' · ')}
        {'\n\n'}
        {vocabulary.patches.join(' · ')}
        {'\n\n'}
        {vocabulary.progressions.join(' · ')}
        {'\n\n'}
        {`more / less / no  +  ${vocabulary.parameters.join(' · ')}`}
      </Text>

      <Text style={styles.footnote}>
        Chords are scheduled with JavaScript timers, so the timing jitters by a
        few milliseconds — inaudible on held chords, which is what this plays. A
        tight arpeggio would need scheduling the engine does not expose yet.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 10, paddingBottom: 48 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  heading: {
    color: darkTheme.text,
    fontFamily: darkTheme.fontFamily,
    fontSize: 28,
    fontWeight: '700',
  },
  subheading: {
    color: darkTheme.textMuted,
    fontFamily: darkTheme.fontFamily,
    fontSize: 11,
    letterSpacing: 1,
    textTransform: 'uppercase',
    paddingTop: 8,
  },
  inputRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: {
    flex: 1,
    padding: 13,
    borderRadius: 12,
    backgroundColor: darkTheme.control,
    color: darkTheme.text,
    fontFamily: darkTheme.fontFamily,
    fontSize: 15,
  },
  go: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: darkTheme.accent,
    minWidth: 64,
    alignItems: 'center',
  },
  reset: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: darkTheme.track,
    alignItems: 'center',
  },
  resetLabel: {
    color: darkTheme.textMuted,
    fontFamily: darkTheme.fontFamily,
    fontSize: 15,
    fontWeight: '600',
  },
  stop: {
    padding: 13,
    borderRadius: 12,
    backgroundColor: darkTheme.meterHigh,
    alignItems: 'center',
  },
  goLabel: {
    color: darkTheme.text,
    fontFamily: darkTheme.fontFamily,
    fontSize: 15,
    fontWeight: '700',
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  /**
   * What was read and what it did, side by side.
   *
   * `alignItems: 'flex-start'` so the shorter column does not stretch to
   * the taller one's height; the change list is often several lines
   * while the chips are one.
   */
  columns: { flexDirection: 'row', gap: 16, alignItems: 'flex-start' },
  column: { flex: 1 },
  /** Sized to a `readChip`, so nothing shifts when the real one lands. */
  skeleton: {
    height: 46,
    borderRadius: 10,
    backgroundColor: darkTheme.control,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: darkTheme.control,
  },
  readChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: darkTheme.surface,
    borderWidth: 1,
    borderColor: darkTheme.accent,
  },
  readKey: {
    color: darkTheme.textMuted,
    fontFamily: darkTheme.fontFamily,
    fontSize: 9,
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  chipLabel: {
    color: darkTheme.text,
    fontFamily: darkTheme.fontFamily,
    fontSize: 13,
  },
  playing: {
    color: darkTheme.accent,
    fontFamily: darkTheme.fontFamily,
    fontSize: 13,
    paddingTop: 4,
  },
  hint: {
    color: darkTheme.textMuted,
    fontFamily: darkTheme.fontFamily,
    fontSize: 12,
    lineHeight: 18,
  },
  error: {
    color: darkTheme.meterHigh,
    fontFamily: darkTheme.fontFamily,
    fontSize: 12,
  },
  footnote: {
    color: darkTheme.textMuted,
    fontFamily: darkTheme.fontFamily,
    fontSize: 10,
    lineHeight: 15,
    paddingTop: 12,
  },
});
