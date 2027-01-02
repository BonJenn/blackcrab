import AppKit
import SwiftUI

@available(macOS 14, *)
private struct LivePanel: View {
  @ObservedObject var live: LiveSession
  @State private var confirmPair = false
  @State private var confirmVoice = false
  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack {
        Image(systemName: "waveform.circle.fill").font(.title).foregroundStyle(.teal)
        Text("Blackcrab Live").font(.title2.bold())
        Spacer()
        if live.active != nil {
          Button("Stop Live", role: .destructive) { live.stop() }
            .buttonStyle(.borderedProminent).tint(.red).keyboardShortcut(.escape, modifiers: [])
        }
      }
      if let window = live.active {
        HStack {
          Label(
            live.connected ? "Sharing with phone" : "Window preview",
            systemImage: live.connected ? "iphone" : "macwindow"
          ).foregroundStyle(.secondary)
          Spacer()
          if live.speaking {
            Label("Speaking", systemImage: "speaker.wave.2.fill").foregroundStyle(.teal)
          } else if live.listening {
            Label("Listening", systemImage: "mic.fill").foregroundStyle(.red)
          }
        }
        Text(window.title).lineLimit(1).font(.headline)
        if let code = live.code {
          Image(nsImage: code).interpolation(.none).resizable().scaledToFit().padding(12)
            .background(.white)
            .frame(maxWidth: .infinity, maxHeight: 230)
          Text(
            "Scan in Blackcrab → Settings → Blackcrab Live. Keep this code private. Expires in 60 seconds."
          )
        } else if let image = live.preview {
          LivePreview(image: Image(nsImage: image), point: live.point)
            .frame(maxWidth: .infinity, maxHeight: 225)
        }
        HStack {
          if live.thinking { ProgressView().controlSize(.small) }
          ScrollView {
            Text(live.status).textSelection(.enabled).frame(
              maxWidth: .infinity, alignment: .leading)
          }
          .frame(minHeight: 50, maxHeight: 90)
        }
        if let proposal = live.gate.proposal {
          HStack {
            Button("Allow once") { live.approve(proposal) }.buttonStyle(.borderedProminent)
            Button("Reject") { live.pause() }
            Text("Expires in 30s").foregroundStyle(.secondary)
          }
        }
        if !live.key.isEmpty {
          HStack {
            TextField("Give a direction…", text: $live.draft, axis: .vertical).lineLimit(1...3)
              .disabled(live.handsFree || live.listening)
            let voiceActive = live.listening || live.speaking || live.handsFree
            Button {
              live.dictate()
            } label: {
              Image(systemName: voiceActive ? "stop.circle.fill" : "mic")
            }.accessibilityLabel(voiceActive ? "Stop voice" : "Dictate direction")
          }.controlSize(.large)
          HStack {
            Button("Send to OpenAI") {
              live.steer(live.draft)
              live.draft = ""
            }
            .disabled(
              live.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                || live.draft.utf8.count > 2000)
            Button("Pause") { live.pause() }
            Spacer()
            Text("\(live.gate.remaining) requests left").font(.caption)
          }
          HStack {
            Button(live.handsFree ? "End hands-free" : "Hands-free…") {
              if live.handsFree { live.pause() } else { confirmVoice = true }
            }.disabled((live.listening || live.speaking || !live.draft.isEmpty) && !live.handsFree)
              .help("Send or clear any draft before starting hands-free mode.").alert(
              "Send spoken directions automatically?", isPresented: $confirmVoice
            ) {
              Button("Start listening") { live.dictate(continuous: true) }
              Button("Cancel", role: .cancel) {}
            } message: {
              Text(
                "When the transcript stops changing for 1.8 seconds, Live sends it and a window snapshot to OpenAI. Nearby voices can trigger paid requests. The mic pauses during spoken replies and resumes afterward. Use Stop Live to end the session. Actions still require approval."
              )
            }
            Toggle("Read aloud", isOn: $live.speakAnswers)
              .help("Speak answers on this Mac. Hands-free listening pauses during playback.")
            Spacer()
            if let brief = live.agentBrief {
              Button("Copy brief") {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(brief, forType: .string)
              }.help("Copy this goal and result for a Codex or Claude thread")
            }
          }
        }
        if !live.connected && live.code == nil && live.preview != nil {
          Button("Pair iPhone or iPad…") { confirmPair = true }
            .alert("Share this window?", isPresented: $confirmPair) {
              Button("Create one-time code") { live.invite() }
              Button("Cancel", role: .cancel) {}
            } message: {
              Text(
                "Anyone who scans the code can see this window, send paid API requests if enabled, and approve actions until you stop Live."
              )
            }
        }
      } else {
        Text("Work with one Mac window").font(.headline)
        Text(
          "Live shows a local preview. Keep passwords and private information out of the window. Only pair a trusted device."
        )
        Button(live.choices.isEmpty ? "Find windows…" : "Refresh windows") { live.choose() }
        if !live.choices.isEmpty {
          Picker("Window", selection: $live.selected) {
            ForEach(live.choices, id: \.window.windowID) { item in
              Text(item.title).tag(Optional(item.window.windowID))
            }
          }
        }
        SecureField("OpenAI API key · optional for view only", text: $live.key).controlSize(.large)
        Text(
          "Directions send a snapshot, your request and prior actions to OpenAI. Each approved action requests another step. Up to 20 billed requests per session. The key is cleared on Stop."
        )
        .foregroundStyle(.secondary)
        Text("Allow Accessibility to press buttons or insert text. Live asks before each action.")
        Button("Check Accessibility") {
          let options = ["AXTrustedCheckOptionPrompt": true] as CFDictionary
          live.status =
            AXIsProcessTrustedWithOptions(options)
            ? "Accessibility allowed." : LiveError.permission.rawValue
        }
        Text(live.status).foregroundStyle(.secondary)
        Spacer()
        Button("Start Live") { live.start() }.buttonStyle(.borderedProminent).controlSize(.large)
          .disabled(live.selected == nil)
      }
    }.padding(20).frame(width: 424, height: 650, alignment: .topLeading)
      .onChange(of: live.active?.window.windowID) { _, _ in
        confirmPair = false
        confirmVoice = false
      }
  }
}

