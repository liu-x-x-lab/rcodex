import 'dart:async';
import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import '../di/platform_binding.dart';
import '../di/service_registry.dart';
import '../models/auth_config.dart';
import '../models/gateway_event.dart';
import '../models/gateway_namespace.dart';
import '../models/session_open_request.dart';
import 'gateway_connection_resolver.dart';
import 'gateway_endpoint.dart';
import 'local_storage_service.dart';
import 'relay_e2ee_http_client.dart';
import 'sound_cue_settings_service.dart';

part 'live_activity_summary.dart';
part 'live_activity_service.dart';

class ApnsPushService {
  ApnsPushService({
    required this.enabled,
    this.settings,
    this.addPostFrameCallback = PlatformBinding.addPostFrameCallback,
    bool? liveEnabled,
    http.Client? client,
  }) : liveEnabled = liveEnabled ?? enabled,
       _client = client ?? sharedRelayE2eeHttpClient;

  static const channel = MethodChannel('rcodex/apns_push');
  final SoundCueSettingsService? settings;
  final void Function(void Function(Duration)) addPostFrameCallback;
  final bool enabled;
  final bool liveEnabled;
  final http.Client _client;
  GatewayNamespaceState? _state;
  AppLifecycleListener? _listener;
  Future<void> _queue = Future.value();
  final _bindings = <String, (String, String, String, String?, bool, bool)>{};
  bool _hideDetails = false;
  final _live = _LiveState();
  Object? _pendingLiveRoute;
  void Function(SessionOpenRequest?)? _open;
  VoidCallback? _onUnbindFailure;

  Future<void> start(
    GatewayNamespaceState state,
    void Function(SessionOpenRequest?) open, {
    VoidCallback? onUnbindFailure,
  }) async {
    if (!enabled && !liveEnabled) return;
    _open = open;
    if (enabled && liveEnabled) _liveChannel.setMethodCallHandler(_onLive);
    _onUnbindFailure = onUnbindFailure;
    _state = state;
    _listener ??= AppLifecycleListener(onResume: refresh);
    if (!enabled) {
      await refresh();
      return;
    }
    channel.setMethodCallHandler((call) async {
      if (call.method == 'onPushToken') {
        await refresh(token: call.arguments);
      } else if (call.method == 'onNotificationTap') {
        await _tap(call.arguments);
      }
    });
    try {
      final pending = await channel.invokeMethod<Object>(
        'consumePendingLaunchRoute',
      );
      if (pending != null) await _tap(pending);
    } on Exception {
      debugPrint('无法读取通知，仍可正常进入应用。');
    }
    await refresh();
  }

  void dispose() {
    if (!enabled && !liveEnabled) return;
    if (enabled && liveEnabled) _liveChannel.setMethodCallHandler(null);
    _live.active = false;
    _live.events.clear();
    _listener?.dispose();
    _listener = null;
    if (enabled) channel.setMethodCallHandler(null);
    _open = null;
    _onUnbindFailure = null;
  }

  int _tapSequence = 0;

  Future<void> _tap(Object? raw) async {
    final state = _state;
    if (state == null) return;
    if (state.active == null &&
        raw is Map &&
        raw['eventType'] == 'live_activity') {
      _pendingLiveRoute = raw;
      return;
    }
    final sequence = ++_tapSequence;
    var request = parseRoute(raw, state);
    final active = state.active;
    // 直连地址没有节点编号。只探测当前空间，不能用通知中的值拼接请求地址。
    if (request == null &&
        raw is Map &&
        raw['gatewayId'] is String &&
        active != null &&
        !active.isDemo &&
        active.config.token.isNotEmpty &&
        GatewayEndpoint.gatewayIdFromBaseUrl(active.config.baseUrl) == null) {
      if (await _isDirectGateway(active.config, raw['gatewayId'])) {
        request = parseRoute(
          {...raw}..remove('gatewayId'),
          GatewayNamespaceState(namespaces: [active], activeId: active.id),
        );
      }
    }
    if (sequence == _tapSequence && identical(state, _state)) {
      _open?.call(request);
    }
  }

  Future<bool> _isDirectGateway(AuthConfig config, Object? id) async {
    if (id is! String || !RegExp(r'^gw-[a-f0-9]{16}$').hasMatch(id)) {
      return false;
    }
    try {
      final resolved = await const GatewayConnectionResolver().resolve(config);
      final response = await _client
          .get(GatewayEndpoint.healthUri(resolved.baseUrl))
          .timeout(const Duration(seconds: 4));
      final data = jsonDecode(response.body);
      final relay = data is Map ? data['relayE2ee'] : null;
      return response.statusCode == 200 &&
          relay is Map &&
          relay['gatewayId'] == id;
    } catch (_) {
      return false;
    }
  }

