import Flutter
import UIKit
import UserNotifications

final class ApnsPushBridge {
  private var channel: FlutterMethodChannel?
  private var token: [String: String]?
  private var pending: [String: Any]?
  private var ready = false
  private var recent = [String: TimeInterval]()
  private let lock = NSLock()

  func attach(_ messenger: FlutterBinaryMessenger) {
    let bridge = FlutterMethodChannel(name: "rcodex/apns_push", binaryMessenger: messenger)
    channel = bridge
    ready = false
    bridge.setMethodCallHandler { [weak self] call, result in
      guard let self = self else { result(nil); return }
      switch call.method {
      case "registerForRemoteNotifications", "isAuthorized":
        // 这里仅检查权限，申请仍由已有提醒设置负责。
        UNUserNotificationCenter.current().getNotificationSettings { settings in
          DispatchQueue.main.async {
            let allowed = settings.authorizationStatus == .authorized ||
              settings.authorizationStatus == .provisional
            if allowed && call.method == "registerForRemoteNotifications" { UIApplication.shared.registerForRemoteNotifications() }
            result(allowed)
          }
        }
      case "getPushToken":
        result(self.token)
      case "consumePendingLaunchRoute":
        self.ready = true
        let route = self.pending
        self.pending = nil
        result(route)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
  }

  func registered(_ data: Data) {
    #if DEBUG
    let environment = "sandbox"
    #else
    let environment = "production"
    #endif
    token = ["token": data.map { String(format: "%02x", $0) }.joined(), "environment": environment]
    channel?.invokeMethod("onPushToken", arguments: token)
  }

  func open(_ route: [String: Any]) {
    DispatchQueue.main.async {
      if self.ready {
        self.channel?.invokeMethod("onNotificationTap", arguments: route)
      } else {
        self.pending = route
      }
    }
  }

  // 本地和远程通知可能以任意顺序到达，按实际展示顺序去重。
  func duplicate(_ key: String?) -> Bool {
    guard let key = key, !key.isEmpty else { return false }
    lock.lock()
    defer { lock.unlock() }
    let now = ProcessInfo.processInfo.systemUptime
    recent = recent.filter { now - $0.value < 3 }
    if recent[key] != nil { return true }
    if recent.count >= 64, let oldest = recent.min(by: { $0.value < $1.value }) {
      recent.removeValue(forKey: oldest.key)
    }
    recent[key] = now
    return false
  }
}
