import 'dart:async';

import 'package:rcodex_protocol/services/gateway_api_exception.dart';

/// HTTP 转发失败不等于业务拒绝；仅允许无业务码或已知传输码进入接收确认。
bool isUncertainSessionSubmission(Object error) {
  if (error is! GatewayApiException) return true;
  if (error.statusCode != 502 &&
      error.statusCode != 503 &&
      error.statusCode != 504) {
    return false;
  }
  final code = error.code?.trim();
  return code == null ||
      code.isEmpty ||
      const {
        'relay_loopback_failed',
        'relay_frame_handling_failed',
        'relay_request_timeout',
        'relay_gateway_offline',
        'relay_unavailable',
        'relay_control_backpressure',
      }.contains(code);
}

/// 只读确认已提交的消息，绝不重发 POST，也不凭会话 running 推断接收成功。
Future<bool> recoverSessionSubmission({
  required Object error,
  required bool Function() isConfirmed,
  required Future<void> Function() reconcileEvents,
  Duration confirmationTimeout = const Duration(seconds: 3),
}) async {
  if (!isUncertainSessionSubmission(error)) return false;
  if (isConfirmed()) return true;
  try {
    // 调用方复用同步调度器和两页事件上限；弱网只等待有限时间，保留原始失败。
    await reconcileEvents().timeout(confirmationTimeout);
  } catch (_) {
    // 校准失败期间仍可能经 WebSocket 收到权威接收事件。
  }
  return isConfirmed();
}
