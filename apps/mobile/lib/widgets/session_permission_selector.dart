import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/session_permission_mode.dart';
import '../theme/app_theme_tokens.dart';
import 'app_anchored_menu.dart';
import 'app_anchored_menu_items.dart';

export '../models/session_permission_mode.dart';

Color _sessionPermissionModeColor(
  AppThemeTokens tokens,
  String? permissionMode,
) {
  return switch (normalizeSessionPermissionMode(permissionMode)) {
    'auto' => tokens.primary,
    'full' => tokens.warning,
    _ => tokens.textSecondary,
  };
}

class SessionPermissionShieldIcon extends StatelessWidget {
  const SessionPermissionShieldIcon({
    super.key,
    required this.permissionMode,
    required this.color,
    this.size = 20,
  });

  final String? permissionMode;
  final Color color;
  final double size;

  @override
  Widget build(BuildContext context) {
    final normalized = normalizeSessionPermissionMode(permissionMode);
    final innerIcon = switch (normalized) {
      'auto' => Icons.check_rounded,
      'full' => Icons.priority_high_rounded,
      _ => null,
    };
    return SizedBox.square(
      key: ValueKey('session-permission-shield-$normalized'),
      dimension: size,
      child: Stack(
        alignment: Alignment.center,
        children: [
          Icon(Icons.shield_outlined, size: size, color: color),
          if (innerIcon != null)
            Icon(innerIcon, size: size * 0.48, color: color),
        ],
      ),
    );
  }
}

Future<String?> showSessionPermissionModeSheet({
  required BuildContext context,
  required String? permissionMode,
  required bool appliesNextTurn,
  List<String> allowedModes = sessionPermissionModes,
}) {
  final modes = _normalizeAllowedModes(allowedModes);
  if (modes.isEmpty) {
    return Future.value();
  }
  final normalized = _normalizeAllowedPermissionMode(permissionMode, modes);
  return showAppAnchoredMenu<String>(
    context: context,
    menuKey: const ValueKey('permission-menu'),
    minWidth: 232,
    maxWidth: 268,
    preferAbove: true,
    semanticLabel: context.tr('选择权限模式'),
    builder: (context) => AppAnchoredMenuList(
      children: [
        if (appliesNextTurn) AppAnchoredMenuHeader(context.tr('将在下一轮生效')),
        for (final mode in modes)
          AppAnchoredMenuItem(
            value: mode,
            title: sessionPermissionModeLabel(mode),
            subtitle: sessionPermissionModeDescription(mode),
            selected: mode == normalized,
            warning: mode == 'full',
            icon: SessionPermissionShieldIcon(
              permissionMode: mode,
              color: _sessionPermissionModeColor(context.appThemeTokens, mode),
              size: 19,
            ),
          ),
      ],
    ),
  );
}

class SessionPermissionQuickSelector extends StatefulWidget {
  const SessionPermissionQuickSelector({
    super.key,
    required this.permissionMode,
    required this.enabled,
    required this.supported,
    required this.appliesNextTurn,
    required this.onSelected,
    this.allowedModes = sessionPermissionModes,
  });

  final String? permissionMode;
  final bool enabled;
  final bool supported;
  final bool appliesNextTurn;
  final Future<void> Function(String permissionMode) onSelected;
  final List<String> allowedModes;

  @override
  State<SessionPermissionQuickSelector> createState() => _PermissionState();
}

class _PermissionState extends State<SessionPermissionQuickSelector> {
  bool _busy = false;
  Future<void> _open() async {
    if (_busy) return;
    final previous = widget.permissionMode;
    setState(() => _busy = true);
    try {
      final selected = await showSessionPermissionModeSheet(
        context: context,
        permissionMode: previous,
        appliesNextTurn: widget.appliesNextTurn,
        allowedModes: widget.allowedModes,
      );
      if (!mounted ||
          selected == null ||
          !widget.enabled ||
          !widget.supported ||
          previous != widget.permissionMode) {
        return;
      }
      final modes = _normalizeAllowedModes(widget.allowedModes);
      if (modes.contains(selected) &&
          selected != _normalizeAllowedPermissionMode(previous, modes)) {
        await widget.onSelected(selected);
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final modes = _normalizeAllowedModes(widget.allowedModes);
    final normalized = _normalizeAllowedPermissionMode(
      widget.permissionMode,
      modes,
    );
    final available =
        !_busy && widget.enabled && widget.supported && modes.isNotEmpty;
    final tooltip = !widget.supported
        ? context.tr('当前 Provider 的权限由其自身配置管理')
        : _busy
        ? context.tr('处理中')
        : !available
        ? context.tr('不可用')
        : '${context.tr('选择权限模式')}：${sessionPermissionModeLabel(normalized)}';
    final foreground = _sessionPermissionModeColor(tokens, normalized);

    return IconButton(
      key: const ValueKey('session-permission-selector'),
      tooltip: tooltip,
      onPressed: available ? () => unawaited(_open()) : null,
      constraints: const BoxConstraints.tightFor(width: 44, height: 44),
      padding: EdgeInsets.zero,
      visualDensity: VisualDensity.standard,
      style: const ButtonStyle(tapTargetSize: MaterialTapTargetSize.shrinkWrap),
      splashRadius: 18,
      color: foreground,
      disabledColor: tokens.textMuted.withValues(alpha: 0.55),
      icon: SessionPermissionShieldIcon(
        permissionMode: normalized,
        color: foreground,
        size: 19,
      ),
    );
  }
}

List<String> _normalizeAllowedModes(List<String> modes) {
  final result = <String>[];
  final seen = <String>{};
  for (final mode in modes) {
    final normalized = mode.trim().toLowerCase();
    if (!sessionPermissionModes.contains(normalized) || !seen.add(normalized)) {
      continue;
    }
    result.add(normalized);
  }
  return List.unmodifiable(result);
}

String _normalizeAllowedPermissionMode(String? value, List<String> modes) {
  if (modes.isEmpty) {
    return normalizeSessionPermissionMode(value);
  }
  final normalized = value?.trim().toLowerCase();
  return modes.contains(normalized) ? normalized! : modes.first;
}
