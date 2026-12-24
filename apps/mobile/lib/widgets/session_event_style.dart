import 'package:flutter/material.dart';

import '../features/session_detail/state/conversation_access.dart';
import '../theme/app_theme_tokens.dart';

/// 类型色只用于标记和浅底，正文/标签保持主题文字色；图标提供非颜色识别。
Color sessionEventColor(BuildContext context, SessionEventTone tone) {
  final tokens = context.appThemeTokens;
  final dark = Theme.of(context).brightness == Brightness.dark;
  return switch (tone) {
    SessionEventTone.git => tokens.commandGit,
    SessionEventTone.network => tokens.commandShell,
    SessionEventTone.file => tokens.commandDiff,
    SessionEventTone.search =>
      dark ? const Color(0xFFA2CFC5) : const Color(0xFF497C73),
    SessionEventTone.reasoning =>
      dark ? const Color(0xFFD0BDDF) : const Color(0xFF846696),
    SessionEventTone.subagent =>
      dark ? const Color(0xFFAFC4E4) : const Color(0xFF607FA9),
    SessionEventTone.warning || SessionEventTone.approval => tokens.warning,
    SessionEventTone.error => tokens.danger,
    SessionEventTone.command => tokens.textMuted,
    SessionEventTone.event => tokens.primary,
  };
}

IconData sessionEventIcon(SessionEventTone tone) => switch (tone) {
  SessionEventTone.git => Icons.account_tree_outlined,
  SessionEventTone.network => Icons.language_rounded,
  SessionEventTone.file => Icons.description_outlined,
  SessionEventTone.search => Icons.search_rounded,
  SessionEventTone.reasoning => Icons.psychology_outlined,
  SessionEventTone.subagent => Icons.group_work_outlined,
  SessionEventTone.approval => Icons.verified_user_outlined,
  SessionEventTone.warning => Icons.warning_amber_rounded,
  SessionEventTone.error => Icons.error_outline_rounded,
  SessionEventTone.command => Icons.terminal_rounded,
  SessionEventTone.event => Icons.info_outline_rounded,
};
