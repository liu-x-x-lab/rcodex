import 'dart:async';

import 'package:flutter/foundation.dart'
    show defaultTargetPlatform, TargetPlatform;
import 'package:flutter/services.dart';

import '../di/platform_binding.dart';
import '../di/service_registry.dart';
import '../l10n/app_text.dart';
import '../l10n/domains/session_text.dart';
import '../models/gateway_event.dart';
import 'apns_push_service.dart';
import 'sound_cue_settings_service.dart';

enum SoundCueType { approvalRequested, sessionCompleted, sessionFailed }

class NotificationPermissionStatus {
  const NotificationPermissionStatus({
    required this.required,
    required this.granted,
  });

  final bool required;
  final bool granted;

  factory NotificationPermissionStatus.fromJson(Map<dynamic, dynamic>? json) {
    return NotificationPermissionStatus(
      required: json?['required'] == true,
      granted: json?['granted'] == true,
    );
  }
}

class XiaomiFocusDiagnostics {
  const XiaomiFocusDiagnostics({
    required this.protocol,
    required this.canShowFocus,
    required this.canUseFocus,
    required this.sampleParam,
  });

  final int protocol;
  final bool canShowFocus;
  final bool canUseFocus;
  final String sampleParam;

  factory XiaomiFocusDiagnostics.fromJson(Map<dynamic, dynamic>? json) {
    return XiaomiFocusDiagnostics(
      protocol: json?['protocol'] is int ? json!['protocol'] as int : 0,
      canShowFocus: json?['canShowFocus'] == true,
      canUseFocus: json?['canUseFocus'] == true,
      sampleParam: json?['sampleParam']?.toString() ?? '',
    );
  }
}

class SoundCueService {
  SoundCueService({
    SoundCueSettingsService? settings,
    this.apnsPush,
    this.isAppResumed = PlatformBinding.isAppResumed,
  }) : _settingsService = settings ?? ServiceRegistry.soundCueSettings;
  final ApnsPushService? apnsPush;
  final bool Function() isAppResumed;

  static const MethodChannel _nativeChannel = MethodChannel('rcodex/sound_cue');

  final SoundCueSettingsService _settingsService;
  final Map<String, DateTime> _playedCueKeys = <String, DateTime>{};

  Future<void> playPreview() async {
    await ensureNotificationPermission();
    await _playCue(SoundCueType.approvalRequested);
  }

  Future<NotificationPermissionStatus> ensureNotificationPermission() async {
    try {
      final result = await _nativeChannel.invokeMapMethod<String, dynamic>(
        'ensureNotificationPermission',
      );
      unawaited((apnsPush ?? ServiceRegistry.apnsPush).refresh());
      return NotificationPermissionStatus.fromJson(result);
    } on MissingPluginException {
      return const NotificationPermissionStatus(required: false, granted: true);
    } on PlatformException {
      return getNotificationPermissionStatus();
    }
  }

  Future<NotificationPermissionStatus> getNotificationPermissionStatus() async {
    try {
      final result = await _nativeChannel.invokeMapMethod<String, dynamic>(
        'getNotificationPermissionStatus',
      );
      return NotificationPermissionStatus.fromJson(result);
    } on MissingPluginException {
      return const NotificationPermissionStatus(required: false, granted: true);
    } on PlatformException {
      return const NotificationPermissionStatus(required: true, granted: false);
    }
  }

  Future<XiaomiFocusDiagnostics> getXiaomiFocusDiagnostics() async {
    try {
      final result = await _nativeChannel.invokeMapMethod<String, dynamic>(
        'getXiaomiFocusDiagnostics',
      );
      return XiaomiFocusDiagnostics.fromJson(result);
    } on MissingPluginException {
      return const XiaomiFocusDiagnostics(
        protocol: 0,
        canShowFocus: false,
        canUseFocus: false,
        sampleParam: '',
      );
    } on PlatformException {
      return const XiaomiFocusDiagnostics(
        protocol: 0,
        canShowFocus: false,
        canUseFocus: false,
        sampleParam: '',
      );
    }
  }

  Future<void> playForEvent(GatewayEvent event) async {
    if (event.isInternalSessionEvent) return;
    final cueType = _resolveCueType(event);
    final cueKey = _resolveCueKey(event, cueType);
    if (cueType == null || cueKey == null) {
      return;
    }

    if (!await _settingsService.loadEnabled()) {
      return;
    }

    _cleanupPlayedCueKeys();
    final now = DateTime.now();
    final lastPlayedAt = _playedCueKeys[cueKey];
    if (lastPlayedAt != null && now.difference(lastPlayedAt).inSeconds < 8) {
      return;
    }
    _playedCueKeys[cueKey] = now;

    await _showCueNotification(cueType, event);
  }

