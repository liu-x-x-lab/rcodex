import 'dart:async';

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/motion/gateway_heartbeat_widgets.dart';

part 'session_drawer_header_controls.dart';

enum DrawerConnectionTone { healthy, warning, error }

class SessionDrawerFloatingHeader extends StatefulWidget {
  const SessionDrawerFloatingHeader({
    super.key,
    required this.brand,
    required this.status,
    this.title,
    this.compact = false,
    this.onOpenUsage,
    this.createAction,
    this.statusTone = DrawerConnectionTone.healthy,
    this.isDemoMode = false,
    this.onExitDemo,
    this.onSwitchNamespace,
    this.onOpenQuota,
    this.onOpenSettings,
    this.onTapStatus,
  });

  final Widget brand;
  final bool compact;
  final VoidCallback? onOpenUsage;
  final Widget? createAction;
  final String? title;
  final String status;
  final DrawerConnectionTone statusTone;
  final bool isDemoMode;
  final VoidCallback? onExitDemo;
  final ValueChanged<BuildContext>? onSwitchNamespace;
  final ValueChanged<BuildContext>? onOpenQuota;
  final VoidCallback? onOpenSettings;
  final VoidCallback? onTapStatus;

  @override
  State<SessionDrawerFloatingHeader> createState() =>
      _SessionDrawerFloatingHeaderState();
}

