import 'dispatch_preview.dart';
import 'callback_views.dart';
import 'package:flutter/material.dart';
import '../../features/botgroups/state/group_access.dart';
import '../../models/taskbot.dart';
import '../../theme/app_theme_tokens.dart';
import '../../l10n/app_text.dart';
import 'dispatch_common.dart';
import 'dispatch_sheet.dart';

class DispatchCard extends StatefulWidget {
  const DispatchCard({
    super.key,
    required this.session,
    required this.message,
    required this.proposal,
    required this.open,
    required this.refresh,
  });
  final DispatchSession session;
  final TaskBotChatMessage message;
  final TaskBotGroupDispatchProposal proposal;
  final void Function(String, int) open;
  final VoidCallback refresh;
  @override
  State<DispatchCard> createState() => _DispatchCardState();
}

class _DispatchCardState extends State<DispatchCard> {
  bool busy = false;
  late bool auto = widget.proposal.autoCallback;
  TaskBotGroupDispatchProposal? result;
  String? error;
  Future<void> run(Future<void> Function() action) async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await action();
      if (mounted && result != null) widget.refresh();
    } catch (e) {
      error = dispatchError(e);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = widget.proposal.status == 'pending'
        ? result ?? widget.proposal
        : widget.proposal;
    final session = widget.session,
        msg = widget.message,
        tokens = context.appThemeTokens;
    if (p.status == 'cancelled') return Text(context.tr('已取消投放'));
    if (p.status == 'dispatched') {
      final count = p.attachmentCount > 0
          ? p.attachmentCount
          : p.attachments.length;
      return Material(
        color: tokens.successSoft,
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          onTap: () => widget.open(
            p.dispatchedGroupId.isEmpty ? p.groupId : p.dispatchedGroupId,
            p.dispatchedMessageSeq,
          ),
          child: Container(
            constraints: const BoxConstraints(minHeight: 44),
            padding: const EdgeInsets.all(10),
            child: Wrap(
              spacing: 6,
              children: [
                if (p.autoDispatched) const Icon(Icons.bolt, size: 18),
                Text(
                  '${context.tr(p.autoDispatched ? '已自动投放至' : '已投放至')} ${p.dispatchedGroupName.isEmpty ? p.groupName : p.dispatchedGroupName}',
                  overflow: TextOverflow.ellipsis,
                ),
                if (p.callbackStatus.isNotEmpty)
                  StatusLabel(
                    switch (p.callbackStatus) {
                      'failed' => context.tr('回传失败'),
                      'delivered' =>
                        context.tr('已回传') + dispatchTime(p.callbackAt),
                      _ => context.tr('等待群完成'),
                    },
                    p.callbackStatus == 'failed'
                        ? tokens.danger
                        : p.callbackStatus == 'delivered'
                        ? tokens.success
                        : tokens.textMuted,
                  ),
                if (count > 0) ...[
                  const Icon(Icons.attach_file, size: 18),
                  Text('$count'),
                ],
                const Icon(Icons.chevron_right, size: 18),
              ],
            ),
          ),
        ),
      );
    }
    final empty = p.content.trim().isEmpty;
    final count = p.attachments.length;
    final exact = p.groupId.isNotEmpty;
    Future<void> edit([String? group]) async {
      await session.edit(
        context,
        msg,
        proposal: p,
        preset: group,
        auto: auto,
        onSuccess: (v) => result = v,
      );
      if (mounted && result != null) {
        setState(() {});
        widget.refresh();
      }
    }

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Material(
        color: tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(14),
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  const Icon(Icons.send_outlined, size: 18),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      p.groupName.isEmpty ? context.tr('选择协作群') : p.groupName,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontWeight: FontWeight.bold),
                    ),
                  ),
                  if (exact)
                    TextButton(
                      onPressed: busy ? null : () => edit(),
                      child: Text(context.tr('调整')),
                    ),
                ],
              ),
              if (p.autoDispatchFallbackReason.isNotEmpty)
                Container(
                  color: tokens.warningSoft,
                  padding: const EdgeInsets.all(6),
                  child: Text(context.tr(p.autoDispatchFallbackReason)),
                ),
              if (!exact || p.mentions.isNotEmpty)
                FutureBuilder(
                  future: session.targets(),
                  builder: (ctx, snapshot) {
                    final groups =
                        snapshot.data ??
                        const <BotGroupDispatchTargetSummary>[];
                    final members =
                        groups
                            .where((g) => g.groupId == p.groupId)
                            .firstOrNull
                            ?.members ??
                        {};
                    return Wrap(
                      spacing: 8,
                      children: [
                        if (!exact)
                          for (final g
                              in groups
                                  .where(
                                    (g) =>
                                        p.candidateGroupIds.contains(g.groupId),
                                  )
                                  .take(3))
                            ActionChip(
                              side: BorderSide.none,
                              materialTapTargetSize:
                                  MaterialTapTargetSize.padded,
                              backgroundColor: context.appThemeTokens.surface,
                              label: Text(
                                g.name,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                              onPressed: busy ? null : () => edit(g.groupId),
                            ),
                        for (final handle in p.mentions)
                          if (members[handle] != null)
                            Text('@${members[handle]}'),
                      ],
                    );
                  },
                ),
              Material(
                color: tokens.surfaceSoft,
                borderRadius: BorderRadius.circular(10),
                clipBehavior: Clip.antiAlias,
                child: InkWell(
                  onTap: busy ? null : () => edit(),
                  child: Container(
                    width: double.infinity,
                    constraints: const BoxConstraints(minHeight: 44),
                    padding: const EdgeInsets.all(10),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          empty
                              ? (count > 0
                                    ? context
                                          .tr('仅包含 N 个附件')
                                          .replaceFirst('N', '$count')
                                    : context.tr('暂无投放内容'))
                              : cleanMarkdownPreview(
                                  p.content,
                                  codeLabel: context.tr('[代码片段]'),
                                ),
                          maxLines: 3,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 13,
                            height: 1.45,
                            color: empty
                                ? tokens.textSecondary
                                : tokens.textPrimary,
                          ),
                        ),
                        if (!empty && count > 0)
                          Text(
                            context.tr('附带 N 个文件').replaceFirst('N', '$count'),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
              dispatchSwitch(
                context,
                '完成后自动回传',
                auto,
                busy ? null : (v) => setState(() => auto = v),
              ),
              if (error != null) dispatchErrorBanner(context, error!),
              Row(
                spacing: 8,
                children: [
                  Expanded(
                    flex: 4,
                    child: TextButton(
                      onPressed: busy
                          ? null
                          : () => run(() async {
                              result = await session.api
                                  .cancelTaskBotGroupDispatchProposal(
                                    session.config,
                                    session.botId,
                                    p.id,
                                    threadId: session.threadId,
                                  );
                            }),
                      child: Text(context.tr('取消')),
                    ),
                  ),
                  Expanded(
                    flex: 6,
                    child: FilledButton(
                      style: FilledButton.styleFrom(
                        minimumSize: const Size(0, 44),
                        padding: const EdgeInsets.symmetric(horizontal: 4),
                      ),
                      onPressed: busy || (empty && count == 0)
                          ? null
                          : !exact
                          ? () => edit()
                          : () => run(() async {
                              result = await session.send(
                                msg,
                                p,
                                p.groupId,
                                p.content,
                                p.mentions,
                                p.attachments,
                                auto,
                                p.wakeSourceBot,
                                dispatchKey(msg, p),
                              );
                            }),
                      child: busy
                          ? dispatchSpinner
                          : Text(context.tr(exact ? '投放到群' : '选择协作群')),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
