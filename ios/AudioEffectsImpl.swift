import AVFoundation
import Foundation

/**
 Objective-C facing facade over `AudioKitBackend`.

 Exists so the Swift audio code never has to import React. `AudioEffects.mm`
 adapts these completion handlers to React's promise blocks; everything below
 that line is plain Swift and can be exercised without a bridge.
 */
@objc(AudioEffectsImpl)
public final class AudioEffectsImpl: NSObject {
  private let backend = AudioKitBackend()
  private let midi = MidiInput()
  /**
   CoreMIDI calls are made here, never on the caller's thread.

   `MIDIClientCreateWithBlock` does not return until the MIDI server
   answers it, and the server is a separate process that can be slow,
   restarting, or -- in the simulator, where `com.apple.midiserver.sim`
   regularly drops its XPC connection -- absent entirely, in which case
   it never answers at all. React Native delivers these calls on the main
   thread, so running them inline freezes the whole app at launch: the
   engine never reports ready and no screen ever mounts. There is no way
   to cancel a CoreMIDI call once made, so the only real defence is to
   make it somewhere that blocking is survivable.
   */
  private let midiQueue = DispatchQueue(
    label: "audioeffects.midi.calls",
    qos: .userInitiated
  )
  private let bluetoothPairing = BluetoothMidiPairing()
  private let inputs = AudioInputs()

  /// Event sinks, wired up by the ObjC++ layer to the generated emitters.
  @objc public var onLevels: ((NSDictionary) -> Void)?
  @objc public var onPitch: ((NSDictionary) -> Void)?
  @objc public var onProgress: ((NSDictionary) -> Void)?
  @objc public var onError: ((NSDictionary) -> Void)?
  @objc public var onMidiData: ((NSDictionary) -> Void)?
  @objc public var onMidiDevicesChanged: ((NSDictionary) -> Void)?
  @objc public var onAudioRouteChanged: ((NSDictionary) -> Void)?

  @objc public override init() {
    super.init()

    backend.onLevels = { [weak self] id, peakL, peakR, rmsL, rmsR in
      self?.onLevels?([
        "sourceId": id,
        "peakLeft": peakL,
        "peakRight": peakR,
        "rmsLeft": rmsL,
        "rmsRight": rmsR,
      ])
    }

    backend.onPitch = { [weak self] id, frequency, amplitude in
      // Cents and the note name are worked out in JavaScript from the
      // frequency, so the one definition in `music.ts` is the one every
      // caller sees. Confidence is the detection amplitude, clamped:
      // Soundpipe reports level rather than certainty, and level is
      // what separates a sung note from room noise.
      let midi = frequency > 0 ? 69 + 12 * log2(frequency / 440) : 0
      self?.onPitch?([
        "sourceId": id,
        "frequency": frequency,
        "midi": midi,
        "cents": frequency > 0 ? (midi - midi.rounded()) * 100 : 0,
        "confidence": min(1, max(0, amplitude)),
      ])
    }

    backend.onProgress = { [weak self] id, position, duration, isPlaying in
      self?.onProgress?([
        "sourceId": id,
        "positionSec": position,
        "durationSec": duration,
        "isPlaying": isPlaying,
      ])
    }

    backend.onError = { [weak self] code, message, sourceId in
      self?.onError?([
        "code": code,
        "message": message,
        "sourceId": sourceId,
      ])
    }

    // Bytes go up undecoded; see MidiInput for why there is no parser on
    // this side of the bridge.
    midi.onData = { [weak self] deviceId, bytes, timestamp in
      self?.onMidiData?([
        "deviceId": deviceId,
        "data": bytes.map { Int($0) },
        "timestamp": timestamp,
      ])
    }

    midi.onDevicesChanged = { [weak self] count in
      self?.onMidiDevicesChanged?(["deviceCount": count])
    }

    // Headphones out, interface in: both arrive here, and both change the
    // answer to "is it safe to monitor this out loud".
    inputs.onRouteChange = { [weak self] payload in
      self?.onAudioRouteChanged?(payload as NSDictionary)
    }
  }

  // MARK: - Engine

