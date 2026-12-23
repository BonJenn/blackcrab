import AppKit
import SwiftUI

// A brief, click-through pointer. Its window is excluded from single-window capture.
@available(macOS 14, *)
@MainActor final class LiveMarker {
  private var panel: NSPanel?
  func clear() {
    panel?.orderOut(nil)
    panel = nil
  }

  func show(_ point: CGPoint, window: SharedWindow) {
    clear()
    guard window.owner.isActive, let height = NSScreen.screens.first?.frame.height else { return }
    let frame = window.window.frame
    let center = CGPoint(
      x: frame.minX + frame.width * point.x, y: height - frame.minY - frame.height * point.y)
    let overlay = NSPanel(
      contentRect: CGRect(x: center.x - 22, y: center.y - 22, width: 44, height: 44),
      styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    overlay.isOpaque = false
    overlay.backgroundColor = .clear
    overlay.ignoresMouseEvents = true
    overlay.hidesOnDeactivate = false
    overlay.level = .floating
    overlay.contentView = NSHostingView(
      rootView: Circle().stroke(.orange, lineWidth: 4).shadow(radius: 2).padding(6))
    panel = overlay
    overlay.orderFrontRegardless()
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self, weak overlay] in
      if self?.panel === overlay { self?.clear() }
    }
  }
}
