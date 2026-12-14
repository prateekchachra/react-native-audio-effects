package com.audioeffects

import com.audioeffects.backend.AudioBackend
import com.audioeffects.backend.AudioEffectsException
import com.audioeffects.backend.KlarinetBackend
import com.audioeffects.backend.ParamChange
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.module.annotations.ReactModule
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

/**
 * TurboModule entry point for Android.
 *
 * Marshals between React's types and [AudioBackend] and does nothing else.
 * All audio work lives behind that interface — see
 * `backend/AudioBackend.kt` for why the Klarinet dependency is kept at
 * arm's length.
 */
@ReactModule(name = AudioEffectsModule.NAME)
class AudioEffectsModule(reactContext: ReactApplicationContext) :
  NativeAudioEffectsSpec(reactContext) {

  companion object {
    const val NAME = NativeAudioEffectsSpec.NAME
  }

  private val backend: AudioBackend = KlarinetBackend(reactContext)

  /**
   * Promise-returning calls run here rather than on the JS thread: decoding
   * and transcoding a file takes long enough to drop frames.
   */
  private val worker = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "rn-audio-effects")
  }

  init {
    backend.onLevels = { sourceId, peakL, peakR, rmsL, rmsR ->
      emitOnLevels(
        Arguments.createMap().apply {
          putInt("sourceId", sourceId)
          putDouble("peakLeft", peakL.toDouble())
          putDouble("peakRight", peakR.toDouble())
          putDouble("rmsLeft", rmsL.toDouble())
          putDouble("rmsRight", rmsR.toDouble())
        }
      )
    }

    backend.onProgress = { sourceId, positionSec, durationSec, isPlaying ->
      emitOnProgress(
        Arguments.createMap().apply {
          putInt("sourceId", sourceId)
          putDouble("positionSec", positionSec)
          putDouble("durationSec", durationSec)
          putBoolean("isPlaying", isPlaying)
        }
      )
    }

    backend.onError = { code, message, sourceId ->
      emitOnError(
        Arguments.createMap().apply {
          putString("code", code)
          putString("message", message)
          putInt("sourceId", sourceId)
        }
      )
    }
  }

  override fun invalidate() {
    // Without this a reload leaves the previous engine holding the audio
    // device, so engines stack up and playback never stops.
    runCatching { backend.teardown() }
    worker.shutdown()
    super.invalidate()
  }

  // --------------------------------------------------------------- helpers

  /** Run on the worker and settle the promise, mapping typed errors. */
  private fun async(promise: Promise, work: () -> Any?) {
    worker.execute {
      try {
        promise.resolve(work())
      } catch (error: AudioEffectsException) {
        promise.reject(error.code, error.message, error)
      } catch (error: Throwable) {
        promise.reject("AUDIO_EFFECTS_ERROR", error.message, error)
      }
    }
  }

  // ---------------------------------------------------------------- engine

  override fun configure(options: ReadableMap, promise: Promise) = async(promise) {
    backend.configure(
      sampleRate = options.takeIntOrNull("sampleRate"),
      bufferFrames = options.takeIntOrNull("bufferFrames"),
    )
    // The `category` option is iOS-only (AVAudioSession) and is ignored here.
    null
  }

  override fun start(promise: Promise) = async(promise) { backend.start(); null }

  override fun stop(promise: Promise) = async(promise) { backend.stop(); null }

  override fun teardown(promise: Promise) = async(promise) {
    backend.teardown()
    null
  }

  // --------------------------------------------------------------- sources

  override fun loadFile(uri: String, promise: Promise) = async(promise) {
    val loaded = backend.loadFile(uri)
    Arguments.createMap().apply {
      putInt("sourceId", loaded.sourceId)
      putDouble("durationSec", loaded.durationSec)
      putInt("sampleRate", loaded.sampleRate)
      putInt("channelCount", loaded.channelCount)
      putArray(
        "peaks",
        Arguments.createArray().apply {
          loaded.peaks.forEach { pushDouble(it.toDouble()) }
        }
      )
    } as WritableMap
  }

  override fun createOscillator(
    waveform: String,
    options: ReadableMap,
    promise: Promise,
  ) = async(promise) {
    backend.createOscillator(
      waveform = waveform,
      frequency = options.takeDoubleOrNull("frequency")?.toFloat() ?: 440f,
      amplitude = options.takeDoubleOrNull("amplitude")?.toFloat() ?: 0.5f,
      antialias = options.takeBooleanOrNull("antialias") ?: true,
    )
  }

  override fun releaseSource(sourceId: Double, promise: Promise) = async(promise) {
    backend.releaseSource(sourceId.toInt())
    null
  }

  override fun playSource(sourceId: Double, loop: Boolean, promise: Promise) =
    async(promise) {
      backend.play(sourceId.toInt(), loop)
      null
    }

  override fun pauseSource(sourceId: Double, promise: Promise) = async(promise) {
    backend.pause(sourceId.toInt())
    null
  }

  override fun stopSource(sourceId: Double, promise: Promise) = async(promise) {
    backend.stopSource(sourceId.toInt())
    null
  }

  override fun seekSource(sourceId: Double, positionSec: Double, promise: Promise) =
    async(promise) {
      backend.seek(sourceId.toInt(), positionSec)
      null
    }

  override fun setSourceVolume(sourceId: Double, volume: Double) {
    backend.setSourceVolume(sourceId.toInt(), volume.toFloat())
  }

  override fun setSourcePan(sourceId: Double, pan: Double) {
    backend.setSourcePan(sourceId.toInt(), pan.toFloat())
  }

  override fun setOscillatorParameter(sourceId: Double, key: String, value: Double) {
    backend.setOscillatorParameter(sourceId.toInt(), key, value.toFloat())
  }

  override fun setEnvelopeParameter(sourceId: Double, key: String, value: Double) {
    backend.setEnvelopeParameter(sourceId.toInt(), key, value.toFloat())
  }

  override fun gateSource(sourceId: Double, on: Boolean) {
    backend.gate(sourceId.toInt(), on)
  }

  // --------------------------------------------------------------- effects

  override fun createEffect(sourceId: Double, type: String, promise: Promise) =
    async(promise) {
      backend.createEffect(sourceId.toInt(), type)
    }

  override fun removeEffect(effectId: Double, promise: Promise) = async(promise) {
    backend.removeEffect(effectId.toInt())
    null
  }

  override fun reorderChain(
    sourceId: Double,
    effectIds: ReadableArray,
    promise: Promise,
  ) = async(promise) {
    val ids = (0 until effectIds.size()).map { effectIds.getDouble(it).toInt() }
    backend.reorderChain(sourceId.toInt(), ids)
    null
  }

  override fun setEffectEnabled(effectId: Double, enabled: Boolean) {
    backend.setEffectEnabled(effectId.toInt(), enabled)
  }

  // ------------------------------------------------------------ parameters

  override fun setParameter(effectId: Double, key: String, value: Double) {
    backend.setParameter(effectId.toInt(), key, value.toFloat())
  }

  override fun setParameters(changes: ReadableArray) {
    val parsed = (0 until changes.size()).mapNotNull { index ->
      val entry = changes.getMap(index) ?: return@mapNotNull null
      val effectId = entry.takeIntOrNull("effectId") ?: return@mapNotNull null
      val key = entry.getString("key") ?: return@mapNotNull null
      val value = entry.takeDoubleOrNull("value") ?: return@mapNotNull null
      ParamChange(effectId, key, value.toFloat())
    }
    backend.setParameters(parsed)
  }

  override fun getParameter(effectId: Double, key: String): Double =
    backend.getParameter(effectId.toInt(), key).toDouble()

  // ---------------------------------------------------------- capabilities

  override fun getCapabilitiesJSON(): String {
    // JSON rather than a struct because codegen cannot express a map with
    // dynamic keys. Read once at startup, so the parse cost is irrelevant.
    val effects = JSONObject()
    backend.effectCapabilities().forEach { (type, keys) ->
      effects.put(type, JSONArray(keys))
    }
    return JSONObject()
      .put("effects", effects)
      .put("generators", JSONArray(backend.generatorCapabilities()))
      .toString()
  }

  // -------------------------------------------------------------- metering

  override fun setMeteringEnabled(enabled: Boolean, intervalMs: Double) {
    backend.setMeteringEnabled(enabled, intervalMs)
  }

  override fun getOutputRoute(): String {
    // Android has no live input here yet, so nothing consults this for a
    // feedback decision. Honest rather than guessed: the caller treats an
    // unknown route as unsafe to monitor, which is the right default.
    return "Unknown"
  }

  override fun createMicrophone(promise: Promise) {
    // Present and rejecting for the same reason the MIDI methods are: an
    // absent TurboModule method is a crash, not a missing feature.
    promise.reject(
      "MICROPHONE_UNAVAILABLE",
      "Live microphone input is not implemented on Android yet. It is " +
        "available on iOS.",
    )
  }

  /**
   * Pitch detection is iOS-only for now.
   *
   * A no-op rather than a rejection, because the spec declares it
   * synchronous `void` and there is nothing to reject into. An app that
   * turns it on simply never receives `onPitch`, which is the same
   * shape as a source that is silent.
   */
  override fun setPitchEnabled(enabled: Boolean, intervalMs: Double) = Unit

  // ------------------------------------------------------------- sampler
  //
  // Klarinet has no sampler, and building one means writing voice
  // allocation and resampling against Oboe -- a real piece of DSP rather
  // than a mapping table, so it is not stubbed here pretending to be
  // close. Present and rejecting for the reason the MIDI methods are: a
  // missing TurboModule method is a crash, not a missing feature.
  //
  // The note events are the awkward part: they are synchronous `void` in
  // the spec, so they cannot reject. They do nothing, which is safe only
  // because `createSampler` already refused -- there is no way to hold a
  // sampler id on this platform, so nothing can reach them with a real one.

  override fun createSampler(options: ReadableMap, promise: Promise) {
    promise.reject("EFFECT_UNAVAILABLE", SAMPLER_UNSUPPORTED_MESSAGE)
  }

  override fun loadSamplerSample(
    sourceId: Double,
    uri: String,
    options: ReadableMap,
    promise: Promise,
  ) {
    promise.reject("EFFECT_UNAVAILABLE", SAMPLER_UNSUPPORTED_MESSAGE)
  }

  override fun samplerNoteOn(sourceId: Double, note: Double, velocity: Double) = Unit

  override fun samplerNoteOff(sourceId: Double, note: Double) = Unit

  override fun samplerAllNotesOff(sourceId: Double) = Unit

  // -------------------------------------------------------------- inputs
  //
  // Input routing follows live input, which iOS has and this does not yet.
  // Present and rejecting for the reason the MIDI methods are: a missing
  // TurboModule method is a crash rather than a missing feature.
  //
  // When Android capture does land, most of this is `AudioManager`:
  // `getDevices(GET_DEVICES_INPUTS)` enumerates and classifies ports,
  // `AudioRecord.setPreferredDevice` selects one, and
  // `AudioDeviceCallback` replaces the route-change notification. There is
  // no equivalent of `setInputGain` — Android has never let an app set
  // hardware input gain — so that one stays a rejection.

  override fun listAudioInputs(promise: Promise) {
    // An empty list rather than a rejection: a picker that shows "no
    // inputs" is correct here, since none can be opened.
    promise.resolve(Arguments.createArray())
  }

  override fun selectAudioInput(inputId: String, promise: Promise) {
    promise.reject("INPUT_UNAVAILABLE", INPUT_UNSUPPORTED_MESSAGE)
  }

  override fun selectInputDataSource(name: String, promise: Promise) {
    promise.reject("INPUT_UNAVAILABLE", INPUT_UNSUPPORTED_MESSAGE)
  }

  override fun selectInputChannel(channel: Double, promise: Promise) {
    promise.reject("INPUT_UNAVAILABLE", INPUT_UNSUPPORTED_MESSAGE)
  }

  override fun getInputGain(): Double {
    // -1 means "cannot be read", which is the truth; 0 would read as
    // silence.
    return -1.0
  }

  override fun setInputGain(gain: Double, promise: Promise) {
    promise.reject("INPUT_GAIN_FIXED", INPUT_GAIN_MESSAGE)
  }

  override fun getRoundTripLatencyMs(): Double {
    // Klarinet reports no latency figure and Oboe's is not reachable from
    // here, so this would be a guess. Zero is the documented "unknown".
    return 0.0
  }

  // ---------------------------------------------------------------- midi
  //
  // Not yet implemented here. Android has the pieces — `android.media.midi`
  // has covered USB and BLE controllers since API 23, well under this
  // library's floor of 24 — but the iOS side shipped first and this is
  // being built behind it.
  //
  // These are present and rejecting rather than absent on purpose. A
  // TurboModule method that does not exist is not a missing feature, it is
  // a crash the moment anything calls it, so an app running the same
  // JavaScript on both platforms would die here rather than find out that
  // MIDI is unavailable. `MIDI_UNSUPPORTED` is something a caller can
  // actually branch on, and `listMidiDevices` answering with an empty list
  // means a device picker shows "no devices" instead of an error.

  override fun setMidiEnabled(enabled: Boolean, promise: Promise) {
    if (!enabled) {
      // Disabling something that was never enabled is not a failure.
      promise.resolve(null)
      return
    }
    promise.reject("MIDI_UNSUPPORTED", MIDI_UNSUPPORTED_MESSAGE)
  }

  override fun listMidiDevices(promise: Promise) {
    promise.resolve(Arguments.createArray())
  }

  override fun connectMidiDevice(deviceId: String, promise: Promise) {
    promise.reject("MIDI_UNSUPPORTED", MIDI_UNSUPPORTED_MESSAGE)
  }

  override fun disconnectMidiDevice(deviceId: String, promise: Promise) {
    // Nothing can be connected, so there is nothing to fail at.
    promise.resolve(null)
  }

  override fun presentBluetoothMidiPairing(promise: Promise) {
    promise.reject("MIDI_UNSUPPORTED", MIDI_UNSUPPORTED_MESSAGE)
  }
}

