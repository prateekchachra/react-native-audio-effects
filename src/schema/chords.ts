/**
 * Chords and progressions, as text.
 *
 * `"A#7"` has to become four MIDI numbers before anything can play it,
 * and `"ii-V-I in F"` has to become three chords first. Both are pure
 * lookups over the same interval tables a musician carries in their
 * head, which makes this the most objectively testable code in the
 * library: there is exactly one right answer for A♯7 and no opinion
 * involved.
 *
 * ## Why this is not Tonic
 *
 * Tonic is already a dependency — on iOS, inside AudioKit, in Swift.
 * This is the JavaScript side, where the parsing has to happen because
 * that is where the text arrives, and shipping a second music theory
 * library to do it would be heavier than the two tables below.
 *
 * ## Spelling
 *
 * Everything is reduced to pitch classes, so enharmonics collapse: D♯
 * and E♭ are the same chord here, and the symbol is echoed back as
 * written rather than respelled. That is wrong for notation and
 * irrelevant for playing, which is what this is for.
 */

import { SEMITONES_PER_OCTAVE, noteName, octaveStart } from './music';

/** A chord shape: a name and the semitones above the root that sound. */
export interface ChordQuality {
  /** Canonical suffix, as it would be written after the root. */
  readonly name: string;
  readonly label: string;
  /** Semitone offsets from the root, ascending from 0. */
  readonly intervals: readonly number[];
  /** Other ways the same shape is written. */
  readonly aliases: readonly string[];
}

/**
 * The shapes worth knowing, jazz included.
 *
 * Order does not matter — the parser sorts by written length so that
 * `m7b5` is matched before `m7`, and `m7` before `m`. Getting that wrong
 * turns a half-diminished chord into a minor one with a stray `7b5`,
 * which parses and sounds wrong, the worst combination.
 */
export const CHORD_QUALITIES: readonly ChordQuality[] = [
  { name: '', label: 'Major', intervals: [0, 4, 7], aliases: ['maj', 'M'] },
  { name: 'm', label: 'Minor', intervals: [0, 3, 7], aliases: ['min', '-'] },
  {
    name: 'dim',
    label: 'Diminished',
    // No bare `o` alias. It is real notation, and it collides with
    // English for every note letter — `do` and `go` both parse as
    // diminished chords, which turns "do the thing" into a D°.
    intervals: [0, 3, 6],
    aliases: ['°'],
  },
  { name: 'aug', label: 'Augmented', intervals: [0, 4, 8], aliases: ['+'] },
  { name: '5', label: 'Power', intervals: [0, 7], aliases: ['no3'] },
  { name: 'sus2', label: 'Suspended 2nd', intervals: [0, 2, 7], aliases: [] },
  {
    name: 'sus4',
    label: 'Suspended 4th',
    intervals: [0, 5, 7],
    aliases: ['sus'],
  },
  { name: '6', label: 'Major 6th', intervals: [0, 4, 7, 9], aliases: ['maj6'] },
  {
    name: 'm6',
    label: 'Minor 6th',
    intervals: [0, 3, 7, 9],
    aliases: ['min6'],
  },
  {
    name: '69',
    label: 'Six Nine',
    intervals: [0, 4, 7, 9, 14],
    aliases: ['6/9'],
  },
  {
    name: '7',
    label: 'Dominant 7th',
    intervals: [0, 4, 7, 10],
    aliases: ['dom7'],
  },
  {
    name: 'maj7',
    label: 'Major 7th',
    intervals: [0, 4, 7, 11],
    aliases: ['M7', 'Δ', 'Maj7'],
  },
  {
    name: 'm7',
    label: 'Minor 7th',
    intervals: [0, 3, 7, 10],
    aliases: ['min7', '-7'],
  },
  {
    name: 'm7b5',
    label: 'Half Diminished',
    intervals: [0, 3, 6, 10],
    aliases: ['ø', 'min7b5', 'm7-5', 'halfdim'],
  },
  {
    name: 'dim7',
    label: 'Diminished 7th',
    intervals: [0, 3, 6, 9],
    aliases: ['°7', 'o7'],
  },
  {
    name: 'mmaj7',
    label: 'Minor Major 7th',
    intervals: [0, 3, 7, 11],
    aliases: ['mM7', 'minmaj7'],
  },
  {
    name: '7sus4',
    label: 'Dominant 7th Suspended',
    intervals: [0, 5, 7, 10],
    aliases: ['7sus'],
  },
  {
    name: 'add9',
    label: 'Added 9th',
    intervals: [0, 4, 7, 14],
    aliases: ['2'],
  },
  {
    name: '9',
    label: 'Dominant 9th',
    intervals: [0, 4, 7, 10, 14],
    aliases: [],
  },
  {
    name: 'maj9',
    label: 'Major 9th',
    intervals: [0, 4, 7, 11, 14],
    aliases: ['M9'],
  },
  {
    name: 'm9',
    label: 'Minor 9th',
    intervals: [0, 3, 7, 10, 14],
    aliases: ['min9', '-9'],
  },
  {
    name: '11',
    label: 'Dominant 11th',
    intervals: [0, 4, 7, 10, 14, 17],
    aliases: [],
  },
  {
    name: '13',
    label: 'Dominant 13th',
    intervals: [0, 4, 7, 10, 14, 21],
    aliases: [],
  },
  {
    name: 'm11',
    label: 'Minor 11th',
    intervals: [0, 3, 7, 10, 14, 17],
    aliases: ['min11'],
  },
  {
    name: '7b9',
    label: 'Dominant 7th Flat 9',
    intervals: [0, 4, 7, 10, 13],
    aliases: ['7-9'],
  },
  {
    name: '7#9',
    label: 'Dominant 7th Sharp 9',
    intervals: [0, 4, 7, 10, 15],
    aliases: ['7+9'],
  },
  {
    name: '7#11',
    label: 'Dominant 7th Sharp 11',
    intervals: [0, 4, 7, 10, 18],
    aliases: ['7+11'],
  },
  {
    name: '7alt',
    label: 'Altered Dominant',
    intervals: [0, 4, 8, 10],
    aliases: ['7#5', '7+5'],
  },
];

