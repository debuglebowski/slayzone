import ExpoModulesCore
import Foundation
import SherpaOnnxC

/// C strings that live as long as this object (sherpa-onnx copies its config on create).
final class CStrings {
  private var owned: [UnsafeMutablePointer<CChar>] = []

  func c(_ s: String) -> UnsafePointer<CChar> {
    let p = strdup(s)!
    owned.append(p)
    return UnsafePointer(p)
  }

  deinit {
    for p in owned { free(p) }
  }
}

struct SherpaError: Error, CustomStringConvertible {
  let description: String
}

private func requireFile(_ path: String) throws {
  guard FileManager.default.fileExists(atPath: path) else {
    throw SherpaError(description: "Voice model file missing: \((path as NSString).lastPathComponent)")
  }
}

// MARK: - VAD

/// sherpa-onnx's Silero voice activity detector. Called synchronously from JS per 32 ms
/// window — cheap; the segmenting logic is the shared TypeScript `SileroVad`.
final class VadObject: SharedObject {
  private let vad: OpaquePointer

  init(
    model: String, threshold: Float, minSilence: Float, minSpeech: Float, maxSpeech: Float,
    windowSize: Int32, sampleRate: Int32, bufferSeconds: Float
  ) throws {
    try requireFile(model)
    let strings = CStrings()
    var config = SherpaOnnxVadModelConfig()
    config.silero_vad.model = strings.c(model)
    config.silero_vad.threshold = threshold
    config.silero_vad.min_silence_duration = minSilence
    config.silero_vad.min_speech_duration = minSpeech
    config.silero_vad.max_speech_duration = maxSpeech
    config.silero_vad.window_size = windowSize
    config.sample_rate = sampleRate
    config.num_threads = 1
    config.provider = strings.c("cpu")
    guard let vad = SherpaOnnxCreateVoiceActivityDetector(&config, bufferSeconds) else {
      throw SherpaError(description: "Could not load the voice activity model")
    }
    self.vad = vad
    super.init()
  }

  deinit {
    SherpaOnnxDestroyVoiceActivityDetector(vad)
  }

  func accept(_ samples: UnsafePointer<Float>, count: Int) {
    SherpaOnnxVoiceActivityDetectorAcceptWaveform(vad, samples, Int32(count))
  }

  var isEmpty: Bool { SherpaOnnxVoiceActivityDetectorEmpty(vad) != 0 }
  var isDetected: Bool { SherpaOnnxVoiceActivityDetectorDetected(vad) != 0 }
  func pop() { SherpaOnnxVoiceActivityDetectorPop(vad) }
  func reset() { SherpaOnnxVoiceActivityDetectorReset(vad) }

  /// The oldest finished segment: its start (stream sample index) and its samples (a copy).
  func front() -> (start: Double, samples: Data)? {
    guard let seg = SherpaOnnxVoiceActivityDetectorFront(vad) else { return nil }
    defer { SherpaOnnxDestroySpeechSegment(seg) }
    let n = Int(seg.pointee.n)
    guard n > 0, let samples = seg.pointee.samples else { return (Double(seg.pointee.start), Data()) }
    return (Double(seg.pointee.start), Data(bytes: samples, count: n * MemoryLayout<Float>.size))
  }
}

// MARK: - STT

/// An offline recognizer (Parakeet TDT, NeMo transducer). Decodes on its own serial queue.
final class RecognizerObject: SharedObject {
  private let recognizer: OpaquePointer
  let queue = DispatchQueue(label: "zone.slay.voice.stt", qos: .userInitiated)

  init(encoder: String, decoder: String, joiner: String, tokens: String, threads: Int32) throws {
    for p in [encoder, decoder, joiner, tokens] { try requireFile(p) }
    let strings = CStrings()
    var config = SherpaOnnxOfflineRecognizerConfig()
    config.feat_config.sample_rate = 16000
    config.feat_config.feature_dim = 80
    config.model_config.transducer.encoder = strings.c(encoder)
    config.model_config.transducer.decoder = strings.c(decoder)
    config.model_config.transducer.joiner = strings.c(joiner)
    config.model_config.tokens = strings.c(tokens)
    config.model_config.num_threads = threads
    config.model_config.provider = strings.c("cpu")
    config.model_config.model_type = strings.c("nemo_transducer")
    // modified_beam_search on TDT drops / hallucinates text (k2-fsa/sherpa-onnx#3267).
    config.decoding_method = strings.c("greedy_search")
    guard let rec = SherpaOnnxCreateOfflineRecognizer(&config) else {
      throw SherpaError(description: "Could not load the speech recognition model")
    }
    recognizer = rec
    super.init()
  }

  deinit {
    SherpaOnnxDestroyOfflineRecognizer(recognizer)
  }

  /// Text of `samples` (mono float PCM at `sampleRate`). Call on `queue`.
  func decode(_ samples: [Float], sampleRate: Int32) -> String {
    guard !samples.isEmpty, let stream = SherpaOnnxCreateOfflineStream(recognizer) else {
      return ""
    }
    defer { SherpaOnnxDestroyOfflineStream(stream) }
    samples.withUnsafeBufferPointer { buf in
      SherpaOnnxAcceptWaveformOffline(stream, sampleRate, buf.baseAddress, Int32(buf.count))
    }
    SherpaOnnxDecodeOfflineStream(recognizer, stream)
    guard let result = SherpaOnnxGetOfflineStreamResult(stream) else { return "" }
    defer { SherpaOnnxDestroyOfflineRecognizerResult(result) }
    guard let text = result.pointee.text else { return "" }
    return String(cString: text)
  }
}

