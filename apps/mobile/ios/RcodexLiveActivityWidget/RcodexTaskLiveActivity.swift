import ActivityKit
import SwiftUI
import WidgetKit

private typealias StateData = RcodexTaskAttributes.ContentState
private typealias Context = ActivityViewContext<RcodexTaskAttributes>

private func rgb(_ hex: Int) -> Color {
  Color(red: Double(hex >> 16) / 255, green: Double(hex >> 8 & 255) / 255,
        blue: Double(hex & 255) / 255)
}

private extension StateData {
  func tint(_ dark: Bool = true) -> Color {
    switch status {
    case .running: return rgb(dark ? 0xFF6B3D : 0xBF3B19)
    case .waitingApproval, .waitingDecision: return rgb(dark ? 0xFBBF24 : 0x9A4D05)
    case .completed: return rgb(dark ? 0x4ADE80 : 0x16653D)
    case .failed: return rgb(dark ? 0xF87171 : 0xB42B23)
    }
  }

  var icon: String {
    switch status {
    case .running: return "circle.fill"
    case .waitingApproval: return "hand.raised.fill"
    case .waitingDecision: return "checklist"
    case .completed: return "checkmark.circle.fill"
    case .failed: return "exclamationmark.triangle.fill"
    }
  }
}

private struct Branch: View {
  let accent: Color
  var size: CGFloat = 16
  var body: some View {
    Canvas { canvas, _ in
      canvas.scaleBy(x: size / 48, y: size / 48)
      canvas.translateBy(x: -8, y: -8)
      var path = Path()
      path.move(to: CGPoint(x: 20, y: 49))
      path.addLine(to: CGPoint(x: 20, y: 28))
      path.addQuadCurve(to: CGPoint(x: 32, y: 16), control: CGPoint(x: 20, y: 16))
      path.addLine(to: CGPoint(x: 44, y: 16))
      canvas.stroke(path, with: .foreground, style: StrokeStyle(lineWidth: 10, lineCap: .round))
      canvas.fill(Path(ellipseIn: CGRect(x: 32.8, y: 32.8, width: 14.4, height: 14.4)), with: .color(accent))
    }.frame(width: size, height: size).accessibilityHidden(true)
  }
}

private struct LivePalette {
  let dark: Bool
  var ink: Color { rgb(dark ? 0xF5F3EE : 0x161614) }
  var glass: Color { rgb(dark ? 0x141518 : 0xFAF9F6).opacity(dark ? 0.80 : 0.84) }
}

private struct LiveDisplayModel {
  let state: StateData
  let title: String
  let symbol: String
  let eyebrow: String?
  let summary: String?
  let workers: Int?
  let pending: Int?
  let ratio: String?
  let fraction: CGFloat?
  var start: Date? {
    guard state.status != .completed, state.status != .failed,
          let seconds = state.startedAtEpochSec, seconds > 0 else { return nil }
    return Date(timeIntervalSince1970: Double(seconds))
  }

  // 旧载荷仅识别约定的开头，避免把问题正文里的数字、日期当作进度。
  private static func numbers(_ text: String, _ pattern: String) -> [Int] {
    guard let re = try? NSRegularExpression(pattern: pattern),
          let match = re.firstMatch(in: text, range: NSRange(text.startIndex..., in: text))
    else { return [] }
    return (1..<match.numberOfRanges).compactMap { index in
      guard let range = Range(match.range(at: index), in: text) else { return nil }
      return Int(text[range])
    }
  }

