import AppKit
import ScreenCaptureKit

@available(macOS 14, *)
struct SharedWindow {
  let window: SCWindow
  let owner: NSRunningApplication
  let title: String

  static func choices() async throws -> [SharedWindow] {
    let content = try await SCShareableContent.excludingDesktopWindows(
      true, onScreenWindowsOnly: true)
    return content.windows.compactMap { window in
      guard let app = window.owningApplication, app.processID != getpid(), window.windowLayer == 0,
        window.frame.width >= 100, window.frame.height >= 60,
        let owner = NSRunningApplication(processIdentifier: app.processID),
        owner.activationPolicy == .regular
      else { return nil }
      return Self(
        window: window, owner: owner,
        title: app.applicationName + " · " + (window.title ?? "Window"))
    }
  }

  // ScreenCaptureKit excludes other apps even when they overlap our selected window.
  func snapshot() async throws -> Data {
    guard !owner.isTerminated else { throw LiveError.window }
    let filter = SCContentFilter(desktopIndependentWindow: window)
    let config = SCStreamConfiguration()
    let size = filter.contentRect.size
    let scale = min(1.5, 1440 / max(1, size.width, size.height))
    config.width = max(1, Int(size.width * scale))
    config.height = max(1, Int(size.height * scale))
    config.showsCursor = false
    config.ignoreShadowsSingleWindow = true
    let image = try await SCScreenshotManager.captureImage(
      contentFilter: filter, configuration: config)
    guard !owner.isTerminated,
      let data = NSBitmapImageRep(cgImage: image).representation(
        using: .jpeg,
        properties: [.compressionFactor: 0.75])
    else { throw LiveError.window }
    return data
  }

  func resolve(_ step: LiveStep) throws -> LiveTarget {
    guard AXIsProcessTrusted() else { throw LiveError.permission }
    guard !owner.isTerminated, let p = step.point,
      let entries = CGWindowListCopyWindowInfo(
        [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]
    else { throw LiveError.window }
    let pid = owner.processIdentifier
    let frame = window.frame
    let hit = CGPoint(x: frame.minX + p.x * frame.width, y: frame.minY + p.y * frame.height)
    let matching = entries.filter { row in
      guard row[kCGWindowOwnerPID as String] as? pid_t == pid,
        let bounds = row[kCGWindowBounds as String] as? NSDictionary,
        let rect = CGRect(dictionaryRepresentation: bounds)
      else { return false }
      return rect.contains(hit)
    }
    guard matching.count == 1,
      matching[0][kCGWindowNumber as String] as? CGWindowID == window.windowID,
      let bounds = matching[0][kCGWindowBounds as String] as? NSDictionary,
      CGRect(dictionaryRepresentation: bounds) == frame
    else { throw LiveError.changed }
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.35)
    var found: AXUIElement?
    guard AXUIElementCopyElementAtPosition(app, Float(hit.x), Float(hit.y), &found) == .success,
      let element = found
    else { throw LiveError.target }
    AXUIElementSetMessagingTimeout(element, 0.35)
    var elementPID: pid_t = 0
    guard AXUIElementGetPid(element, &elementPID) == .success, elementPID == pid else {
      throw LiveError.target
    }
    return try LiveTarget(element, step: step, window: frame)
  }
}

private func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else {
    return nil
  }
  return value
}

private func rect(_ element: AXUIElement) -> CGRect? {
  var origin = CGPoint.zero
  var size = CGSize.zero
  guard let p = attribute(element, kAXPositionAttribute),
    let s = attribute(element, kAXSizeAttribute),
    CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID(),
    AXValueGetValue(p as! AXValue, .cgPoint, &origin),
    AXValueGetValue(s as! AXValue, .cgSize, &size)
  else { return nil }
  return CGRect(origin: origin, size: size)
}

struct LiveTarget {
  let element: AXUIElement
  let label: String
  let bounds: CGRect
  let role: String
  let prior: String?
  let selection: CFRange?
  let step: LiveStep

  init(_ element: AXUIElement, step: LiveStep, window: CGRect) throws {
    guard let parent = attribute(element, kAXWindowAttribute),
      CFGetTypeID(parent) == AXUIElementGetTypeID(),
      rect(parent as! AXUIElement) == window, let bounds = rect(element), window.intersects(bounds),
      attribute(element, kAXEnabledAttribute) as? Bool == true,
      let role = attribute(element, kAXRoleAttribute) as? String
    else { throw LiveError.target }
    self.element = element
    self.bounds = bounds
    self.role = role
    self.step = step
    label =
      [kAXTitleAttribute, kAXDescriptionAttribute, kAXPlaceholderValueAttribute]
      .compactMap { attribute(element, $0) as? String }.first(where: { !$0.isEmpty }) ?? ""
    guard label.utf8.count <= 400,
      !label.unicodeScalars.contains(where: {
        $0.properties.isBidiControl || CharacterSet.controlCharacters.contains($0)
      })
    else { throw LiveError.target }
    switch step.action {
    case .press:
      guard [kAXButtonRole, kAXCheckBoxRole, kAXRadioButtonRole, "AXLink"].contains(role),
        !label.isEmpty, label.count <= 120
      else { throw LiveError.target }
      prior = (attribute(element, kAXValueAttribute) as? NSNumber)?.stringValue
      selection = nil
    case .insert:
      var writable: DarwinBoolean = false
      var range = CFRange()
      guard [kAXTextFieldRole, kAXTextAreaRole].contains(role),
        attribute(element, kAXSubroleAttribute) as? String != kAXSecureTextFieldSubrole,
        let value = attribute(element, kAXValueAttribute) as? String, value.utf8.count <= 100_000,
        let raw = attribute(element, kAXSelectedTextRangeAttribute),
        CFGetTypeID(raw) == AXValueGetTypeID(),
        AXValueGetValue(raw as! AXValue, .cfRange, &range), range.length == 0,
        AXUIElementIsAttributeSettable(element, kAXSelectedTextAttribute as CFString, &writable)
          == .success,
        writable.boolValue
      else { throw LiveError.target }
      prior = value
      selection = range
    default: throw LiveError.target
    }
  }

  var description: String {
    step.action == .press
      ? "Press “\(label)”" : "Insert into \(label.isEmpty ? role : label):\n\(step.text)"
  }

  func perform(ifSameAs other: Self) throws {
    guard CFEqual(element, other.element), label == other.label, bounds == other.bounds,
      role == other.role,
      prior == other.prior, selection?.location == other.selection?.location
    else { throw LiveError.changed }
    let result =
      step.action == .press
      ? AXUIElementPerformAction(element, kAXPressAction as CFString)
      : AXUIElementSetAttributeValue(
        element, kAXSelectedTextAttribute as CFString, step.text as CFString)
    guard result == .success else { throw LiveError.uncertain }
  }
}
