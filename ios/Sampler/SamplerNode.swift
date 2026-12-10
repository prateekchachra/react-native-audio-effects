import AVFoundation
import AudioKit
import DunneAudioKit
import Foundation

/**
 A polyphonic sampler: one recorded note stretched across the keyboard.

 ## Why this is not built out of the generator pool

 `PolySynth` on the JavaScript side makes polyphony out of one native
 source per voice, and each source is about six AVAudioEngine nodes.
 That works for oscillators and does not scale: the pool is capped at
 eight sources because sixteen reached 106 attached nodes and the next
 `addEffect` killed the engine.

 Dunne's sampler is a single audio unit that does its own voice
 allocation, so a ten-note chord costs exactly as many nodes as a single
 note — one. That is the difference between a sampler that can play
 piano chords and one that cannot.

 ## What it does to the sample

 Everything but the root note is the sample resampled: an octave up is
 the recording played at twice the rate, which shortens it. That is what
 a sampler is, and it is why `rootNote` matters — it is not metadata,
 it is the tuning of the whole instrument.
 */
final class SamplerNode {
  let sampler = Sampler()

  /// The root note Dunne's own file loader assumes. Not configurable.
  private static let dunneRootNote = 64

  /// The note the loaded sample is tuned to. 60 is middle C.
  private(set) var rootNote: Int = 60
  /// Mapped range; notes outside it do not sound.
  private(set) var lowNote: Int = 0
  private(set) var highNote: Int = 127
  /// Whether a sample has been loaded. An empty sampler is silent.
  private(set) var isLoaded = false

  var node: Node { sampler }

  /**
   Map a file across the keyboard, replacing whatever was there.

   The chain, the envelope and the source id all survive this, which is
   what lets an app audition instruments without rebuilding its graph.

   ## The transposition

   Dunne's one public file-loading entry point builds its own descriptor
   with the root note fixed at 64, and the `SampleDescriptor` needed to
   say otherwise lives in `CDunneAudioKit`, which the package does not
   publish as a product -- so it cannot be reached from here without
   vendoring the C target.

   It does not need to be. Resampling only cares about the ratio between
   the played note and the assumed root, so a sample whose real root is
   `R` sounds at `R + (played - 64)`. To sound note `N` we play
   `N - R + 64`, and the instrument is in tune. The arithmetic lives in
   `noteOn`.
   */
  func load(file: AVAudioFile, rootNote: Int, lowNote: Int, highNote: Int) {
    sampler.load(avAudioFile: file)
    self.rootNote = clampNote(rootNote)
    self.lowNote = clampNote(min(lowNote, highNote))
    self.highNote = clampNote(max(lowNote, highNote))
    isLoaded = true
  }

  func noteOn(_ note: Int, velocity: Int) {
    guard isLoaded, let played = playedNote(for: note) else { return }
    sampler.play(
      noteNumber: MIDINoteNumber(played),
      velocity: MIDIVelocity(min(max(velocity, 1), 127))
    )
  }

  func noteOff(_ note: Int) {
    guard isLoaded, let played = playedNote(for: note) else { return }
    sampler.stop(noteNumber: MIDINoteNumber(played))
  }

  /**
   The note to hand Dunne so that `note` is what comes out.

   Returns nil when the note is outside the mapped range, or when the
   transposition would land outside MIDI -- better silent than an
   octave wrong.
   */
  private func playedNote(for note: Int) -> Int? {
    guard note >= lowNote, note <= highNote else { return nil }
    let played = note - rootNote + Self.dunneRootNote
    guard played >= 0, played <= 127 else { return nil }
    return played
  }

  func allNotesOff() {
    sampler.silence()
  }

  /**
   Apply an ADSR parameter.

   Times arrive in milliseconds, as the schema declares them; Dunne wants
   seconds — the same conversion `AmplitudeEnvelope` needs, done here
   because the sampler envelopes each voice itself rather than sharing
   one envelope node.
   */
  func setEnvelopeParameter(_ key: String, _ value: Float) {
    switch key {
    case "attack": sampler.attackDuration = max(value / 1000, 0.0001)
    case "decay": sampler.decayDuration = max(value / 1000, 0.0001)
    case "sustain": sampler.sustainLevel = min(max(value, 0), 1)
    case "release": sampler.releaseDuration = max(value / 1000, 0.0001)
    default: break
    }
  }

  private func clampNote(_ note: Int) -> Int {
    min(max(note, 0), 127)
  }
}
