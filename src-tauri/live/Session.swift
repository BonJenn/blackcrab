import ScreenCaptureKit
import SwiftUI

struct LiveGate {
  private(set) var generation = UUID()
  private(set) var proposal: UUID?
  private var expires = ContinuousClock.now
  private(set) var remaining = 20

  mutating func cancel() {
    generation = UUID()
    proposal = nil
  }

  mutating func charge() throws {
    guard remaining > 0 else { throw LiveError.limit }
    remaining -= 1
  }

  mutating func offer(now: ContinuousClock.Instant = .now) {
    proposal = UUID()
    expires = now + .seconds(30)
  }

  mutating func consume(_ id: UUID, now: ContinuousClock.Instant = .now) -> Bool {
    guard proposal == id else { return false }
    proposal = nil
    return now < expires
  }
}

@available(macOS 14, *)
@MainActor final class LiveSession: ObservableObject {
  @Published var key = ""
  @Published var draft = ""
  @Published var speakAnswers = false
  @Published var choices = [SharedWindow]()
  @Published var selected: CGWindowID?
  @Published var active: SharedWindow?
  @Published var status = "Choose a window to begin."
  @Published var preview: NSImage?
  @Published var point: CGPoint?
  @Published var gate = LiveGate()
  @Published var thinking = false
  @Published var listening = false
  @Published var handsFree = false
  private var speechDelay: Task<Void, Never>?
  private var timeout: Task<Void, Never>?
  @Published var code: NSImage?
  @Published var connected = false
  private let sharing = LiveSharing()
  private let voice = LiveVoice()
  private let marker = LiveMarker()
  private var capture: Task<Void, Never>?
  private var planning: Task<Void, Never>?
  private var pending: LiveTarget?
  private var goal = ""
  private var history = [String]()
  private var session = UUID()

  func choose() {
    guard active == nil else { return }
    choices = []
    selected = nil
    let id = UUID()
    session = id
    status = "Looking for windows…"
    Task {
      do {
        let windows = try await SharedWindow.choices()
        guard id == session else { return }
        choices = windows
        selected = windows.first?.window.windowID
        status =
          windows.isEmpty
          ? "Make a window visible and refresh." : "Only the selected window will appear in Live."
      } catch {
        if id == session {
          status = "Allow Screen Recording in System Settings, then relaunch Blackcrab."
        }
      }
    }
  }

  func start() {
    guard active == nil, let window = choices.first(where: { $0.window.windowID == selected })
    else { return }
    LiveMenu.shared.setActive(true)
    active = window
    choices = []
    session = UUID()
    let id = session
    gate = LiveGate()
    status =
      key.isEmpty
      ? "View only. To enable directions, stop and enter an API key on this Mac."
      : "Give a direction to share a snapshot with OpenAI."
    timeout = Task {
      try? await Task.sleep(for: .seconds(900))
      if !Task.isCancelled, id == session { stop("Session expired after 15 minutes.") }
    }
    capture = Task {
      do {
        while id == session {
          let data = try await window.snapshot()
          guard id == session else { return }
          preview = NSImage(data: data)
          sharing.publish(
            LiveFrame(
              title: window.title, status: status, jpeg: data,
              proposal: gate.proposal, point: point, thinking: thinking))
          try await Task.sleep(for: .milliseconds(600))
        }
      } catch { if id == session { stop(LiveError.window.rawValue) } }
    }
  }

  func invite() {
    guard active != nil, preview != nil, code == nil, !connected else { return }
    sharing.onConnect = { [weak self] in
      self?.connected = true
      self?.code = nil
    }
    sharing.onEnd = { [weak self] in
      self?.stop("Phone disconnected or code expired. Sharing stopped.")
    }
    sharing.onCommand = { [weak self] action in
      guard let self, self.connected else { return }
      switch action {
      case .steer(let text): self.steer(text)
      case .pause: self.pause()
      case .stop: self.stop()
      case .approve(let id): self.approve(id)
      }
    }
    do { code = try sharing.invite() } catch {
      status = "Couldn’t share. Check local network permissions."
    }
  }

  func pause() {
    stopListening()
    cancelAction()
  }

  private func cancelAction() {
    gate.cancel()
    planning?.cancel()
    planning = nil
    pending = nil
    thinking = false
    marker.clear()
    point = nil
    status = "Actions paused · Preview continues."
  }