private const val SAMPLER_UNSUPPORTED_MESSAGE =
  "The sampler is not implemented on Android yet. Klarinet has no sampler, " +
    "so it needs voice allocation and resampling written against Oboe. It " +
    "is available on iOS."

private const val INPUT_UNSUPPORTED_MESSAGE =
  "Choosing an audio input is not implemented on Android yet, because live " +
    "input is not either. It is available on iOS."

private const val INPUT_GAIN_MESSAGE =
  "Android does not let an app set hardware input gain."

private const val MIDI_UNSUPPORTED_MESSAGE =
  "MIDI input is not implemented on Android yet. It is available on iOS; " +
    "check the platform before enabling it, or getCapabilities() for what " +
    "this build supports."

// ReadableMap throws rather than returning null for a missing key, so these
// keep the call sites free of hasKey checks.
private fun ReadableMap.takeIntOrNull(key: String): Int? =
  if (hasKey(key) && !isNull(key)) getDouble(key).toInt() else null

private fun ReadableMap.takeDoubleOrNull(key: String): Double? =
  if (hasKey(key) && !isNull(key)) getDouble(key) else null

private fun ReadableMap.takeBooleanOrNull(key: String): Boolean? =
  if (hasKey(key) && !isNull(key)) getBoolean(key) else null
