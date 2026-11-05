import AVFoundation
import Foundation

/**
 Audio inputs: what is attached, what is selected, and when that changes.

 Entirely `AVAudioSession` — no AudioKit, no engine. Choosing where the
 signal comes from is a session-level decision that the engine then
 inherits, which is why this can sit beside the backend rather than
 inside it. The one exception is channel selection, which has to bounce
 the engine and therefore lives in `AudioKitBackend`.

 ## Why inputs are a route question, not a device question

 iOS does not hand an app a list of microphones to open. It routes one
 input into the session, and `setPreferredInput` asks for a different
 one; if the request cannot be honoured — the port was unplugged a
 moment ago — the system keeps what it had. So every call here reads the
 route back afterwards rather than assuming it took.

 ## The empty list

 `availableInputs` is nil for a playback-only session, which reads as "no
 microphones attached" when it actually means "this session was never
 asked to record". The caller is told to configure for recording first
 rather than shown an empty picker.
 */
final class AudioInputs {
  /// Fired on every route change, with the payload the bridge emits.
  var onRouteChange: (([String: Any]) -> Void)?

  private var observer: NSObjectProtocol?

  init() {
    observer = NotificationCenter.default.addObserver(
      forName: AVAudioSession.routeChangeNotification,
      object: AVAudioSession.sharedInstance(),
      queue: nil
    ) { [weak self] notification in
      self?.handleRouteChange(notification)
    }
  }

  deinit {
    if let observer {
      NotificationCenter.default.removeObserver(observer)
    }
  }

  // MARK: - Enumeration

  func list() -> [[String: Any]] {
    let session = AVAudioSession.sharedInstance()
    let selected = Set(session.currentRoute.inputs.map(\.uid))
    return (session.availableInputs ?? []).map { port in
      describe(port, isSelected: selected.contains(port.uid))
    }
  }

  private func describe(
    _ port: AVAudioSessionPortDescription,
    isSelected: Bool
  ) -> [String: Any] {
    [
      "id": port.uid,
      "name": port.portName,
      "kind": Self.kind(for: port.portType),
      "portType": port.portType.rawValue,
      "channelCount": port.channels?.count ?? 0,
      "isSelected": isSelected,
      "dataSources": (port.dataSources ?? []).map(\.dataSourceName),
      "selectedDataSource": port.selectedDataSource?.dataSourceName ?? "",
    ]
  }

  /**
   Map a port type onto one of the schema's input kinds.

   The exotic professional-interface ports — FireWire, Thunderbolt, AVB,
   PCI — are matched on their raw strings rather than their enum cases,
   because which of those constants the iOS SDK declares has moved
   between releases while the string values have not. They all mean the
   same thing to a musician anyway: something is plugged in that is not
   a phone microphone.
   */
  static func kind(for portType: AVAudioSession.Port) -> String {
    switch portType {
    case .builtInMic: return "builtInMic"
    case .headsetMic: return "headsetMic"
    case .usbAudio: return "audioInterface"
    case .bluetoothHFP: return "bluetooth"
    case .lineIn: return "lineIn"
    case .carAudio: return "carAudio"
    default: break
    }

    switch portType.rawValue {
    case "FireWireAudio", "Thunderbolt", "AVB", "PCI", "DisplayPort":
      return "audioInterface"
    case "Virtual", "ContinuityMicrophone":
      return "virtual"
    default:
      return "unknown"
    }
  }

  // MARK: - Selection

  func select(inputId: String) throws {
    let session = AVAudioSession.sharedInstance()
    guard
      let port = (session.availableInputs ?? []).first(where: {
        $0.uid == inputId
      })
    else {
      throw AudioEffectsError.inputNotFound(inputId)
    }
    do {
      try session.setPreferredInput(port)
    } catch {
      throw AudioEffectsError.inputFailed(
        "select the input '\(port.portName)'", error)
    }
  }

  func selectDataSource(named name: String) throws {
    let session = AVAudioSession.sharedInstance()
    guard let port = session.currentRoute.inputs.first else {
      throw AudioEffectsError.microphoneUnavailable
    }
    guard
      let source = (port.dataSources ?? []).first(where: {
        $0.dataSourceName == name
      })
    else {
      throw AudioEffectsError.inputDataSourceNotFound(name)
    }
    do {
      // Set on the port, not the session: a port description's data
      // sources belong to that port, and the session-level setter only
      // works for the port it has already routed.
      try port.setPreferredDataSource(source)
    } catch {
      throw AudioEffectsError.inputFailed(
        "select the input position '\(name)'", error)
    }
  }

  /// Channels the currently routed input offers, for range checking.
  var currentChannelCount: Int {
    AVAudioSession.sharedInstance().currentRoute.inputs.first?.channels?.count
      ?? 0
  }

  // MARK: - Gain

  /// -1 rather than 0 when gain cannot be read: 0 is a valid gain.
  func inputGain() -> Float {
    let session = AVAudioSession.sharedInstance()
    return session.isInputGainSettable ? session.inputGain : -1
  }

  func setInputGain(_ gain: Float) throws {
    let session = AVAudioSession.sharedInstance()
    guard session.isInputGainSettable else {
      throw AudioEffectsError.inputGainFixed
    }
    do {
      try session.setInputGain(min(max(gain, 0), 1))
    } catch {
      throw AudioEffectsError.inputFailed("set the input gain", error)
    }
  }

  // MARK: - Latency

  /**
   Measured round trip, in milliseconds.

   Input latency plus output latency plus one buffer. This is the figure
   that decides whether live input is playable, and it is worth
   measuring rather than inferring from the port type: the same USB
   interface reports very different numbers depending on the buffer the
   session actually granted, which is not always the one that was asked
   for.
   */
  func roundTripLatencyMs() -> Double {
    let session = AVAudioSession.sharedInstance()
    let seconds =
      session.inputLatency + session.outputLatency + session.ioBufferDuration
    return seconds * 1000
  }

  // MARK: - Route changes

  private func handleRouteChange(_ notification: Notification) {
    let session = AVAudioSession.sharedInstance()
    let input = session.currentRoute.inputs.first
    let reasonValue =
      notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
    let reason = AVAudioSession.RouteChangeReason(
      rawValue: reasonValue ?? .max)

    onRouteChange?([
      "reason": Self.name(for: reason),
      "outputPort": session.currentRoute.outputs.first?.portType.rawValue
        ?? "Unknown",
      "inputId": input?.uid ?? "",
      "inputName": input?.portName ?? "",
      "inputKind": input.map { Self.kind(for: $0.portType) } ?? "",
      "inputChannelCount": input?.channels?.count ?? 0,
    ])
  }

  private static func name(
    for reason: AVAudioSession.RouteChangeReason?
  ) -> String {
    switch reason {
    case .newDeviceAvailable: return "newDeviceAvailable"
    case .oldDeviceUnavailable: return "oldDeviceUnavailable"
    case .categoryChange: return "categoryChange"
    case .override: return "override"
    case .wakeFromSleep: return "wakeFromSleep"
    case .noSuitableRouteForCategory: return "noSuitableRouteForCategory"
    case .routeConfigurationChange: return "routeConfigurationChange"
    default: return "unknown"
    }
  }
}
