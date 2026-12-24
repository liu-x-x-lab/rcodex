#if canImport(ActivityKit)
import ActivityKit
import Foundation

@available(iOS 16.2, *)
public struct RcodexTaskAttributes: ActivityAttributes, Hashable {
  public struct ContentState: Codable, Hashable {
    public enum Status: String, Codable, Hashable {
      case running
      case waitingApproval = "waiting_approval"
      case waitingDecision = "waiting_decision"
      case completed
      case failed
    }

    public var status: Status
    public var phaseLabel: String        // ≤32 字符，对齐 apns-payload.ts
    public var progress: Int?            // 0..100，nil 时严禁显示 0%，改渲染不定态活跃指示
    public var stepText: String?         // ≤72 字符，可选极短阶段摘要
    public var updatedAtEpochSec: Int    // Unix 秒，与后端 timestamp 同步

    public var startedAtEpochSec: Int? = nil

    public var actorName: String? = nil
    public var activeWorkers: Int? = nil
    public var pendingCount: Int? = nil
    public var stepCurrent: Int? = nil
    public var stepTotal: Int? = nil

    public var shortElapsedLabel: String? {
      guard elapsedLabel != nil, let start = startedAtEpochSec else { return nil }
      let seconds = updatedAtEpochSec - start
      guard seconds < 3600 else { return nil }
      return seconds < 60 ? "\(seconds)s" : "\(seconds / 60)m"
    }

    // 终态只使用载荷中的结束时间，重绘或重新解码时耗时不再变化。
    public var elapsedLabel: String? {
      guard status == .completed || status == .failed,
            let start = startedAtEpochSec, start > 0, updatedAtEpochSec >= start else { return nil }
      let seconds = updatedAtEpochSec - start
      return seconds < 60 ? "\(seconds)s" : "\(seconds / 60)m\(seconds % 60)s"
    }

    public init(
      status: Status,
      phaseLabel: String,
      progress: Int? = nil,
      stepText: String? = nil,
      updatedAtEpochSec: Int,
      startedAtEpochSec: Int? = nil,
      actorName: String? = nil,
      activeWorkers: Int? = nil,
      pendingCount: Int? = nil,
      stepCurrent: Int? = nil,
      stepTotal: Int? = nil
    ) {
      self.actorName = actorName
      self.activeWorkers = activeWorkers
      self.pendingCount = pendingCount
      self.stepCurrent = stepCurrent
      self.stepTotal = stepTotal
      self.status = status
      self.phaseLabel = phaseLabel
      self.progress = progress
      self.stepText = stepText
      self.updatedAtEpochSec = updatedAtEpochSec
      self.startedAtEpochSec = startedAtEpochSec
    }
  }

  public enum TargetType: String, Codable, Hashable {
    case session
    case botgroup
    case taskbot
  }

  public var targetType: TargetType
  public var targetId: String
  public var title: String               // ≤48 字符，脱敏短标题
  public var gatewayId: String?
  public var spaceName: String? = nil

  public init(targetType: TargetType, targetId: String, title: String, gatewayId: String? = nil,
              spaceName: String? = nil) {
    self.spaceName = spaceName
    self.targetType = targetType
    self.targetId = targetId
    self.title = title
    self.gatewayId = gatewayId
  }
}
#endif

#if canImport(ActivityKit)
@available(iOS 16.2, *)
extension RcodexTaskAttributes {
  var url: URL? {
    var url = URLComponents()
    url.scheme = "rcodex"
    url.host = "live-activity"
    var items = [URLQueryItem(name: "targetType", value: targetType.rawValue),
                 URLQueryItem(name: "targetId", value: targetId)]
    if let id = gatewayId { items.append(URLQueryItem(name: "gatewayId", value: id)) }
    url.queryItems = items
    return url.url
  }
}
#endif