@available(macOS 14, *)
@MainActor private final class PanelOwner: NSObject, NSWindowDelegate {
  static let shared = PanelOwner()
  let live = LiveSession()
  let panel = NSPanel(
    contentRect: NSRect(x: 0, y: 0, width: 424, height: 650),
    styleMask: [.titled, .closable, .utilityWindow], backing: .buffered, defer: false)
  override init() {
    super.init()
    panel.title = "Blackcrab Live"
    panel.isReleasedWhenClosed = false
    panel.hidesOnDeactivate = false
    panel.isFloatingPanel = true
    panel.level = .floating
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    panel.delegate = self
    panel.contentView = NSHostingView(rootView: LivePanel(live: live))
    panel.center()
    DistributedNotificationCenter.default().addObserver(
      self, selector: #selector(end),
      name: NSNotification.Name("com.apple.screenIsLocked"), object: nil)
    for notification in [
      NSWorkspace.sessionDidResignActiveNotification, NSWorkspace.willSleepNotification,
      NSWorkspace.screensDidSleepNotification,
    ] {
      NSWorkspace.shared.notificationCenter.addObserver(
        self, selector: #selector(end), name: notification, object: nil)
    }
  }
  @objc func end() { live.stop() }
  func windowWillClose(_ notification: Notification) { end() }
}

@_cdecl("blackcrab_show_live")
public func showBlackcrabLive() {
  DispatchQueue.main.async {
    if #available(macOS 14, *) {
      NSApp.activate()
      PanelOwner.shared.panel.makeKeyAndOrderFront(nil)
    } else {
      let alert = NSAlert()
      alert.messageText = "Blackcrab Live requires macOS 14 or later."
      alert.runModal()
    }
  }
}

// Keep Live reachable while the separate Electron workspace owns the application menu.
@available(macOS 14, *)
@MainActor final class LiveMenu: NSObject {
  static let shared = LiveMenu()
  private let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
  private let stopItem = NSMenuItem(title: "Stop Live", action: #selector(end), keyEquivalent: "")
  override init() {
    super.init()
    let menu = NSMenu()
    let open = NSMenuItem(title: "Open Blackcrab Live…", action: #selector(show), keyEquivalent: "")
    open.target = self
    stopItem.target = self
    menu.addItem(open)
    menu.addItem(stopItem)
    item.menu = menu
    setActive(false)
  }
  func setActive(_ active: Bool) {
    stopItem.isHidden = !active
    item.button?.image = NSImage(
      systemSymbolName: active ? "record.circle.fill" : "waveform.circle",
      accessibilityDescription: "Blackcrab Live")
    item.button?.title = active ? " Live" : ""
    item.button?.toolTip = active ? "Blackcrab Live is sharing a window preview" : "Blackcrab Live"
  }
  @objc private func show() { showBlackcrabLive() }
  @objc private func end() { PanelOwner.shared.end() }
}

@_cdecl("blackcrab_install_live_menu")
public func installLiveMenu() {
  DispatchQueue.main.async {
    if #available(macOS 14, *) { _ = LiveMenu.shared }
  }
}
