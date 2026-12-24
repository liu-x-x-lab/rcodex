import Flutter
import UIKit

class SceneDelegate: FlutterSceneDelegate {
  private func handle(_ contexts: Set<UIOpenURLContext>) -> Bool {
    guard let app = UIApplication.shared.delegate as? AppDelegate else { return false }
    return contexts.contains { app.openActivity($0.url) }
  }

  override func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
                      options connectionOptions: UIScene.ConnectionOptions) {
    _ = handle(connectionOptions.urlContexts)
    super.scene(scene, willConnectTo: session, options: connectionOptions)
  }

  override func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
    if !handle(contexts) { super.scene(scene, openURLContexts: contexts) }
  }
}
