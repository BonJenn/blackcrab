import SwiftUI
import Network
import VisionKit
import AVFoundation

@MainActor private final class RemoteSession: ObservableObject {
    @Published var frame: LiveFrame?
    @Published var status = "Scan the code in Blackcrab Live on your Mac."
    @Published var scanning = false
    @Published var connecting = false
    private var wire: LiveWire<LiveFrame, LiveCommand>?
    private var deadline: Task<Void, Never>?

    func connect(_ text: String) {
        guard scanning, wire == nil else { return }
        scanning = false
        guard let invitation = LiveInvitation.scan(text) else {
            status = "That isn’t a Live pairing code."
            return
        }
        connecting = true
        status = "Connecting on the local network…"
        let endpoint = NWEndpoint.service(name: invitation.name, type: LiveInvitation.service, domain: "local.", interface: nil)
        let link = LiveWire<LiveFrame, LiveCommand>(NWConnection(to: endpoint, using: invitation.parameters), limit: 4_000_000)
        wire = link
        link.onMessage = { [weak self, weak link] frame in
            guard let self, let link, self.wire === link else { return }
            self.connecting = false
            self.frame = frame
            self.armTimeout(link)
        }
        link.onClose = { [weak self, weak link] in
            guard let self, let link, self.wire === link else { return }
            self.disconnect()
        }
        armTimeout(link)
        link.start()
    }

    private func armTimeout(_ link: LiveWire<LiveFrame, LiveCommand>) {
        deadline?.cancel()
        deadline = Task { [weak link] in
            try? await Task.sleep(for: .seconds(12))
            if !Task.isCancelled { link?.close() }
        }
    }

    func send(_ command: LiveCommand) {
        guard frame != nil else { return }
        wire?.send(command)
        if command == .stop { disconnect() }
    }

    func disconnect() {
        deadline?.cancel()
        let old = wire
        wire = nil
        old?.close()
        frame = nil
        scanning = false
        connecting = false
        status = "Disconnected. Create a new code on your Mac to reconnect."
    }
}

private struct LiveScanner: UIViewControllerRepresentable {
    let session: RemoteSession
    func makeCoordinator() -> Coordinator { Coordinator(session) }
    @MainActor final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let session: RemoteSession
        init(_ session: RemoteSession) { self.session = session }
        func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
            for case .barcode(let code) in items {
                if let text = code.payloadStringValue { session.connect(text); break }
            }
        }
    }
    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])])
        scanner.delegate = context.coordinator
        Task { @MainActor in
            do { try scanner.startScanning() }
            catch { session.scanning = false; session.status = "Camera unavailable. Check camera access in Settings." }
        }
        return scanner
    }
    func updateUIViewController(_ controller: DataScannerViewController, context: Context) {}
    static func dismantleUIViewController(_ controller: DataScannerViewController, coordinator: Coordinator) {
        controller.stopScanning()
    }
}

struct LiveRemote: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @StateObject private var session = RemoteSession()
    @State private var draft = ""
    @State private var confirmation: LiveFrame?
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    if let frame = session.frame {
                        Text(frame.title).font(.headline)
                        if let image = UIImage(data: frame.jpeg) {
                            LivePreview(image: Image(uiImage: image), point: frame.point)
                        }
                        Text(frame.status).frame(maxWidth: .infinity, alignment: .leading)
                        if frame.proposal != nil {
                            Button("Review action") { confirmation = frame }.buttonStyle(.borderedProminent)
                        }
                        TextField("Type or dictate a new direction", text: $draft, axis: .vertical)
                            .textFieldStyle(.roundedBorder).lineLimit(1...4)
                        Button("Send to OpenAI") { session.send(.steer(draft)); draft = "" }
                            .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || draft.utf8.count > 2000)
                        Text("Sends the selected window and your direction using the Mac’s API account. Charges may apply.")
                            .font(.footnote).foregroundStyle(.secondary)
                    } else if session.scanning {
                        LiveScanner(session: session).frame(height: 320).clipShape(RoundedRectangle(cornerRadius: 18))
                        Button("Cancel") { session.scanning = false }
                    } else {
                        Image(systemName: "macbook.and.iphone").font(.system(size: 52)).padding(.top, 56)
                        Text(session.status).multilineTextAlignment(.center)
                        if session.connecting { ProgressView() }
                        else {
                            Button("Scan Mac code") {
                                Task {
                                    guard await AVCaptureDevice.requestAccess(for: .video), DataScannerViewController.isSupported,
                                          DataScannerViewController.isAvailable else {
                                        session.status = "Live needs an available camera and QR scanning support."
                                        return
                                    }
                                    session.scanning = true
                                }
                            }.buttonStyle(.borderedProminent)
                        }
                    }
                }.padding()
            }
            .navigationTitle("Blackcrab Live")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { session.disconnect(); dismiss() } }
            }
            .safeAreaInset(edge: .bottom) {
                if session.frame != nil {
                    HStack {
                        Button("Pause") { session.send(.pause) }
                        Spacer()
                        Button("Stop Live", role: .destructive) { session.send(.stop) }.buttonStyle(.borderedProminent)
                    }.padding().background(.bar)
                }
            }
            .alert("Allow one action?", isPresented: Binding(get: { confirmation != nil }, set: { if !$0 { confirmation = nil } }), presenting: confirmation) { frame in
                Button("Allow once") { if let id = frame.proposal { session.send(.approve(id)) } }
                Button("Cancel", role: .cancel) {}
            } message: { Text($0.status) }
        }
        .onDisappear { session.disconnect() }
        .onChange(of: phase) { _, value in
            if value == .background { session.disconnect(); confirmation = nil; draft = "" }
        }
        .onChange(of: session.frame?.proposal) { _, id in if confirmation?.proposal != id { confirmation = nil } }
    }
}
