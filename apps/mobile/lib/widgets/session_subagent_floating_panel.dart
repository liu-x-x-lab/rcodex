import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../features/session_detail/state/conversation_access.dart';
import '../l10n/app_text.dart';
import '../models/auth_config.dart';
import '../models/gateway_event.dart';
import '../models/session_subagent_snapshot.dart';
import 'app_modal_bottom_sheet.dart';
import 'session_floating_panel_chrome.dart';
import 'session_subagent_detail_sheet.dart';

class SessionSubagentFloatingPanel extends StatefulWidget {
  const SessionSubagentFloatingPanel({
    super.key,
    required this.snapshot,
    this.gatewayConfig,
    this.sessionId,
    this.namespaceId = '',
    this.liveEvents,
    this.gatewayApi = const GatewayApi(),
    this.onReveal,
    this.onRevealAgent,
  });

  final SessionSubagentSnapshotModel snapshot;
  final AuthConfig? gatewayConfig;
  final String? sessionId;
  final String namespaceId;
  final Stream<GatewayEvent>? liveEvents;
  final GatewayApi gatewayApi;
  final VoidCallback? onReveal;
  final ValueChanged<SessionSubagentModel>? onRevealAgent;

  @override
  State<SessionSubagentFloatingPanel> createState() => _PanelState();
}

class _PanelState extends State<SessionSubagentFloatingPanel> {
  bool expanded = false;

  @override
  void didUpdateWidget(SessionSubagentFloatingPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.snapshot.sessionId != widget.snapshot.sessionId) {
      expanded = false;
    }
  }

  VoidCallback? action(SessionSubagentModel a) {
    final config = widget.gatewayConfig;
    if (widget.onRevealAgent == null &&
        widget.onReveal == null &&
        (config == null || a.threadId?.trim().isNotEmpty != true)) {
      return null;
    }
    return () {
      setState(() => expanded = false);
      if (widget.onRevealAgent != null) return widget.onRevealAgent!(a);
      if (widget.onReveal != null) return widget.onReveal!();
      showAppModalBottomSheet<void>(
        context: context,
        useRootNavigator: true,
        showDragHandle: true,
        isScrollControlled: true,
        builder: (_) => SessionSubagentDetailSheet(
          config: config!,
          sessionId: widget.sessionId ?? widget.snapshot.sessionId,
          namespaceId: widget.namespaceId,
          agent: a,
          liveEvents: widget.liveEvents,
          gatewayApi: widget.gatewayApi,
        ),
      );
    };
  }

  @override
  Widget build(BuildContext context) {
    final agents = orderSessionSubagentsForDisplay(widget.snapshot.agents);
    final label = '${context.tr('查看 Agent 任务关系')} · ${agents.length}';
    return Align(
      alignment: AlignmentDirectional.centerStart,
      widthFactor: 1,
      heightFactor: 1,
      child: Material(
        type: MaterialType.transparency,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Semantics(
              button: true,
              expanded: expanded,
              child: Tooltip(
                message: label,
                child: InkWell(
                  key: const ValueKey('subagent-directory-toggle'),
                  borderRadius: BorderRadius.circular(8),
                  onTap: () => setState(() => expanded = !expanded),
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(
                      minHeight: 44,
                      minWidth: 44,
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 6),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          SessionPixelAvatarStack(
                            seeds: [
                              for (final a in agents.take(3))
                                '${a.id}:${a.name}',
                            ],
                          ),
                          const SizedBox(width: 5),
                          Text('${agents.length}'),
                          Icon(
                            expanded ? Icons.expand_less : Icons.expand_more,
                            size: 16,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
            if (expanded)
              SizedBox(
                key: const ValueKey('subagent-inline-directory'),
                height: 44,
                width: math.min(288.0, 44.0 * agents.length),
                child: ListView.builder(
                  primary: false,
                  scrollDirection: Axis.horizontal,
                  itemExtent: 44,
                  itemCount: agents.length,
                  itemBuilder: (context, i) {
                    final a = agents[i];
                    final (icon, status) = switch (a.status) {
                      'completed' => (Icons.check_rounded, '已完成'),
                      'failed' => (Icons.priority_high_rounded, '失败'),
                      'interrupted' => (Icons.pause_rounded, '已中断'),
                      'waitingApproval' => (Icons.lock_outline_rounded, '等待授权'),
                      'running' => (Icons.circle, '进行中'),
                      _ => (Icons.more_horiz, '等待中'),
                    };
                    final colors = Theme.of(context).colorScheme;
                    return IconButton(
                      key: ValueKey(a.id),
                      onPressed: action(a),
                      tooltip:
                          '${a.task?.trim().isNotEmpty == true ? a.task : a.name} · ${context.tr(status)}',
                      padding: EdgeInsets.zero,
                      icon: SizedBox.square(
                        dimension: 32,
                        child: Stack(
                          children: [
                            Center(
                              child: SessionPixelSeedAvatar(
                                seed: '${a.id}:${a.name}',
                                size: 24,
                              ),
                            ),
                            PositionedDirectional(
                              end: 0,
                              bottom: 0,
                              child: DecoratedBox(
                                decoration: BoxDecoration(
                                  color: colors.surface,
                                  shape: BoxShape.circle,
                                ),
                                child: Icon(
                                  icon,
                                  size: 14,
                                  color: a.isFailed
                                      ? colors.error
                                      : colors.primary,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
              ),
          ],
        ),
      ),
    );
  }
}
