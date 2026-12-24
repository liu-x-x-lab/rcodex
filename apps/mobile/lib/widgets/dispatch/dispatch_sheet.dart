import 'package:flutter/material.dart';
import '../../features/botgroups/state/group_access.dart';
import '../../models/taskbot.dart';
import '../../models/auth_config.dart';
import '../../l10n/app_text.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_modal_bottom_sheet.dart';
import 'dispatch_common.dart';

class DispatchSession {
  DispatchSession(this.api, this.config, this.botId, this.threadId);
  final GatewayApi api;
  final AuthConfig config;
  final String botId, threadId;
  Future<List<BotGroupDispatchTargetSummary>>? _targets;
  // 同一会话所有提案共享一次成员查询，网络失败允许重新拉取。
  Future<List<BotGroupDispatchTargetSummary>> targets() => _targets ??= api
      .listTaskBotDispatchGroups(config, botId)
      .catchError((Object e) {
        _targets = null;
        throw e;
      });

  Future<TaskBotGroupDispatchProposal?> send(
    TaskBotChatMessage message,
    TaskBotGroupDispatchProposal? p,
    String group,
    String content,
    List<String> mentions,
    List<TaskBotGroupDispatchAttachmentSource> files,
    bool auto,
    bool wake,
    String key,
  ) async {
    final result = await api.dispatchTaskBotChatToGroup(
      config,
      botId,
      threadId: threadId,
      proposalId: p?.id,
      sourceMessageId: message.id,
      content: content,
      groupId: group,
      mentions: mentions,
      attachments: files,
      deliveryMode: p?.deliveryMode == 'queue' ? 'queue' : 'auto',
      idempotencyKey: key,
      autoCallback: auto,
      wakeSourceBot: wake,
    );
    return result.proposal;
  }