  Future<void> dismissPendingActionNotifications(String sessionId) async {
    final normalizedSessionId = sessionId.trim();
    if (normalizedSessionId.isEmpty) {
      return;
    }
    try {
      await _nativeChannel.invokeMethod<bool>('cancelCueNotification', {
        'type': SoundCueType.approvalRequested.name,
        'notificationKey': _pendingNotificationKey(normalizedSessionId),
      });
    } on MissingPluginException {
      // 非移动平台没有系统通知，不需要额外处理。
    } on PlatformException {
      // ROM 拒绝撤销通知时不影响页面对账，后续系统仍可自动清理。
    }
  }

  bool get _isForegroundActive => isAppResumed();

  SoundCueType? _resolveCueType(GatewayEvent event) {
    if (event.type == 'approval-requested' || event.type == 'input-requested') {
      return SoundCueType.approvalRequested;
    }

    if (event.type != 'session-finished') {
      return null;
    }

    final sessionJson = (event.payload?['session'] as Map?)
        ?.cast<String, dynamic>();
    final status =
        sessionJson?['status']?.toString() ??
        event.payload?['status']?.toString() ??
        '';
    if (status == 'completed') {
      return SoundCueType.sessionCompleted;
    }
    if (status == 'failed') {
      return SoundCueType.sessionFailed;
    }

    return null;
  }

  String? _resolveCueKey(GatewayEvent event, SoundCueType? cueType) {
    if (cueType == null) {
      return null;
    }

    switch (cueType) {
      case SoundCueType.approvalRequested:
        if (event.type == 'input-requested') {
          final requestJson = (event.payload?['request'] as Map?)
              ?.cast<String, dynamic>();
          final requestId = requestJson?['id']?.toString();
          if (requestId == null || requestId.isEmpty) {
            return null;
          }
          return 'input:$requestId';
        }

        final approvalJson = (event.payload?['approval'] as Map?)
            ?.cast<String, dynamic>();
        final approvalId = approvalJson?['id']?.toString();
        if (approvalId == null || approvalId.isEmpty) {
          return null;
        }
        return 'approval:$approvalId';
      case SoundCueType.sessionCompleted:
      case SoundCueType.sessionFailed:
        final sessionId =
            event.sessionId?.trim() ??
            event.payload?['sessionId']?.toString().trim();
        if (sessionId == null || sessionId.isEmpty) {
          return null;
        }
        final sessionJson = (event.payload?['session'] as Map?)
            ?.cast<String, dynamic>();
        // 同一轮完成可能同时通过 session-status、session-finished、轮询兜底抵达。
        // 优先使用终态时间；旧快照缺少专用完成时间时使用 lastUpdatedAt，
        // 避免前台页面和首页双订阅因事件到达时间不同而重复播放。
        final turnFinishedAt =
            [
                  sessionJson?['lastTurnFinishedAt'],
                  sessionJson?['finishedAt'],
                  sessionJson?['lastUpdatedAt'],
                  event.timestamp,
                ]
                .map((value) => value?.toString().trim() ?? '')
                .firstWhere(
                  (value) => value.isNotEmpty,
                  orElse: () => event.timestamp,
                );
        return '${cueType.name}:$sessionId:$turnFinishedAt';
    }
  }

  void _cleanupPlayedCueKeys() {
    final now = DateTime.now();
    _playedCueKeys.removeWhere(
      (_, playedAt) => now.difference(playedAt).inMinutes >= 5,
    );
  }

  Future<void> _playCue(SoundCueType cueType) async {
    try {
      await _nativeChannel.invokeMethod<bool>('playCue', {
        'type': cueType.name,
      });
      return;
    } on MissingPluginException {
      // 非 Android 平台或测试环境没有原生通道时，退回 Flutter 系统音。
    } on PlatformException {
      // 少数 ROM 可能拒绝 ToneGenerator，继续使用 Flutter 兜底通道。
    }

    await _playFallbackCue(cueType);
  }

