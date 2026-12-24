import 'dart:async';

import 'package:flutter/services.dart';

import '../models/session_open_request.dart';

class SessionOpenRequestService {
  SessionOpenRequestService({
    MethodChannel channel = const MethodChannel('rcodex/session_overlay'),
  }) : this._(channel);

  SessionOpenRequestService._(this._channel);

  final MethodChannel _channel;
  final StreamController<SessionOpenRequest> _requestsController =
      StreamController<SessionOpenRequest>.broadcast(sync: true);
  bool _initialized = false;
  bool _disposed = false;
  String? _lastRequestId;

  Stream<SessionOpenRequest> get requests => _requestsController.stream;

  /// 应用内的任务结果等入口与系统入口共享空间切换和会话定位。
  void openSession(SessionOpenRequest request) => _emit(request);

  Future<void> initialize() async {
    if (_initialized || _disposed) {
      return;
    }
    _initialized = true;
    _channel.setMethodCallHandler(handlePlatformMethodCall);
    try {
      final pending = await _channel.invokeMapMethod<String, dynamic>(
        'consumePendingOpenRequest',
      );
      _emit(SessionOpenRequest.tryParse(pending));
    } on MissingPluginException {
      // 非 Android 平台没有系统悬浮入口，保持空事件流即可。
    } on PlatformException {
      // 冷启动请求属于辅助入口，读取失败不影响正常进入 App。
    }
  }

  Future<dynamic> handlePlatformMethodCall(MethodCall call) async {
    if (call.method != 'openSession' || _disposed) {
      return false;
    }
    final arguments = call.arguments;
    final request = arguments is Map
        ? SessionOpenRequest.tryParse(arguments)
        : null;
    if (request == null) {
      return false;
    }
    _emit(request);
    return true;
  }

  void _emit(SessionOpenRequest? request) {
    if (request == null || _disposed) {
      return;
    }
    final requestId = request.requestId;
    if (requestId != null && requestId == _lastRequestId) {
      return;
    }
    if (requestId != null) {
      _lastRequestId = requestId;
    }
    _requestsController.add(request);
  }

  Future<void> dispose() async {
    if (_disposed) {
      return;
    }
    _disposed = true;
    _channel.setMethodCallHandler(null);
    await _requestsController.close();
  }
}