// MARK: - TTS

/// A stop request for the synthesis in flight (read by sherpa-onnx's progress callback).
final class CancelFlag {
  var cancelled = false
}

/// An offline TTS (Pocket, Supertonic or Kokoro). Synthesizes on its own serial queue.
final class TtsObject: SharedObject {
  private let tts: OpaquePointer
  private let reference: [Float]
  private let referenceRate: Int32
  let sampleRate: Int32
  let queue = DispatchQueue(label: "zone.slay.voice.tts", qos: .userInitiated)
  private var current = CancelFlag()
  private let lock = NSLock()

  /// `kind`: "pocket" | "supertonic" | "kokoro"; `files`: that model's paths by role.
  init(kind: String, files: [String: String], threads: Int32) throws {
    for (_, p) in files { try requireFile(p) }
    let strings = CStrings()
    var config = SherpaOnnxOfflineTtsConfig()
    config.model.num_threads = threads
    config.model.provider = strings.c("cpu")
    config.max_num_sentences = 1
    func f(_ key: String) throws -> UnsafePointer<CChar> {
      guard let p = files[key] else { throw SherpaError(description: "TTS config: no \(key)") }
      return strings.c(p)
    }
    switch kind {
    case "pocket":
      config.model.pocket.lm_flow = try f("lmFlow")
      config.model.pocket.lm_main = try f("lmMain")
      config.model.pocket.encoder = try f("encoder")
      config.model.pocket.decoder = try f("decoder")
      config.model.pocket.text_conditioner = try f("textConditioner")
      config.model.pocket.vocab_json = try f("vocabJson")
      config.model.pocket.token_scores_json = try f("tokenScoresJson")
    case "supertonic":
      config.model.supertonic.duration_predictor = try f("durationPredictor")
      config.model.supertonic.text_encoder = try f("textEncoder")
      config.model.supertonic.vector_estimator = try f("vectorEstimator")
      config.model.supertonic.vocoder = try f("vocoder")
      config.model.supertonic.tts_json = try f("ttsJson")
      config.model.supertonic.unicode_indexer = try f("unicodeIndexer")
      config.model.supertonic.voice_style = try f("voiceStyle")
    case "kokoro":
      config.model.kokoro.model = try f("model")
      config.model.kokoro.voices = try f("voices")
      config.model.kokoro.tokens = try f("tokens")
      config.model.kokoro.lexicon = try f("lexicon")
      config.model.kokoro.length_scale = 1.0
    default:
      throw SherpaError(description: "Unknown TTS model: \(kind)")
    }
    guard let tts = SherpaOnnxCreateOfflineTts(&config) else {
      throw SherpaError(description: "Could not load the voice model")
    }
    self.tts = tts
    sampleRate = SherpaOnnxOfflineTtsSampleRate(tts)
    // Pocket clones a voice from a reference clip.
    if kind == "pocket", let wavPath = files["referenceWav"], let wave = SherpaOnnxReadWave(wavPath) {
      reference = Array(UnsafeBufferPointer(start: wave.pointee.samples, count: Int(wave.pointee.num_samples)))
      referenceRate = wave.pointee.sample_rate
      SherpaOnnxFreeWave(wave)
    } else {
      reference = []
      referenceRate = 0
    }
    super.init()
  }

  deinit {
    SherpaOnnxDestroyOfflineTts(tts)
  }

  /// Stop the synthesis in flight (between chunks).
  func cancel() {
    lock.lock()
    current.cancelled = true
    lock.unlock()
  }

  /// PCM of `text` (nil when cancelled). Call on `queue`.
  func generate(_ text: String, sid: Int32, speed: Float) -> Data? {
    let flag = CancelFlag()
    lock.lock()
    current = flag
    lock.unlock()
    var gen = SherpaOnnxGenerationConfig()
    gen.sid = sid
    gen.speed = speed
    gen.silence_scale = 0.2
    let audio: UnsafePointer<SherpaOnnxGeneratedAudio>? = reference.withUnsafeBufferPointer { ref in
      if !ref.isEmpty {
        gen.reference_audio = ref.baseAddress
        gen.reference_audio_len = Int32(ref.count)
        gen.reference_sample_rate = referenceRate
      }
      let arg = Unmanaged.passUnretained(flag).toOpaque()
      return text.withCString { cText in
        SherpaOnnxOfflineTtsGenerateWithConfig(
          tts, cText, &gen,
          { _, _, _, arg in
            // Returning 0 stops generation.
            guard let arg else { return 1 }
            return Unmanaged<CancelFlag>.fromOpaque(arg).takeUnretainedValue().cancelled ? 0 : 1
          }, arg)
      }
    }
    guard let audio else { return nil }
    defer { SherpaOnnxDestroyOfflineTtsGeneratedAudio(audio) }
    if flag.cancelled { return nil }
    let n = Int(audio.pointee.n)
    guard n > 0, let samples = audio.pointee.samples else { return Data() }
    return Data(bytes: samples, count: n * MemoryLayout<Float>.size)
  }
}