  @objc public func configure(
    sampleRate: NSNumber?,
    bufferFrames: NSNumber?,
    category: String?,
    completion: @escaping (NSError?) -> Void
  ) {
    run(completion) {
      try self.backend.configure(
        sampleRate: sampleRate?.doubleValue,
        bufferFrames: bufferFrames?.doubleValue,
        category: category
      )
    }
  }

  @objc public func start(completion: @escaping (NSError?) -> Void) {
    run(completion) { try self.backend.start() }
  }

  @objc public func stop(completion: @escaping (NSError?) -> Void) {
    run(completion) { self.backend.stop() }
  }

  @objc public func teardown(completion: @escaping (NSError?) -> Void) {
    run(completion) {
      // The MIDI client is a system resource like the audio session: a
      // reload that left it open would stack up clients, and the device
      // would still be delivering to a port nothing is listening on.
      self.midi.stop()
      self.backend.teardown()
    }
  }

  // MARK: - Sources

  @objc public func loadFile(
    _ uri: String,
    completion: @escaping (Any?, NSError?) -> Void
  ) {
    runValue(completion) { try self.backend.loadFile(uri: uri) }
  }

  @objc public func createOscillator(
    _ waveform: String,
    frequency: NSNumber?,
    amplitude: NSNumber?,
    antialias: NSNumber?,
    completion: @escaping (Any?, NSError?) -> Void
  ) {
    runValue(completion) {
      // `antialias` is Android-only: AudioKit's oscillators are already
      // band-limited wavetables, so there is nothing to toggle here.
      try self.backend.createOscillator(
        waveform: waveform,
        frequency: frequency?.floatValue ?? 440,
        amplitude: amplitude?.floatValue ?? 0.5
      )
    }
  }

  // MARK: - Sampler

  @objc public func createSampler(
    completion: @escaping (Any?, NSError?) -> Void
  ) {
    runValue(completion) { try self.backend.createSampler() }
  }

  @objc public func loadSamplerSample(
    _ sourceId: Double,
    uri: String,
    rootNote: NSNumber?,
    lowNote: NSNumber?,
    highNote: NSNumber?,
    completion: @escaping (Any?, NSError?) -> Void
  ) {
    runValue(completion) {
      try self.backend.loadSamplerSample(
        sourceId: Int(sourceId),
        uri: uri,
        // 60 is middle C: the note a one-shot is most often recorded at,
        // and the one a caller who does not say has in mind.
        rootNote: rootNote?.intValue ?? 60,
        lowNote: lowNote?.intValue ?? 0,
        highNote: highNote?.intValue ?? 127
      )
    }
  }

  @objc public func samplerNoteOn(_ sourceId: Double, note: Double, velocity: Double) {
    backend.samplerNoteOn(
      sourceId: Int(sourceId), note: Int(note), velocity: Int(velocity)
    )
  }

  @objc public func samplerNoteOff(_ sourceId: Double, note: Double) {
    backend.samplerNoteOff(sourceId: Int(sourceId), note: Int(note))
  }

  @objc public func samplerAllNotesOff(_ sourceId: Double) {
    backend.samplerAllNotesOff(sourceId: Int(sourceId))
  }

  @objc public func releaseSource(
    _ sourceId: Double,
    completion: @escaping (NSError?) -> Void
  ) {
    run(completion) { try self.backend.releaseSource(Int(sourceId)) }
  }

  @objc public func playSource(
    _ sourceId: Double,
    loop: Bool,
    completion: @escaping (NSError?) -> Void
  ) {
    run(completion) { try self.backend.play(Int(sourceId), loop: loop) }
  }

  @objc public func pauseSource(
    _ sourceId: Double,
    completion: @escaping (NSError?) -> Void
  ) {
    run(completion) { try self.backend.pause(Int(sourceId)) }
  }

  @objc public func stopSource(
    _ sourceId: Double,
    completion: @escaping (NSError?) -> Void
  ) {
    run(completion) { try self.backend.stopSource(Int(sourceId)) }
  }

