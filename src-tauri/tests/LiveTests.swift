import Foundation
import Network

@main struct LiveTests {
  @MainActor static func main() async throws {
    if #available(macOS 14, *) { try await voiceTurns() }
    var gate = LiveGate()
    let generation = gate.generation
    gate.offer()
    let retired = gate.proposal!
    gate.cancel()
    precondition(generation != gate.generation && !gate.consume(retired))
    let now = ContinuousClock.now
    gate.offer(now: now)
    precondition(!gate.consume(gate.proposal!, now: now + .seconds(30)))
    gate.offer()
    let id = gate.proposal!
    precondition(!gate.consume(retired) && gate.consume(id) && !gate.consume(id))
    for _ in 0..<20 { try gate.charge() }
    do {
      try gate.charge()
      fatalError("Over budget")
    } catch LiveError.limit {}

    let input = #"{"action":"press","x":250,"y":750,"text":"Help"}"#
    let body = try JSONSerialization.data(withJSONObject: [
      "status": "completed",
      "output": [
        ["type": "message", "content": [["type": "output_text", "text": input]]]
      ],
    ])
    let result = try LivePlanner.decode(body)
    precondition(result.point == CGPoint(x: 0.25, y: 0.75))
    for bad in ["press": "shell", "250": "1000", "750": "-1", "Help": ""] {
      let bytes = Data(input.replacingOccurrences(of: bad.key, with: bad.value).utf8)
      do {
        _ = try LiveStep.parse(bytes)
        fatalError("Invalid step allowed")
      } catch LiveError.invalid {}
    }
    let request = try LivePlanner.request(
      key: "fixture-only", goal: "Find help", history: [], jpeg: Data([1]))
    let payload = try JSONSerialization.jsonObject(with: request.httpBody!) as! [String: Any]
    precondition(payload["store"] as? Bool == false && request.url?.host == "api.openai.com")
    precondition(!String(decoding: request.httpBody!, as: UTF8.self).contains("fixture-only"))
    let invitation = LiveInvitation()
    let encoded = String(decoding: try JSONEncoder().encode(invitation), as: UTF8.self)
    precondition(LiveInvitation.scan(encoded)?.key == invitation.key)
    precondition(LiveInvitation.scan("{}") == nil)
    print("PASS approval lifecycle, budget, model protocol, invitation validation")
    try await exchange(invitation, id: id, matching: false)
    try await exchange(invitation, id: id, matching: true)
  }

  @available(macOS 14, *)
  @MainActor final class AudioFixture: LiveAudio {
    var heard: ((String) -> Void)?
    var ended: ((Bool) -> Void)?
    var playback: ((Bool) -> Void)?
    var answers = [String]()
    var starts = 0

    func listen(update: @escaping (String) -> Void, ended: @escaping (Bool) -> Void) async {
      precondition(playback == nil && heard == nil, "Unexpected microphone overlap")
      starts += 1
      heard = update
      self.ended = ended
    }

    func speak(_ text: String, finished: @escaping (Bool) -> Void) {
      precondition(heard == nil && playback == nil, "Unexpected playback overlap")
      answers.append(text)
      playback = finished
    }

    func stop() {
      heard = nil
      ended = nil
      playback = nil
    }

    func waitForInput() async throws {
      for _ in 0..<200 where heard == nil { try await Task.sleep(for: .milliseconds(10)) }
      precondition(heard != nil, "Voice did not start listening")
    }
  }

