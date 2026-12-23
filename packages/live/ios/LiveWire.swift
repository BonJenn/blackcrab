import Foundation
import Network
import Security
import CryptoKit
import SwiftUI

// Never publish the key in Bonjour. Scanning a fresh code authorizes one connection.
struct LiveInvitation: Codable {
    static let service = "_bc-live._tcp"
    let name: String
    let key: Data

    init() {
        name = UUID().uuidString
        key = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
    }

    static func scan(_ text: String) -> Self? {
        guard text.utf8.count < 256, let value = try? JSONDecoder().decode(Self.self, from: Data(text.utf8)),
              UUID(uuidString: value.name)?.uuidString == value.name, value.key.count == 32 else { return nil }
        return value
    }

    var parameters: NWParameters {
        let tls = NWProtocolTLS.Options()
        let options = tls.securityProtocolOptions
        let secret = key.withUnsafeBytes { DispatchData(bytes: $0) }
        let identity = Data(name.utf8).withUnsafeBytes { DispatchData(bytes: $0) }
        sec_protocol_options_add_pre_shared_key(options, secret as __DispatchData, identity as __DispatchData)
        sec_protocol_options_set_min_tls_protocol_version(options, .TLSv12)
        sec_protocol_options_set_max_tls_protocol_version(options, .TLSv12)
        sec_protocol_options_append_tls_ciphersuite(options, tls_ciphersuite_t(rawValue: TLS_PSK_WITH_AES_128_GCM_SHA256)!)
        let parameters = NWParameters(tls: tls)
        parameters.includePeerToPeer = true
        return parameters
    }
}

struct LiveFrame: Codable {
    let title: String
    let status: String
    let jpeg: Data
    let proposal: UUID?
    let point: CGPoint?
    let thinking: Bool
}

enum LiveCommand: Codable, Equatable {
    case steer(String), approve(UUID), pause, stop
}

// One ordered stream. No durable queue, reconnect, or replay of input.
@MainActor final class LiveWire<Incoming: Decodable, Outgoing: Encodable> {
    private let connection: NWConnection
    private let limit: Int
    private var closed = false
    var onReady: () -> Void = {}
    var onMessage: (Incoming) -> Void = { _ in }
    var onClose: () -> Void = {}

    init(_ connection: NWConnection, limit: Int) {
        self.connection = connection
        self.limit = limit
    }

    func start() {
        connection.stateUpdateHandler = { [weak self] state in
            Task { @MainActor in
                guard let self, !self.closed else { return }
                switch state {
                case .ready: self.onReady(); self.read(4, header: true)
                case .failed, .cancelled: self.close()
                default: break
                }
            }
        }
        connection.start(queue: .main)
    }

    func close() {
        guard !closed else { return }
        closed = true
        connection.cancel()
        onClose()
    }

    func send(_ message: Outgoing, sent: @escaping () -> Void = {}) {
        guard !closed, let body = try? JSONEncoder().encode(message), body.count <= 4_000_000 else { close(); return }
        var size = UInt32(body.count).bigEndian
        let packet = withUnsafeBytes(of: &size) { Data($0) } + body
        connection.send(content: packet, completion: .contentProcessed { [weak self] error in
            Task { @MainActor in
                guard let self, !self.closed else { return }
                if error != nil { self.close() } else { sent() }
            }
        })
    }

    private func read(_ count: Int, header: Bool) {
        guard !closed else { return }
        connection.receive(minimumIncompleteLength: count, maximumLength: count) { [weak self] data, _, _, error in
            Task { @MainActor in
                guard let self, !self.closed else { return }
                guard let data, data.count == count, error == nil else { self.close(); return }
                if header {
                    let size = data.reduce(0) { ($0 << 8) | Int($1) }
                    guard (1...self.limit).contains(size) else { self.close(); return }
                    self.read(size, header: false)
                } else {
                    guard let message = try? JSONDecoder().decode(Incoming.self, from: data) else { self.close(); return }
                    self.onMessage(message)
                    self.read(4, header: true)
                }
            }
        }
    }
}

struct LivePreview: View {
    let image: Image
    let point: CGPoint?
    var body: some View {
        image.resizable().scaledToFit().overlay {
            if let point {
                GeometryReader { proxy in
                    Circle().stroke(.white, lineWidth: 2).background(Circle().fill(.orange.opacity(0.55)))
                        .frame(width: 20, height: 20).shadow(radius: 3)
                        .position(x: proxy.size.width * point.x, y: proxy.size.height * point.y)
                }
            }
        }.clipShape(RoundedRectangle(cornerRadius: 10))
    }
}