  static SessionOpenRequest? parseRoute(
    Object? raw,
    GatewayNamespaceState state,
  ) {
    if (raw is! Map) return null;
    final kind = raw['targetType'];
    final target = raw['targetId'];
    final gateway = raw['gatewayId'];
    final key = raw['notificationKey'];
    if (!const {'session', 'botgroup', 'taskbot'}.contains(kind) ||
        !const {
          'approval_requested',
          'botgroup_ask_user',
          'task_finished',
          'task_failed',
          'live_activity',
        }.contains(raw['eventType']) ||
        target is! String ||
        target.trim().isEmpty ||
        target.length > 128 ||
        target == '.' ||
        target == '..' ||
        target.contains(RegExp(r'[/\\?#\x00-\x1f]')) ||
        key is! String ||
        key.trim().isEmpty ||
        key.length > 96 ||
        (gateway != null && (gateway is! String || gateway.isEmpty))) {
      return null;
    }
    // 不用本地空间 ID 猜测远端身份。无标识或重复绑定时仅允许唯一匹配。
    final matches = state.namespaces.where(
      (n) =>
          !n.isDemo &&
          n.config.token.isNotEmpty &&
          (gateway == null ||
              (raw['eventType'] == 'live_activity' &&
                  gateway == 'local:${n.id}') ||
              GatewayEndpoint.gatewayIdFromBaseUrl(n.config.baseUrl) ==
                  gateway),
    );
    if (matches.length != 1) return null;
    return SessionOpenRequest(
      namespaceId: matches.single.id,
      notifySpaceSwitch:
          raw['eventType'] == 'live_activity' &&
          matches.single.id != state.activeId,
      sessionId: target,
      targetKind: kind as String,
    );
  }

  // Gateway 按 WebSocket 的 clientInstanceId 抑制同设备前台推送。
  Future<String> _deviceId() => LocalStorageService().loadClientInstanceId();

  // 设备标识可能早于授权生成。每个节点独立记录已确认的绑定，不存地址或令牌。
  String _boundKey(AuthConfig config) =>
      'apns_bound_v1_${sha256.convert(utf8.encode(config.baseUrl))}';

  Future<void> _send(
    AuthConfig config,
    String path, [
    Map<String, Object?>? body,
  ]) async {
    final resolved = await const GatewayConnectionResolver().resolve(
      config.copyWith(activeRemoteNodeId: null),
    );
    final uri = GatewayEndpoint.buildHttpUri(
      resolved,
      '/app/push/$path',
      queryParameters: body == null && path.startsWith('live-activities/')
          ? {'deviceId': await _deviceId()}
          : null,
    );
    final headers = {
      'Authorization': 'Bearer ${config.token}',
      'Content-Type': 'application/json',
    };
    final response =
        await (body == null
                ? _client.delete(uri, headers: headers)
                : _client.post(uri, headers: headers, body: jsonEncode(body)))
            .timeout(const Duration(seconds: 8));
    if (response.statusCode != 200 ||
        (jsonDecode(response.body) as Map<String, dynamic>)['ok'] != true) {
      throw StateError('设备通知同步失败');
    }
  }

  // 串行处理令牌轮换、退出和设置变更，避免旧 POST 覆盖后续 DELETE。
  Future<void> _run(
    Future<void> Function() action, {
    bool reportFailure = false,
  }) {
    final current = _queue.then((_) => action());
    _queue = current.catchError((Object _) {
      debugPrint('通知同步失败，请检查连接。');
    });
    return reportFailure ? current : _queue;
  }

  Future<void> updateSpaces(GatewayNamespaceState next) async {
    if (!enabled && !liveEnabled) return;
    final previous = _state;
    _state = next;
    final removed =
        previous?.namespaces
            .where(
              (old) =>
                  !old.isDemo &&
                  !next.namespaces.any(
                    (n) =>
                        n.id == old.id &&
                        n.config.baseUrl == old.config.baseUrl &&
                        n.config.token == old.config.token,
                  ),
            )
            .toList() ??
        [];
    if (_pendingLiveRoute != null && next.active != null) {
      final pending = _pendingLiveRoute;
      _pendingLiveRoute = null;
      addPostFrameCallback((_) => unawaited(_tap(pending)));
    }
    if (removed.isNotEmpty ||
        (!enabled && previous?.activeId != next.activeId)) {
      await _stopLive();
      if (enabled) {
        await _run(() async {
          await Future.wait(removed.map((n) => _remove(n.config)));
        });
      }
    }
    unawaited(refresh());
  }

