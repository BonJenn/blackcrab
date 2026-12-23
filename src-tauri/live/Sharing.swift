import AppKit
import CoreImage.CIFilterBuiltins
import Network

@available(macOS 14, *)
@MainActor final class LiveSharing {
  private var listener: NWListener?
  private var candidate: NWConnection?
  private var peer: LiveWire<LiveCommand, LiveFrame>?
  private var sending = false
  var onConnect: () -> Void = {}
  var onEnd: () -> Void = {}
  var onCommand: (LiveCommand) -> Void = { _ in }

  func invite() throws -> NSImage {
    let invitation = LiveInvitation()
    let qr = CIFilter.qrCodeGenerator()
    qr.message = try JSONEncoder().encode(invitation)
    guard let code = qr.outputImage?.transformed(by: .init(scaleX: 5, y: 5)),
      let image = CIContext().createCGImage(code, from: code.extent)
    else { throw LiveError.invalid }
    let server = try NWListener(using: invitation.parameters)
    listener = server
    server.service = .init(name: invitation.name, type: LiveInvitation.service)
    server.newConnectionHandler = { [weak self, weak server] connection in
      Task { @MainActor in
        guard let self, let server, self.listener === server, self.candidate == nil else {
          connection.cancel()
          return
        }
        self.accept(connection)
      }
    }
    server.stateUpdateHandler = { [weak self, weak server] state in
      Task { @MainActor in
        guard let self, let server, self.listener === server else { return }
        if case .failed = state {
          self.close()
          self.onEnd()
        }
      }
    }
    server.start(queue: .main)
    DispatchQueue.main.asyncAfter(deadline: .now() + 60) { [weak self, weak server] in
      guard let self, let server, self.listener === server else { return }
      self.close()
      self.onEnd()
    }
    return NSImage(cgImage: image, size: .zero)
  }

  private func accept(_ connection: NWConnection) {
    candidate = connection
    let link = LiveWire<LiveCommand, LiveFrame>(connection, limit: 16000)
    peer = link
    link.onReady = { [weak self, weak link] in
      guard let self, let link, self.peer === link else { return }
      self.listener?.cancel()
      self.listener = nil
      self.onConnect()
    }
    link.onMessage = { [weak self] in self?.onCommand($0) }
    link.onClose = { [weak self, weak link] in
      guard let self, let link, self.peer === link else { return }
      self.peer = nil
      self.candidate = nil
      if self.listener == nil { self.onEnd() }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self, weak link] in
      if self?.listener != nil { link?.close() }
    }
    link.start()
  }

  func publish(_ frame: LiveFrame) {
    guard listener == nil, let peer, !sending else { return }
    sending = true
    peer.send(frame) { [weak self] in self?.sending = false }
  }

  func close() {
    let old = peer
    peer = nil
    candidate = nil
    sending = false
    listener?.cancel()
    listener = nil
    old?.close()
  }
}
