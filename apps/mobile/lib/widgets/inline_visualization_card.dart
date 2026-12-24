import 'dart:async';

import 'package:flutter/material.dart';

import '../routing/app_router.dart';
import '../features/session_detail/state/preview_access.dart';
import '../l10n/app_text.dart';
import '../models/assistant_content_block.dart';
import '../models/auth_config.dart';
import '../screens/inline_visualization_screen.dart';
import '../utils/navigation_guard.dart';

class InlineVisualizationCard extends StatelessWidget {
  const InlineVisualizationCard({
    super.key,
    required this.block,
    this.config,
    this.sessionId,
    this.gatewayApi = const GatewayApi(),
    this.onOpen,
  });

  final AssistantInlineVisualizationBlockModel block;
  final AuthConfig? config;
  final String? sessionId;
  final GatewayApi gatewayApi;
  final Future<void> Function()? onOpen;

  static final AsyncActionGate _navigationGate = AsyncActionGate();

  bool get _canOpen =>
      onOpen != null ||
      (config != null && (sessionId?.trim().isNotEmpty ?? false));

  Future<void> _open(BuildContext context) async {
    if (!_canOpen || !isCurrentRouteActive(context)) {
      return;
    }
    await _navigationGate.run(() async {
      if (!isCurrentRouteActive(context)) return;
      if (onOpen != null) {
        await onOpen!();
        return;
      }
      unawaited(
        AppRouter.pushPage<void>(
          context,
          (context) => InlineVisualizationScreen(
            config: config!,
            sessionId: sessionId!,
            block: block,
            gatewayApi: gatewayApi,
          ),
        ),
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: colorScheme.surfaceContainerLow,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: colorScheme.outlineVariant),
      ),
      child: Row(
        children: [
          Container(
            width: 36,
            height: 36,
            decoration: BoxDecoration(
              color: colorScheme.primaryContainer,
              borderRadius: BorderRadius.circular(7),
            ),
            child: Icon(
              Icons.data_object_rounded,
              color: colorScheme.onPrimaryContainer,
              size: 20,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  block.displayName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 2),
                Text(
                  context.tr('交互式 HTML 可视化'),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: colorScheme.onSurfaceVariant,
                    fontSize: 12,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          IconButton.filledTonal(
            key: ValueKey('open-inline-visualization-${block.file}'),
            onPressed: _canOpen ? () => _open(context) : null,
            tooltip: context.tr('打开可视化预览'),
            icon: const Icon(Icons.open_in_full_rounded, size: 19),
          ),
        ],
      ),
    );
  }
}
