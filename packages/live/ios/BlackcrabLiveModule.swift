import ExpoModulesCore
import SwiftUI

public final class BlackcrabLiveModule: Module {
    public func definition() -> ModuleDefinition {
        Name("BlackcrabLive")
        AsyncFunction("open") { () -> Bool in
            guard let presenter = self.appContext?.utilities?.currentViewController(),
                  presenter.presentedViewController == nil else { return false }
            let controller = UIHostingController(rootView: LiveRemote())
            controller.modalPresentationStyle = .fullScreen
            presenter.present(controller, animated: true)
            return true
        }.runOnQueue(.main)
    }
}
