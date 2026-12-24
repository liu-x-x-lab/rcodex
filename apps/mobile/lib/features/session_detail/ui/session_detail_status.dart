import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../utils/model_display.dart';
import '../../../models/remote_session.dart';
import '../../../widgets/running_mascot_indicator.dart';
import '../state/session_runtime_config_controller.dart';
import '../../../models/session_conversation_turn.dart';

class SessionDetailStatus {
  SessionDetailStatus(
    this._session,
    this._hasBlockingActions,
    this._submittingPrompt,
    this._branchingSession,
    this._runtime,
    this._isSessionRunning,
  );
  final RemoteSessionModel _session;
  final bool _hasBlockingActions,
      _submittingPrompt,
      _branchingSession,
      _isSessionRunning;
  final SessionRuntimeConfigController _runtime;
  SessionMascotState get sessionMascotState {
    if (_hasBlockingActions || _session.status == 'waiting-approval') {
      return SessionMascotState.waiting;
    }

    if (_submittingPrompt ||
        _session.status == 'running' ||
        _session.status == 'starting') {
      return SessionMascotState.working;
    }

    if (_session.status == 'failed' ||
        _session.status == 'cancelled' ||
        _session.resumeStatus == 'missing-thread' ||
        _session.resumeStatus == 'resume-failed' ||
        _runtime.providerBindingState == SessionProviderBindingState.missing ||
        _runtime.providerBindingState == SessionProviderBindingState.disabled ||
        _runtime.providerBindingState ==
            SessionProviderBindingState.unavailable) {
      return SessionMascotState.blocked;
    }

    return SessionMascotState.idle;
  }

  String get sessionStateHint {
    if (_hasBlockingActions) {
      return AppText.current('先处理底部待办条里的授权或选择项，处理完成后会继续执行。');
    }

    switch (_runtime.providerBindingState) {
      case SessionProviderBindingState.checking:
        return AppText.current('正在确认这个会话绑定的 Provider 配置，历史内容仍可正常查看。');
      case SessionProviderBindingState.missing:
        return AppText.current('这个会话绑定的 Provider 配置已不存在，当前仅可回看历史。');
      case SessionProviderBindingState.disabled:
        return AppText.current('这个会话绑定的 Provider 配置已停用，启用后才能继续执行。');
      case SessionProviderBindingState.unavailable:
        return AppText.current(providerBindingIssueHint);
      case SessionProviderBindingState.legacy:
      case SessionProviderBindingState.available:
        break;
    }

    if (_session.status == 'running' || _session.status == 'starting') {
      if (!_session.hasActiveTurn) {
        return AppText.current('当前轮正在执行，但活动 turn 尚未同步完成，请稍等片刻再操作。');
      }
      if (_runtime.providerCapabilities.actions.canSteer) {
        return AppText.current('当前这轮仍在执行中，你可以继续插话补充要求，或直接中断本轮。');
      }
      if (_runtime.providerCapabilities.actions.canInterrupt) {
        return AppText.current('当前这轮仍在执行中，这个 Provider 支持中断，但不支持插话。');
      }
      return AppText.current('当前这轮仍在执行中，请等待任务完成。');
    }

    if (_session.resumeStatus == 'missing-thread' ||
        _session.resumeStatus == 'resume-failed') {
      return AppText.current('原会话已经不可恢复，当前只能回看历史；如需继续处理，可以基于这个任务开新会话。');
    }

    if (!_session.isResumable) {
      return AppText.current('这个会话当前仅支持历史回看，暂时不能继续追问。');
    }

    if (!_runtime.providerCapabilities.actions.canContinue) {
      return _runtime.providerCapabilities.actions.canRebuild
          ? AppText.current('这个 Provider 不支持继续追问，可以按当前配置重建会话。')
          : AppText.current('这个 Provider 不支持继续追问，当前仅可回看历史。');
    }

    return AppText.current('这个会话可以继续追问，接着推进之前的任务。');
  }

  String get providerBindingIssueLabel =>
      switch (_runtime.providerBindingIssue) {
        AgentProviderBindingIssue.network => '局域网连接失败',
        AgentProviderBindingIssue.unauthorized => '登录已失效',
        AgentProviderBindingIssue.forbidden => '权限不足',
        AgentProviderBindingIssue.incompatible => '网关版本不兼容',
        AgentProviderBindingIssue.server => '网关服务异常',
        AgentProviderBindingIssue.invalidData => 'Provider 数据异常',
        AgentProviderBindingIssue.unknown => '配置不可用',
      };