  @objc public func seekSource(
    _ sourceId: Double,
    positionSec: Double,
    completion: @escaping (NSError?) -> Void
  ) {
    run(completion) {
      try self.backend.seek(Int(sourceId), positionSec: positionSec)
    }
  }

  @objc public func setSourceVolume(_ sourceId: Double, volume: Double) {
    backend.setSourceVolume(Int(sourceId), volume: Float(volume))
  }

  @objc public func setSourcePan(_ sourceId: Double, pan: Double) {
    backend.setSourcePan(Int(sourceId), pan: Float(pan))
  }

  @objc public func setOscillatorParameter(
    _ sourceId: Double,
    key: String,
    value: Double
  ) {
    backend.setOscillatorParameter(Int(sourceId), key: key, value: Float(value))
  }

  @objc public func setEnvelopeParameter(
    _ sourceId: Double,
    key: String,
    value: Double
  ) {
    backend.setEnvelopeParameter(Int(sourceId), key: key, value: Float(value))
  }

  @objc public func gateSource(_ sourceId: Double, on: Bool) {
    backend.gate(Int(sourceId), on: on)
  }

  // MARK: - Effects

  @objc public func createEffect(
    _ sourceId: Double,
    type: String,
    completion: @escaping (Any?, NSError?) -> Void
  ) {
    runValue(completion) {
      try self.backend.createEffect(sourceId: Int(sourceId), type: type)
    }
  }

  @objc public func removeEffect(
    _ effectId: Double,
    completion: @escaping (NSError?) -> Void
  ) {
    run(completion) { try self.backend.removeEffect(Int(effectId)) }
  }

  @objc public func reorderChain(
    _ sourceId: Double,
    effectIds: [NSNumber],
    completion: @escaping (NSError?) -> Void
  ) {
    run(completion) {
      try self.backend.reorderChain(
        sourceId: Int(sourceId),
        effectIds: effectIds.map(\.intValue)
      )
    }
  }

  @objc public func setEffectEnabled(_ effectId: Double, enabled: Bool) {
    backend.setEffectEnabled(Int(effectId), enabled: enabled)
  }

  // MARK: - Parameters

  @objc public func setParameter(_ effectId: Double, key: String, value: Double) {
    backend.setParameter(Int(effectId), key: key, value: Float(value))
  }

  @objc public func setParameters(_ changes: [NSDictionary]) {
    let parsed: [(effectId: Int, key: String, value: Float)] = changes.compactMap {
      guard let effectId = ($0["effectId"] as? NSNumber)?.intValue,
        let key = $0["key"] as? String,
        let value = ($0["value"] as? NSNumber)?.floatValue
      else { return nil }
      return (effectId, key, value)
    }
    backend.setParameters(parsed)
  }

  @objc public func getParameter(_ effectId: Double, key: String) -> NSNumber {
    NSNumber(value: backend.getParameter(Int(effectId), key: key))
  }

  // MARK: - Capabilities and metering

  @objc public func capabilitiesJSON() -> String {
    guard
      let data = try? JSONSerialization.data(withJSONObject: backend.capabilities),
      let json = String(data: data, encoding: .utf8)
    else {
      return "{\"effects\":{},\"generators\":[]}"
    }
    return json
  }

  @objc public func setMeteringEnabled(_ enabled: Bool, intervalMs: Double) {
    backend.setMeteringEnabled(enabled, intervalMs: intervalMs)
  }

  @objc public func setPitchEnabled(_ enabled: Bool, intervalMs: Double) {
    backend.setPitchEnabled(enabled, intervalMs: intervalMs)
  }

  /// The current output port type, for the feedback check in `monitoring.ts`.
  @objc public func getOutputRoute() -> String {
    AVAudioSession.sharedInstance().currentRoute.outputs.first?
      .portType.rawValue ?? "Unknown"
  }

  // MARK: - Microphone

  /**
   Ask for the microphone, then open it as a source.

   The permission prompt is raised here rather than at configure time, so
   an app that never records never asks. iOS 17 moved the API onto
   `AVAudioApplication`; the older one still works but is deprecated, so
   both paths are kept.
   */
  @objc public func createMicrophone(
    completion: @escaping (Any?, NSError?) -> Void
  ) {
    Self.requestRecordPermission { [weak self] granted in
      guard let self else { return }
      guard granted else {
        completion(nil, AudioEffectsError.microphoneDenied.asNSError)
        return
      }
      self.runValue(completion) { try self.backend.createMicrophone() }
    }
  }