  init(_ context: Context) {
    let a = context.attributes
    let s = context.state
    state = s
    title = a.title
    let entity: String
    switch a.targetType {
    case .session: (symbol, entity) = ("terminal", "会话")
    case .botgroup: (symbol, entity) = ("person.2.fill", "协作群")
    case .taskbot: (symbol, entity) = ("cpu", "智能体")
    }
    let text = (s.stepText ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    let count = s.activeWorkers ?? Self.numbers(s.phaseLabel, #"^([1-9]\d?)\s*位?(?:成员|人)(?:协作|并行)"#).first
    workers = a.targetType == .botgroup ? count : nil
    pending = s.pendingCount ?? Self.numbers(text, #"^([1-9]\d?)\s*(?:项待|个选项)"#).first
    let pair: [Int]
    if let current = s.stepCurrent, let total = s.stepTotal {
      pair = [current, total]
    } else {
      pair = Self.numbers(text, #"^(\d{1,3})/(\d{1,3})(?:$|\s*·)"#)
    }
    var detail = text
    if pair.count == 2, pair[1] > 0, pair[1] <= 512, pair[0] >= 0, pair[0] <= pair[1] {
      let label = "\(pair[0])/\(pair[1])"
      ratio = label
      fraction = CGFloat(pair[0]) / CGFloat(pair[1])
      if s.status == .running && s.progress != nil {
        if text == label { detail = "" }
        if text.hasPrefix(label + " · ") { detail = String(text.dropFirst(label.count + 3)) }
      }
    } else {
      ratio = nil
      fraction = nil
    }
    summary = detail.isEmpty || detail == s.phaseLabel ? nil : detail
    var parts = [String]()
    if let space = a.spaceName, !space.isEmpty, space != a.title { parts.append(space) }
    parts.append(entity)
    if let n = count, n > 0 {
      if a.targetType == .botgroup { parts.append("\(n)人并行") }
      if a.targetType == .taskbot { parts.append("\(n)个对话") }
    }
    if let actor = s.actorName, !actor.isEmpty, !text.hasPrefix(actor + "：") { parts.append(actor) }
    eyebrow = parts.count > 1 ? parts.joined(separator: " · ") : nil
  }

  var action: String? {
    switch state.status {
    case .waitingApproval: return (pending.map { "\($0) 项待审 · " } ?? "") + "轻点前往审批"
    case .waitingDecision: return (pending.map { "\($0) 个选项 · " } ?? "") + "轻点前往拍板"
    case .failed: return "轻点查看详情"
    default: return nil
    }
  }
}

private struct GeekPulseBars: View {
  @Environment(\.isLuminanceReduced) private var dim
  var body: some View {
    if !dim {
      HStack(alignment: .center, spacing: 2) {
        ForEach([5, 11, 8], id: \.self) { h in
          Capsule().frame(width: 3, height: CGFloat(h))
        }
      }.frame(width: 14, height: 11).accessibilityHidden(true)
    } else {
      Circle().frame(width: 6, height: 6)
    }
  }
}

private struct Ring: View {
  let value: CGFloat
  let size: CGFloat
  var body: some View {
    let width: CGFloat = size >= 20 ? 2.5 : 2
    ZStack {
      Circle().stroke(lineWidth: width).opacity(0.24)
      Circle().trim(from: 0, to: value)
        .stroke(style: StrokeStyle(lineWidth: width, lineCap: .round)).rotationEffect(.degrees(-90))
      Circle().frame(width: size * 0.21, height: size * 0.21)
    }.frame(width: size, height: size)
  }
}

private struct CompactLeading: View {
  let model: LiveDisplayModel
  var body: some View {
    let mark = Branch(accent: model.state.tint(), size: 15)
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 3) {
        mark
        Image(systemName: model.symbol).font(.system(size: 11, weight: .semibold)).opacity(0.68)
      }.fixedSize().frame(minWidth: 30)
      mark
    }.foregroundColor(rgb(0xF5F3EE)).accessibilityHidden(true)
  }
}

private struct CompactTrailing: View {
  let model: LiveDisplayModel
  var body: some View {
    let s = model.state
    Group {
      if s.status != .running {
        let icon = Image(systemName: s.icon).font(.system(size: 14))
        ViewThatFits(in: .horizontal) {
          if s.status == .waitingApproval || s.status == .waitingDecision {
            HStack(spacing: 3) {
              icon
              Text(model.pending.map { String($0) } ?? (s.status == .waitingApproval ? "待审" : "拍板"))
            }.fixedSize()
          } else if let elapsed = s.shortElapsedLabel {
            HStack(spacing: 3) { icon; Text(elapsed) }.fixedSize()
          }
          icon
        }
      } else if let percent = s.progress {
        ViewThatFits(in: .horizontal) {
          Text("\(percent)%").fixedSize()
          Text("\(percent)").fixedSize()
          Ring(value: CGFloat(percent) / 100, size: 14)
        }
      } else if let ratio = model.ratio, let value = model.fraction {
        ViewThatFits(in: .horizontal) {
          Text(ratio).fixedSize()
          Ring(value: value, size: 14)
        }
      } else if let n = model.workers {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 2) { Image(systemName: model.symbol); Text("\(n)") }.fixedSize()
          Text("\(n)人").fixedSize()
          Text("\(n)").fixedSize()
        }
      } else if let start = model.start {
        ViewThatFits(in: .horizontal) {
          Text(start, style: .timer).font(.system(size: 12, weight: .semibold, design: .rounded))
            .multilineTextAlignment(.trailing).minimumScaleFactor(0.76)
            .frame(width: 44, alignment: .trailing)
          GeekPulseBars()
        }
      } else {
        GeekPulseBars()
      }
    }.font(.system(size: 13, weight: .semibold, design: .rounded))
      .monospacedDigit().contentTransition(.numericText()).lineLimit(1)
      .foregroundColor(s.tint()).frame(maxWidth: 46)
      .accessibilityElement(children: .combine).accessibilityLabel(Text(s.phaseLabel))
  }
}

