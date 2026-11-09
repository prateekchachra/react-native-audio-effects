/**
 * The sentences people actually type.
 *
 * Every case here is phrasing from the conversation that asked for this
 * feature, which is the only honest source of test input for a parser
 * whose job is to understand people.
 */

import { describe, expect, it } from '@jest/globals';
import { parseSoundRequest, soundVocabulary } from '../query';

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
    // Jazz implies a rootless voicing; triads would sound thin.
    expect(request.voicing).toBe('rootless');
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