const PITCH_CLASSES: Readonly<Record<string, number>> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
};

/** A parsed chord. Pitch classes only — see the note on spelling. */
export interface Chord {
  /** The symbol as written, trimmed. */
  readonly symbol: string;
  /** Root pitch class, 0 for C through 11 for B. */
  readonly root: number;
  readonly quality: ChordQuality;
  /** Pitch class of a slash bass note, when one was written. */
  readonly bass?: number;
}

/** How to lay a chord out across the keyboard. */
export type Voicing = 'close' | 'spread' | 'rootless' | 'shell';

/**
 * Quality suffixes, longest first.
 *
 * Built once. The longest-match rule is the whole correctness story of
 * this parser, and sorting here is what enforces it.
 */
const SUFFIXES: readonly { written: string; quality: ChordQuality }[] =
  CHORD_QUALITIES.flatMap((quality) =>
    [quality.name, ...quality.aliases].map((written) => ({ written, quality }))
  ).sort((a, b) => b.written.length - a.written.length);

/**
 * Suffixes whose lowercase form two different chords claim.
 *
 * `m7` and `M7` are a minor and a major seventh, and lowercasing makes
 * them the same string — so a case-insensitive match turns every minor
 * seventh into a major one. It parses, it plays, and it is the wrong
 * chord, which is exactly the failure a test has to catch.
 *
 * These forms therefore demand an exact case match. Everything else
 * stays forgiving, so `cmaj7` and `CMaj7` both work.
 */
const CASE_SENSITIVE: ReadonlySet<string> = (() => {
  const seen = new Map<string, Set<readonly number[]>>();
  for (const { written, quality } of SUFFIXES) {
    const lower = written.toLowerCase();
    const shapes = seen.get(lower) ?? new Set();
    shapes.add(quality.intervals);
    seen.set(lower, shapes);
  }
  return new Set(
    [...seen.entries()]
      .filter(([, shapes]) => shapes.size > 1)
      .map(([lower]) => lower)
  );
})();

/**
 * The quality a written suffix names.
 *
 * Exact first, then case-insensitively for anything unambiguous. See
 * {@link CASE_SENSITIVE} for why that order is not merely tidier.
 */
function findQuality(written: string): ChordQuality | undefined {
  const exact = SUFFIXES.find((candidate) => candidate.written === written);
  if (exact) {
    return exact.quality;
  }
  const lower = written.toLowerCase();
  if (CASE_SENSITIVE.has(lower)) {
    return undefined;
  }
  return SUFFIXES.find((candidate) => candidate.written.toLowerCase() === lower)
    ?.quality;
}

