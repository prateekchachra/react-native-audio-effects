/**
 * Pick the input, the channel and the mic position.
 *
 * Exists because a phone with an interface attached has four plausible
 * inputs and `createMicrophone()` picks one of them for you. Everything
 * here is `AVAudioSession` underneath — selecting an input is a request
 * to the system router, not a device handle, so the list is re-read
 * after every change rather than mutated locally.
 */

import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  latencyVerdict,
  listAudioInputs,
  type AudioInput,
  type LiveInput,
} from 'react-native-audio-effects';
import { darkTheme } from 'react-native-audio-effects/ui';

export function InputPanel({
  live,
  onStatus,
}: {
  live: LiveInput;
  onStatus: (status?: string) => void;
}) {
  const [inputs, setInputs] = useState<AudioInput[]>([]);
  const [channel, setChannel] = useState(0);
  const [latency, setLatency] = useState(live.latencyMs);

  const refresh = useCallback(() => {
    listAudioInputs().then(
      (found) => {
        setInputs(found);
        setLatency(live.latencyMs);
      },
      (error: unknown) =>
        onStatus(error instanceof Error ? error.message : String(error))
    );
  }, [live, onStatus]);

  // `onChange` fires on route changes, so plugging the interface in
  // updates the list without polling for it.
  useEffect(() => {
    refresh();
    return live.onChange(refresh);
  }, [live, refresh]);

  const selected = inputs.find((input) => input.isSelected);

  const act = useCallback(
    async (work: () => Promise<void>) => {
      try {
        onStatus(undefined);
        await work();
        refresh();
      } catch (error) {
        onStatus(error instanceof Error ? error.message : String(error));
      }
    },
    [onStatus, refresh]
  );

  const verdict = latencyVerdict(latency);

  return (
    <View style={styles.panel}>
      <Text style={styles.subheading}>Input</Text>
      {inputs.length === 0 ? (
        <Text style={styles.hint}>
          No inputs reported. iOS only enumerates them for a recording session,
          so this fills in once the microphone is open.
        </Text>
      ) : (
        <View style={styles.rows}>
          {inputs.map((input) => (
            <Pressable
              key={input.id}
              onPress={() => act(() => live.setInput(input))}
              style={[styles.row, input.isSelected && styles.rowOn]}
            >
              <View style={styles.rowText}>
                <Text style={styles.rowLabel}>{input.name}</Text>
                <Text style={styles.rowMeta}>
                  {input.kindInfo.label}
                  {input.channelCount > 0 ? ` · ${input.channelCount} ch` : ''}
                  {input.kindInfo.latency === 'high' ? ' · high latency' : ''}
                </Text>
              </View>
              {input.isSelected ? <Text style={styles.tick}>●</Text> : null}
            </Pressable>
          ))}
        </View>
      )}

      {selected && selected.channelCount > 1 ? (
        <>
          <Text style={styles.subheading}>Channel</Text>
          <View style={styles.chips}>
            {[0, ...range(selected.channelCount)].map((value) => (
              <Pressable
                key={value}
                onPress={() =>
                  act(async () => {
                    await live.setChannel(value);
                    setChannel(value);
                  })
                }
                style={[styles.chip, channel === value && styles.chipOn]}
              >
                <Text style={styles.chipLabel}>
                  {value === 0 ? 'All' : value}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.hint}>
            Two inputs arrive as one stereo stream and get summed. Pick the
            channel the instrument is on.
          </Text>
        </>
      ) : null}

      {selected && selected.positions.length > 1 ? (
        <>
          <Text style={styles.subheading}>Mic position</Text>
          <View style={styles.chips}>
            {selected.positions.map((name) => (
              <Pressable
                key={name}
                onPress={() => act(() => live.setPosition(name))}
                style={[
                  styles.chip,
                  selected.position === name && styles.chipOn,
                ]}
              >
                <Text style={styles.chipLabel}>{name}</Text>
              </Pressable>
            ))}
          </View>
        </>
      ) : null}

      <Text style={styles.latency}>
        {latency > 0
          ? `Round trip ${latency.toFixed(1)} ms — ${verdict}`
          : 'Round trip unknown'}
      </Text>
    </View>
  );
}

const range = (count: number) =>
  Array.from({ length: count }, (_, index) => index + 1);

const styles = StyleSheet.create({
  panel: { gap: 8 },
  subheading: {
    color: darkTheme.textMuted,
    fontFamily: darkTheme.fontFamily,
    fontSize: 11,
    letterSpacing: 1,
    textTransform: 'uppercase',
    paddingTop: 6,
  },
  rows: { gap: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 12,
    backgroundColor: darkTheme.control,
    borderWidth: 1,
    borderColor: darkTheme.track,
  },
  rowOn: { borderColor: darkTheme.accent },
  rowText: { gap: 2 },
  rowLabel: {
    color: darkTheme.text,
    fontFamily: darkTheme.fontFamily,
    fontSize: 14,
    fontWeight: '600',
  },
  rowMeta: {
    color: darkTheme.textMuted,
    fontFamily: darkTheme.fontFamily,
    fontSize: 11,
  },
  tick: { color: darkTheme.accent, fontSize: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: darkTheme.control,
  },
  chipOn: { backgroundColor: darkTheme.accent },
  chipLabel: {
    color: darkTheme.text,
    fontFamily: darkTheme.fontFamily,
    fontSize: 13,
  },
  hint: {
    color: darkTheme.textMuted,
    fontFamily: darkTheme.fontFamily,
    fontSize: 11,
    lineHeight: 16,
  },
  latency: {
    color: darkTheme.textMuted,
    fontFamily: darkTheme.fontFamily,
    fontSize: 11,
    paddingTop: 4,
  },
});