private struct Minimal: View {
  let model: LiveDisplayModel
  @ViewBuilder private func signal(_ narrow: Bool) -> some View {
    let s = model.state
    if s.status != .running {
      Image(systemName: s.icon).font(.system(size: narrow ? 13 : 15))
    } else if let value = s.progress.map({ CGFloat($0) / 100 }) ?? model.fraction {
      Ring(value: value, size: narrow ? 18 : 20)
    } else if !narrow, let n = model.workers, n >= 2 {
      Text("\(n)").font(.system(size: 11, weight: .bold, design: .rounded))
        .monospacedDigit().contentTransition(.numericText()).frame(width: 20, height: 20)
        .background(Circle().stroke(lineWidth: 1.5).opacity(0.35))
    } else {
      Branch(accent: s.tint(), size: narrow ? 14 : 16).foregroundColor(rgb(0xF5F3EE))
    }
  }
  var body: some View {
    ViewThatFits(in: .horizontal) {
      signal(false).frame(width: 32)
      signal(true)
    }.foregroundColor(model.state.tint())
      .accessibilityElement(children: .ignore).accessibilityLabel(Text(model.state.phaseLabel))
  }
}

private struct TaskClock: View {
  let model: LiveDisplayModel
  var body: some View {
    Group {
      if let start = model.start {
        Text(start, style: .timer).frame(width: 56, alignment: .leading)
      } else if let elapsed = model.state.elapsedLabel {
        Text(elapsed).frame(width: 56, alignment: .leading)
      }
    }.font(.system(size: 11, weight: .medium, design: .rounded))
      .monospacedDigit().lineLimit(1).minimumScaleFactor(0.76).opacity(0.70)
  }
}

private struct StatusPill: View {
  let state: StateData
  let dark: Bool
  var body: some View {
    let tint = state.tint(dark)
    HStack(spacing: 5) {
      if state.status == .running {
        Circle().frame(width: 6, height: 6)
      } else {
        Image(systemName: state.icon)
      }
      Text(state.phaseLabel).lineLimit(1).contentTransition(.interpolate)
    }.font(.system(size: 12, weight: .semibold)).foregroundColor(tint)
      .padding(.horizontal, 8).padding(.vertical, 4)
      .background(tint.opacity(dark ? 0.15 : 0.10), in: Capsule())
  }
}

private struct Details: View {
  @Environment(\.isLuminanceReduced) private var dim
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let model: LiveDisplayModel
  let dark: Bool
  var lock = false