/** Normalise the accidentals people actually type. */
function normalise(symbol: string): string {
  return symbol
    .trim()
    .replace(/♯/g, '#')
    .replace(/♭/g, 'b')
    .replace(/\s+/g, '');
}

function readRoot(
  text: string
): { pitchClass: number; rest: string } | undefined {
  const letter = text[0]?.toLowerCase();
  if (!letter || !(letter in PITCH_CLASSES)) {
    return undefined;
  }
  let pitchClass = PITCH_CLASSES[letter]!;
  let index = 1;
  // One accidental only: "C##" is not something anybody types at a synth.
  if (text[index] === '#') {
    pitchClass += 1;
    index += 1;
  } else if (text[index] === 'b') {
    pitchClass -= 1;
    index += 1;
  }
  return {
    pitchClass:
      ((pitchClass % SEMITONES_PER_OCTAVE) + SEMITONES_PER_OCTAVE) %
      SEMITONES_PER_OCTAVE,
    rest: text.slice(index),
  };
}

/**
 * `"A#7"` → a dominant 7th on A♯. Undefined when it is not a chord.
 *
 * Accepts slash chords (`"C/G"`), unicode accidentals, and every alias
 * in {@link CHORD_QUALITIES}. Returns undefined rather than guessing: a
 * typo should fail visibly, not play something nearby.
 */
export function parseChord(symbol: string): Chord | undefined {
  const text = normalise(symbol);
  if (text.length === 0) {
    return undefined;
  }

  // A slash means a bass note — unless it does not. `C6/9` is one chord
  // with a slash in its name, so the split only stands if what follows
  // is a bare note on its own.
  const slash = text.lastIndexOf('/');
  let body = text;
  let bassText: string | undefined;
  if (slash > 0) {
    const candidate = readRoot(text.slice(slash + 1));
    if (candidate && candidate.rest.length === 0) {
      body = text.slice(0, slash);
      bassText = text.slice(slash + 1);
    }
  }

  const root = readRoot(body);
  if (!root) {
    return undefined;
  }

  const quality = findQuality(root.rest);
  if (!quality) {
    return undefined;
  }

  const bass =
    bassText !== undefined ? readRoot(bassText)?.pitchClass : undefined;

  return {
    symbol: symbol.trim(),
    root: root.pitchClass,
    quality,
    bass,
  };
}

/**
 * The MIDI notes of a chord.
 *
 * `octave` is scientific pitch notation, so 4 is the octave middle C
 * starts. The root is placed at or above that C and the rest of the
 * chord stacks upward from it.
 *
 * Voicings:
 * - `close` — every interval as written, stacked from the root.
 * - `spread` — root in the bass, the rest an octave up. What two hands do.
 * - `rootless` — drop the root and the fifth. The standard jazz piano
 *   voicing, because the bass is playing the root and the fifth says
 *   nothing; it is why a ii-V-I sounds thin played as plain triads.
 * - `shell` — root and the defining colour tone only, no fifth.
 */
export function chordNotes(
  chord: Chord,
  options: { octave?: number; voicing?: Voicing } = {}
): number[] {
  const octave = options.octave ?? 4;
  const voicing = options.voicing ?? 'close';
  const base = octaveStart(octave) + chord.root;
  const intervals = [...chord.quality.intervals];

  let notes: number[];
  switch (voicing) {
    case 'rootless': {
      // Keep the colour: thirds, sevenths, extensions. A chord with
      // nothing but a root and a fifth has no colour to keep, so it
      // falls back rather than returning silence.
      const colour = intervals.filter(
        (interval) => interval % SEMITONES_PER_OCTAVE !== 0 && interval !== 7
      );
      notes = (colour.length > 0 ? colour : intervals).map(
        (interval) => base + interval
      );
      break;
    }
    case 'shell':
      notes = intervals
        .filter((interval) => interval === 0 || interval >= 10)
        .map((interval) => base + interval);
      break;
    case 'spread':
      notes = [
        base - SEMITONES_PER_OCTAVE,
        ...intervals
          .filter((interval) => interval !== 0)
          .map((interval) => base + interval),
      ];
      break;
    case 'close':
    default:
      notes = intervals.map((interval) => base + interval);
      break;
  }

  if (chord.bass !== undefined) {
    // Below the chord, which is what a slash chord means.
    // One octave below the chord's own octave, which is always below the
    // root: the whole point of writing C/G rather than Cadd11.
    const bassNote = octaveStart(octave - 1) + chord.bass;
    notes = [bassNote, ...notes.filter((note) => note !== bassNote)];
  }

  return [...new Set(notes)].sort((a, b) => a - b);
}

