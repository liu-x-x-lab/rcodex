import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/bot_memory_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/botgroup.dart';
import '../../../screens/memory_center_screen.dart';
import '../../../theme/app_wallpaper_probe.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import 'package:flutter/cupertino.dart' show CupertinoSlidingSegmentedControl;
import '../state/botgroup_memory_controller.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../routing/app_router.dart';
part 'botgroup_memory_sheet.dart';
part 'botgroup_memory_capture.dart';

String _formatMemoryScopeLabel(BuildContext context, String scope) {
  return switch (scope.trim()) {
    'project' => context.tr('项目'),
    'group' => context.tr('协作群'),
    'bot_project' => context.tr('助手项目'),
    'bot_global' => context.tr('助手全局'),
    'user' => context.tr('个人'),
    _ => scope,
  };
}

String _formatMemoryToolLabel(BuildContext context, String tool) {
  final normalized = tool.trim().toLowerCase();
  if (normalized.endsWith('memory_search')) return context.tr('检索记忆');
  if (normalized.endsWith('memory_read')) return context.tr('读取记忆');
  if (normalized.endsWith('memory_propose')) return context.tr('写入记忆');
  if (normalized.endsWith('repo_map')) return context.tr('查看结构地图');
  return tool;
}

void _openMemoryCenter(
  BuildContext context, {
  required AuthConfig config,
  required MemoryApi gatewayApi,
}) {
  AppRouter.openMemoryCenter(
    context,
    (_) => MemoryCenterScreen(config: config, gatewayApi: gatewayApi),
  );
}

/// 群聊回复下方的记忆使用与沉淀统一容器：仅在存在召回/主动调用或回合沉淀时渲染。
class BotGroupMemorySection extends StatelessWidget {
  const BotGroupMemorySection({
    super.key,
    this.memoryTrace,
    this.memoryCapture,
    this.gatewayConfig,
    this.gatewayApi = const MemoryApi(),
  });

  final BotGroupMemoryTraceModel? memoryTrace;
  final BotGroupMemoryCaptureModel? memoryCapture;
  final AuthConfig? gatewayConfig;
  final MemoryApi gatewayApi;

  @override
  Widget build(BuildContext context) {
    final showTrace = memoryTrace?.hasActivity ?? false;
    final showCapture = memoryCapture?.hasActivity ?? false;
    if (!showTrace && !showCapture) {
      return const SizedBox.shrink();
    }
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (showTrace)
            BotGroupMemoryTraceBar(
              trace: memoryTrace!,
              capture: memoryCapture,
              gatewayConfig: gatewayConfig,
              gatewayApi: gatewayApi,
            ),
          if (showTrace && showCapture) const SizedBox(height: 6),
          if (showCapture)
            BotGroupMemoryCaptureCapsule(
              capture: memoryCapture!,
              trace: memoryTrace,
              gatewayConfig: gatewayConfig,
              gatewayApi: gatewayApi,
            ),
        ],
      ),
    );
  }
}

(Color, Color) _triggerColors(BuildContext context) {
  final t = context.appThemeTokens;
  final brightness = Theme.of(context).brightness;
  if (!hasActiveAppWallpaper(brightness)) return (t.textSecondary, t.textMuted);
  return (
    t.textPrimary.withValues(
      alpha: brightness == Brightness.dark ? 0.84 : 0.82,
    ),
    t.textPrimary.withValues(alpha: 0.68),
  );
}

class BotGroupMemoryTraceBar extends StatelessWidget {
  const BotGroupMemoryTraceBar({
    super.key,
    this.capture,
    required this.trace,
    this.gatewayConfig,
    this.gatewayApi = const MemoryApi(),
  });

  final BotGroupMemoryTraceModel trace;
  final AuthConfig? gatewayConfig;
  final MemoryApi gatewayApi;

  final BotGroupMemoryCaptureModel? capture;
  @override
  Widget build(BuildContext context) {
    if (!trace.hasActivity) return const SizedBox.shrink();

    final (main, weak) = _triggerColors(context);
    final entries = trace.recalledEntries;
    final toolCalls = trace.toolCalls;

    final summaryText = entries.isNotEmpty
        ? BotMemoryText.memoryReferencedCount(entries.length)
        : toolCalls.isNotEmpty
        ? BotMemoryText.memoryToolCallsCount(toolCalls.length)
        : context.tr('已加载项目结构地图');

    return Semantics(
      button: true,
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: () => showBotGroupMemorySheet(
          context,
          trace: trace,
          capture: capture,
          initialCapture: false,
          config: gatewayConfig,
          api: gatewayApi,
        ),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 36),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Wrap(
              crossAxisAlignment: WrapCrossAlignment.center,
              spacing: 6,
              runSpacing: 4,
              children: [
                Icon(Icons.psychology_outlined, size: 13, color: main),
                Text(
                  summaryText,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                    color: main,
                  ),
                ),
                if (entries.isNotEmpty && toolCalls.isNotEmpty)
                  _MemoryPlainTag(
                    label: BotMemoryText.memoryProactiveCallsCount(
                      toolCalls.length,
                    ),
                    color: weak,
                  ),
                if (trace.repoMapIncluded &&
                    (entries.isNotEmpty || toolCalls.isNotEmpty))
                  _MemoryPlainTag(label: context.tr('项目结构地图'), color: weak),
                if (trace.latencyMs > 0 || trace.estimatedTokens > 0)
                  Text(
                    '${trace.latencyMs}ms · ~${trace.estimatedTokens} tok',
                    style: TextStyle(fontSize: 11, color: weak),
                  ),
                if (trace.mode == 'fallback')
                  _MemoryPlainTag(
                    label: context.tr('关键词降级'),
                    color: context.appThemeTokens.warning,
                  ),
                Icon(Icons.keyboard_arrow_right, size: 15, color: weak),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