  Future<void> _playFallbackCue(SoundCueType cueType) async {
    final delaysMs = switch (cueType) {
      SoundCueType.approvalRequested => const [0, 140],
      SoundCueType.sessionCompleted => const [0],
      SoundCueType.sessionFailed => const [0, 120, 260],
    };
    for (final delay in delaysMs) {
      if (delay > 0) await Future<void>.delayed(Duration(milliseconds: delay));
      await SystemSound.play(SystemSoundType.alert);
    }

    await switch (cueType) {
      SoundCueType.approvalRequested => HapticFeedback.mediumImpact(),
      SoundCueType.sessionCompleted => HapticFeedback.lightImpact(),
      SoundCueType.sessionFailed => HapticFeedback.heavyImpact(),
    };
  }

  Future<void> _showCueNotification(
    SoundCueType cueType,
    GatewayEvent event,
  ) async {
    final presentation = _resolvePresentation(cueType, event);
    final sessionJson = (event.payload?['session'] as Map?)
        ?.cast<String, dynamic>();
    final approvalJson = (event.payload?['approval'] as Map?)
        ?.cast<String, dynamic>();
    final requestJson = (event.payload?['request'] as Map?)
        ?.cast<String, dynamic>();
    final sessionId =
        [
              event.sessionId,
              event.payload?['sessionId'],
              sessionJson?['id'],
              approvalJson?['sessionId'],
              requestJson?['sessionId'],
            ]
            .map((value) => value?.toString().trim() ?? '')
            .firstWhere((value) => value.isNotEmpty, orElse: () => '');
    final notificationKey =
        cueType == SoundCueType.approvalRequested && sessionId.isNotEmpty
        ? _pendingNotificationKey(sessionId)
        : defaultTargetPlatform == TargetPlatform.iOS &&
              sessionId.isNotEmpty &&
              sessionId.length <= 54
        ? 'task:$sessionId'
        : null;
    try {
      await _nativeChannel.invokeMethod<bool>('showCueNotification', {
        'type': cueType.name,
        'title': presentation.title,
        'body': presentation.body,
        'island': true,
        'islandType': event.type == 'input-requested'
            ? 'inputRequested'
            : cueType.name,
        'notificationKey': ?notificationKey,
      });
      return;
    } on MissingPluginException {
      // 非 Android 平台没有通知渠道，退回 Flutter 系统音。
    } on PlatformException {
      // 权限或 ROM 策略异常时仍退回可用的系统音通道。
    }

    if (_isForegroundActive) {
      await _playCue(cueType);
    }
  }

  String _pendingNotificationKey(String sessionId) => 'pending:$sessionId';

  _SoundCuePresentation _resolvePresentation(
    SoundCueType cueType,
    GatewayEvent event,
  ) {
    final sessionJson = (event.payload?['session'] as Map?)
        ?.cast<String, dynamic>();
    final latestPrompt = sessionJson?['latestPrompt']?.toString().trim();
    final title = latestPrompt != null && latestPrompt.isNotEmpty
        ? latestPrompt
        : sessionJson?['title']?.toString().trim();
    final displayTitle = title == null || title.isEmpty
        ? AppText.current('当前会话')
        : title;

    switch (cueType) {
      case SoundCueType.approvalRequested:
        if (event.type == 'input-requested') {
          final requestJson = (event.payload?['request'] as Map?)
              ?.cast<String, dynamic>();
          final summary = requestJson?['summary']?.toString().trim();
          return _SoundCuePresentation(
            title: AppText.current('rCodex 需要回复'),
            body: summary != null && summary.isNotEmpty
                ? summary
                : AppText.current('有新的问题等待你处理'),
          );
        }

        final approvalJson = (event.payload?['approval'] as Map?)
            ?.cast<String, dynamic>();
        final command = approvalJson?['command']?.toString().trim();
        final body = SessionText.soundApprovalBody(displayTitle, command);
        return _SoundCuePresentation(
          title: AppText.current('rCodex 需要授权'),
          body: body,
        );
      case SoundCueType.sessionCompleted:
        return _SoundCuePresentation(
          title: AppText.current('rCodex 已完成'),
          body: SessionText.soundCompletedBody(displayTitle),
        );
      case SoundCueType.sessionFailed:
        return _SoundCuePresentation(
          title: AppText.current('rCodex 执行失败'),
          body: SessionText.soundFailedBody(displayTitle),
        );
    }
  }
}

class _SoundCuePresentation {
  const _SoundCuePresentation({required this.title, required this.body});

  final String title;
  final String body;
}
