import Foundation
import Vision
func readScreen(_ data:Data) throws -> [(String,CGRect)] {
    let read=VNRecognizeTextRequest()
    read.recognitionLevel = .accurate
    read.usesLanguageCorrection = false
    read.recognitionLanguages = ["en-US"]
    read.minimumTextHeight = 0.006
    try VNImageRequestHandler(data:data,options:[:]).perform([read])
    return (read.results ?? []).compactMap { result in
        guard let text=result.topCandidates(1).first?.string else {return nil}
        return (text,result.boundingBox)
    }
}

import AppKit
import ApplicationServices
import CryptoKit
import Darwin
import Foundation
import SQLite3
import XCTest

private enum ProbeFailure: Error { case unavailable(String) }
private func require(_ condition: Bool, _ code: String) throws {
    if !condition { throw ProbeFailure.unavailable(code) }
}
private func digest(_ bytes: Data) -> String {
    SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
}
private func fileHash(_ file: URL) throws -> String {
    digest(try Data(contentsOf: file, options: .mappedIfSafe))
}
private let home = URL(fileURLWithPath: "/Users/runner", isDirectory: true)
private let appRoot = home.appendingPathComponent("Applications/Blackcrab.app")
private let staged = URL(fileURLWithPath:inputStage)
private let work = URL(fileURLWithPath:inputPermit).deletingLastPathComponent()
private let clientSettings = owner.appendingPathComponent("native-desktop-profile-v1/userdata/client-settings.json")
private let profile = home.appendingPathComponent("Library/Application Support/com.bonjenn.blackcrab")
private let owner = profile.appendingPathComponent("managed-host/v1")
private let userdata = owner.appendingPathComponent("host/userdata")
private let record = URL(fileURLWithPath: inputProof)
private let project = home.appendingPathComponent("Bay" + String(inputNonce.prefix(4)), isDirectory: false)
private let service = "com.blackcrab.desktop.managed.service"
private let serviceFile = home.appendingPathComponent("Library/LaunchAgents/" + service + ".plist")
private let rootID = "com.bonjenn.blackcrab"
private let clientID = "com.blackcrab.desktop.managed"
private let evidence = record.appendingPathComponent("events.ndjson")

