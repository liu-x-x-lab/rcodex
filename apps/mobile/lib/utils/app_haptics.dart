import 'dart:async';

import 'package:flutter/services.dart';

/// 全端统一触觉反馈语义工具：
/// 遵循系统级触感设置，不维护额外业务开关。
class AppHaptics {
  const AppHaptics._();

  /// 微触：档位切换、分段选择、复制成功、回底、边缘快切棘轮、AI 首字响应。
  static void tick() {
    unawaited(HapticFeedback.selectionClick());
  }

  /// 轻弹：发送消息、应用设置生效、打开侧栏。
  static void confirm() {
    unawaited(HapticFeedback.lightImpact());
  }

  /// 沉稳：停止/中断生成、权限审批、拍板提交、长按菜单、批量删除确认。
  static void action() {
    unawaited(HapticFeedback.mediumImpact());
  }

  /// 警示：审批被拒/蓄力失败、Gateway 断连、文件下载失败（间隔 70ms 双次短震）。
  static void warning() {
    unawaited(HapticFeedback.selectionClick());
    unawaited(
      Future<void>.delayed(
        const Duration(milliseconds: 70),
        HapticFeedback.selectionClick,
      ),
    );
  }
}
