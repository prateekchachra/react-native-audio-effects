/**
 * Live microphone through an effect chain.
 *
 * The one screen here that can make the phone misbehave physically, so
 * most of what follows is about not doing that. Monitoring starts off,
 * the route is checked before it can be turned on, and unplugging
 * headphones mutes it again without asking.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  EFFECTS,
  INPUT_PROFILES,
  LiveInput,
  MidiInput,
  getEffect,
  isUsingHeadphones,
  midiToFrequency,
  onAudioRouteChange,
  type Effect,
  type EffectType,
  type InstrumentType,
} from 'react-native-audio-effects';
import { EffectRack, darkTheme } from 'react-native-audio-effects/ui';
import { InputPanel } from '../InputPanel';

/** The voice effects, in the order they are most useful to reach for. */
const VOICE_EFFECTS: EffectType[] = [
  'pitchCorrect',
  'vocoder',
  'talkbox',
  'formantFilter',
  'pitchShift',
];

/** Effects worth offering alongside them. */
const EXTRA_EFFECTS: EffectType[] = [
  'reverb',
  'delay',
  'chorus',
  'compressor',
  'distortion',
];

export function VoiceScreen() {
  const [live, setLive] = useState<LiveInput>();
  const [instrument, setInstrument] = useState<InstrumentType>('voice');
  const [effects, setEffects] = useState<Effect[]>([]);
  const [monitoring, setMonitoring] = useState(false);
  const [safe, setSafe] = useState(false);
  const [status, setStatus] = useState<string>();
  const [busy, setBusy] = useState(false);

  // Route changes arrive as an event now. The previous version of this
  // screen polled `isUsingHeadphones()` every second, because nothing
  // reported a change; `onAudioRouteChange` is that report.
  useEffect(() => {
    const read = () => setSafe(live ? live.canMonitor() : isUsingHeadphones());
    read();
    return onAudioRouteChange(read);
  }, [live]);

  // LiveInput drops monitoring itself when the route stops being safe —
  // the mute happens before this listener runs, so there is no window in
  // which the speaker is live. All this does is catch the UI up.
  useEffect(
    () =>
      live?.onChange((input) => {
        setMonitoring(input.isMonitoring);
        setSafe(input.canMonitor());
        setEffects([...input.effects]);
      }),
    [live]
  );

  const open = useCallback(async () => {
    setBusy(true);
    setStatus(undefined);
    try {
      // One call: playAndRecord, the chosen port, the profile's buffer,
      // the profile's chain, and the auto-mute subscription.
      const opened = await LiveInput.open({ instrument });
      setLive(opened);
      setEffects([...opened.effects]);
      if (opened.skipped.length > 0) {
        setStatus(
          `Not available on this platform, so left out: ${opened.skipped.join(
            ', '
          )}.`
        );
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [instrument]);

  const chooseInstrument = useCallback(
    async (next: InstrumentType) => {
      setInstrument(next);
      if (!live) return;
      try {
        const applied = await live.setProfile(next);
        setEffects([...live.effects]);
        setStatus(
          applied.skipped.length > 0
            ? `Left out: ${applied.skipped.join(', ')}.`
            : undefined
        );
      } catch (error) {
        setStatus(error instanceof Error ? error.message : String(error));
      }
    },
    [live]
  );

  const toggleMonitor = useCallback(() => {
    if (!live) return;
    try {
      live.monitor(!monitoring);
      setMonitoring(live.isMonitoring);
      setStatus(undefined);
    } catch (error) {
      // Thrown rather than ignored by design: a monitor button that
      // silently does nothing reads as a broken microphone.
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }, [live, monitoring]);

  const addEffect = useCallback(
    async (type: EffectType) => {
      if (!live) return;
      try {
        await live.source.addEffect(type);
        setEffects([...live.effects]);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : String(error));
      }
    },
    [live]
  );

  const removeEffect = useCallback(
    async (effect: Effect) => {
      if (!live) return;
      await live.source.removeEffect(effect);
      setEffects([...live.effects]);
    },
    [live]
  );

  useCarrierFromMidi(effects);

  const profile = live?.profile;

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={styles.heading}>Voice</Text>

      <View style={[styles.banner, safe ? styles.ok : styles.warn]}>
        <Text style={styles.bannerText}>
          {safe
            ? profile && !profile.isAcoustic
              ? `${profile.label} on a jack — nothing hears the room, so the ` +
                'speaker is fine.'
              : 'Headphones detected — safe to monitor.'
            : 'Use headphones. A microphone through the speaker feeds back.'}
        </Text>
      </View>

      <Text style={styles.subheading}>What is plugged in</Text>
      <View style={styles.chips}>
        {INPUT_PROFILES.map((candidate) => (
          <Pressable
            key={candidate.instrument}
            onPress={() => chooseInstrument(candidate.instrument)}
            style={[
              styles.chip,
              instrument === candidate.instrument && styles.chipOn,
            ]}
          >
            <Text style={styles.chipLabel}>{candidate.label}</Text>
          </Pressable>
        ))}
      </View>
      {profile ? <Text style={styles.hint}>{profile.description}</Text> : null}

      {!live ? (
        <Pressable
          onPress={open}
          style={styles.primary}
          disabled={busy}
          accessibilityRole="button"
        >
          {busy ? (
            <ActivityIndicator color={darkTheme.surface} />
          ) : (
            <Text style={styles.primaryLabel}>Open input</Text>
          )}
        </Pressable>
      ) : (
        <Pressable
          onPress={toggleMonitor}
          style={[styles.primary, monitoring && styles.primaryOn]}
          accessibilityRole="switch"
          accessibilityState={{ checked: monitoring }}
        >
          <Text style={styles.primaryLabel}>
            {monitoring ? 'Monitoring — tap to mute' : 'Start monitoring'}
          </Text>
        </Pressable>
      )}

      {status ? <Text style={styles.status}>{status}</Text> : null}

      {live ? (
        <>
          <InputPanel live={live} onStatus={setStatus} />

          <Text style={styles.subheading}>Voice effects</Text>
          <View style={styles.chips}>
            {VOICE_EFFECTS.map((type) => (
              <EffectChip key={type} type={type} onPress={addEffect} />
            ))}
          </View>

          <Text style={styles.subheading}>Also useful</Text>
          <View style={styles.chips}>
            {EXTRA_EFFECTS.map((type) => (
              <EffectChip key={type} type={type} onPress={addEffect} />
            ))}
          </View>

          <Text style={styles.subheading}>Chain</Text>
          {effects.length === 0 ? (
            <Text style={styles.hint}>
              Nothing yet. Pitch Correct tunes you to a key; Vocoder plays your
              formants over a synth you can drive from a MIDI keyboard.
            </Text>
          ) : (
            <EffectRack effects={effects} onRemove={removeEffect as never} />
          )}

          <Text style={styles.footnote}>
            The round-trip figure above is measured, not guessed: input plus
            output plus one buffer. Wired beats Bluetooth by an order of
            magnitude here — Bluetooth lands past 150 ms, which cannot be sung
            against whatever the buffer is set to.
          </Text>
        </>
      ) : null}
    </ScrollView>
  );
}

function EffectChip({
  type,
  onPress,
}: {
  type: EffectType;
  onPress: (type: EffectType) => void;
}) {
  const descriptor = getEffect(type);
  const available = EFFECTS.some(
    (effect) => effect.type === type && effect.platforms.includes('ios')
  );
  return (
    <Pressable
      onPress={() => onPress(type)}
      disabled={!available}
      style={[styles.chip, !available && styles.chipOff]}
    >
      <Text style={styles.chipLabel}>{descriptor?.label ?? type}</Text>
    </Pressable>
  );
}

/**
 * Play the vocoder's carrier from a MIDI keyboard.
 *
 * This is the whole reason the carrier has a `pitchSource` of `midi`:
 * sing into the microphone, play the notes you want it to sing. No native
 * work is needed for it — a parameter write is synchronous over JSI, so a
 * key press costs the same as turning a knob, and the effect already
 * exposes `carrierFrequency`.
 */
function useCarrierFromMidi(effects: Effect[]) {
  // Held in a ref so the listener does not need rebuilding for every
  // chain edit, which would drop notes held across the change.
  const carriers = useRef<Effect[]>([]);
  carriers.current = effects.filter(
    (effect) => effect.type === 'vocoder' || effect.type === 'talkbox'
  );

  useEffect(
    () =>
      MidiInput.addListener((message) => {
        if (message.type !== 'noteOn') return;
        const hz = midiToFrequency(message.note);
        for (const carrier of carriers.current) {
          // Only when the effect is actually set to follow MIDI; a fixed
          // carrier should stay where the knob put it.
          if (carrier.get('pitchSource') >= 1) {
            carrier.set('carrierFrequency', hz);
          }
        }
      }),
    []
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 48 },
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
    paddingTop: 6,
  },
  banner: { padding: 12, borderRadius: 12, borderWidth: 1 },
  ok: { borderColor: darkTheme.accent, backgroundColor: darkTheme.surface },
  warn: {
    borderColor: darkTheme.meterHigh,
    backgroundColor: darkTheme.surface,
  },
  bannerText: {
    color: darkTheme.text,
    fontFamily: darkTheme.fontFamily,
    fontSize: 12,
    lineHeight: 17,
  },
  primary: {
    padding: 15,
    borderRadius: 14,
    alignItems: 'center',
    backgroundColor: darkTheme.control,
    borderWidth: 1,
    borderColor: darkTheme.track,
  },
  primaryOn: {
    backgroundColor: darkTheme.accent,
    borderColor: darkTheme.accent,
  },
  primaryLabel: {
    color: darkTheme.text,
    fontFamily: darkTheme.fontFamily,
    fontSize: 15,
    fontWeight: '700',
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: darkTheme.control,
  },
  chipOn: { backgroundColor: darkTheme.accent },
  chipOff: { opacity: 0.35 },
  chipLabel: {
    color: darkTheme.text,
    fontFamily: darkTheme.fontFamily,
    fontSize: 13,
  },
  status: {
    color: darkTheme.meterHigh,
    fontFamily: darkTheme.fontFamily,
    fontSize: 12,
    lineHeight: 17,
  },
  hint: {
    color: darkTheme.textMuted,
    fontFamily: darkTheme.fontFamily,
    fontSize: 12,
    lineHeight: 18,
  },
  footnote: {
    color: darkTheme.textMuted,
    fontFamily: darkTheme.fontFamily,
    fontSize: 10,
    lineHeight: 15,
    paddingTop: 10,
  },
});
