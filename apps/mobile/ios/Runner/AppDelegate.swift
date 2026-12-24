import Network
import Flutter
import AudioToolbox
import UIKit
import UserNotifications

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  private let networkMonitor = NWPathMonitor()
  private var mediaPicker: MediaPickerBridge?
  private var liveBridge: LiveActivityBridge?
  private let push = ApnsPushBridge()
  private let soundChannelName = "rcodex/sound_cue"
  private let appIconChannelName = "rcodex/app_icon"
  private let notificationCenter = UNUserNotificationCenter.current()
  private var soundChannel: FlutterMethodChannel?
  private var appIconChannel: FlutterMethodChannel?
  private var imageGallerySaver: ImageGallerySaver?
  private var sessionFileSaver: SessionFileSaver?
  private var iosQrScannerTools: IosQrScannerToolsChannel?

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    notificationCenter.delegate = self
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func openActivity(_ url: URL) -> Bool {
    guard let route = LiveRoute.parse(url) else { return false }
    push.open(route)
    return true
  }

  override func application(_ app: UIApplication, open url: URL,
                            options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
    openActivity(url) || super.application(app, open: url, options: options)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    let messenger = engineBridge.applicationRegistrar.messenger()
    push.attach(messenger)
    NativeCryptoBridge.register(messenger)
    mediaPicker = MediaPickerBridge(messenger)
    liveBridge = LiveActivityBridge(messenger)
    networkMonitor.start(queue: DispatchQueue(label: "rcodex.network"))
    FlutterMethodChannel(name: "rcodex/network", binaryMessenger: messenger)
      .setMethodCallHandler { [weak self] call, result in
        guard call.method == "cellular" else { result(FlutterMethodNotImplemented); return }
        result(self?.networkMonitor.currentPath.usesInterfaceType(.cellular) ?? false)
      }
    registerSoundCueChannel(binaryMessenger: messenger)
    registerAppIconChannel(binaryMessenger: messenger)
    imageGallerySaver = ImageGallerySaver(binaryMessenger: messenger)
    sessionFileSaver = SessionFileSaver(binaryMessenger: messenger)
    engineBridge.applicationRegistrar.register(
      IosQrScannerViewFactory(messenger: messenger),
      withId: "rcodex/ios_qr_scanner"
    )
    iosQrScannerTools = IosQrScannerToolsChannel(binaryMessenger: messenger)
  }

  private func registerSoundCueChannel(binaryMessenger: FlutterBinaryMessenger) {
    let channel = FlutterMethodChannel(
      name: soundChannelName,
      binaryMessenger: binaryMessenger
    )
    soundChannel = channel

    // iOS 与 Android 复用同一个 MethodChannel，Dart 侧不用关心平台差异。
    channel.setMethodCallHandler { [weak self] call, result in
      guard let self = self else {
        result(FlutterError(code: "ios_channel_released", message: "iOS sound channel released", details: nil))
        return
      }

      switch call.method {
      case "playCue":
        let cueType = self.stringArgument(call, key: "type") ?? "approvalRequested"
        self.playCue(cueType: cueType)
        result(true)
      case "showCueNotification":
        let cueType = self.stringArgument(call, key: "type") ?? "approvalRequested"
        let title = self.stringArgument(call, key: "title") ?? self.defaultNotificationTitle(cueType: cueType)
        let body = self.stringArgument(call, key: "body") ?? self.defaultNotificationBody(cueType: cueType)
        let notificationKey = self.stringArgument(call, key: "notificationKey")
        self.showCueNotification(cueType: cueType, title: title, body: body, notificationKey: notificationKey, result: result)
      case "cancelCueNotification":
        let cueType = self.stringArgument(call, key: "type") ?? "approvalRequested"
        let notificationKey = self.stringArgument(call, key: "notificationKey")
        self.cancelCueNotification(cueType: cueType, notificationKey: notificationKey)
        result(true)
      case "ensureNotificationPermission":
        self.ensureNotificationPermission(result: result)
      case "getNotificationPermissionStatus":
        self.getNotificationPermissionStatus(result: result)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
  }

  private func registerAppIconChannel(binaryMessenger: FlutterBinaryMessenger) {
    let channel = FlutterMethodChannel(
      name: appIconChannelName,
      binaryMessenger: binaryMessenger
    )
    appIconChannel = channel

    channel.setMethodCallHandler { call, result in
      guard call.method == "setIcon" else {
        result(FlutterMethodNotImplemented)
        return
      }
      let args = call.arguments as? [String: Any]
      let rawName = args?["iosAlternateName"] as? String
      let iconName: String? = (rawName?.isEmpty == false) ? rawName : nil

      DispatchQueue.main.async {
        guard UIApplication.shared.supportsAlternateIcons else {
          result(false)
          return
        }
        if UIApplication.shared.alternateIconName == iconName {
          result(true)
          return
        }
        UIApplication.shared.setAlternateIconName(iconName) { error in
          if let error = error {
            result(FlutterError(code: "set_alternate_icon_failed", message: error.localizedDescription, details: nil))
          } else {
            result(true)
          }
        }
      }
    }
  }

  private func ensureNotificationPermission(result: @escaping FlutterResult) {
    notificationCenter.getNotificationSettings { [weak self] settings in
      guard let self = self else {
        result(["required": true, "granted": false])
        return
      }

      if settings.authorizationStatus == .notDetermined {
        self.notificationCenter.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in
          self.getNotificationPermissionStatus(result: result)
        }
        return
      }

      result(self.notificationPermissionStatus(settings: settings))
    }
  }

  private func getNotificationPermissionStatus(result: @escaping FlutterResult) {
    notificationCenter.getNotificationSettings { [weak self] settings in
      guard let self = self else {
        result(["required": true, "granted": false])
        return
      }
      result(self.notificationPermissionStatus(settings: settings))
    }
  }

  private func showCueNotification(
    cueType: String,
    title: String,
    body: String,
    notificationKey: String?,
    result: @escaping FlutterResult
  ) {
    notificationCenter.getNotificationSettings { [weak self] settings in
      guard let self = self else {
        result(false)
        return
      }

      if settings.authorizationStatus == .notDetermined {
        self.notificationCenter.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
          if granted {
            self.postCueNotification(cueType: cueType, title: title, body: body, notificationKey: notificationKey, result: result)
          } else {
            self.playCue(cueType: cueType)
            result(false)
          }
        }
        return
      }

      if self.isNotificationSoundAuthorized(settings: settings) {
        self.postCueNotification(cueType: cueType, title: title, body: body, notificationKey: notificationKey, result: result)
        return
      }

      // 用户未授权通知时，前台仍给一次系统短音兜底，避免关键状态完全无声。
      self.playCue(cueType: cueType)
      result(false)
    }
  }

  private func postCueNotification(
    cueType: String,
    title: String,
    body: String,
    notificationKey: String?,
    result: @escaping FlutterResult
  ) {
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    content.sound = .default
    content.badge = NSNumber(value: 1)
    content.userInfo = ["cueType": cueType]
    if let key = notificationKey { content.userInfo["notificationKey"] = key }

    let request = UNNotificationRequest(
      identifier: cueNotificationIdentifier(cueType: cueType, notificationKey: notificationKey),
      content: content,
      trigger: nil
    )
    notificationCenter.add(request) { error in
      if error == nil {
        result(true)
      } else {
        self.playCue(cueType: cueType)
        result(false)
      }
    }
  }

  private func cancelCueNotification(cueType: String, notificationKey: String?) {
    let identifier = cueNotificationIdentifier(cueType: cueType, notificationKey: notificationKey)
    let legacyIdentifier = "rcodex.status.\(cueType)"
    let identifiers = identifier == legacyIdentifier
      ? [identifier]
      : [identifier, legacyIdentifier]
    notificationCenter.removePendingNotificationRequests(withIdentifiers: identifiers)
    notificationCenter.removeDeliveredNotifications(withIdentifiers: identifiers)
  }

  private func cueNotificationIdentifier(cueType: String, notificationKey: String?) -> String {
    guard let key = notificationKey, !key.isEmpty else {
      return "rcodex.status.\(cueType)"
    }
    let encoded = Data(key.utf8).base64EncodedString()
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "=", with: "")
    return "rcodex.status.\(cueType).\(encoded)"
  }

  private func playCue(cueType: String) {
    // 使用系统短提示音作为前台试听和无通知权限时的兜底；正式事件优先由本地通知播放系统通知音。
    let soundIds: [SystemSoundID]
    switch cueType {
    case "sessionCompleted":
      soundIds = [1007]
    case "sessionFailed":
      soundIds = [1006, 1006]
    default:
      soundIds = [1007, 1007]
    }

    for (index, soundId) in soundIds.enumerated() {
      DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(index * 140)) {
        AudioServicesPlaySystemSound(soundId)
      }
    }
    playHaptic(cueType: cueType)
  }

  private func playHaptic(cueType: String) {
    DispatchQueue.main.async {
      // iOS 不需要单独申请震动权限，是否真正震动由系统静音/触感设置和设备能力决定。
      switch cueType {
      case "sessionCompleted":
        let generator = UINotificationFeedbackGenerator()
        generator.prepare()
        generator.notificationOccurred(.success)
      case "sessionFailed":
        let generator = UINotificationFeedbackGenerator()
        generator.prepare()
        generator.notificationOccurred(.error)
      default:
        let generator = UINotificationFeedbackGenerator()
        generator.prepare()
        generator.notificationOccurred(.warning)
      }
      AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
    }
  }

  private func notificationPermissionStatus(settings: UNNotificationSettings) -> [String: Bool] {
    [
      "required": true,
      "granted": isNotificationSoundAuthorized(settings: settings),
    ]
  }

  private func isNotificationSoundAuthorized(settings: UNNotificationSettings) -> Bool {
    if settings.authorizationStatus == .authorized {
      return settings.soundSetting == .enabled
    }

    if #available(iOS 14.0, *), settings.authorizationStatus == .ephemeral {
      return settings.soundSetting == .enabled
    }

    return false
  }

  private func stringArgument(_ call: FlutterMethodCall, key: String) -> String? {
    guard let arguments = call.arguments as? [String: Any] else {
      return nil
    }
    return arguments[key] as? String
  }

  private func defaultNotificationTitle(cueType: String) -> String {
    switch cueType {
    case "sessionCompleted":
      return "rCodex 已完成"
    case "sessionFailed":
      return "rCodex 执行失败"
    default:
      return "rCodex 需要授权"
    }
  }

  private func defaultNotificationBody(cueType: String) -> String {
    switch cueType {
    case "sessionCompleted":
      return "当前会话已经处理完成"
    case "sessionFailed":
      return "当前会话执行失败，请打开 App 查看"
    default:
      return "有新的授权请求等待处理"
    }
  }

  override func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    push.registered(deviceToken)
    super.application(application, didRegisterForRemoteNotificationsWithDeviceToken: deviceToken)
  }

  override func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    NSLog("Remote notification registration failed (%ld)", (error as NSError).code)
    super.application(application, didFailToRegisterForRemoteNotificationsWithError: error)
  }

  override func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    if response.actionIdentifier == UNNotificationDefaultActionIdentifier,
       let route = response.notification.request.content.userInfo["route"] as? [String: Any] {
      push.open(route)
      completionHandler()
      return
    }
    super.userNotificationCenter(center, didReceive: response, withCompletionHandler: completionHandler)
  }

  override func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    let info = notification.request.content.userInfo
    let route = info["route"] as? [String: Any]
    if push.duplicate((route?["notificationKey"] ?? info["notificationKey"]) as? String) {
      completionHandler([])
      return
    }
    if route != nil {
      completionHandler([.alert, .sound])
      return
    }
    // 前台收到 rCodex 本地通知时也播放系统通知音，避免 iOS 默认静默展示。
    if notification.request.identifier.hasPrefix("rcodex.status.") {
      let cueType = notification.request.content.userInfo["cueType"] as? String ?? "approvalRequested"
      playHaptic(cueType: cueType)
      if #available(iOS 14.0, *) {
        completionHandler([.banner, .list, .sound])
      } else {
        completionHandler([.alert, .sound])
      }
      return
    }

    super.userNotificationCenter(
      center,
      willPresent: notification,
      withCompletionHandler: completionHandler
    )
  }
}
