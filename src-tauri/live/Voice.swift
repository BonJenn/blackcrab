import AVFoundation
import Speech

@available(macOS 14, *)
@MainActor protocol LiveAudio: AnyObject {
  func stop()
  func speak(_ text: String, finished: @escaping (Bool) -> Void)
  func listen(update: @escaping (String) -> Void, ended: @escaping (Bool) -> Void) async
}

@available(macOS 14, *)
@MainActor final class LiveVoice: NSObject, LiveAudio, AVSpeechSynthesizerDelegate {
  private var engine: AVAudioEngine?
  private var task: SFSpeechRecognitionTask?
  private var epoch = UUID()
  private var speaker: AVSpeechSynthesizer?
  private var completion: ((Bool) -> Void)?

  func stop() {
    epoch = UUID()
    completion = nil
    speaker?.delegate = nil
    speaker?.stopSpeaking(at: .immediate)
    speaker = nil
    engine?.stop()
    engine?.inputNode.removeTap(onBus: 0)
    engine = nil
    task?.cancel()
    task = nil
  }

  func speak(_ text: String, finished: @escaping (Bool) -> Void) {
    stop()
    let output = AVSpeechSynthesizer()
    speaker = output
    completion = finished
    output.delegate = self
    output.speak(AVSpeechUtterance(string: text))
  }

  nonisolated func speechSynthesizer(
    _ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance
  ) {
    Task { @MainActor [weak self] in self?.complete(synthesizer, success: true) }
  }

  nonisolated func speechSynthesizer(
    _ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance
  ) {
    Task { @MainActor [weak self] in self?.complete(synthesizer, success: false) }
  }

  private func complete(_ output: AVSpeechSynthesizer, success: Bool) {
    guard speaker === output else { return }
    let finished = completion
    completion = nil
    speaker = nil
    finished?(success)
  }

  func listen(update: @escaping (String) -> Void, ended: @escaping (Bool) -> Void) async {
    stop()
    let id = epoch
    guard await AVCaptureDevice.requestAccess(for: .audio), id == epoch else {
      if id == epoch { ended(false) }
      return
    }
    let permission = await withCheckedContinuation { continuation in
      SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0) }
    }
    guard id == epoch else { return }
    guard permission == .authorized, let recognizer = SFSpeechRecognizer(),
      recognizer.isAvailable, recognizer.supportsOnDeviceRecognition
    else {
      ended(false)
      return
    }
    let audio = AVAudioEngine()
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = true
    let input = audio.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.channelCount > 0, format.sampleRate > 0 else {
      ended(false)
      return
    }
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
      request.append(buffer)
    }
    engine = audio
    do { try audio.start() } catch {
      stop()
      ended(false)
      return
    }
    task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      Task { @MainActor in
        guard let self, self.epoch == id else { return }
        if let result { update(result.bestTranscription.formattedString) }
        // The update may have stopped Live or started a different turn.
        guard self.epoch == id else { return }
        if error != nil || result?.isFinal == true {
          self.stop()
          ended(error == nil)
        }
      }
    }
  }
}
