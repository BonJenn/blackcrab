import AVFoundation
import ExpoModulesCore
import UIKit

// Uses the shared Expo audio-session owner. Only audible speech runs in the
// background. A short UIKit task lets an in-flight transcript or reply finish
// when the recorder stops. Expiration never starts playback or a new request.
public final class BlackcrabSpeechModule: Module {
    public func definition() -> ModuleDefinition {
        Name("BlackcrabSpeech")
        Events("onVoiceInterrupted", "onVoiceExpired", "onVoiceStarted")
        let driver = SpeechDriver()

        OnCreate { [weak self] in
            driver.onStart = { id in
                self?.sendEvent("onVoiceStarted", ["id": id])
            }
            driver.observe {
                self?.sendEvent("onVoiceInterrupted")
            }
        }
        AsyncFunction("speak") { (id: String, text: String, promise: Promise) in
            driver.speak(id: id, text: text, promise: promise)
        }.runOnQueue(.main)
        AsyncFunction("stop") { (id: String) in
            driver.stop(id: id)
        }.runOnQueue(.main)
        AsyncFunction("beginCompletion") { [weak self] (id: String) in
            driver.begin(id: id) {
                self?.sendEvent("onVoiceExpired", ["id": id])
            }
        }.runOnQueue(.main)
        AsyncFunction("endCompletion") { (id: String) in
            driver.end(id: id)
        }.runOnQueue(.main)
        OnDestroy {
            DispatchQueue.main.async { driver.close() }
        }
    }
}

private final class SpeechDriver: NSObject, AVSpeechSynthesizerDelegate {
    private lazy var synthesizer: AVSpeechSynthesizer = {
        let speaker = AVSpeechSynthesizer()
        speaker.usesApplicationAudioSession = true
        speaker.delegate = self
        return speaker
    }()
    private var current: (id: String, utterance: AVSpeechUtterance, promise: Promise)?
    var onStart: ((String) -> Void)?
    private var tasks: [String: UIBackgroundTaskIdentifier] = [:]
    private var observers: [NSObjectProtocol] = []

    func observe(interrupted: @escaping () -> Void) {
        let center = NotificationCenter.default
        for name in [AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification] {
            let token = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
                guard let self else { return }
                let interruption = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
                let route = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
                guard interruption == AVAudioSession.InterruptionType.began.rawValue ||
                      route == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
                if let id = current?.id { stop(id: id) }
                interrupted()
            }
            observers.append(token)
        }
    }

    func begin(id: String, expired: @escaping () -> Void) {
        guard tasks[id] == nil else { return }
        let task = UIApplication.shared.beginBackgroundTask(withName: "Finish voice turn") { [weak self] in
            self?.end(id: id)
            expired()
        }
        if task == .invalid { expired() } else { tasks[id] = task }
    }

    func end(id: String) {
        if let task = tasks.removeValue(forKey: id) {
            UIApplication.shared.endBackgroundTask(task)
        }
    }

    func speak(id: String, text: String, promise: Promise) {
        if let previous = current?.id { stop(id: previous) }
        guard !text.isEmpty && text.count <= 4000 else { promise.resolve(false); return }
        let utterance = AVSpeechUtterance(string: text)
        current = (id, utterance, promise)
        synthesizer.speak(utterance)
    }

    func stop(id: String) {
        guard let pending = current, pending.id == id else { return }
        current = nil
        synthesizer.stopSpeaking(at: .immediate)
        pending.promise.resolve(false)
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let pending = self.current, pending.utterance === utterance else { return }
            self.onStart?(pending.id)
        }
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        finish(utterance, completed: true)
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        finish(utterance, completed: false)
    }

    private func finish(_ utterance: AVSpeechUtterance, completed: Bool) {
        DispatchQueue.main.async { [weak self] in
            guard let pending = self?.current, pending.utterance === utterance else { return }
            self?.current = nil
            pending.promise.resolve(completed)
        }
    }

    func close() {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers.removeAll()
        if let id = current?.id { stop(id: id) }
        for id in Array(tasks.keys) { end(id: id) }
    }
}