// Never copy a user's files, a session token, an AX hierarchy or raw launchd output into evidence.
private func event(_ phase: String, _ fields: [String:String] = [:]) throws {
    var note = fields
    note["at"] = ISO8601DateFormatter().string(from: Date())
    note["phase"] = phase
    var bytes = try JSONSerialization.data(withJSONObject: note, options: .sortedKeys)
    bytes.append(10)
    let file = try FileHandle(forWritingTo: evidence)
    defer { try? file.close() }
    _ = try file.seekToEnd()
    try file.write(contentsOf: bytes)
}
private func observed(_ name: String, _ fields: [String:String] = [:]) throws {
    var entry = fields
    entry["check"] = name
    entry["result"] = "observed"
    try event("upgrade", entry)
}
private func traceCount() -> Int {
    guard let trace = try? String(contentsOf: userdata.appendingPathComponent("logs/server.trace.ndjson"), encoding: .utf8) else { return 0 }
    return trace.split(separator: "\n").filter {
        $0.contains("/api/orchestration/shell") && $0.contains("\"http.response.status_code\":200")
    }.count
}
private func pidForService() throws -> Int? {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/bin/launchctl")
    process.arguments = ["print", "gui/\(getuid())/" + service]
    process.environment = ["PATH":"/usr/bin:/bin", "LANG":"C"]
    let pipe = Pipe()
    process.standardOutput = pipe
    process.standardError = pipe
    try process.run()
    let bytes = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    let text = String(decoding: bytes, as: UTF8.self)
    if process.terminationStatus != 0 {
        try require(text.contains("Could not find service") || text.contains("Could not find specified service"), "manager-query")
        return nil
    }
    try require(text.contains(serviceFile.path), "manager-path")
    for line in text.split(separator: "\n") {
        let field = line.trimmingCharacters(in:.whitespaces)
        if field.hasPrefix("pid = "), let number = Int(field.dropFirst(6)), number > 1 { return number }
    }
    // Registered but starting. Separate from not registered.
    return 0
}
private func directChild(_ child: NSRunningApplication, of app: NSRunningApplication) -> Bool {
    var info = proc_bsdinfo()
    let length = Int32(MemoryLayout<proc_bsdinfo>.stride)
    guard proc_pidinfo(child.processIdentifier, PROC_PIDTBSDINFO, 0, &info, length) == length else { return false }
    return info.pbi_uid == getuid() && info.pbi_ppid == UInt32(app.processIdentifier)
}
private func sql(_ db: OpaquePointer, _ statement: String, path: String? = nil) throws -> [[String]] {
    var query: OpaquePointer?
    let status = sqlite3_prepare_v2(db,statement,-1,&query,nil)
    guard status == SQLITE_OK, let query else { throw ProbeFailure.unavailable("prepare-readonly-\(sqlite3_extended_errcode(db))") }
    defer { sqlite3_finalize(query) }
    if let path {
        let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
        try require(sqlite3_bind_text(query,1,path,-1,transient) == SQLITE_OK,"bind-project")
    }
    var rows: [[String]] = []
    while true {
        let rc = sqlite3_step(query)
        if rc == SQLITE_DONE { return rows }
        try require(rc == SQLITE_ROW && rows.count < 2, "read-only-query")
        rows.append((0..<sqlite3_column_count(query)).map { i in
            sqlite3_column_text(query,i).map { String(cString:$0) } ?? ""
        })
    }
}
private func projectDigest(closed: Bool = false) throws -> String {
    let original = userdata.appendingPathComponent("statev2.sqlite")
    let fm = FileManager.default
    let scratch = URL(fileURLWithPath: "/private/tmp", isDirectory: true).appendingPathComponent(UUID().uuidString, isDirectory: true)
    var path = original
    var flags = SQLITE_OPEN_READONLY | SQLITE_OPEN_NOFOLLOW
    var copied = false
    defer { if copied { try? fm.removeItem(at: scratch) } }
    if closed {
        // Only after quit and launchd removal. A read-only connection cannot
        // recover a WAL that has lost its last writer. Let SQLite rebuild
        // the transient index on an exact, private copy of the inert fixture.
        try require(try pidForService() == nil, "unexpected-service")
        try require(!fm.fileExists(atPath:serviceFile.path), "unexpected-unit")
        try fm.createDirectory(at:scratch,withIntermediateDirectories:false,attributes:[.posixPermissions:0o700])
        copied = true
        path = scratch.appendingPathComponent("statev2.sqlite")
        var observed: [String:String] = [:]
        func snapshot(_ copy: Bool) throws -> [String:String] {
            var files: [String:String] = [:]
            for suffix in ["","-wal","-journal"] {
                let src = URL(fileURLWithPath:original.path+suffix)
                if !suffix.isEmpty && !fm.fileExists(atPath:src.path) { continue }
                let attr = try fm.attributesOfItem(atPath:src.path)
                try require(attr[.type] as? FileAttributeType == .typeRegular, "catalog-type")
                let data = try Data(contentsOf:src)
                files[suffix] = digest(data)
                if copy { try data.write(to:URL(fileURLWithPath:path.path+suffix),options:.withoutOverwriting) }
            }
            return files
        }
        observed = try snapshot(true)
        try require(try snapshot(false) == observed, "catalog-still-changing")
        flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_NOFOLLOW
    }
    var handle: OpaquePointer?
    let rc = sqlite3_open_v2(path.path,&handle,flags,nil)
    defer { if let handle { sqlite3_close(handle) } }
    guard rc == SQLITE_OK, let db = handle else { throw ProbeFailure.unavailable("read-database-\(rc)") }
    sqlite3_busy_timeout(db,800)
    if closed {
        try require(sqlite3_exec(db,"PRAGMA query_only = ON",nil,nil,nil) == SQLITE_OK, "snapshot-query-only")
        try require(try sql(db,"PRAGMA quick_check(1)") == [["ok"]],"catalog-integrity")
    }
    let rows = try sql(db,"SELECT project_id, title, workspace_root FROM projection_projects WHERE workspace_root = ? AND deleted_at IS NULL AND archived_at IS NULL LIMIT 2",path:project.path)
    guard rows.count == 1, !rows[0][0].isEmpty, rows[0][1] == project.lastPathComponent, rows[0][2] == project.path else { throw ProbeFailure.unavailable("project-identity") }
    for table in ["orchestration_v2_projection_runs", "orchestration_v2_projection_provider_turns"] {
        try require(try sql(db,"SELECT COUNT(*) FROM " + table) == [["0"]],"provider-activity")
    }
    return digest(Data(rows[0].joined(separator:"\n").utf8))
}

private struct Snapshot: Equatable {
    var config: String
    var environment: String
    var catalog: String
    init(closed: Bool = false) throws {
        let file = owner.appendingPathComponent("configuration.json")
        let body = try Data(contentsOf: file)
        let values = try JSONSerialization.jsonObject(with: body) as? [String:Any]
        try require((values?["manifestDigest"] as? String) == inputHost, "installed-host")
        config = digest(body)
        let id = try Data(contentsOf: userdata.appendingPathComponent("environment-id"))
        try require(!id.isEmpty,"missing-identity")
        environment = digest(id)
        catalog = try projectDigest(closed: closed)
    }
    var proof: [String:String] {
        ["configurationSHA256":config,"identitySHA256":environment,"catalogSHA256":catalog,"providerTurns":"0","runs":"0"]
    }
}