  private static func requestRecordPermission(
    _ completion: @escaping (Bool) -> Void
  ) {
    if #available(iOS 17.0, *) {
      AVAudioApplication.requestRecordPermission(completionHandler: completion)
    } else {
      AVAudioSession.sharedInstance().requestRecordPermission(completion)
    }
  }

  // MARK: - Inputs

  @objc public func listAudioInputs(
    completion: @escaping (Any?, NSError?) -> Void
  ) {
    runValue(completion) { self.inputs.list() }
  }

  @objc public func selectAudioInput(
    _ inputId: String,
    completion: @escaping (NSError?) -> Void
  ) {
    run(completion) { try self.inputs.select(inputId: inputId) }
  }

  @objc public func selectInputDataSource(
    _ name: String,
    completion: @escaping (NSError?) -> Void
  ) {
    run(completion) { try self.inputs.selectDataSource(named: name) }
  }

  /**
   Channel selection spans both halves of this file: the range check
   belongs to the session, which knows how many channels the routed port
   has, and the reconnection belongs to the engine.
   */
  @objc public func selectInputChannel(
    _ channel: Double,
    completion: @escaping (NSError?) -> Void
  ) {
    run(completion) {
      try self.backend.selectInputChannel(
        Int(channel),
        availableChannels: self.inputs.currentChannelCount
      )
    }
  }

  @objc public func getInputGain() -> NSNumber {
    NSNumber(value: inputs.inputGain())
  }

  @objc public func setInputGain(
    _ gain: Double,
    completion: @escaping (NSError?) -> Void
  ) {
    run(completion) { try self.inputs.setInputGain(Float(gain)) }
  }

  @objc public func getRoundTripLatencyMs() -> NSNumber {
    NSNumber(value: inputs.roundTripLatencyMs())
  }

  // MARK: - MIDI

  @objc public func setMidiEnabled(
    _ enabled: Bool,
    completion: @escaping (NSError?) -> Void
  ) {
    midiQueue.async {
      self.run(completion) {
        if enabled {
          do {
            try self.midi.start()
          } catch let error as MidiError {
            throw error.asAudioEffectsError
          }
        } else {
          self.midi.stop()
        }
      }
    }
  }

  @objc public func listMidiDevices(
    completion: @escaping (Any?, NSError?) -> Void
  ) {
    midiQueue.async { self.runValue(completion) { self.midi.devices() } }
  }

  @objc public func connectMidiDevice(
    _ deviceId: String,
    completion: @escaping (NSError?) -> Void
  ) {
    midiQueue.async {
      self.run(completion) {
        do {
          try self.midi.connect(deviceId: deviceId)
        } catch let error as MidiError {
          throw error.asAudioEffectsError
        }
      }
    }
  }

  @objc public func disconnectMidiDevice(
    _ deviceId: String,
    completion: @escaping (NSError?) -> Void
  ) {
    midiQueue.async {
      self.run(completion) { self.midi.disconnect(deviceId: deviceId) }
    }
  }

  @objc public func presentBluetoothMidiPairing(
    completion: @escaping (NSError?) -> Void
  ) {
    bluetoothPairing.present(completion: completion)
  }

  // MARK: - Error plumbing

  private func run(
    _ completion: @escaping (NSError?) -> Void,
    _ work: @escaping () throws -> Void
  ) {
    do {
      try work()
      completion(nil)
    } catch let error as AudioEffectsError {
      completion(error.asNSError)
    } catch {
      completion(error as NSError)
    }
  }

  private func runValue(
    _ completion: @escaping (Any?, NSError?) -> Void,
    _ work: @escaping () throws -> Any
  ) {
    do {
      completion(try work(), nil)
    } catch let error as AudioEffectsError {
      completion(nil, error.asNSError)
    } catch {
      completion(nil, error as NSError)
    }
  }
}
