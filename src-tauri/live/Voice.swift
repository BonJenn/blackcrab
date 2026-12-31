import AVFoundation
import Speech

@available(macOS 14, *)
@MainActor final class LiveVoice {
  private var engine: AVAudioEngine?
  private var task: SFSpeechRecognitionTask?
  private var epoch = UUID()
  private let speaker = AVSpeechSynthesizer()

  func stop() {
    epoch = UUID()
    speaker.stopSpeaking(at: .immediate)
    engine?.stop()
    engine?.inputNode.removeTap(onBus: 0)
    engine = nil
    task?.cancel()
    task = nil
  }

  func speak(_ text: String) {
    guard engine == nil else { return }
    speaker.stopSpeaking(at: .immediate)
    speaker.speak(AVSpeechUtterance(string: text))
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
        if error != nil || result?.isFinal == true {
          self.stop()
          ended(error == nil)
        }
      }
    }
  }
}
