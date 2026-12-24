part of 'botgroup_memory_strip.dart';

class _MemoryToolCallRow extends StatelessWidget {
  const _MemoryToolCallRow({required this.call});

  final BotGroupMemoryToolCallModel call;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final target = call.targetLabel;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 4),
      child: Wrap(
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: 6,
        runSpacing: 4,
        children: [
          Icon(Icons.build_outlined, size: 13, color: tokens.textMuted),
          _MemoryInlineChip(
            label: _formatMemoryToolLabel(context, call.tool),
            background: tokens.surface,
            foreground: tokens.textPrimary,
          ),
          if (target.isNotEmpty)
            ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 220),
              child: Text(
                target,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 12, color: tokens.textPrimary),
              ),
            ),
          if (call.count != null)
            Text(
              BotMemoryText.memoryToolHitsCount(call.count!),
              style: TextStyle(fontSize: 11, color: tokens.textMuted),
            ),
          if (call.durationMs != null && call.durationMs! > 0)
            Text(
              '${call.durationMs}ms',
              style: TextStyle(fontSize: 11, color: tokens.textMuted),
            ),
          if (call.isForbidden)
            _MemoryInlineChip(
              label: context.tr('无权限'),
              background: tokens.warningSoft,
              foreground: tokens.warning,
            )
          else if (call.isError)
            _MemoryInlineChip(
              label: context.tr('调用异常'),
              background: tokens.warningSoft,
              foreground: tokens.warning,
            ),
        ],
      ),
    );
  }
}

/// 折叠态无框弱文本标签：用于展示辅助元信息而不再包实底胶囊框。
class _MemoryPlainTag extends StatelessWidget {
  const _MemoryPlainTag({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Text(
      label,
      style: TextStyle(fontSize: 11, fontWeight: FontWeight.w500, color: color),
    );
  }
}

class _MemoryInlineChip extends StatelessWidget {
  const _MemoryInlineChip({
    required this.label,
    required this.background,
    required this.foreground,
  });

  final String label;
  final Color background;
  final Color foreground;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 10.5,
          fontWeight: FontWeight.w500,
          color: foreground,
        ),
      ),
    );
  }
}

String _summary(String raw) => raw
    .replaceAll(
      RegExp(
        r'^[ \t]*#{1,6}[ \t]*(?:Summary\b[:：]?)?',
        multiLine: true,
        caseSensitive: false,
      ),
      '',
    )
    .replaceAll(RegExp(r'\*\*|__|`'), '')
    .replaceAll(RegExp(r'^[ \t]*摘要[:：]', multiLine: true), '')
    .replaceAll(RegExp(r'\s+'), ' ')
    .trim();

