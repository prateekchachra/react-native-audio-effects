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
  SoundAgent,
  envelopeDefaults,
  soundVocabulary,
  type PolySynthOptions,
  type SoundAgentResult,
  type VoiceStackEffect,
} from 'react-native-audio-effects';
import { EffectRack, Keyboard, darkTheme } from 'react-native-audio-effects/ui';

/** Phrasings worth trying first, and a hint of the range. */
const EXAMPLES = [
  'warm huge supersaw',
  'play a A#7 chord',
  'jazz progression in F on a supersaw',
  'brighter',
  'gritty aggressive bass, blues in E at 95bpm',
  'loop a lush pad, spacey',
];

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
      setAgent(new SoundAgent({ synth: created, rebuild, octave: 4 }));
    })();

    return () => {
      cancelled = true;
      created?.dispose().catch(() => {});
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

      {result ? (
        <>
          <Text style={styles.subheading}>Understood</Text>
          <View style={styles.chips}>
            {Object.entries(result.request.understood).map(([key, value]) => (
              <View key={key} style={styles.readChip}>
                <Text style={styles.readKey}>{key}</Text>
                <Text style={styles.chipLabel}>{value}</Text>
              </View>
            ))}
            {Object.keys(result.request.understood).length === 0 ? (
              <Text style={styles.hint}>
                Nothing recognised. Try one of the examples, or a word from the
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

          <Text style={styles.subheading}>Changed</Text>
          {result.changes.length === 0 ? (
            <Text style={styles.hint}>Nothing moved.</Text>
          ) : (
            result.changes.map((change, index) => (
              <Text key={`${change}-${index}`} style={styles.change}>
                {change}
              </Text>
            ))
          )}

          {result.skipped.length > 0 ? (
            <Text style={styles.hint}>
              Not on this platform, so left out: {result.skipped.join(', ')}.
            </Text>
          ) : null}
          {result.needsRebuild ? (
            <Text style={styles.hint}>
              Oscillator change refused — no rebuild hook.
            </Text>
          ) : null}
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
  change: {
    color: darkTheme.text,
    fontFamily: darkTheme.fontFamily,
    fontSize: 12,
    lineHeight: 18,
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
