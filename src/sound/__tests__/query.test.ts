/**
 * The sentences people actually type.
 *
 * Every case here is phrasing from the conversation that asked for this
 * feature, which is the only honest source of test input for a parser
 * whose job is to understand people.
 */

import { describe, expect, it } from '@jest/globals';
import { parseSoundRequest, soundVocabulary } from '../query';
import { chordNotes, realiseProgression } from '../../schema';

describe('parseSoundRequest', () => {
  it('reads "play a A#7 chord"', () => {
    const request = parseSoundRequest('play a A#7 chord');
    expect(request.chord?.root).toBe(10);
    expect(request.chord?.quality.label).toBe('Dominant 7th');
    // The article must not be read as an A major chord, which would make
    // this a two-chord sequence.
    expect(request.chords).toBeUndefined();
  });

  it('reads a jazz progression on a supersaw', () => {
    const request = parseSoundRequest(
      'play a chord progression for a nice jazz song using a nice supersaw'
    );
    expect(request.base).toBe('supersaw');
    expect(request.progression?.name).toBe('ii-V-I');
    // Was rootless, which is how a pianist voices this over a bass
    // player. With nothing playing the root it came out as two floating
    // guide tones, quiet enough to be reported as silence.
    expect(request.voicing).toBe('close');
    expect(request.tempo).toBe(120);
  });

  it('reads a bare instruction as a trait', () => {
    expect(parseSoundRequest('brighter').traits).toEqual(['bright']);
    expect(parseSoundRequest('warmer and huge').traits).toEqual([
      'warm',
      'huge',
    ]);
  });

  it('keeps trait order, because the result depends on it', () => {
    expect(parseSoundRequest('bright then warm').traits).toEqual([
      'bright',
      'warm',
    ]);
    expect(parseSoundRequest('warm then bright').traits).toEqual([
      'warm',
      'bright',
    ]);
  });

  it('treats a patch name as a patch, not as a trait alias', () => {
    // "pad" is also an alias of the lush trait; the base has to win.
    const request = parseSoundRequest('a warm pad');
    expect(request.base).toBe('pad');
    expect(request.traits).toEqual(['warm']);
  });

  it('accepts "super saw" as two words', () => {
    expect(parseSoundRequest('big super saw').base).toBe('supersaw');
  });

  it('reads a key and a tempo', () => {
    const request = parseSoundRequest('ii-V-I in F at 140 bpm');
    expect(request.progression?.name).toBe('ii-V-I');
    expect(request.key).toBe(5);
    expect(request.tempo).toBe(140);
  });

  it('prefers chords written out over a named progression', () => {
    const request = parseSoundRequest('play Dm7 G7 Cmaj7 jazz');
    expect(request.progression).toBeUndefined();
    expect(request.chords?.map((chord) => chord.symbol)).toEqual([
      'Dm7',
      'G7',
      'Cmaj7',
    ]);
  });

  it('reads the blues and its slower tempo', () => {
    const request = parseSoundRequest('play a 12-bar blues in G');
    expect(request.progression?.name).toBe('blues');
    expect(request.key).toBe(7);
    expect(request.tempo).toBe(90);
  });

  it('notices a request to loop', () => {
    expect(parseSoundRequest('loop a jazz progression').loop).toBe(true);
    expect(parseSoundRequest('play a jazz progression').loop).toBe(false);
  });

  it('reports what it understood', () => {
    const request = parseSoundRequest(
      'gritty aggressive bass, blues in E at 95bpm'
    );
    expect(request.understood).toMatchObject({
      patch: 'bass',
      genre: 'blues',
      key: 'E',
      tempo: '95 bpm',
    });
    expect(request.understood.sound).toContain('gritty');
  });

  it('returns an empty request for something it cannot read', () => {
    const request = parseSoundRequest('do the thing');
    expect(request.traits).toEqual([]);
    expect(request.base).toBeUndefined();
    expect(request.chord).toBeUndefined();
    expect(request.progression).toBeUndefined();
  });

  it('publishes its vocabulary', () => {
    const vocabulary = soundVocabulary();
    expect(vocabulary.traits).toContain('warm');
    expect(vocabulary.patches).toContain('supersaw');
    expect(vocabulary.progressions).toContain('ii–V–I');
  });
});

describe('naming an instrument', () => {
  it('reads "piano" as the electric piano patch', () => {
    expect(parseSoundRequest('jazzy piano').base).toBe('epiano');
  });

  it('is not fooled by the shorter alias inside the longer one', () => {
    // "electric piano" contains "piano"; longest match has to win, or
    // the table's order silently decides which patch you get.
    expect(parseSoundRequest('play a CM7 on an electric piano').base).toBe(
      'epiano'
    );
  });

  it('still reads the chord alongside the instrument', () => {
    const request = parseSoundRequest('play a CM7 on an electric piano');
    expect(request.chord?.symbol).toBe('CM7');
  });

  it('reads rhodes and wurli as the same instrument', () => {
    expect(parseSoundRequest('a rhodes').base).toBe('epiano');
    expect(parseSoundRequest('a wurli').base).toBe('epiano');
  });

  it('leaves the other patches alone', () => {
    expect(parseSoundRequest('warm huge supersaw').base).toBe('supersaw');
    expect(parseSoundRequest('loop a lush pad').base).toBe('pad');
  });
});

describe('a genre has to be audible on its own', () => {
  it('never defaults to a voicing that leaves out the root', () => {
    // A rootless voicing is two guide tones that work because a bass
    // player is holding the root. Nothing here plays bass, so defaulting
    // to one produces two floating notes that are easy to mistake for
    // silence -- which is exactly how it was reported.
    const thin: string[] = [];
    for (const phrase of ['jazz', 'blues', 'pop', 'soul']) {
      const request = parseSoundRequest(`${phrase} progression in F`);
      const voicing = request.voicing ?? 'close';
      if (!request.progression) {
        continue;
      }
      const steps = realiseProgression(request.progression, request.key ?? 0);
      for (const step of steps) {
        const notes = chordNotes(step.chord, { octave: 4, voicing });
        if (notes.length < 3) {
          thin.push(
            `${phrase}/${voicing}: ${step.chord.symbol} has ${notes.length}`
          );
        }
      }
    }
    expect(thin).toEqual([]);
  });

  it('still offers rootless to anyone who asks for it', () => {
    // Removing it would be the wrong fix: it is correct with a bass.
    expect(parseSoundRequest('play a ii-V-I rootless').voicing).toBe(
      'rootless'
    );
  });
});