  Future<bool> edit(
    BuildContext context,
    TaskBotChatMessage msg, {
    TaskBotGroupDispatchProposal? proposal,
    String? preset,
    bool auto = true,
    ValueChanged<TaskBotGroupDispatchProposal>? onSuccess,
  }) async {
    final p = proposal;
    var group = preset ?? p?.groupId ?? '';
    var content = p?.content ?? msg.content;
    var wake = p?.wakeSourceBot ?? true, dirty = false, query = '';
    final mentions = {...?p?.mentions};
    final files = [
      ...?p?.attachments,
      if (p == null)
        for (final a in msg.attachments)
          TaskBotGroupDispatchAttachmentSource(
            'chat_attachment',
            attachmentId: a.id,
          ),
    ];
    final key = p == null
        ? 'mobile:${msg.id}:${DateTime.now().microsecondsSinceEpoch}'
        : dispatchKey(msg, p);
    _targets = null;
    final pending = targets();
    return await showAppModalBottomSheet<bool>(
          context: context,
          isScrollControlled: true,
          maxHeightRatio: .85,
          enableDrag: false,
          showDragHandle: false,
          isDismissible: false,
          builder: (_) => FutureBuilder(
            future: pending,
            builder: (ctx, snapshot) => StatefulBuilder(
              builder: (ctx, update) {
                final groups =
                    snapshot.data ?? const <BotGroupDispatchTargetSummary>[];
                bool recommended(BotGroupDispatchTargetSummary g) =>
                    p?.candidateGroupIds.contains(g.groupId) == true;
                final visible = groups
                    .where((g) => g.name.toLowerCase().contains(query))
                    .toList();
                final options = [
                  ...visible.where(recommended),
                  ...visible.where((g) => !recommended(g)),
                ];
                final current = groups
                    .where((g) => g.groupId == group)
                    .firstOrNull;
                void change(VoidCallback action) => update(() {
                  dirty = true;
                  action();
                });
                return DispatchForm(
                  title: '投放到协作群',
                  action: '确认投放',
                  dirty: dirty,
                  submit:
                      current == null ||
                          (content.trim().isEmpty && files.isEmpty)
                      ? null
                      : () async {
                          final result = await send(
                            msg,
                            p,
                            group,
                            content.trim(),
                            mentions
                                .where(current.members.containsKey)
                                .toList(),
                            files,
                            auto,
                            wake,
                            key,
                          );
                          if (result != null) onSuccess?.call(result);
                        },
                  children: [
                    if (snapshot.hasError)
                      dispatchErrorBanner(ctx, dispatchError(snapshot.error!))
                    else if (!snapshot.hasData)
                      const Center(child: dispatchSpinner),
                    // 加载提示消失时保持搜索框的输入与焦点。
                    KeyedSubtree(
                      key: const ValueKey('dispatch-search'),
                      child: dispatchField(
                        ctx,
                        '搜索协作群',
                        (s) => update(() => query = s.trim().toLowerCase()),
                      ),
                    ),
                    if (snapshot.hasData && options.isEmpty)
                      Text(ctx.tr('暂无可选协作群')),
                    if (current != null)
                      Text(
                        current.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    SizedBox(
                      height: 52.0 * options.length.clamp(0, 4),
                      child: ListView.builder(
                        itemCount: options.length,
                        itemBuilder: (_, i) {
                          final g = options[i];
                          return ListTile(
                            contentPadding: const EdgeInsets.symmetric(
                              horizontal: 10,
                            ),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(14),
                            ),
                            selected: group == g.groupId,
                            selectedTileColor: ctx.appThemeTokens.primarySoft,
                            selectedColor: ctx.appThemeTokens.textPrimary,
                            minTileHeight: 52,
                            leading: Icon(
                              group == g.groupId
                                  ? Icons.radio_button_checked
                                  : Icons.radio_button_off,
                            ),
                            title: Text(
                              g.name,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                            trailing: recommended(g)
                                ? Text(ctx.tr('推荐'))
                                : null,
                            onTap: () => change(() {
                              if (group != g.groupId) mentions.clear();
                              group = g.groupId;
                            }),
                          );
                        },
                      ),
                    ),
                    if (current != null)
                      Wrap(
                        spacing: 8,
                        children: [
                          for (final m in current.members.entries)
                            FilterChip(
                              visualDensity: VisualDensity.standard,
                              side: BorderSide.none,
                              materialTapTargetSize:
                                  MaterialTapTargetSize.padded,
                              backgroundColor: ctx.appThemeTokens.surfaceSoft,
                              selectedColor: ctx.appThemeTokens.primary,
                              checkmarkColor: Theme.of(
                                ctx,
                              ).colorScheme.onPrimary,
                              labelStyle: TextStyle(
                                color: mentions.contains(m.key)
                                    ? Theme.of(ctx).colorScheme.onPrimary
                                    : ctx.appThemeTokens.textSecondary,
                              ),
                              label: Text(
                                m.value,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                              selected: mentions.contains(m.key),
                              onSelected: (v) => change(() {
                                if (v) {
                                  mentions.add(m.key);
                                } else {
                                  mentions.remove(m.key);
                                }
                              }),
                            ),
                        ],
                      ),
                    KeyedSubtree(
                      key: const ValueKey('dispatch-content'),
                      child: dispatchField(
                        ctx,
                        '摘要',
                        (s) => change(() => content = s),
                        initial: content,
                      ),
                    ),
                    for (final f in files)
                      ListTile(
                        contentPadding: const EdgeInsets.symmetric(
                          horizontal: 12,
                        ),
                        tileColor: ctx.appThemeTokens.surfaceSoft,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                        title: Text(
                          f.path?.split('/').last ?? ctx.tr('附件'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                        trailing: IconButton(
                          tooltip: ctx.tr('移除'),
                          onPressed: () => change(() => files.remove(f)),
                          icon: const Icon(Icons.close),
                        ),
                      ),
                    dispatchSwitch(
                      ctx,
                      '完成后自动回传',
                      auto,
                      (v) => change(() => auto = v),
                    ),
                    if (auto)
                      dispatchSwitch(
                        ctx,
                        '回传后自动唤醒继续',
                        wake,
                        (v) => change(() => wake = v),
                      ),
                  ],
                );
              },
            ),
          ),
        ) ??
        false;
  }
}

String dispatchKey(TaskBotChatMessage msg, TaskBotGroupDispatchProposal p) =>
    p.idempotencyKey.isNotEmpty ? p.idempotencyKey : 'mobile:${msg.id}:${p.id}';
