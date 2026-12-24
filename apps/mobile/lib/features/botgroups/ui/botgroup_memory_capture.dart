part of 'botgroup_memory_strip.dart';

class BotGroupMemoryCaptureCapsule extends StatelessWidget {
  const BotGroupMemoryCaptureCapsule({
    super.key,
    this.trace,
    required this.capture,
    this.gatewayConfig,
    this.gatewayApi = const MemoryApi(),
  });

  final BotGroupMemoryCaptureModel capture;
  final AuthConfig? gatewayConfig;
  final MemoryApi gatewayApi;

  final BotGroupMemoryTraceModel? trace;
  @override
  Widget build(BuildContext context) {
    if (!capture.hasActivity) return const SizedBox.shrink();

    final (main, weak) = _triggerColors(context);
    final entries = capture.capturedEntries;
    final proposals = capture.pendingProposals;

    final title = entries.length == 1
        ? BotMemoryText.memoryCapturedSingle(entries.first.title)
        : entries.length > 1
        ? BotMemoryText.memoryCapturedCount(entries.length)
        : BotMemoryText.memoryPendingProposalsCount(proposals.length);

    return Semantics(
      button: true,
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: () => showBotGroupMemorySheet(
          context,
          trace: trace,
          capture: capture,
          initialCapture: true,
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
                Icon(Icons.auto_awesome_outlined, size: 13, color: main),
                ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 240),
                  child: Text(
                    title,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w500,
                      color: main,
                    ),
                  ),
                ),
                if (entries.length == 1)
                  _MemoryPlainTag(
                    label: _formatMemoryScopeLabel(
                      context,
                      entries.first.scope,
                    ),
                    color: weak,
                  ),
                if (proposals.isNotEmpty && entries.isNotEmpty)
                  _MemoryPlainTag(
                    label: BotMemoryText.memoryPendingBadge(proposals.length),
                    color: context.appThemeTokens.primary,
                  ),
                if (capture.redactedSecretCount > 0)
                  Text(
                    BotMemoryText.memoryRedactedSecretsCount(
                      capture.redactedSecretCount,
                    ),
                    style: TextStyle(fontSize: 11, color: weak),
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