  String get providerBindingIssueHint =>
      switch (_runtime.providerBindingIssue) {
        AgentProviderBindingIssue.network =>
          '暂时无法连接局域网 Gateway，历史内容仍可查看；请检查局域网地址和服务状态后重试。',
        AgentProviderBindingIssue.unauthorized =>
          '局域网 Gateway 拒绝了当前登录凭据，请重新登录后重试。',
        AgentProviderBindingIssue.forbidden =>
          '当前账号没有读取 Provider 配置的权限，请检查 Gateway 账号权限。',
        AgentProviderBindingIssue.incompatible =>
          '当前 Gateway 没有提供兼容的 Provider 接口，请升级 Gateway 后重试。',
        AgentProviderBindingIssue.server =>
          'Gateway 返回了服务错误，历史内容仍可查看；请稍后重试并检查 Gateway 状态。',
        AgentProviderBindingIssue.invalidData =>
          'Gateway 返回的 Provider 配置格式无法识别，请检查 Gateway 与 App 的版本是否匹配。',
        AgentProviderBindingIssue.unknown =>
          '暂时无法确认这个会话的 Provider 配置，历史内容仍可查看，请稍后重试。',
      };

  String get inputActionLabel =>
      _isSessionRunning ? AppText.current('插话') : AppText.current('发送');

  Color statusColor(BuildContext context) {
    final tokens = context.appThemeTokens;
    if (_hasBlockingActions || _session.status == 'waiting-approval') {
      return tokens.warning;
    }

    switch (_session.status) {
      case 'running':
      case 'starting':
        return tokens.accent;
      case 'completed':
        return tokens.success;
      case 'failed':
        return Theme.of(context).colorScheme.error;
      default:
        return tokens.neutral;
    }
  }

  DateTime? get activeTurnStartedAt {
    final rawValue = _session.lastTurnStartedAt;
    if (rawValue == null || rawValue.trim().isEmpty) {
      return null;
    }

    return DateTime.tryParse(rawValue)?.toUtc();
  }

  String formatElapsed(Duration duration) {
    final totalSeconds = duration.inSeconds;
    final hours = totalSeconds ~/ 3600;
    final minutes = (totalSeconds % 3600) ~/ 60;
    final seconds = totalSeconds % 60;
    if (hours > 0) {
      return '${hours.toString().padLeft(2, '0')}:'
          '${minutes.toString().padLeft(2, '0')}:'
          '${seconds.toString().padLeft(2, '0')}';
    }

    return '${minutes.toString().padLeft(2, '0')}:'
        '${seconds.toString().padLeft(2, '0')}';
  }

  String compactPromptPreview(String value) {
    final lines = value
        .split(RegExp(r'\r?\n'))
        .map((line) => line.trim())
        .where((line) => line.isNotEmpty)
        .toList(growable: false);
    if (lines.isEmpty) {
      return value.trim();
    }

    // 第一行过短时拼接下一行，避免标题栏只露出“是的”这类弱信息。
    final firstLine = lines.first;
    final preview = firstLine.runes.length <= 12 && lines.length > 1
        ? '$firstLine · ${lines[1]}'
        : firstLine;
    return preview.replaceAll(RegExp(r'\s+'), ' ').trim();
  }

  SessionConversationTurnEntry? runningTurnEntry(
    List<SessionConversationEntry> conversationEntries,
  ) {
    if (!_isSessionRunning && _session.status != 'waiting-approval') {
      return null;
    }
    for (final entry in conversationEntries.reversed) {
      if (entry is SessionConversationTurnEntry && entry.isRunning) {
        return entry;
      }
    }
    return null;
  }

  String? inputElapsedTextAt(
    SessionConversationTurnEntry? entry,
    DateTime now,
  ) {
    final elapsed = entry?.elapsedAt(now);
    return elapsed == null ? null : formatElapsed(elapsed);
  }

  String get inputStatusText {
    if (_branchingSession) return AppText.current('正在创建分支');

    if (_hasBlockingActions) {
      return AppText.current('待处理');
    }

    if (_submittingPrompt) {
      return AppText.current('同步中');
    }

    switch (_runtime.providerBindingState) {
      case SessionProviderBindingState.checking:
        return AppText.current('配置检查中');
      case SessionProviderBindingState.missing:
        return AppText.current('配置缺失');
      case SessionProviderBindingState.disabled:
        return AppText.current('配置已停用');
      case SessionProviderBindingState.unavailable:
        return AppText.current(providerBindingIssueLabel);
      case SessionProviderBindingState.legacy:
      case SessionProviderBindingState.available:
        break;
    }

    if (_isSessionRunning) {
      return _session.hasActiveTurn
          ? AppText.current('执行中')
          : AppText.current('同步中');
    }

    if (_session.status == 'failed') {
      return AppText.current('已阻塞');
    }

    if (_session.resumeStatus == 'missing-thread' ||
        _session.resumeStatus == 'resume-failed') {
      return AppText.current('回看中');
    }

    if (!_session.isResumable) {
      return AppText.current('回看中');
    }

    return AppText.current('空闲中');
  }

  String get modelLabelText {
    final modelLabel = _session.effectiveModelLabel.trim();
    if (modelLabel.isNotEmpty) {
      return compactModelLabel(modelLabel);
    }

    return AppText.current('模型同步中');
  }
}