  Future<void> _remove(AuthConfig config) async {
    final prefs = await SharedPreferences.getInstance();
    final key = _boundKey(config);
    if (prefs.getBool(key) != true && !_bindings.containsKey(config.baseUrl)) {
      return;
    }
    _bindings.remove(config.baseUrl);
    try {
      await _send(config, 'devices/${await _deviceId()}');
      await prefs.remove(key);
      await prefs.remove('live_$key');
    } catch (_) {
      _onUnbindFailure?.call();
      rethrow;
    }
  }

  static const _privacyKey = 'push_detail_private';

  Future<bool> loadHideLockScreenDetails() async =>
      (await SharedPreferences.getInstance()).getBool(_privacyKey) ?? false;

  Future<void> setHideLockScreenDetails(bool hidden) async {
    if (!enabled && !liveEnabled) return;
    final prefs = await SharedPreferences.getInstance();
    final old = prefs.getBool(_privacyKey) ?? false;
    if (!await prefs.setBool(_privacyKey, hidden)) {
      await prefs.setBool(_privacyKey, old);
      throw StateError('保存失败');
    }
    _hideDetails = hidden;
    // 标题属于不可变的 ActivityAttributes，切到隐私模式时不能只刷新正文。
    if (hidden) await _stopLive();
    await refresh(reportFailure: true);
  }

  Future<void> refresh({Object? token, bool reportFailure = false}) async {
    if ((!enabled && !liveEnabled) || _state == null) return;
    await _run(() async {
      final nodes = _state!.namespaces
          .where((n) => !n.isDemo && n.config.token.isNotEmpty)
          .toList();
      if (nodes.isEmpty) {
        await _stopLive();
        return;
      }
      // Android 仅驱动本地通知，不依赖提示音开关，也不注册 APNs。
      if (!enabled) {
        _hideDetails = await loadHideLockScreenDetails();
        await _configureLive();
        return;
      }
      final allowed =
          await (settings ?? ServiceRegistry.soundCueSettings).loadEnabled() &&
          await channel.invokeMethod<bool>(
                token == null
                    ? 'registerForRemoteNotifications'
                    : 'isAuthorized',
              ) ==
              true;
      if (!allowed) {
        await _stopLive();
        await Future.wait(nodes.map((n) => _remove(n.config)));
        return;
      }
      _hideDetails = await loadHideLockScreenDetails();
      await _configureLive();
      final data = token ?? await channel.invokeMethod<Object>('getPushToken');
      if (data is! Map) {
        if (reportFailure) throw StateError('设备通知同步失败');
        return;
      }
      final value = data['token'];
      final env = data['environment'];
      if (value is! String ||
          !RegExp(r'^[0-9a-f]{64,256}$').hasMatch(value) ||
          env is! String ||
          !const {'sandbox', 'production'}.contains(env)) {
        if (reportFailure) throw StateError('设备通知同步失败');
        return;
      }
      final id = await _deviceId();
      final prefs = await SharedPreferences.getInstance();
      await Future.wait(
        nodes.map((n) async {
          final config = n.config;
          final binding = (
            config.token,
            value,
            env,
            _live.active ? _live.start : null,
            _live.active,
            _hideDetails,
          );
          if (_bindings[config.baseUrl] == binding) return;
          // 超时时服务端可能已写入。下一次即使切回旧值也必须重发。
          _bindings.remove(config.baseUrl);
          await _send(config, 'devices', {
            'deviceId': id,
            'platform': 'ios',
            'deviceToken': value,
            'detailMode': binding.$6 ? 'private' : 'summary',
            if (!_live.active || _live.start != null)
              'liveActivityStartToken': binding.$4,
            'environment': env,
          });
          if (prefs.getBool(_boundKey(config)) != true &&
              !await prefs.setBool(_boundKey(config), true)) {
            throw StateError('无法保存通知绑定状态');
          }
          _bindings[config.baseUrl] = binding;
        }),
      );
      await _flushLive();
    }, reportFailure: reportFailure);
  }

  Future<void> registerLiveActivityToken({
    required AuthConfig config,
    required String targetType,
    required String targetId,
    required String activityPushToken,
    required String environment,
    String tokenKind = 'update',
  }) async {
    if (!enabled || _bindings[config.baseUrl]?.$1 != config.token) return;
    await _send(config, 'live-activities', {
      'deviceId': await _deviceId(),
      'targetType': targetType,
      'targetId': targetId,
      'activityPushToken': activityPushToken,
      'environment': environment,
      'tokenKind': tokenKind,
    });
  }

  Future<void> unregisterLiveActivityToken(
    AuthConfig config,
    String targetId,
  ) async {
    if (!enabled ||
        _bindings[config.baseUrl]?.$1 != config.token ||
        config.isDemo ||
        targetId.isEmpty ||
        targetId == '.' ||
        targetId == '..') {
      return;
    }
    await _send(config, 'live-activities/${Uri.encodeComponent(targetId)}');
  }
}
