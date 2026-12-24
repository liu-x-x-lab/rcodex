import Flutter
import UIKit
#if canImport(ActivityKit)
import ActivityKit
#endif

// 深链与活动入参共用严格白名单，拒绝重复参数和路径穿越。
enum LiveRoute {
  static func valid(_ value: String) -> Bool {
    value != "." && value != ".." && value.range(of: #"^[a-zA-Z0-9._:-]{1,128}\z"#, options: .regularExpression) != nil
  }

  static func parse(_ url: URL) -> [String: Any]? {
    guard let c = URLComponents(url: url, resolvingAgainstBaseURL: false),
          c.scheme == "rcodex", c.host == "live-activity", c.path.isEmpty,
          c.user == nil, c.password == nil, c.port == nil, c.fragment == nil else { return nil }
    var result = [String: String]()
    for item in c.queryItems ?? [] {
      guard ["targetType", "targetId", "gatewayId"].contains(item.name),
            result[item.name] == nil, let value = item.value, valid(value) else { return nil }
      result[item.name] = value
    }
    guard let kind = result["targetType"], ["session", "botgroup", "taskbot"].contains(kind),
          result["targetId"] != nil else { return nil }
    result["eventType"] = "live_activity"
    result["notificationKey"] = "live-activity"
    return result
  }
}

@MainActor
final class LiveActivityBridge {
  private let channel: FlutterMethodChannel
  private var manager: AnyObject?

  init(_ messenger: FlutterBinaryMessenger) {
    channel = FlutterMethodChannel(name: "rcodex/live_activity", binaryMessenger: messenger)
    channel.setMethodCallHandler { [weak self] call, result in
      #if canImport(ActivityKit)
      if #available(iOS 16.2, *), let self = self {
        let m = self.manager as? LiveManager ?? LiveManager(self.channel)
        self.manager = m
        m.submit(call, result)
        return
      }
      #endif
      if call.method == "isSupportedAndEnabled" {
        result(["supported": false, "enabled": false, "supportsPushToStart": false])
      } else { result(nil) }
    }
  }
}

#if canImport(ActivityKit)
@available(iOS 16.2, *)
@MainActor
private final class LiveManager {
  typealias Attributes = RcodexTaskAttributes
  typealias Item = Activity<Attributes>
  let channel: FlutterMethodChannel
  private var jobs = [String: Task<Void, Never>]()
  private var tail: Task<Void, Never>?
  private var accepting = false

  init(_ channel: FlutterMethodChannel) { self.channel = channel }

  // 主线程在 await 期间允许重入，抢占和创建必须排队。
  private func enqueue(_ work: @escaping @MainActor () async -> Void) {
    let previous = tail
    tail = Task {
      await previous?.value
      await work()
    }
  }

