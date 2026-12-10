/**
 * How a fixed pool of oscillator sources is divided between notes and
 * detune.
 *
 * Pure arithmetic with no native import, so the rule can be tested
 * without an engine -- which matters, because getting it wrong is
 * inaudible as a bug and merely sounds like a bad chord.
 */

/**
 * Ceiling on simultaneously allocated voice sources.
 *
 * Not a musical limit but a graph one. AVAudioEngine starts failing
 * somewhere past a hundred attached nodes, and each source contributes
 * about six of them — oscillator, envelope, fader, panner, mixer, meter —
 * before a single effect is added. Measured: sixteen sources reached 106
 * attached nodes on their own and the first addEffect killed the engine.
 * Eight keeps the pool near fifty and leaves room for a chain on top.
 */
export const MAX_VOICE_SOURCES = 8;

/**
 * The largest unison that still leaves room for `voices` notes at once.
 *
 * The pool is a fixed budget of sources, and unison spends it per note:
 * at unison 7 a budget of 8 buys one voice, so a four-note chord sounds
 * as a single note. Nothing reports this -- the chord simply comes out
 * wrong -- so callers that know how many notes they are about to play
 * should ask here first and widen the detune only as far as it fits.
 *
 * Returns at least 1: a chord too big for the pool gets no unison rather
 * than no chord.
 */
export function unisonForPolyphony(voices: number, wanted: number): number {
  const needed = Math.max(1, Math.floor(voices));
  const affordable = Math.max(1, Math.floor(MAX_VOICE_SOURCES / needed));
  return Math.max(1, Math.min(Math.floor(wanted), affordable));
}