  var body: some View {
    let s = model.state
    let tint = s.tint(dark)
    let motion: Animation? = dim || reduceMotion ? nil : .easeInOut(duration: 0.35)
    VStack(alignment: .leading, spacing: 7) {
      Text(model.title).font(.system(size: 15, weight: .semibold)).lineLimit(1)
      if let step = model.summary {
        Text(step).font(.system(size: 13)).lineSpacing(2).lineLimit(2)
          .opacity(dim ? 0.9 : (lock ? (dark ? 0.82 : 0.76) : 0.78))
          .contentTransition(.interpolate)
      }
      if let action = model.action {
        let failed = s.status == .failed
        HStack {
          Image(systemName: s.icon).foregroundColor(tint)
          Text(action).lineLimit(1)
          Spacer()
          Image(systemName: "chevron.right")
        }.font(.system(size: 12.5, weight: .semibold))
          .padding(.horizontal, 10).frame(height: 30)
          .foregroundColor(failed && dark ? rgb(0xFCA5A5) : tint)
          .background(tint.opacity(failed ? (dark ? 0.15 : 0.10) : (dark ? 0.16 : 0.11)),
                      in: ContainerRelativeShape())
      } else if let p = s.progress, s.status == .running || (s.status == .completed && p == 100) {
        HStack {
          GeometryReader { geo in
            Capsule().opacity(dark ? 0.16 : 0.11).overlay(alignment: .leading) {
              Capsule().fill(tint).frame(width: geo.size.width * CGFloat(p) / 100)
            }
          }.frame(height: 5).accessibilityHidden(true)
          Text((model.ratio.map { $0 + " · " } ?? "") + "\(p)%")
            .font(.system(size: 12, weight: .semibold, design: .rounded))
            .monospacedDigit().contentTransition(.numericText()).fixedSize()
        }.animation(motion, value: p)
      } else if !dim && s.status == .running && model.summary == nil {
        GeekPulseBars().foregroundColor(tint)
      }
    }.frame(maxWidth: .infinity, alignment: .leading)
      .animation(motion, value: s.status).animation(motion, value: model.summary)
  }
}

private struct LockCard: View {
  @Environment(\.colorScheme) private var scheme
  @Environment(\.isLuminanceReduced) private var dim
  let context: Context
  var body: some View {
    let model = LiveDisplayModel(context)
    let palette = LivePalette(dark: scheme == .dark || dim)
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 4) {
        Branch(accent: model.state.tint(palette.dark))
        Image(systemName: model.symbol).font(.system(size: 12)).accessibilityHidden(true)
        if let label = model.eyebrow {
          Text(label).lineLimit(1).font(.system(size: 11, weight: .medium))
            .opacity(dim ? 0.9 : 0.70)
        }
        Spacer(minLength: 0)
        StatusPill(state: model.state, dark: palette.dark).layoutPriority(1)
        TaskClock(model: model)
      }
      Details(model: model, dark: palette.dark, lock: true)
    }.padding(14).foregroundColor(palette.ink)
      .transaction { if dim { $0.disablesAnimations = true } }
      .accessibilityElement(children: .combine)
      .activityBackgroundTint(palette.glass)
      .activitySystemActionForegroundColor(palette.ink).widgetURL(context.attributes.url)
  }
}

struct RcodexTaskLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: RcodexTaskAttributes.self) { context in
      LockCard(context: context)
    } dynamicIsland: { c in
      let model = LiveDisplayModel(c)
      let ink = LivePalette(dark: true).ink
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 5) {
            Branch(accent: c.state.tint(), size: 20)
            VStack(alignment: .leading, spacing: 1) {
              Image(systemName: model.symbol).font(.system(size: 13, weight: .medium)).opacity(0.68)
              TaskClock(model: model)
            }
          }.foregroundColor(ink)
        }
        DynamicIslandExpandedRegion(.trailing) {
          StatusPill(state: c.state, dark: true)
        }
        DynamicIslandExpandedRegion(.center) {
          if let label = model.eyebrow {
            Text(label).font(.system(size: 11, weight: .medium)).lineLimit(1)
              .foregroundColor(ink.opacity(0.68))
          }
        }
        DynamicIslandExpandedRegion(.bottom) {
          Details(model: model, dark: true).padding(.horizontal, 4).foregroundColor(ink)
        }
      } compactLeading: {
        CompactLeading(model: model)
      } compactTrailing: {
        CompactTrailing(model: model)
      } minimal: {
        Minimal(model: model)
      }.widgetURL(c.attributes.url).keylineTint(c.state.tint().opacity(0.65))
    }
  }
}
