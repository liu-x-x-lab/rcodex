import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import '../models/auth_config.dart';
import '../models/gateway_event.dart';

typedef WidgetSummaryRawFetcher = Future<String?> Function(AuthConfig config);

class WidgetRefreshService {
  WidgetRefreshService();

  static const MethodChannel _channel = MethodChannel('rcodex/widget');

  Timer? _debounceTimer;
  DateTime? _lastRefreshAt;
  Future<void>? _inFlight;
  AuthConfig? _snapshotConfig;
  String? _snapshotNamespaceId;
  WidgetSummaryRawFetcher? _snapshotFetcher;

  void configureSnapshotSource({
    required AuthConfig config,
    required String namespaceId,
    required WidgetSummaryRawFetcher fetcher,
  }) {
    _snapshotConfig = config;
    _snapshotNamespaceId = namespaceId;
    _snapshotFetcher = fetcher;
  }

  void clearSnapshotSource({String? namespaceId}) {
    if (namespaceId != null && _snapshotNamespaceId != namespaceId) {
      return;
    }
    _snapshotConfig = null;
    _snapshotNamespaceId = null;
    _snapshotFetcher = null;
  }

  @visibleForTesting
  void resetForTesting() {
    _debounceTimer?.cancel();
    _debounceTimer = null;
    _lastRefreshAt = null;
    _inFlight = null;
    _snapshotConfig = null;
    _snapshotNamespaceId = null;
    _snapshotFetcher = null;
  }

  Future<void> refreshNow() => _refresh(minIntervalMs: 2500);

  void requestRefreshForEvent(GatewayEvent event) {
    if (!_shouldRefresh(event.type) || event.isInternalSessionEvent) {
      return;
    }

    _debounceTimer?.cancel();
    _debounceTimer = Timer(const Duration(milliseconds: 1200), () {
      unawaited(_refresh(minIntervalMs: 5000));
    });
  }

  bool _shouldRefresh(String eventType) {
    return switch (eventType) {
      'session-started' ||
      'session-status' ||
      'session-output' ||
      'session-user-input' ||
      'approval-requested' ||
      'approval-resolved' ||
      'input-requested' ||
      'input-resolved' ||
      'session-finished' ||
      'botgroup-update' ||
      'taskbot-update' => true,
      _ => false,
    };
  }

  Future<void> _refresh({required int minIntervalMs}) async {
    final now = DateTime.now();
    final lastRefreshAt = _lastRefreshAt;
    if (lastRefreshAt != null &&
        now.difference(lastRefreshAt).inMilliseconds < minIntervalMs) {
      return;
    }
    final active = _inFlight;
    if (active != null) {
      return active;
    }

    _lastRefreshAt = now;
    final future = _performRefresh();
    _inFlight = future;
    try {
      await future;
    } finally {
      if (identical(_inFlight, future)) {
        _inFlight = null;
      }
    }
  }

  Future<void> _performRefresh() async {
    final config = _snapshotConfig;
    final namespaceId = _snapshotNamespaceId;
    final fetcher = _snapshotFetcher;
    if (config != null && fetcher != null) {
      try {
        final rawJson = await fetcher(config);
        if (rawJson != null && rawJson.trim().isNotEmpty) {
          final published = await _channel.invokeMethod<bool>(
            'publishSummarySnapshot',
            <String, dynamic>{'rawJson': rawJson, 'namespaceId': ?namespaceId},
          );
          if (published == true) {
            return;
          }
        }
      } on MissingPluginException {
        return;
      } on PlatformException {
        // 通道异常时回退一次常规触发；若仍失败则静默等待下次同步。
      } catch (_) {
        // 网络或解析异常不应阻塞会话主流程，回退由原生周期兜底。
      }
    }

    try {
      await _channel.invokeMethod<bool>('refreshWidgets');
    } on MissingPluginException {
      // 测试环境或非 Android 平台没有原生小组件通道，直接忽略。
    } on PlatformException {
      // 小组件刷新失败不应影响会话主流程，等待下一次事件或系统定时刷新即可。
    }
  }
}