  @available(macOS 14, *)
  @MainActor static func voiceTurns() async throws {
    let audio = AudioFixture()
    let live = LiveSession(voice: audio)
    live.key = "fixture-only"
    live.draft = "Find"
    live.dictate(continuous: true)
    precondition(!live.handsFree && live.draft == "Find")
    live.dictate()
    try await audio.waitForInput()
    audio.heard?("the se")
    audio.heard?("the search field")
    precondition(live.draft == "Find the search field")
    live.dictate()
    precondition(!live.listening && audio.heard == nil)
    live.draft = ""
    live.readAnswer("Silent by default")
    precondition(audio.answers.isEmpty)

    live.speakAnswers = true
    live.dictate(continuous: true)
    try await audio.waitForInput()
    let staleTranscript = audio.heard!
    let staleFailure = audio.ended!
    live.readAnswer("At the top")
    precondition(live.speaking && live.handsFree && !live.listening)
    precondition(audio.answers == ["At the top"])
    staleTranscript("Listen to this")
    staleFailure(false)
    precondition(live.speaking && live.draft.isEmpty)
    let done = audio.playback!
    audio.playback = nil
    done(true)
    precondition(!live.listening)
    try await audio.waitForInput()
    precondition(live.listening && live.handsFree && !live.speaking)
    done(false)
    staleTranscript("Do not send")
    precondition(live.listening && live.draft.isEmpty)
    live.gate.offer()
    audio.heard?(" Pause Live! ")
    precondition(!live.handsFree && live.gate.proposal == nil && live.draft.isEmpty)

    live.dictate(continuous: true)
    try await audio.waitForInput()
    live.readAnswer("Play once")
    let canceled = audio.playback!
    let starts = audio.starts
    canceled(true)
    live.pause()
    canceled(true)
    try await Task.sleep(for: .milliseconds(500))
    precondition(audio.starts == starts && !live.listening && !live.speaking)

    live.dictate(continuous: true)
    try await audio.waitForInput()
    live.readAnswer("Interrupt me")
    live.speakAnswers = false
    precondition(!live.handsFree && !live.speaking && audio.playback == nil)
    live.speakAnswers = true
    live.dictate(continuous: true)
    try await audio.waitForInput()
    live.readAnswer("Interrupted by system")
    audio.playback?(false)
    precondition(!live.handsFree && !live.listening && !live.speaking)
    live.dictate(continuous: true)
    try await audio.waitForInput()
    audio.ended?(false)
    precondition(!live.handsFree && !live.listening)
    print("PASS Live draft preservation, opt-in playback, turn taking and cancellation")
  }

  @MainActor static func exchange(_ invitation: LiveInvitation, id: UUID, matching: Bool)
    async throws
  {
    let parameters = invitation.parameters
    parameters.requiredInterfaceType = .loopback
    let server = try NWListener(using: parameters)
    let fixture = LiveFrame(
      title: "QA", status: "Review", jpeg: Data(repeating: 42, count: 120000),
      proposal: id, point: CGPoint(x: 0.25, y: 0.75), thinking: false)
    let pair = Pair()
    server.newConnectionHandler = { connection in
      Task { @MainActor in
        let host = LiveWire<LiveCommand, LiveFrame>(connection, limit: 16000)
        pair.host = host
        host.onClose = { pair.rejected = !pair.finished }
        host.onReady = { host.send(fixture) }
        host.onMessage = { command in
          precondition(command == .approve(id))
          pair.finished = true
        }
        host.start()
      }
    }
    server.stateUpdateHandler = { state in
      guard case .ready = state, let port = server.port else { return }
      Task { @MainActor in
        let client = LiveWire<LiveFrame, LiveCommand>(
          NWConnection(
            host: "127.0.0.1", port: port,
            using: matching ? invitation.parameters : LiveInvitation().parameters), limit: 4_000_000
        )
        pair.client = client
        client.onClose = { pair.rejected = !pair.finished }
        client.onMessage = { frame in
          precondition(matching, "Unexpected frame without the invitation key")
          precondition(frame.jpeg == fixture.jpeg && frame.proposal == id)
          client.send(.approve(id))
        }
        client.start()
      }
    }
    server.start(queue: .main)
    for _ in 0..<100 where !pair.finished && !pair.rejected {
      try await Task.sleep(for: .milliseconds(100))
    }
    let rejected = pair.rejected
    server.cancel()
    pair.host?.close()
    pair.client?.close()
    if !matching {
      precondition(rejected && !pair.finished)
      print("PASS wrong invitation rejected")
      return
    }
    guard pair.finished else {
      print("FAIL encrypted loopback timed out")
      exit(1)
    }
    print("PASS encrypted loopback preview and scoped approval")
  }
  @MainActor final class Pair {
    var finished = false
    var rejected = false
    var host: LiveWire<LiveCommand, LiveFrame>?
    var client: LiveWire<LiveFrame, LiveCommand>?
  }
}