  func submit(_ call: FlutterMethodCall, _ result: @escaping FlutterResult) {
    enqueue {
      let args = call.arguments as? [String: Any] ?? [:]
      switch call.method {
      case "isSupportedAndEnabled":
        var remote = false
        if #available(iOS 17.2, *) { remote = true }
        result(["supported": true, "enabled": ActivityAuthorizationInfo().areActivitiesEnabled,
                "supportsPushToStart": remote])
      case "openSettings":
        if let url = URL(string: UIApplication.openSettingsURLString) {
          // 显式选择回调重载，避免等待设置跳转阻塞后续活动更新。
          UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
        result(nil)
      case "observePushToStartToken":
        if #available(iOS 17.2, *) { self.observeStart() }
        result(nil)
      case "observeActivities":
        self.accepting = true
        self.observeActivities()
        await self.trim(to: 2)
        result(nil)
      case "endAllActivities":
        self.accepting = false
        for job in self.jobs.values { job.cancel() }
        self.jobs.removeAll()
        for item in Item.activities { await item.end(nil, dismissalPolicy: .immediate) }
        result(nil)
      case "endActivity":
        for item in Item.activities where self.matches(item, args) {
          await item.end(nil, dismissalPolicy: .immediate)
        }
        result(nil)
      case "startOrUpdateActivity":
        do { try await self.update(args); result(nil) }
        catch { result(FlutterError(code: "activity_unavailable", message: nil, details: nil)) }
      default: result(FlutterMethodNotImplemented)
      }
    }
  }

  static func hex(_ token: Data) -> String { token.map { String(format: "%02x", $0) }.joined() }

  @available(iOS 17.2, *)
  private func observeStart() {
    guard jobs["start"] == nil else { return }
    if let token = Item.pushToStartToken { channel.invokeMethod("onPushToStartToken", arguments: Self.hex(token)) }
    jobs["start"] = Task {
      for await token in Item.pushToStartTokenUpdates {
        guard !Task.isCancelled else { break }
        channel.invokeMethod("onPushToStartToken", arguments: Self.hex(token))
      }
    }
  }

  private func observeActivities() {
    for item in Item.activities { watch(item) }
    guard jobs["updates"] == nil else { return }
    jobs["updates"] = Task {
      for await item in Item.activityUpdates {
        guard !Task.isCancelled else { break }
        enqueue {
          guard self.accepting else { return }
          self.watch(item)
          await self.trim(to: 2)
        }
      }
    }
  }

  private func watch(_ item: Item) {
    guard jobs[item.id] == nil else { return }
    let a = item.attributes
    var route = ["targetId": a.targetId, "targetType": a.targetType.rawValue, "activityId": item.id]
    route["gatewayId"] = a.gatewayId
    let send: (Data) -> Void = { data in
      var message = route
      message["activityPushToken"] = Self.hex(data)
      self.channel.invokeMethod("onActivityPushToken", arguments: message)
    }
    if let token = item.pushToken { send(token) }
    jobs[item.id] = Task {
      for await token in item.pushTokenUpdates {
        guard !Task.isCancelled else { break }
        send(token)
      }
    }
    jobs["state:" + item.id] = Task {
      for await state in item.activityStateUpdates {
        guard !Task.isCancelled else { break }
        if state == .ended || state == .dismissed {
          jobs.removeValue(forKey: item.id)?.cancel()
          jobs.removeValue(forKey: "state:" + item.id)
          channel.invokeMethod("onActivityEnded", arguments: route)
          break
        }
      }
    }
  }

  private func priority(_ status: Attributes.ContentState.Status) -> Int {
    switch status {
    case .waitingApproval, .waitingDecision: return 2
    case .running: return 1
    default: return 0
    }
  }

  @discardableResult
  private func trim(to count: Int, incoming: Int = 2) async -> Bool {
    let sorted = Item.activities.sorted {
      let a = $0.content.state, b = $1.content.state
      return (priority(a.status), a.updatedAtEpochSec) < (priority(b.status), b.updatedAtEpochSec)
    }
    for item in sorted.prefix(max(0, sorted.count - count)) {
      guard priority(item.content.state.status) <= incoming else { return false }
      await item.end(nil, dismissalPolicy: .immediate)
    }
    return true
  }

  private func matches(_ item: Item, _ args: [String: Any]) -> Bool {
    let a = item.attributes
    return a.targetId == (args["targetId"] as? String) &&
      a.targetType.rawValue == (args["targetType"] as? String) && a.gatewayId == (args["gatewayId"] as? String)
  }

  private func update(_ args: [String: Any]) async throws {
    guard accepting, let id = args["targetId"] as? String, LiveRoute.valid(id),
          let type = Attributes.TargetType(rawValue: args["targetType"] as? String ?? ""),
          let status = Attributes.ContentState.Status(rawValue: args["status"] as? String ?? ""),
          let phase = args["phaseLabel"] as? String else { return }
    let hidden = args["hideDetails"] as? Bool == true
    let fallback = type == .session ? "会话任务" : (type == .taskbot ? "智能体任务" : "协作群任务")
    let title = hidden ? fallback : (args["title"] as? String ?? fallback)
    let space = hidden ? nil : args["spaceName"] as? String
    let generic: String
    switch status {
    case .running: generic = "任务进行中"
    case .waitingApproval: generic = "等待审批"
    case .waitingDecision: generic = "等待拍板"
    case .completed: generic = "已完成"
    case .failed: generic = "执行中断"
    }
    let state = Attributes.ContentState(
      status: status, phaseLabel: hidden ? generic : phase, progress: args["progress"] as? Int,
      stepText: hidden ? nil : args["stepText"] as? String,
      updatedAtEpochSec: Int(Date().timeIntervalSince1970),
      startedAtEpochSec: args["startedAtEpochSec"] as? Int,
      actorName: hidden ? nil : args["actorName"] as? String,
      activeWorkers: hidden ? nil : args["activeWorkers"] as? Int,
      pendingCount: hidden ? nil : args["pendingCount"] as? Int,
      stepCurrent: hidden ? nil : args["stepCurrent"] as? Int,
      stepTotal: hidden ? nil : args["stepTotal"] as? Int)
    let content = ActivityContent(state: state, staleDate: nil)
    if let item = Item.activities.first(where: { matches($0, args) }) {
      // ActivityKit 的标题与空间不可更新，隐藏详情时必须撤下旧卡。
      if hidden && (item.attributes.title != fallback || item.attributes.spaceName != nil) {
        await item.end(content, dismissalPolicy: .immediate)
      } else {
        if priority(status) == 0 {
          await item.end(content, dismissalPolicy: .after(Date().addingTimeInterval(1800)))
        } else {
          await item.update(content)
        }
        return
      }
    }
    guard priority(status) > 0, UIApplication.shared.applicationState == .active,
          await trim(to: 1, incoming: priority(status)) else { return }
    let attributes = Attributes(targetType: type, targetId: id, title: title,
                                gatewayId: args["gatewayId"] as? String, spaceName: space)
    watch(try Item.request(attributes: attributes, content: content, pushType: .token))
  }
}
#endif
