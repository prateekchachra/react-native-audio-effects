import Foundation

/**
 Errors surfaced to JavaScript.

 The `code` travels in `userInfo["code"]` and becomes the promise rejection
 code, so JS can branch on a stable string rather than parsing a message. See
 `RNAECodeForError` in AudioEffects.mm.
 */
enum AudioEffectsError: LocalizedError {
  case notConfigured
  case sourceNotFound(Int)
  case effectNotFound(Int)
  case effectUnavailable(String)
  case unknownEffect(String)
  case unknownWaveform(String)
  /// A sampler call addressed a source that is not a sampler.
  case notASampler(Int)
  case fileNotFound(String)
  /// A remote sample could not be fetched. Carries the URL and the reason.
  case downloadFailed(String, String)
  case decodeFailed(String, underlying: Error?)
  case invalidChainOrder
  case engineFailed(Error)
  /// The MIDI client could not be created, or a port could not be opened.
  case midiFailed(String, OSStatus)
  case midiDeviceNotFound(String)
  case midiNotEnabled
  /// The engine has no input, or the user has not granted the microphone.
  case microphoneUnavailable
  case microphoneDenied
  /// The requested input port is no longer attached.
  case inputNotFound(String)
  /// The named data source is not one this port offers.
  case inputDataSourceNotFound(String)
  /// The hardware does not allow input gain to be set.
  case inputGainFixed
  /// A channel outside the selected input's channel count.
  case inputChannelOutOfRange(Int, Int)
  /// Selecting an input or a channel failed inside AVAudioSession.
  case inputFailed(String, Error)

  var code: String {
    switch self {
    case .notConfigured: return "NOT_CONFIGURED"
    case .sourceNotFound: return "SOURCE_NOT_FOUND"
    case .effectNotFound: return "EFFECT_NOT_FOUND"
    case .effectUnavailable: return "EFFECT_UNAVAILABLE"
    case .unknownEffect: return "UNKNOWN_EFFECT"
    case .unknownWaveform: return "UNKNOWN_WAVEFORM"
    case .notASampler: return "NOT_A_SAMPLER"
    case .fileNotFound: return "FILE_NOT_FOUND"
    case .downloadFailed: return "DOWNLOAD_FAILED"
    case .decodeFailed: return "DECODE_FAILED"
    case .invalidChainOrder: return "INVALID_CHAIN_ORDER"
    case .engineFailed: return "ENGINE_FAILED"
    case .midiFailed: return "MIDI_FAILED"
    case .midiDeviceNotFound: return "MIDI_DEVICE_NOT_FOUND"
    case .midiNotEnabled: return "MIDI_NOT_ENABLED"
    case .microphoneUnavailable: return "MICROPHONE_UNAVAILABLE"
    case .microphoneDenied: return "MICROPHONE_DENIED"
    case .inputNotFound: return "INPUT_NOT_FOUND"
    case .inputDataSourceNotFound: return "INPUT_DATA_SOURCE_NOT_FOUND"
    case .inputGainFixed: return "INPUT_GAIN_FIXED"
    case .inputChannelOutOfRange: return "INPUT_CHANNEL_OUT_OF_RANGE"
    case .inputFailed: return "INPUT_FAILED"
    }
  }

  var errorDescription: String? {
    switch self {
    case .notConfigured:
      return "The audio engine has not been configured. Call configure() first."
    case let .sourceNotFound(id):
      return "No source with id \(id). It may already have been released."
    case let .effectNotFound(id):
      return "No effect with id \(id). It may already have been removed."
    case let .effectUnavailable(type):
      return
        "The effect '\(type)' is not available on iOS. Check getCapabilities() "
        + "before creating it."
    case let .unknownEffect(type):
      return "Unknown effect type '\(type)'."
    case let .unknownWaveform(waveform):
      return "Unknown waveform '\(waveform)'."
    case let .notASampler(id):
      return
        "Source \(id) is not a sampler. Create one with createSampler() "
        + "before loading a sample into it."
    case let .fileNotFound(uri):
      return "Could not open an audio file at \(uri)."
    case let .downloadFailed(url, reason):
      return "Could not download \(url): \(reason)."
    case let .decodeFailed(uri, underlying):
      let reason = underlying?.localizedDescription ?? "unsupported format"
      return "Could not decode \(uri): \(reason)."
    case .invalidChainOrder:
      return
        "The effect ids passed to reorderChain() are not a permutation of the "
        + "source's current chain."
    case let .engineFailed(underlying):
      return "The audio engine failed to start: \(underlying.localizedDescription)"
    case let .midiFailed(what, status):
      return "Could not \(what) for MIDI (CoreMIDI status \(status))."
    case let .midiDeviceNotFound(id):
      return
        "No MIDI device with id \(id). It may have been unplugged, or "
        + "unpaired if it was Bluetooth."
    case .midiNotEnabled:
      return "MIDI is not enabled. Call setMidiEnabled(true) first."
    case .microphoneUnavailable:
      return
        "No audio input is available. Configure the engine with "
        + "category 'playAndRecord' before opening the microphone."
    case .microphoneDenied:
      return
        "Microphone access was denied. The user can grant it in Settings."
    case let .inputNotFound(id):
      return
        "No audio input with id \(id). It may have been unplugged, or the "
        + "session may not be configured for recording yet."
    case let .inputDataSourceNotFound(name):
      return
        "The current input has no data source called '\(name)'. Read "
        + "dataSources from listAudioInputs() for the names it offers."
    case .inputGainFixed:
      return
        "This input's gain cannot be set from software. Most audio "
        + "interfaces have a hardware gain knob instead."
    case let .inputChannelOutOfRange(channel, available):
      return
        "Input channel \(channel) does not exist: the selected input has "
        + "\(available). Channels count from 1; pass 0 for all of them."
    case let .inputFailed(what, underlying):
      return
        "Could not \(what): \(underlying.localizedDescription)"
    }
  }

  /// Bridged representation; `code` is read by the ObjC++ layer.
  var asNSError: NSError {
    NSError(
      domain: "RNAudioEffects",
      code: 1,
      userInfo: [
        "code": code,
        NSLocalizedDescriptionKey: errorDescription ?? "Unknown audio error",
      ]
    )
  }
}