private func json(_ path:URL) throws -> [String:Any] {
    guard let value=try JSONSerialization.jsonObject(with:Data(contentsOf:path)) as? [String:Any] else {
        throw ProbeFailure.unavailable("invalid-document")
    }
    return value
}
private func timeFormat() throws -> String {
    guard FileManager.default.fileExists(atPath:clientSettings.path) else { return "locale" }
    return try json(clientSettings)["timestampFormat"] as? String ?? "locale"
}
private func verifyVersion(_ app:URL,_ expected:String,_ identifier:String) throws {
    // Read the new plist directly because the path is reused. Never trust a cached Bundle.
    let data=try Data(contentsOf:app.appendingPathComponent("Contents/Info.plist"))
    let info=try PropertyListSerialization.propertyList(from:data,format:nil) as? [String:Any]
    try require(info?["CFBundleShortVersionString"] as? String == expected &&
                info?["CFBundleVersion"] as? String == expected &&
                info?["CFBundleIdentifier"] as? String == identifier,"wrong-app-version")
}
private func verifyInstalledSignature() throws {
    let process=Process()
    process.executableURL=URL(fileURLWithPath:"/usr/bin/codesign")
    process.arguments=["--verify","--deep","--strict","-R=anchor apple generic and identifier \"com.bonjenn.blackcrab\" and certificate leaf[subject.OU] = \"YF28W3NGG6\"",appRoot.path]
    process.environment=["PATH":"/usr/bin:/bin"]
    process.standardOutput=FileHandle.nullDevice
    process.standardError=FileHandle.nullDevice
    try process.run()
    process.waitUntilExit()
    try require(process.terminationStatus==0,"installed-signature")
}
private func serviceFingerprint(_ originalPID:Int) throws -> [String:String] {
    try require(try pidForService()==originalPID,"service-pid-changed")
    var info = proc_bsdinfo()
    let length=Int32(MemoryLayout<proc_bsdinfo>.stride)
    try require(proc_pidinfo(Int32(originalPID),PROC_PIDTBSDINFO,0,&info,length)==length &&
        info.pbi_uid==getuid() && info.pbi_start_tvsec>0,"service-process")
    let bindingFile=owner.appendingPathComponent("native-issuer-binding.json")
    let journalFile=owner.appendingPathComponent("native-issuer-epoch.json")
    let binding=try json(bindingFile)
    let journal=try json(journalFile)
    let layout=try json(owner.appendingPathComponent("host/runtime/versions/0.1.7/.blackcrab-service-layout.json"))
    let environment=try String(contentsOf:userdata.appendingPathComponent("environment-id"),encoding:.utf8)
        .trimmingCharacters(in:.whitespacesAndNewlines)
    let config=try json(owner.appendingPathComponent("configuration.json"))
    let pinned="c48885a94facef57cb3481842ab4e55ead0c5f6c2dca2d7429291bc41a9a07df"
    guard let generation=binding["generation"] as? NSNumber,
          let issued=journal["generation"] as? NSNumber,
          let epoch=journal["epoch"] as? NSNumber,
          generation==issued, epoch.uint64Value>0, journal["phase"] as? String=="issued",
          binding["version"] as? String=="0.1.7", layout["version"] as? String=="0.1.7",
          binding["selfSha256"] as? String==pinned, binding["environmentId"] as? String==environment,
          config["environmentId"] as? String==environment,
          config["manifestDigest"] as? String==inputHost,
          binding["manifestSha256"] as? String==inputHost, layout["manifestSha256"] as? String==inputHost else {
        throw ProbeFailure.unavailable("service-generation-or-binding")
    }
    let helper=owner.appendingPathComponent("issuer/"+pinned+"/blackcrab-issuer")
    try require(try fileHash(helper)==pinned,"wrong-service-helper")
    return ["registrationSHA256":try fileHash(serviceFile),
            "bindingSHA256":try fileHash(bindingFile),"epochSHA256":try fileHash(journalFile),
            "processSHA256":digest(Data("\(originalPID):\(info.pbi_start_tvsec):\(info.pbi_start_tvusec)".utf8)),
            "helperSHA256":pinned]
}