Future<void> showBotGroupMemorySheet(
  BuildContext context, {
  required BotGroupMemoryTraceModel? trace,
  required BotGroupMemoryCaptureModel? capture,
  required bool initialCapture,
  required AuthConfig? config,
  required MemoryApi api,
}) async {
  final both = trace?.hasActivity == true && capture?.hasActivity == true;
  var saved = initialCapture;
  final open = await showAppModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: 0.70,
    horizontalInset: MediaQuery.sizeOf(context).width < 360 ? 8 : 12,
    sheetAnimationStyle: MediaQuery.disableAnimationsOf(context)
        ? AnimationStyle.noAnimation
        : null,
    builder: (sheet) => StatefulBuilder(
      builder: (ctx, update) {
        final t = ctx.appThemeTokens;
        final recalled = trace?.recalledEntries ?? const [];
        final entries = capture?.capturedEntries ?? const [];
        final pending = capture?.pendingProposals ?? const [];
        final calls = trace?.toolCalls ?? const [];
        final count = saved ? entries.length : recalled.length;
        final stats = [
          if (!both && count > 0) '$count ${ctx.tr("条")}',
          if (!saved && (trace?.latencyMs ?? 0) > 0) '${trace!.latencyMs}ms',
          if (!saved && (trace?.estimatedTokens ?? 0) > 0)
            '~${trace!.estimatedTokens} tok',
        ].join(' · ');
        final rows = <Widget>[
          if (saved) ...[
            for (final p in pending)
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: t.infoSoft,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: _MemoryItem(title: p.title, proposal: true),
              ),
            for (final e in entries)
              _MemoryItem(
                title: e.title,
                scope: e.scope,
                pinned: e.pinned,
                summary: e.abstractText,
              ),
          ] else ...[
            if (trace?.mode == 'fallback')
              _MemoryInlineChip(
                label: ctx.tr('关键词降级'),
                background: t.warningSoft,
                foreground: t.textPrimary,
              ),
            for (final e in recalled)
              _MemoryItem(
                title: e.title,
                scope: e.scope,
                pinned: e.pinned,
                summary: e.abstractText,
                stale: e.status == 'stale',
              ),
            if (calls.isNotEmpty)
              Text(BotMemoryText.memoryProactiveCallsCount(calls.length)),
            for (final call in calls) _MemoryToolCallRow(call: call),
            if (trace?.repoMapIncluded == true)
              Text(ctx.tr('本轮已载入项目结构地图（Repo Map）')),
          ],
        ];
        return Padding(
          padding: const EdgeInsets.fromLTRB(18, 0, 18, 12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(
                    child: Text(
                      ctx.tr(saved ? '本轮记忆沉淀' : '本轮记忆参考'),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 15.5,
                        fontWeight: FontWeight.w600,
                        color: t.textPrimary,
                      ),
                    ),
                  ),
                  if (stats.isNotEmpty)
                    Flexible(
                      child: Text(
                        stats,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 12, color: t.textMuted),
                      ),
                    ),

                  IconButton(
                    tooltip: MaterialLocalizations.of(ctx).closeButtonTooltip,
                    onPressed: () => Navigator.pop(sheet),
                    icon: const Icon(Icons.close, size: 20),
                  ),
                ],
              ),
              if (both)
                CupertinoSlidingSegmentedControl<bool>(
                  groupValue: saved,
                  onValueChanged: (v) {
                    if (v != null) update(() => saved = v);
                  },
                  backgroundColor: t.surfaceSoft,
                  thumbColor: t.surface,
                  children: {
                    false: Text(
                      recalled.isEmpty
                          ? ctx.tr('已参考')
                          : '${ctx.tr("已参考")} (${recalled.length})',
                    ),
                    true: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Flexible(
                          child: Text(
                            entries.isEmpty
                                ? ctx.tr('待审规范建议')
                                : '${ctx.tr("已沉淀")} (${entries.length})',
                          ),
                        ),
                        if (pending.isNotEmpty)
                          Icon(Icons.circle, size: 6, color: t.info),
                      ],
                    ),
                  },
                ),
              Flexible(
                child: ListView.separated(
                  key: ValueKey(saved),
                  shrinkWrap: true,
                  padding: EdgeInsets.zero,
                  itemCount: rows.length,
                  itemBuilder: (_, i) => Padding(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    child: rows[i],
                  ),
                  separatorBuilder: (_, i) => Divider(
                    height: 1,
                    thickness: 0.5,
                    color: t.border.withValues(alpha: 0.6),
                  ),
                ),
              ),
              if (config != null)
                TextButton.icon(
                  onPressed: () => Navigator.pop(sheet, true),
                  icon: const Icon(Icons.open_in_new, size: 16),
                  label: Text(ctx.tr('记忆中心')),
                ),
            ],
          ),
        );
      },
    ),
  );
  // 从原消息的上下文跳转，避免关闭详情页后再次露出弹层。
  if (open == true && context.mounted && config != null) {
    _openMemoryCenter(context, config: config, gatewayApi: api);
  }
}

class _MemoryItem extends StatelessWidget {
  const _MemoryItem({
    required this.title,
    this.summary = '',
    this.pinned = false,
    this.stale = false,
    this.scope = '',
    this.proposal = false,
  });
  final String title, summary, scope;
  final bool pinned, stale, proposal;
  @override
  Widget build(BuildContext context) {
    final t = context.appThemeTokens;
    final body = _summary(summary);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          title,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            fontSize: 14,
            height: 1.38,
            fontWeight: FontWeight.w600,
            color: t.textPrimary,
          ),
        ),
        const SizedBox(height: 6),
        Wrap(
          spacing: 6,
          runSpacing: 4,
          children: [
            if (scope.isNotEmpty)
              _MemoryInlineChip(
                label: _formatMemoryScopeLabel(context, scope),
                background: t.surfaceSoft,
                foreground: t.textSecondary,
              ),
            if (pinned)
              _MemoryInlineChip(
                label: context.tr('已置顶'),
                background: t.primarySoft,
                foreground: t.primary,
              ),
            if (stale)
              _MemoryInlineChip(
                label: context.tr('可能已过期'),
                background: t.warningSoft,
                foreground: t.textPrimary,
              ),
            if (proposal)
              _MemoryInlineChip(
                label: context.tr('待审规范建议'),
                background: t.surface,
                foreground: t.info,
              ),
          ],
        ),
        if (body.isNotEmpty) ...[
          const SizedBox(height: 6),
          Text(
            body,
            maxLines: 3,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 12.8,
              height: 1.48,
              color: t.textSecondary,
            ),
          ),
        ],
      ],
    );
  }
}