// MARK: - Progressions

/** Scale degrees of the major scale, as semitones from the tonic. */
const MAJOR_DEGREES = [0, 2, 4, 5, 7, 9, 11];

const ROMAN_DEGREES: Readonly<Record<string, number>> = {
  i: 0,
  ii: 1,
  iii: 2,
  iv: 3,
  v: 4,
  vi: 5,
  vii: 6,
};

const ROMAN_PATTERN = /^(b|#)?(iii|ii|iv|vii|vi|i|v)(.*)$/i;

/**
 * A progression written in roman numerals, to be read in some key.
 *
 * Stored as numerals rather than chords so one entry works in every
 * key — which is the only reason a musician writes them this way too.
 */
export interface NamedProgression {
  readonly name: string;
  readonly label: string;
  /** Roman numerals, with quality suffixes: `['ii7', 'V7', 'Imaj7']`. */
  readonly numerals: readonly string[];
  /** Beats per chord, matched by index. One entry means all the same. */
  readonly beats: readonly number[];
  readonly description: string;
}

export const PROGRESSIONS: readonly NamedProgression[] = [
  {
    name: 'ii-V-I',
    label: 'ii–V–I',
    numerals: ['iim7', 'V7', 'Imaj7'],
    beats: [4, 4, 8],
    description:
      'The cadence most jazz is made of. The ii and the V share three ' +
      'notes, so the movement is mostly the bass.',
  },
  {
    name: 'turnaround',
    label: 'I–vi–ii–V',
    numerals: ['Imaj7', 'vim7', 'iim7', 'V7'],
    beats: [4],
    description: 'A loop that always wants to start again. Rhythm changes.',
  },
  {
    name: 'minor-ii-V-i',
    label: 'iiø–V–i',
    numerals: ['iim7b5', 'V7b9', 'im7'],
    beats: [4, 4, 8],
    description: 'The minor cadence. The flat nine is what makes it dark.',
  },
  {
    name: 'blues',
    label: '12-Bar Blues',
    numerals: [
      'I7',
      'IV7',
      'I7',
      'I7',
      'IV7',
      'IV7',
      'I7',
      'I7',
      'V7',
      'IV7',
      'I7',
      'V7',
    ],
    beats: [4],
    description: 'Twelve bars, three chords, every dominant seventh.',
  },
  {
    name: 'coltrane',
    label: 'iii–VI–ii–V',
    numerals: ['iiim7', 'VI7', 'iim7', 'V7'],
    beats: [2],
    description: 'A busier turnaround: two chords a bar instead of one.',
  },
  {
    name: 'pop',
    label: 'I–V–vi–IV',
    numerals: ['I', 'V', 'vim', 'IV'],
    beats: [4],
    description: 'The four chords. Not jazz, and in everything else.',
  },
  {
    name: 'circle',
    label: 'Circle of Fifths',
    numerals: ['Imaj7', 'IV7', 'viim7b5', 'iiim7', 'vim7', 'iim7', 'V7'],
    beats: [4],
    description: 'Falling fifths all the way back to the tonic.',
  },
];

/** Look a progression up by name, case-insensitively. */
export function getProgression(name: string): NamedProgression | undefined {
  const wanted = name.trim().toLowerCase();
  return PROGRESSIONS.find(
    (progression) =>
      progression.name.toLowerCase() === wanted ||
      progression.label.toLowerCase() === wanted
  );
}

/**
 * Read one roman numeral in a key: `('iim7', 5)` → D minor 7 in F.
 *
 * The numeral's case is *not* used to pick the quality. `ii` on its own
 * is a minor triad because that is what the second degree of a major
 * scale is, but `iim7b5` says what it wants, and a numeral that names a
 * quality always wins over the one its case implies.
 */
export function chordForNumeral(
  numeral: string,
  tonic: number
): Chord | undefined {
  const match = ROMAN_PATTERN.exec(numeral.trim());
  if (!match) {
    return undefined;
  }
  const [, accidental, roman, suffixRaw] = match;
  const degree = ROMAN_DEGREES[roman!.toLowerCase()];
  if (degree === undefined) {
    return undefined;
  }

  let root = tonic + MAJOR_DEGREES[degree]!;
  if (accidental === 'b') {
    root -= 1;
  } else if (accidental === '#') {
    root += 1;
  }
  root =
    ((root % SEMITONES_PER_OCTAVE) + SEMITONES_PER_OCTAVE) %
    SEMITONES_PER_OCTAVE;

  const suffix = suffixRaw ?? '';
  // An unqualified lowercase numeral is minor, an unqualified uppercase
  // one is major. Anything else carries its own suffix.
  const written =
    suffix.length > 0 ? suffix : roman! === roman!.toLowerCase() ? 'm' : '';
  const quality = findQuality(written);
  if (!quality) {
    return undefined;
  }

  // Named as the chord it is, not as the numeral it came from. A
  // progression realised in F is Gm7 C7 Fmaj7, and showing "iim7 V7
  // Imaj7" tells a player nothing about what their hands are doing --
  // the notes were always right, only the label was the input echoed
  // back.
  const rootName = noteName(root + octaveStart(4)).replace(/-?\d+$/, '');
  return { symbol: `${rootName}${written}`, root, quality };
}

/**
 * Place a chord in the register nearest the one before it.
 *
 * ## Why a progression needs this
 *
 * `chordNotes` stacks every chord from its own root in a fixed octave,
 * which is correct for one chord and wrong for a sequence: a ii-V-I in F
 * comes out with its guide tones at F5, then E4, then E5 — the line
 * leaping an octave between chords instead of moving by a semitone. The
 * notes are right and the music is not, and in a rootless voicing, where
 * there is no root to anchor the ear, it reads as plain dissonance.
 *
 * Voice leading is the fix every keyboard player applies without
 * thinking: keep the hand still and let each note move to the nearest
 * available one. Here that means choosing, for each note, the octave
 * that sits closest to where the previous chord was.
 *
 * The first chord has nothing to lead from and is returned untouched.
 */
export function voiceLead(
  notes: readonly number[],
  previous: readonly number[] | undefined
): number[] {
  if (!previous || previous.length === 0 || notes.length === 0) {
    return [...notes];
  }

  // The register the hand is already in.
  const centre =
    previous.reduce((sum, note) => sum + note, 0) / previous.length;

  const placed = notes.map((note) => {
    let best = note;
    let bestDistance = Math.abs(note - centre);
    // Search a few octaves either way: more than this is not voice
    // leading, it is transposition.
    for (let shift = -3; shift <= 3; shift++) {
      const candidate = note + shift * SEMITONES_PER_OCTAVE;
      if (candidate < 0 || candidate > 127) {
        continue;
      }
      const distance = Math.abs(candidate - centre);
      if (distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    }
    return best;
  });

  // Two notes of one chord cannot share a pitch; if the octave choice
  // collapsed them together, lift the later one.
  const seen = new Set<number>();
  const unique = placed.map((note) => {
    let value = note;
    while (seen.has(value)) {
      value += SEMITONES_PER_OCTAVE;
    }
    seen.add(value);
    return value;
  });

  return unique.sort((a, b) => a - b);
}

/** Total semitone movement between two chords, for testing and display. */
export function voiceMovement(
  from: readonly number[],
  to: readonly number[]
): number {
  if (from.length === 0 || to.length === 0) {
    return 0;
  }
  // Each note's distance to the nearest note of the other chord: what a
  // listener follows, rather than a pairing by index.
  return to.reduce(
    (total, note) =>
      total + Math.min(...from.map((other) => Math.abs(note - other))),
    0
  );
}

/** `"F"` or `"F#"` → a pitch class. Undefined when it is not a note. */
export function parseKey(key: string): number | undefined {
  const parsed = readRoot(normalise(key));
  if (!parsed) {
    return undefined;
  }
  // Allow "Fm" and "F major" to name the same tonic; the mode is carried
  // by the progression's numerals, not by the key.
  return parsed.pitchClass;
}

/** One chord and how long it lasts. */
export interface ProgressionStep {
  readonly chord: Chord;
  readonly beats: number;
}

/**
 * Realise a named progression in a key.
 *
 * `beats` repeats when it is shorter than the numerals, so a progression
 * that is four beats a chord throughout needs one entry rather than
 * twelve.
 */
export function realiseProgression(
  progression: NamedProgression,
  tonic: number
): ProgressionStep[] {
  const steps: ProgressionStep[] = [];
  progression.numerals.forEach((numeral, index) => {
    const chord = chordForNumeral(numeral, tonic);
    if (!chord) {
      return;
    }
    steps.push({
      chord,
      beats: progression.beats[index] ?? progression.beats[0] ?? 4,
    });
  });
  return steps;
}