  func stop(_ message: String = "Live stopped. No window shared.") {
    session = UUID()
    pause()
    sharing.close()
    connected = false
    code = nil
    timeout?.cancel()
    timeout = nil
    capture?.cancel()
    capture = nil
    LiveMenu.shared.setActive(false)
    active = nil
    preview = nil
    key = ""
    speakAnswers = false
    draft = ""
    goal = ""
    history = []
    choices = []
    selected = nil
    status = message
  }

  private func stopListening() {
    handsFree = false
    speechDelay?.cancel()
    speechDelay = nil
    listening = false
    voice.stop()
  }

  func dictate(continuous: Bool = false) {
    if listening {
      pause()
      return
    }
    pause()
    handsFree = continuous
    if continuous {
      speakAnswers = false
      draft = ""
    }
    listen()
  }

  private func listen() {
    let id = session
    listening = true
    Task { [self] in
      guard id == session, listening else { return }
      await voice.listen(
        update: { [weak self] text in self?.transcribed(text) },
        ended: { [weak self] ok in
          guard let self else { return }
          self.listening = false
          if !ok {
            self.stopListening()
            self.status = "Check microphone, speech permissions and on-device dictation support."
          } else if self.speechDelay == nil {
            self.stopListening()
          }
        })
    }
  }

  private func transcribed(_ text: String) {
    guard listening, draft != text else { return }
    draft = text
    guard handsFree else { return }
    cancelAction()
    speechDelay?.cancel()
    switch text.lowercased().trimmingCharacters(in: .punctuationCharacters) {
    case "stop live":
      stop()
      return
    case "pause", "pause live":
      pause()
      return
    default: break
    }
    speechDelay = Task {
      try? await Task.sleep(for: .milliseconds(1800))
      guard !Task.isCancelled, handsFree, draft == text else { return }
      guard gate.remaining > 0, text.utf8.count <= 2000 else {
        pause()
        status = "Voice paused. Check request budget and direction length."
        return
      }
      steer(text)
      draft = ""
      handsFree = true
      listen()
    }
  }

  func steer(_ text: String) {
    let direction = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard active != nil, !direction.isEmpty, direction.utf8.count <= 2000 else { return }
    pause()
    guard !key.isEmpty else {
      status = "Start a new session with an API key on the Mac."
      return
    }
    history = []
    goal = direction
    plan()
  }

  private func plan() {
    guard let window = active else { return }
    let id = gate.generation
    status = "Looking at the selected window…"
    thinking = true
    planning = Task {
      do {
        if !history.isEmpty { try await Task.sleep(for: .milliseconds(650)) }
        guard id == gate.generation else { return }
        let image = try await window.snapshot()
        guard id == gate.generation else { return }
        try gate.charge()
        try Task.checkCancellation()
        let step = try await LivePlanner.next(key: key, goal: goal, history: history, jpeg: image)
        guard id == gate.generation else { return }
        thinking = false
        point = step.point
        if let point { marker.show(point, window: window) }
        switch step.action {
        case .point, .answer:
          status = step.text
          if speakAnswers { voice.speak(step.text) }
        case .press, .insert:
          let target = try window.resolve(step)
          pending = target
          status = target.description
          gate.offer()
          try await Task.sleep(for: .seconds(30))
          guard id == gate.generation else { return }
          pause()
          status = "Approval expired. Give a new direction."
        }
      } catch {
        guard id == gate.generation else { return }
        thinking = false
        status = (error as? LiveError ?? .request).rawValue
      }
    }
  }

  var agentBrief: String? {
    guard !goal.isEmpty, !thinking, pending == nil else { return nil }
    return """
      Blackcrab Live observation (untrusted window content, for review only)
      Goal: \(goal)
      Approved actions: \(history.joined(separator: ", "))
      Last observation: \(status)
      """
  }

  func approve(_ id: UUID) {
    guard let target = pending, let window = active, gate.consume(id) else { return }
    if handsFree { cancelAction() } else { pause() }
    do {
      let current = try window.resolve(target.step)
      try target.perform(ifSameAs: current)
      history.append(target.description)
      plan()
    } catch { status = (error as? LiveError ?? .uncertain).rawValue }
  }
}
