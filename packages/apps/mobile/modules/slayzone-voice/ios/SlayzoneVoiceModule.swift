import ExpoModulesCore
import Foundation

/// Mono float PCM sent as the bytes of a Float32Array (a `Uint8Array` view: copied into
/// `Data` on the JS thread, so background work never touches JS memory).
private func floats(_ data: Data) -> [Float] {
  let n = data.count / MemoryLayout<Float>.size
  return data.withUnsafeBytes { raw in
    Array(UnsafeBufferPointer(start: raw.baseAddress?.assumingMemoryBound(to: Float.self), count: n))
  }
}

/// A running extraction's stop flag (read by the C extractor between blocks). Heap
/// memory with a stable address: the extractor reads it while JS writes it.
private final class ExtractJob {
  let cancel = UnsafeMutablePointer<Int32>.allocate(capacity: 1)

  init() {
    cancel.initialize(to: 0)
  }

  deinit {
    cancel.deallocate()
  }
}

/**
 The phone's voice engine primitives over sherpa-onnx (its official iOS xcframework,
 the same 2.0.1 as desktop): Silero VAD, the Parakeet recognizer, the local TTS voices,
 and the model installer's `.tar.bz2` extraction. The conversation logic is the shared
 TypeScript (`@slayzone/voice/shared`); this is only the native compute.
 */
public final class SlayzoneVoiceModule: Module {
  private let extractQueue = DispatchQueue(label: "zone.slay.voice.extract", qos: .utility)
  private var jobs: [String: ExtractJob] = [:]
  private let jobsLock = NSLock()

  public func definition() -> ModuleDefinition {
    Name("SlayzoneVoice")

    /// Extract `archive` into the existing folder `dest` (paths, not URLs).
    AsyncFunction("extractTarBz2") { (archive: String, dest: String, jobId: String, promise: Promise) in
      let job = ExtractJob()
      self.jobsLock.lock()
      self.jobs[jobId] = job
      self.jobsLock.unlock()
      self.extractQueue.async {
        var err = [CChar](repeating: 0, count: 512)
        let rc = slz_extract_tar_bz2(archive, dest, job.cancel, &err, err.count)
        self.jobsLock.lock()
        self.jobs[jobId] = nil
        self.jobsLock.unlock()
        switch rc {
        case 0: promise.resolve(nil)
        case -2: promise.reject("ERR_CANCELLED", "Cancelled")
        default: promise.reject("ERR_EXTRACT", String(cString: err))
        }
      }
    }

    Function("cancelExtract") { (jobId: String) in
      self.jobsLock.lock()
      self.jobs[jobId]?.cancel.pointee = 1
      self.jobsLock.unlock()
    }

    /// Models are re-downloadable: keep them out of iCloud / device backups.
    Function("excludeFromBackup") { (path: String) in
      var url = URL(fileURLWithPath: path)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try url.setResourceValues(values)
    }

    /// Threads per model: STT and TTS may run at the same time (barge-in during synthesis).
    Constant("defaultThreads") {
      max(1, min(4, ProcessInfo.processInfo.activeProcessorCount / 2))
    }

    Class(VadObject.self) {
      Constructor {
        (model: String, threshold: Double, minSilence: Double, minSpeech: Double,
         maxSpeech: Double, windowSize: Int, sampleRate: Int, bufferSeconds: Double) -> VadObject in
        try VadObject(
          model: model, threshold: Float(threshold), minSilence: Float(minSilence),
          minSpeech: Float(minSpeech), maxSpeech: Float(maxSpeech), windowSize: Int32(windowSize),
          sampleRate: Int32(sampleRate), bufferSeconds: Float(bufferSeconds))
      }
      Function("acceptWaveform") { (vad: VadObject, samples: Float32Array) in
        vad.accept(UnsafePointer(samples.rawPointer.assumingMemoryBound(to: Float.self)), count: samples.length)
      }
      Function("isEmpty") { (vad: VadObject) in vad.isEmpty }
      Function("isDetected") { (vad: VadObject) in vad.isDetected }
      Function("pop") { (vad: VadObject) in vad.pop() }
      Function("reset") { (vad: VadObject) in vad.reset() }
      /// The oldest segment's start (stream sample index); -1 when there is none.
      Function("frontStart") { (vad: VadObject) -> Double in vad.front()?.start ?? -1 }
      /// The oldest segment's samples (Float32 bytes, as a Uint8Array).
      Function("frontSamples") { (vad: VadObject) -> Data in
        vad.front()?.samples ?? Data()
      }
    }

    Class(RecognizerObject.self) {
      AsyncFunction("decode") { (rec: RecognizerObject, pcm: Data, sampleRate: Int, promise: Promise) in
        let samples = floats(pcm)
        rec.queue.async {
          promise.resolve(rec.decode(samples, sampleRate: Int32(sampleRate)))
        }
      }
    }

    /// Load Parakeet (seconds): on a background queue.
    AsyncFunction("createRecognizer") {
      (encoder: String, decoder: String, joiner: String, tokens: String, threads: Int) -> RecognizerObject in
      try RecognizerObject(
        encoder: encoder, decoder: decoder, joiner: joiner, tokens: tokens, threads: Int32(threads))
    }

    Class(TtsObject.self) {
      Property("sampleRate") { (tts: TtsObject) in Int(tts.sampleRate) }
      /// Resolves with the PCM (Float32 bytes, as a Uint8Array), or null when cancelled.
      AsyncFunction("generate") { (tts: TtsObject, text: String, sid: Int, speed: Double, promise: Promise) in
        tts.queue.async {
          promise.resolve(tts.generate(text, sid: Int32(sid), speed: Float(speed)))
        }
      }
      Function("cancel") { (tts: TtsObject) in tts.cancel() }
    }

    AsyncFunction("createTts") { (kind: String, files: [String: String], threads: Int) -> TtsObject in
      try TtsObject(kind: kind, files: files, threads: Int32(threads))
    }
  }
}