@MainActor
private final class Driver {
    var launcher: NSRunningApplication?
    var workspace: NSRunningApplication?
    var root = XCUIApplication(url: appRoot)
    var client: XCUIApplication!
    var expected: Snapshot?
    var currentPhase = "preflight"
    private var notifications: [NSRunningApplication] = []
    private func phase(_ name: String) throws {
        currentPhase = name
        try event(name)
    }
    private func tick(_ seconds: Double = 0.4) {
        RunLoop.current.run(until:Date(timeIntervalSinceNow:seconds))
    }
    private func wait(_ label: String, seconds: Double = 60, condition: () throws -> Bool) throws {
        let deadline = ProcessInfo.processInfo.systemUptime + seconds
        repeat {
            if try condition() { return }
            tick()
        } while ProcessInfo.processInfo.systemUptime < deadline
        // A failure can show which stage of the clean QA wizard was active.
        // Never record other applications or the service manager.
        if let client, let workspace, !workspace.isTerminated,
           launcher?.isTerminated == false, client.windows.firstMatch.exists,
           ["onboarding","add-project","local-folder","local-picker","folder-input","missing-live-project",
            "no-live-machine","open-mission-control","live-destination","previous-project-filter",
            "previous-project-not-visible","open-client-settings","time-format-search","time-format-control",
            "initial-time-format","timestamp-not-selected","select-24-hour","timestamp-not-saved"].contains(label) {
            try verifyCaptured()
            try? capture(client.windows.firstMatch,"failure-"+label)
        }
        if ["launcher-command","settings-window","restart-action","service-not-running","resume-workspace","stop-manager","start-action","uninstall-status","stop-action","uninstall-action"].contains(label),
           let launcher, !launcher.isTerminated, root.windows.firstMatch.exists {
            try? capture(root.windows.firstMatch,"launcher-"+label)
        }
        throw ProbeFailure.unavailable(label)
    }
    private func capture(_ target: XCUIElement, _ name: String) throws {
        try require(target.exists && target.frame.width > 2 && target.frame.height > 2,"capture-geometry")
        let image = target.screenshot()
        try require(image.pngRepresentation.count > 120,"capture-failed")
        try image.pngRepresentation.write(to:record.appendingPathComponent(name+".png"),options:.withoutOverwriting)
    }
    private func focus(_ handle: NSRunningApplication?) throws {
        guard let handle, !handle.isTerminated else { throw ProbeFailure.unavailable("app-lost") }
        let app: XCUIApplication = handle.bundleIdentifier == rootID ? root : client
        try wait("app-not-ready",seconds:95) {
            try require(!handle.isTerminated,"app-exited")
            return handle.isFinishedLaunching && (handle.isActive || app.state == .runningBackground || app.state == .runningForeground)
        }
        if handle.bundleIdentifier == rootID && !handle.isActive {
            handle.activate(options: [.activateAllWindows])
        } else if !handle.isActive && app.state == .runningBackground {
            try verifyCaptured()
            app.activate()
        }
        try wait("app-foreground",seconds:45) {
            try require(!handle.isTerminated,"app-exited")
            if !handle.isActive { handle.activate(options: []) }
            return handle.isActive || app.state == .runningForeground
        }
        try verifyCaptured()
    }
    private func match(_ app: XCUIElement,_ type: XCUIElement.ElementType,_ text: String) -> XCUIElement {
        let pred = NSPredicate(format:"label == %@ OR title == %@ OR identifier == %@ OR value == %@",text,text,text,text)
        return app.descendants(matching:type).matching(pred).firstMatch
    }
    private func button(_ app: XCUIElement,_ text:String) -> XCUIElement {
        match(app,.button,text)
    }
    private func visible(_ element: XCUIElement) -> Bool {
        element.exists && element.isHittable
    }
    private func press(_ element: XCUIElement, _ reason: String, seconds: Double = 45) throws {
        try wait(reason,seconds:seconds) { self.visible(element) && element.isEnabled }
        element.click()
    }
    private func menu(_ name: String) throws {
        try focus(launcher)
        let item = root.menuBars.firstMatch.menuBarItems.matching(NSPredicate(format:"title ==[c] %@","Blackcrab")).firstMatch
        try press(item,"launcher-menu")
        try press(root.menuItems[name],"launcher-command")
    }
    private func noOwners() -> Bool {
        [rootID,clientID].allSatisfy { NSRunningApplication.runningApplications(withBundleIdentifier:$0).isEmpty }
    }
    private func verifyCaptured() throws {
        guard let launcher, let workspace else { throw ProbeFailure.unavailable("missing-handle") }
        try require(!launcher.isTerminated && !workspace.isTerminated && directChild(workspace,of:launcher),"lost-parent")
        for (id, app) in [(rootID,launcher),(clientID,workspace)] {
            let current = NSRunningApplication.runningApplications(withBundleIdentifier:id)
            try require(current.count==1 && current[0].processIdentifier==app.processIdentifier,"unexpected-instance")
        }
    }
    private func open(previous:Bool) throws {
        let innerURL = URL(fileURLWithPath:previous ? inputPreviousDesktop : inputDesktop)
        let manifestPin = previous ? inputPreviousManifest : inputManifest
        let build = previous ? "0.4.11" : "0.4.12"
        try verifyVersion(appRoot,build,rootID)
        root = XCUIApplication(url:appRoot)
        try require(noOwners(),"app-already-running")
        notifications.removeAll()
        let center = NSWorkspace.shared.notificationCenter
        let subscriptions = [NSWorkspace.didLaunchApplicationNotification, NSWorkspace.didActivateApplicationNotification].map { kind in
            center.addObserver(forName:kind,object:nil,queue:.main) { [weak self] notification in
                guard let launched = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
                      launched.bundleIdentifier == clientID else { return }
                Task { @MainActor in self?.notifications.append(launched) }
            }
        }
        defer { for token in subscriptions { center.removeObserver(token) } }
        let config = NSWorkspace.OpenConfiguration()
        config.activates=true
        config.environment=["BLACKCRAB_ANALYTICS":"off"]
        var acknowledged = false
        launcher = nil
        workspace = nil
        var launchCode: Int?
        NSWorkspace.shared.openApplication(at:appRoot,configuration:config) { app, error in
            let code = (error as NSError?)?.code
            Task { @MainActor in
                self.launcher = app
                launchCode = code
                acknowledged = true
            }
        }
        try wait("launcher-start",seconds:45) { acknowledged }
        guard let launcher else { throw ProbeFailure.unavailable("launch-error-\(launchCode ?? 0)") }
        try wait("launcher-registration",seconds:45) {
            try require(!launcher.isTerminated,"launcher-exited-early")
            if let id=launcher.bundleIdentifier { try require(id==rootID,"wrong-launcher-id") }
            if let bundle=launcher.bundleURL { try require(bundle.path==appRoot.path,"wrong-launcher-url") }
            return launcher.bundleIdentifier == rootID && launcher.bundleURL?.path == appRoot.path
        }
        try phase("awaiting-captured-workspace")
        try wait("workspace-start",seconds:220) {
            if launcher.isTerminated { throw ProbeFailure.unavailable("launcher-exited") }
            guard let app=self.notifications.first(where: { $0.bundleURL?.path==innerURL.path && !$0.isTerminated }) else { return false }
            try require(directChild(app,of:launcher),"workspace-parent")
            self.workspace=app
            return true
        }
        try verifyCaptured()
        let manifest = innerURL.deletingLastPathComponent().appendingPathComponent("blackcrab-managed-desktop.json")
        try require(try fileHash(manifest)==manifestPin,"workspace-manifest")
        try verifyVersion(innerURL,build,clientID)
        client=XCUIApplication(url:innerURL)
        try phase("focusing-workspace")
        try focus(workspace)
        try wait("workspace-visible",seconds:105) { self.client.windows.firstMatch.exists }
        try phase("workspace-visible")
        try verifyCaptured()
        guard let live=workspace else { throw ProbeFailure.unavailable("no-workspace") }
        // Electron exposes the accessibility tree to assistive technology on demand.
        let ax=AXUIElementCreateApplication(live.processIdentifier)
        let response=AXUIElementSetAttributeValue(ax,"AXManualAccessibility" as CFString,kCFBooleanTrue)
        try event("workspace-accessibility",["result":String(response.rawValue)])
        tick(2)
    }
    private func dismissOptionalRequests() throws {
        // Only refuse optional requests in this empty hosted GUI account.
        // No permission or system setting is granted to either app.
        try verifyCaptured()
        for front in NSWorkspace.shared.runningApplications {
            guard let id=front.bundleIdentifier,
                  ["com.apple.UserNotificationCenter","com.apple.CoreServicesUIAgent"].contains(id),
                  front.bundleURL?.path.hasPrefix("/System/Library/")==true else { continue }
            let system=XCUIApplication(bundleIdentifier:id)
            let network=system.staticTexts.matching(NSPredicate(format:
                "label CONTAINS[c] 'local networks' OR value CONTAINS[c] 'local networks' OR title CONTAINS[c] 'local networks'")).firstMatch
            guard network.exists else { continue }
            let question=[network.label,network.title,network.value as? String ?? ""].joined()
            guard question.contains("t3") || question.contains("Blackcrab") else { continue }
            let reject=system.buttons.matching(NSPredicate(format:
                "title IN %@ OR label IN %@",["Don’t Allow","Don't Allow"],["Don’t Allow","Don't Allow"])).firstMatch
            guard visible(reject) && reject.isEnabled else { continue }
            reject.click()
            try event("network-discovery-declined")
            tick(1)
        }
        try focus(workspace)
    }
    private func onboard() throws {
        try phase("local-onboarding")
        try dismissOptionalRequests()
        try verifyCaptured()
        let began = ProcessInfo.processInfo.systemUptime
        var captured = false
        var advances = 0
        var declined = false
        var deferred = false
        try wait("onboarding",seconds:80) {
            if !captured && ProcessInfo.processInfo.systemUptime-began > 12 {
                captured = true
                try self.verifyCaptured()
                try event("welcome-controls",["buttons":String(self.client.buttons.count),
                      "text":String(self.client.staticTexts.count),"views":String(self.client.webViews.count),
                      "responses":String(traceCount())])
                // Only the local welcome screen of a clean, unpaired QA profile.
                try self.capture(self.client.windows.firstMatch,"local-welcome")
            }
            let skip = self.button(self.client,"Do not import projects")
            let later = self.button(self.client,"Not now")
            let proceed = self.button(self.client,"Continue")
            if !declined && self.visible(skip) && skip.isEnabled {
                skip.click()
                declined = true
                try self.phase("import-declined")
                self.tick(1)
                return false
            }
            if !deferred && self.visible(later) && later.isEnabled {
                later.click()
                deferred = true
                try self.phase("connect-deferred")
                self.tick(1)
                return false
            }
            if self.visible(proceed) {
                if proceed.isEnabled && advances < 3 {
                    proceed.click()
                    advances += 1
                    try self.phase("setup-continued")
                    self.tick(1)
                }
                return false
            }
            return self.visible(self.button(self.client,"Add project"))
        }
    }
    private func mission(_ connected: Int, capture name: String? = nil, catalog: Bool = false) throws {
        try verifyCaptured()
        try focus(workspace)
        try phase("checking-"+(name ?? "reuse"))
        let window = client.windows.firstMatch
        typealias Line = (String,CGRect)
        func screen() throws -> [Line] {
            try self.verifyCaptured()
            try require(window.exists && window.frame.width>500 && window.frame.height>350,"missing-client-window")
            return try readScreen(window.screenshot().pngRepresentation)
        }
        func shown(_ lines:[Line],_ text:String) -> Bool {
            lines.contains { $0.0.contains(text) }
        }
        func click(_ label:String, _ lines:[Line]) throws -> Bool {
            guard let line = lines.first(where: {
                $0.0.contains(label) && $0.0.count <= label.count+5
            }) else { return false }
            try self.verifyCaptured()
            let region=line.1
            window.coordinate(withNormalizedOffset:CGVector(dx:region.midX,dy:1-region.midY)).click()
            return true
        }
        // An inert draft need not be restored on reopen. Record visible controls without activating them.
        if name == "catalog" || name == "replacement-project" {
            tick(1)
            try event("voice-controls",["setup":String(visible(button(client,"Set up voice input"))),
                "input":String(visible(button(client,"Start voice input"))),
                "readback":String(visible(button(client,"Read new replies aloud in this thread")))])
        }
        let openButton=button(client,"Mission Control")
        if visible(openButton) { openButton.click() }
        else {
            try wait("open-mission-control",seconds:60) {
                let lines=try screen()
                if shown(lines,"Model Arena") && shown(lines,"Issues") { return true }
                return try click("Mission Control",lines)
            }
        }
        tick(1)
        let expectedCount="\(connected) connected"
        var menu:[Line]=[]
        try wait(connected == 1 ? "no-live-machine":"client-remained-connected",seconds:90) {
            menu=try screen()
            return shown(menu,"Mission Control") && shown(menu,"Issues") && shown(menu,"Model Arena")
                 && (shown(menu,expectedCount) || self.match(self.client,.any,expectedCount).exists)
        }
        if name == "initial" || name == "replacement-project" {
            try wait("subagents-default-view",seconds:20) {
                menu=try screen()
                let ax=self.client.debugDescription
                return (shown(menu,"Subagents") || ax.contains("Subagents")) &&
                       (shown(menu,"No active subagents") || ax.contains("No active subagents"))
            }
        }
        if catalog {
            let issues=button(client,"Issues")
            if visible(issues) { issues.click() }
            else { try require(try click("Issues",menu),"issues-target") }
            tick(1)
            try wait("live-destination",seconds:30) {
                let lines=try screen()
                let ax=self.client.debugDescription
                let destination = shown(lines,"Destination project") || ax.contains("Destination project")
                let active=shown(lines,expectedCount) || ax.contains(expectedCount)
                let path=shown(lines,project.path) || ax.contains(project.path)
                return active && destination && path
            }
            try require(try projectDigest()==self.expected?.catalog,"changed-visible-catalog")
        }
        if let name { try capture(window,name) }
        client.typeKey(.escape,modifierFlags:[])
        tick(0.8)
        try wait("close-mission-control",seconds:18) {
            let lines=try screen()
            return !shown(lines,"Model Arena") && shown(lines,"Mission Control")
        }
    }
    private func addProject() throws -> Snapshot {
        try phase("adding-inert-project")
        try dismissOptionalRequests()
        let add=button(client,"Add project")
        let later=button(client,"Not now")
        tick(3)
        if visible(later) { try press(later,"defer-connect"); tick(1) }
        try press(add,"add-project")
        tick(1.5)
        try verifyCaptured()
        try capture(client.windows.firstMatch,"add-project-dialog")
        try event("focus-info",["client":String(client.state.rawValue),"workspace":String(workspace?.isActive==true),
            "foreground":NSWorkspace.shared.frontmostApplication?.bundleIdentifier?.hasPrefix("com.apple.")==true ? NSWorkspace.shared.frontmostApplication!.bundleIdentifier! : "other"])
        let drives = match(client,.any,"External drives")
        let initial = match(client,.any,"~/")
        try verifyCaptured()
        guard client.state == .runningForeground || workspace?.isActive == true else { throw ProbeFailure.unavailable("search-focus") }
        // Narrow the project source list to the one local folder command.
        client.typeText("Local folder")
        tick(0.8)
        try capture(client.windows.firstMatch,"folder-command")
        client.typeKey(.return,modifierFlags:[])
        tick(1.2)
        try capture(client.windows.firstMatch,"folder-chooser")
        try wait("local-picker",seconds:15) { drives.exists || initial.exists }
        try verifyCaptured()
        try require(workspace?.isActive == true || client.state == .runningForeground,"picker-focus")
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        try require(pasteboard.setString(project.path,forType:.string),"set-qa-path")
        defer { pasteboard.clearContents() }
        client.typeKey("a",modifierFlags:.command)
        client.typeKey("v",modifierFlags:.command)
        let probe = NSPredicate(format:"value == %@ OR value == %@",project.path,project.path+"/")
        let path = client.descendants(matching:.any).matching(probe).firstMatch
        try wait("folder-input",seconds:12) { path.exists }
        try require(workspace?.isActive == true || client.state == .runningForeground,"folder-focus")
        client.typeKey(.return,modifierFlags:.command)
        try phase("checking-project-record")
        let deadline = ProcessInfo.processInfo.systemUptime + 35
        repeat {
            if let result = try? Snapshot() { return result }
            tick()
        } while ProcessInfo.processInfo.systemUptime < deadline
        return try Snapshot()
    }
    private func checkSnapshot(closed: Bool = false) throws -> Snapshot {
        let next = try Snapshot(closed: closed)
        try require(expected == next,"identity-or-project-changed")
        return next
    }
    private func checkRegistration() throws -> Int {
        var value = 0
        try wait("service-not-running",seconds:85) {
            guard FileManager.default.fileExists(atPath:serviceFile.path),
                  let pid = try pidForService(), pid > 1 else { return false }
            value = pid
            return true
        }
        return value
    }
    private func quit() throws {
        try verifyCaptured()
        try focus(workspace)
        let menu=client.menuBars.firstMatch.menuBarItems.matching(NSPredicate(format:"title IN %@",["Blackcrab","Blackcrab (Beta)","Blackcrab Beta"])).firstMatch
        try press(menu,"workspace-menu")
        let exitItem=client.menuItems.matching(NSPredicate(format:"title IN %@",["Quit Blackcrab","Quit Blackcrab (Beta)","Quit Blackcrab Beta"])).firstMatch
        try press(exitItem,"workspace-quit")
        try wait("normal-quit",seconds:45) {
            self.workspace?.isTerminated == true && self.launcher?.isTerminated == true && self.noOwners()
        }
    }
    private func settings() throws {
        try verifyCaptured()
        try menu("Background Service and Updates…")
        try wait("settings-window") { self.visible(self.button(self.root,"Return to workspace")) }
    }
    private func oldCatalog() throws {
        try verifyCaptured()
        try focus(workspace)
        // The selected project's breadcrumb and the empty draft share
        // its title. Record both, including the surrounding workspace.
        tick(2)
        try verifyCaptured()
        try capture(client.windows.firstMatch,"previous-project")
        let snapshot = try checkSnapshot()
        try event("captured-previous-workspace",["project":project.lastPathComponent,
            "catalogSHA256":snapshot.catalog, "accessibilityTitle":String(client.debugDescription.contains(project.lastPathComponent))])
    }
    private func preference(change:Bool, name:String?=nil) throws {
        try verifyCaptured()
        try focus(workspace)
        client.typeKey(",",modifierFlags:.command)
        let search=match(client,.any,"Search settings")
        try press(search,"open-client-settings",seconds:14)
        client.typeText("Time format")
        tick(1)
        if change { try capture(client.windows.firstMatch,"setting-search") }
        let trigger=match(client,.any,"Timestamp format")
        try wait("time-format-search",seconds:15) { self.match(self.client,.any,"Time format").exists }
        client.typeKey(.return,modifierFlags:[])
        tick(1)
        if change { try capture(client.windows.firstMatch,"setting-page") }
        try wait("time-format-control",seconds:15) { self.visible(trigger) }
        func selected(_ value:String) -> Bool {
            if !self.visible(trigger) { return false }
            if value=="24-hour" && self.match(self.client,.any,"Reset time format to default").exists &&
                   (try? timeFormat())=="24-hour" { return true }
            if trigger.value as? String == value || trigger.title==value || trigger.label==value { return true }
            if self.match(trigger,.any,value).exists { return true }
            // Chromium may flatten an ARIA combobox's selected text into an adjacent AX node.
            let text=self.match(self.client,.staticText,value)
            return text.exists && trigger.frame.intersects(text.frame)
        }
        if change {
            try require(try timeFormat()=="locale","nondefault-previous-settings")
            try wait("initial-time-format",seconds:12) { selected("System default") }
            try press(trigger,"timestamp-picker")
            let option=match(client,.any,"24-hour")
            try press(option,"select-24-hour")
            try wait("timestamp-not-saved",seconds:24) { (try? timeFormat())=="24-hour" }
            tick(0.7)
        }
        try wait("timestamp-not-selected",seconds:18) { selected("24-hour") }
        try require(try timeFormat()=="24-hour","missing-client-setting")
        if let name { try capture(trigger,name) }
        client.typeKey(.escape,modifierFlags:[])
        try wait("close-settings",seconds:12) { !search.exists }
    }
    private var heartbeat:Process?
    private func sample(_ step:String,minimum:Int=2) throws {
        try Data(step.utf8).write(to:work.appendingPathComponent("heartbeat-stage"),options:.atomic)
        if heartbeat==nil {
            try require(step=="before-quit","missing-sampler")
            let child=Process()
            child.executableURL=URL(fileURLWithPath:inputInterpreter)
            child.arguments=["-I",work.appendingPathComponent("project.py").path,"--heartbeat",work.path]
            child.environment=["HOME":home.path,"PATH":"/usr/bin:/bin"]
            child.standardOutput=FileHandle.nullDevice
            child.standardError=FileHandle.nullDevice
            try child.run()
            heartbeat=child
        }
        guard let child=heartbeat else { throw ProbeFailure.unavailable("sampler-start") }
        if step=="finished" {
            try wait("sampler-completion",seconds:8) { !child.isRunning }
            try require(child.terminationStatus==0,"heartbeat-incomplete")
            return
        }
        try wait("sampler-coverage",seconds:12) {
            try require(child.isRunning,"heartbeat-failure")
            let counts=try? json(work.appendingPathComponent("sample-counts"))
            return (counts?[step] as? Int ?? 0)>=minimum
        }
    }
    private func exchange() throws {
        try require(noOwners() && launcher?.isTerminated==true && workspace?.isTerminated==true,"swap-while-running")
        let dir=staged.deletingLastPathComponent()
        try require(dir.lastPathComponent.hasPrefix(".upgrade-0412.") && dir.deletingLastPathComponent().path==appRoot.deletingLastPathComponent().path &&
                    staged.lastPathComponent=="Blackcrab.app","wrong-swap-directory")
        try verifyVersion(appRoot,"0.4.11",rootID)
        try verifyVersion(staged,"0.4.12",rootID)
        let desktopArchive="Contents/Resources/managed-desktop-payload.tar.gz"
        try require(try fileHash(staged.appendingPathComponent(desktopArchive))==inputNewArchive,"wrong-staged-archive")
        try require(try fileHash(appRoot.appendingPathComponent(desktopArchive))==inputOldArchive,"wrong-installed-archive")
        try require(noOwners(),"owners-reappeared")
        try require(renamex_np(staged.path,appRoot.path,UInt32(RENAME_SWAP))==0,"same-volume-exchange")
        try verifyVersion(staged,"0.4.11",rootID)
        try verifyVersion(appRoot,"0.4.12",rootID)
        try verifyInstalledSignature()
        try require(noOwners(),"unexpected-autolaunch")
    }

