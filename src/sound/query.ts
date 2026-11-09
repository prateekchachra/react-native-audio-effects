/**
 * Turn a sentence into something the agent can act on.
 *
 * Two kinds of instruction arrive in the same text box and the parser
 * has to tell them apart: *how it should sound* ("warm huge supersaw")
 * and *what to play* ("an A♯7 chord", "a ii-V-I in F at 120"). Often
 * both at once — "play a chord progression for a nice jazz song using a
 * nice supersaw" is a performance request and a patch request in one
 * breath.
 *
 * ## No model required
 *
 * This is a vocabulary parser, the same bargain `parseSampleRequest`
 * strikes: it handles the phrasings people actually type, and a model
 * can replace it for the ones it has no entry for. Everything it
 * recognises is reported in `understood`, so a UI can show what it
 * heard rather than silently doing something else.
 */

import {
  BASE_PATCHES,
  SOUND_TRAITS,
  PROGRESSIONS,
  getProgression,
  getTrait,
  parseChord,
  parseKey,
  type Chord,
  type NamedProgression,
  type Voicing,
} from '../schema';

export interface SoundRequest {
  /** Trait names, in the order they were said. Order changes the result. */
  readonly traits: readonly string[];
  /** A base patch to start from, replacing the current sound. */
  readonly base?: string;
  /** A single chord to play. */
  readonly chord?: Chord;
  /** Chords written out in the request, in order. */
  readonly chords?: readonly Chord[];
  /** A named progression to play, read in {@link key}. */
  readonly progression?: NamedProgression;
  /** Tonic pitch class for a progression. Defaults to C. */
  readonly key?: number;
  readonly tempo?: number;
  readonly voicing?: Voicing;
  /** Keep playing until stopped. */
  readonly loop?: boolean;
  /** What was recognised, for showing the user. */
  readonly understood: Readonly<Record<string, string>>;
}

/**
 * Letters that are both note names and English words.
 *
 * Without this, "play a A#7 chord" reads the article as an A major
 * chord and decides it was asked for a two-chord sequence.
 */
const NOT_CHORDS = new Set(['a', 'i', 'in', 'at', 'as', 'be']);

/** Genres that imply a progression and a way of voicing it. */
const GENRES: readonly {
  words: readonly string[];
  progression: string;
  voicing?: Voicing;
  tempo?: number;
}[] = [
  {
    words: ['jazz', 'jazzy', 'bebop', 'standard'],
    progression: 'ii-V-I',
    // Rootless is how a jazz pianist voices a ii-V-I: the bass has the
    // root and the fifth says nothing, so plain triads sound thin.
    voicing: 'rootless',
    tempo: 120,
  },
  { words: ['blues', 'bluesy'], progression: 'blues', tempo: 90 },
  { words: ['pop', 'anthem'], progression: 'pop', tempo: 120 },
  { words: ['soul', 'motown'], progression: 'turnaround', tempo: 104 },
];

const TEMPO_PATTERN = /(\d{2,3})\s*(?:bpm|beats)/i;
/** Case matters: `B` is a note, `b` is a flat. */
const KEY_PATTERN = /\bin\s+([A-G][#b♯♭]?)\b/;
const VOICINGS: readonly Voicing[] = ['close', 'spread', 'rootless', 'shell'];

export function parseSoundRequest(prompt: string): SoundRequest {
  const text = prompt.trim();
  const lower = text.toLowerCase();
  const understood: Record<string, string> = {};
  // Split on everything except what a chord symbol can contain.
  const tokens = text.split(/[^A-Za-z0-9#♯♭/+°ø\-Δ]+/).filter(Boolean);

  // --- tempo
  const tempoMatch = TEMPO_PATTERN.exec(lower);
  const tempo = tempoMatch ? Number(tempoMatch[1]) : undefined;
  const validTempo =
    tempo !== undefined && tempo >= 40 && tempo <= 300 ? tempo : undefined;
  if (validTempo) {
    understood.tempo = `${validTempo} bpm`;
  }

  // --- key
  const keyMatch = KEY_PATTERN.exec(text);
  const key = keyMatch ? parseKey(keyMatch[1]!) : undefined;
  if (key !== undefined) {
    understood.key = keyMatch![1]!;
  }

  // --- base patch, taken before traits so "pad" is a patch and not an
  // alias of "lush"
  const base = BASE_PATCHES.find(
    (patch) =>
      lower.includes(patch.name) ||
      // "super saw" as two words is how half of people write it.
      (patch.name === 'supersaw' && /super\s*saw/.test(lower))
  )?.name;
  if (base) {
    understood.patch = base;
  }

  // --- traits
  const traits: string[] = [];
  for (const token of tokens) {
    const word = token.toLowerCase();
    if (base && word === base) {
      continue;
    }
    const trait = getTrait(word);
    if (trait && !traits.includes(trait.name)) {
      traits.push(trait.name);
    }
  }
  if (traits.length > 0) {
    understood.sound = traits.join(', ');
  }

  // --- explicit chords
  const chords = tokens
    .filter((token) => !NOT_CHORDS.has(token.toLowerCase()))
    .map((token) => parseChord(token))
    .filter((chord): chord is Chord => chord !== undefined);

  // --- a named progression, or one implied by a genre
  let progression = PROGRESSIONS.find((candidate) =>
    [candidate.name, candidate.label].some((label) =>
      lower.includes(label.toLowerCase())
    )
  );
  const wantsProgression = /progression|changes|sequence|loop|song|tune/.test(
    lower
  );
  let voicing = VOICINGS.find((candidate) => lower.includes(candidate));

  const genre = GENRES.find((candidate) =>
    candidate.words.some((word) => lower.includes(word))
  );
  if (genre) {
    understood.genre = genre.words[0]!;
    if (!progression && (wantsProgression || chords.length === 0)) {
      progression = getProgression(genre.progression);
    }
    voicing = voicing ?? genre.voicing;
  }

  if (progression) {
    understood.progression = progression.label;
  }
  if (voicing) {
    understood.voicing = voicing;
  }

  // A written-out sequence beats a named one: if someone typed the
  // chords, play those.
  const explicit = chords.length > 1 ? chords : undefined;
  if (explicit) {
    understood.chords = explicit.map((chord) => chord.symbol).join(' ');
    progression = undefined;
  }

  const single =
    !explicit && !progression && chords.length === 1 ? chords[0] : undefined;
  if (single) {
    understood.chord = single.symbol;
  }

  return {
    traits,
    base,
    chord: single,
    chords: explicit,
    progression,
    key,
    tempo: validTempo ?? genre?.tempo,
    voicing,
    loop: /\bloop|keep going|forever|repeat\b/.test(lower),
    understood,
  };
}

/** Every word the parser knows, for a help panel or an autocomplete. */
export function soundVocabulary(): {
  traits: string[];
  patches: string[];
  progressions: string[];
} {
  return {
    traits: SOUND_TRAITS.map((trait) => trait.name),
    patches: BASE_PATCHES.map((patch) => patch.name),
    progressions: PROGRESSIONS.map((progression) => progression.label),
  };
}