class _SessionDrawerFloatingHeaderState
    extends State<SessionDrawerFloatingHeader> {
  int _recoverySweepCount = 0;
  bool _recoveringBanner = false;
  Timer? _recoverTimer;

  @override
  void didUpdateWidget(covariant SessionDrawerFloatingHeader oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.statusTone == DrawerConnectionTone.healthy &&
        widget.statusTone != DrawerConnectionTone.healthy) {
      // 仅更新视觉状态，不在侧栏刷新/重连态切换时主动连震打扰用户。
      _recoverTimer?.cancel();
      _recoveringBanner = false;
    } else if (oldWidget.statusTone != DrawerConnectionTone.healthy &&
        widget.statusTone == DrawerConnectionTone.healthy) {
      _recoverySweepCount += 1;
      _recoveringBanner = true;
      _recoverTimer?.cancel();
      _recoverTimer = Timer(const Duration(milliseconds: 1000), () {
        if (mounted) {
          setState(() => _recoveringBanner = false);
        }
      });
    }
  }

  @override
  void dispose() {
    _recoverTimer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final motionTokens = tokens.motion;
    final dotColor = switch (widget.statusTone) {
      DrawerConnectionTone.healthy => motionTokens.ringSuccess,
      DrawerConnectionTone.warning => motionTokens.ringWarning,
      DrawerConnectionTone.error => motionTokens.ringDanger,
    };
    if (widget.compact) return _compactHeader(context, dotColor);
    final statusCapsule = _status(context, dotColor);

    final displayTitle = (widget.title?.trim().isNotEmpty == true)
        ? widget.title!.trim()
        : 'rCodex';
    final titleRowContent = Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Flexible(
          child: Text(
            displayTitle,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
              fontSize: 15.5,
              fontWeight: FontWeight.w700,
              height: 1.15,
              letterSpacing: -0.2,
              color: tokens.textPrimary,
            ),
          ),
        ),
        if (widget.onSwitchNamespace != null) ...[
          const SizedBox(width: 2),
          Icon(
            Icons.keyboard_arrow_down_rounded,
            size: 17,
            color: tokens.textSecondary,
          ),
        ],
      ],
    );

    if (widget.title != null || widget.onSwitchNamespace != null) {
      final (namespaceCapsule, statusWidget) = _namespace(
        context,
        statusCapsule,
      );

      return Padding(
        padding: const EdgeInsets.fromLTRB(14, 6, 10, 4),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 40),
              child: Row(
                children: [
                  SizedBox.square(dimension: 24, child: widget.brand),
                  const SizedBox(width: 9),
                  Expanded(
                    child: Text(
                      'rCodex',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                        height: 1.15,
                        letterSpacing: -0.2,
                        color: tokens.textPrimary,
                      ),
                    ),
                  ),
                  if (widget.onOpenQuota != null)
                    Builder(
                      builder: (buttonContext) => IconButton(
                        key: const ValueKey('drawer-quota-button'),
                        tooltip: context.tr('模型额度'),
                        onPressed: () => widget.onOpenQuota!(buttonContext),
                        constraints: const BoxConstraints.tightFor(
                          width: 40,
                          height: 40,
                        ),
                        padding: EdgeInsets.zero,
                        icon: Icon(
                          Icons.account_balance_wallet_outlined,
                          size: 19,
                          color: tokens.textSecondary,
                        ),
                      ),
                    ),
                  if (widget.onOpenSettings != null)
                    IconButton(
                      key: const ValueKey('session-drawer-settings'),
                      tooltip: context.tr('设置'),
                      onPressed: widget.onOpenSettings,
                      constraints: const BoxConstraints.tightFor(
                        width: 40,
                        height: 40,
                      ),
                      padding: EdgeInsets.zero,
                      icon: Icon(
                        Icons.settings_outlined,
                        size: 19,
                        color: tokens.textSecondary,
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 6),
            Padding(
              padding: const EdgeInsets.only(right: 4),
              child: LayoutBuilder(
                builder: (context, constraints) {
                  // 状态胶囊上限控制在 52%，避免长空间名与长状态文案双双溢出或彼此挤死。
                  final maxStatusWidth = constraints.hasBoundedWidth
                      ? constraints.maxWidth * 0.52
                      : 180.0;
                  return Row(
                    children: [
                      Expanded(
                        child: Align(
                          alignment: Alignment.centerLeft,
                          child: namespaceCapsule,
                        ),
                      ),
                      const SizedBox(width: 8),
                      ConstrainedBox(
                        constraints: BoxConstraints(maxWidth: maxStatusWidth),
                        child: statusWidget,
                      ),
                    ],
                  );
                },
              ),
            ),
          ],
        ),
      );
    }

    final leftContent = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
      child: Row(
        children: [
          SizedBox.square(dimension: 26, child: widget.brand),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                titleRowContent,
                const SizedBox(height: 2),
                statusCapsule,
              ],
            ),
          ),
        ],
      ),
    );

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 6, 10, 4),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 44),
        child: Row(
          children: [
            Expanded(
              // 品牌与状态合并为稳定可点热区，收紧顶部垂直占用并消除长状态挤占。
              child: widget.onTapStatus != null
                  ? Semantics(
                      button: true,
                      child: InkWell(
                        key: const ValueKey('drawer-status-tap-target'),
                        onTap: widget.onTapStatus,
                        borderRadius: BorderRadius.circular(10),
                        child: leftContent,
                      ),
                    )
                  : leftContent,
            ),
            if (widget.onOpenQuota != null)
              Builder(
                builder: (buttonContext) => IconButton(
                  key: const ValueKey('drawer-quota-button'),
                  tooltip: context.tr('模型额度'),
                  onPressed: () => widget.onOpenQuota!(buttonContext),
                  constraints: const BoxConstraints.tightFor(
                    width: 44,
                    height: 44,
                  ),
                  padding: EdgeInsets.zero,
                  icon: Icon(
                    Icons.account_balance_wallet_outlined,
                    size: 20,
                    color: tokens.textSecondary,
                  ),
                ),
              ),
            if (widget.onOpenSettings != null)
              IconButton(
                key: const ValueKey('session-drawer-settings'),
                tooltip: context.tr('设置'),
                onPressed: widget.onOpenSettings,
                constraints: const BoxConstraints.tightFor(
                  width: 44,
                  height: 44,
                ),
                padding: EdgeInsets.zero,
                icon: Icon(
                  Icons.settings_outlined,
                  size: 20,
                  color: tokens.textSecondary,
                ),
              ),
          ],
        ),
      ),
    );
  }
}
