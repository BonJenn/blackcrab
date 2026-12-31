// Isolated Mac preview. This harness has no workspace, service or provider session.
import AppKit

@main
final class LivePreviewApp: NSObject, NSApplicationDelegate {
  @MainActor static func main() {
    let app = NSApplication.shared
    let owner = LivePreviewApp()
    app.delegate = owner
    app.setActivationPolicy(.regular)
    withExtendedLifetime(owner) { app.run() }
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    let menu = NSMenu()
    let title = menu.addItem(withTitle: "Preview", action: nil, keyEquivalent: "")
    let appMenu = NSMenu()
    appMenu.addItem(
      withTitle: "Quit Blackcrab Live Preview", action: #selector(NSApplication.terminate(_:)),
      keyEquivalent: "q")
    title.submenu = appMenu
    let edit = menu.addItem(withTitle: "Edit", action: nil, keyEquivalent: "")
    let editMenu = NSMenu(title: "Edit")
    editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    editMenu.addItem(
      withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    edit.submenu = editMenu
    NSApp.mainMenu = menu
    installLiveMenu()
    showBlackcrabLive()
    if CommandLine.arguments.contains("--check-panel") {
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
        guard let panel = NSApp.windows.first(where: { $0.title == "Blackcrab Live" }) as? NSPanel,
          panel.isVisible, panel.isFloatingPanel, let view = panel.contentView,
          view.bounds.width >= 400, view.bounds.height >= 600
        else { exit(1) }
        print("Visible floating panel", view.bounds.size)
        NSApp.terminate(nil)
      }
    }
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