    func run() throws {
        let fm=FileManager.default
        let permit = URL(fileURLWithPath:inputPermit)
        try require(NSUserName()=="runner","unexpected-login")
        // XCTest may give its UI driver a private HOME. Verify the actual
        // GUI account using the same UID lookup as the signed launcher.
        guard let account=getpwuid(getuid()), let nativeHome=account.pointee.pw_dir,
              String(cString:nativeHome)==home.path, getuid()==geteuid() else {
            throw ProbeFailure.unavailable("unexpected-native-home")
        }
        try require(getuid() != 0,"unexpected-uid")
        try require(inputProof.hasPrefix("/Users/runner/") && record.lastPathComponent=="blackcrab-proof","proof-location")
        try require(permit.deletingLastPathComponent().deletingLastPathComponent().path==record.deletingLastPathComponent().path,"proof-owner")
        try require(inputNonce.count==12 && inputNonce.allSatisfy(\.isHexDigit),"invalid-permit")
        currentPhase="reading-permit"
        try require(try String(contentsOf:permit,encoding:.utf8)==inputNonce,"used-permit")
        currentPhase="using-permit"
        try fm.removeItem(at:permit)
        currentPhase="creating-evidence"
        try Data().write(to:evidence,options:.withoutOverwriting)
        try require(noOwners() && !fm.fileExists(atPath:profile.path) && !fm.fileExists(atPath:serviceFile.path),"nonempty-account")
        try require(try pidForService()==nil,"existing-registration")
        try require(fm.fileExists(atPath:project.appendingPathComponent(".git").path),"missing-qa-folder")
        try phase("launching-previous-app")
        try open(previous:true)
        try onboard()
        try wait("previous-shell-response") { traceCount()>0 }
        let originalPID = try checkRegistration()
        expected = try addProject()
        try oldCatalog()
        try phase("setting-previous-preference")
        try preference(change:true)
        try preference(change:false,name:"previous-format")
        let baseline=try serviceFingerprint(originalPID)
        func checked(_ name:String) throws {
            let state=try checkSnapshot()
            let service=try serviceFingerprint(originalPID)
            try require(service==baseline,"service-not-preserved")
            try require(try timeFormat()=="24-hour","changed-time-format")
            var proof=state.proof.merging(service) { initial,_ in initial }
            proof["timestampFormat"]="24-hour"
            try observed(name,proof)
        }
        try phase("sampling-running-service")
        defer { if let heartbeat, heartbeat.isRunning { heartbeat.terminate() } }
        try sample("before-quit")
        try checked("previousProjectAndSetting")
        try phase("quitting-previous-app")
        try quit()
        try sample("without-ui",minimum:3)
        try checked("previousExitedWithHost")
        try phase("exchanging-signed-apps")
        try exchange()
        try sample("after-swap")
        try checked("signedBundlesExchanged")
        try phase("launching-replacement")
        let before=traceCount()
        try sample("opening",minimum:1)
        try open(previous:false)
        try wait("replacement-shell-response") { traceCount()>before }
        try require(!button(client,"Do not import projects").exists && !button(client,"Not now").exists &&
                    !match(client,.any,"Connect your computers").exists,"onboarding-reset")
        try mission(1,capture:"replacement-project",catalog:true)
        try sample("opening")
        try checked("replacementConnected")
        try phase("checking-retained-preference")
        try preference(change:false,name:"replacement-format")
        try checked("settingRetained")
        try sample("connected")
        try sample("finished")
        try checked("sameHostObserved")

        try phase("uninstalling-qa-service")
        try settings()
        try require(try pidForService()==originalPID,"unknown-owner")
        try press(button(root,"Uninstall background service"),"uninstall-action")
        tick(3)
        if root.windows.firstMatch.exists { try capture(root.windows.firstMatch,"uninstall-request") }
        let install=button(root,"Install background service")
        try wait("uninstall-status",seconds:155) { self.visible(install) && install.isEnabled && !fm.fileExists(atPath:serviceFile.path) }
        try require(try pidForService()==nil,"uninstall-registration")
        try capture(install,"removed")
        try quit()
        try require(try pidForService()==nil,"service-reappeared")
        try require(!fm.fileExists(atPath:serviceFile.path),"plist-reappeared")
        var finalProof = try checkSnapshot(closed: true).proof
        try require(try timeFormat()=="24-hour","preference-lost-on-quit")
        finalProof["timestampFormat"]="24-hour"
        try observed("ownedServiceRemoved",finalProof)
    }
}

final class ReleaseTests: XCTestCase {
    @MainActor
    func testSignedUpgrade() throws {
        continueAfterFailure=false
        let driver=Driver()
        do {
            try driver.run()
        } catch {
            var reason="test-runtime-\((error as NSError).code)"
            if case ProbeFailure.unavailable(let code)=error { reason=code }
            try? event("failed",["step":driver.currentPhase,"reason":reason])
            XCTFail("Signed upgrade failed during \(driver.currentPhase) (\(reason))")
        }
    }
}
