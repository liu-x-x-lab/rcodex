import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../l10n/app_text.dart';
import '../../../models/botgroup.dart';
import '../../../models/session_attachment.dart';
import '../../../utils/app_haptics.dart';
import '../../../di/app_scope.dart';
import '../../../theme/app_floating_style.dart';
import '../../../theme/app_layout_tokens.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../../../widgets/unified_chat_composer_shell.dart';
import '../../../widgets/botgroups/botgroup_mention_widgets.dart';
import '../../../widgets/botgroups/botgroup_mention_draft.dart';
import '../../../widgets/botgroups/botgroup_steer_widgets.dart';
import '../../../widgets/botgroups/botgroup_workflow_cards.dart';
import '../state/botgroup_outbound_models.dart';
part 'botgroup_composer_accessories.dart';

class _MentionCandidate {
  const _MentionCandidate({
    required this.handle,
    required this.name,
    required this.roleLabel,
    this.model,
    this.avatar,
    this.botId,
  });

  final String handle;
  final String name;
  final String roleLabel;
  final String? model;
  final String? botId;
  final dynamic avatar;
}

/// 移动端研发群底部输入栏：
/// - 复用 UnifiedChatComposerShell 统一底座、胶囊内嵌无边附件条、左 `+` 添加入口与贴底圆钮；
/// - 通过原生 TextFieldTapRegion 绑定 TextField 与 `@` 提及候选浮层，点选成员不触发误收键盘；
/// - 有活跃 Bot 且输入为空时切为进行中旋转外圈态，点击拉起群 Live 运行面板二次确认打断（防误杀）。
class BotGroupComposerBar extends StatefulWidget {
  const BotGroupComposerBar({
    super.key,
    required this.controller,
    required this.members,
    required this.hintText,
    required this.submitting,
    required this.onSubmit,
    this.focusNode,
    this.liveActivities = const [],
    this.onOpenLiveSheet,
    this.preferQueue = false,
    this.onTogglePreferQueue,
    this.pendingAskReply,
    this.onClearPendingAskReply,
    this.onUnavailableMentionTap,
    this.pendingAttachments = const [],
    this.pickingAttachment = false,
    this.onPickAttachments,
    this.onPickAttachmentsWithContext,
    this.onRemoveAttachment,
    this.statusCapsule,
    this.onDockHeightChanged,
    this.onMentionPopupVisibilityChanged,
  });

  final TextEditingController controller;
  final List<BotGroupMemberModel> members;
  final String hintText;
  final bool submitting;
  final VoidCallback onSubmit;
  final FocusNode? focusNode;
  final List<BotGroupLiveActivityModel> liveActivities;
  final VoidCallback? onOpenLiveSheet;
  final bool preferQueue;
  final VoidCallback? onTogglePreferQueue;
  final PendingAskReplyTarget? pendingAskReply;
  final VoidCallback? onClearPendingAskReply;
  final ValueChanged<BotGroupMemberModel>? onUnavailableMentionTap;
  final List<PendingSessionAttachmentModel> pendingAttachments;
  final bool pickingAttachment;
  final VoidCallback? onPickAttachments;
  final ValueChanged<BuildContext>? onPickAttachmentsWithContext;
  final ValueChanged<int>? onRemoveAttachment;
  final Widget? statusCapsule;
  final ValueChanged<double>? onDockHeightChanged;
  final ValueChanged<bool>? onMentionPopupVisibilityChanged;

  @override
  State<BotGroupComposerBar> createState() => _BotGroupComposerBarState();
}

class _BotGroupComposerBarState extends State<BotGroupComposerBar> {
  // 扩展方法每次取值可能产生新闭包，移除监听必须使用注册时的引用。
  late final VoidCallback _draftListener = _handleControllerChanged;

  void _update(VoidCallback change) => setState(change);
  FocusNode? _ownedFocusNode;
  late final ValueNotifier<bool> _hasTextNotifier;

  FocusNode get _focusNode {
    if (widget.focusNode != null) return widget.focusNode!;
    return _ownedFocusNode ??= FocusNode();
  }

  BotGroupMentionDraft? get _draft => widget.controller is BotGroupMentionDraft
      ? widget.controller as BotGroupMentionDraft
      : null;
  late String _previous = widget.controller.text;
  String get _body => _draft?.body ?? widget.controller.text;
  List<_MentionCandidate> _candidates = const [];
  int _mentionStart = 0;
  int _mentionEnd = 0;
  int _activeIndex = 0;

  static final RegExp _mentionPattern = RegExp(
    r'(?:^|[\s,，。:：;；(（])@([^\s@]{0,32})$',
  );

  @override
  void initState() {
    super.initState();
    _previous = widget.controller.text;
    _hasTextNotifier = ValueNotifier<bool>(_body.trim().isNotEmpty);
    widget.controller.addListener(_draftListener);
  }

  @override
  void didUpdateWidget(covariant BotGroupComposerBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.controller != widget.controller) {
      _previous = widget.controller.text;
      oldWidget.controller.removeListener(_draftListener);
      widget.controller.addListener(_draftListener);
      _hasTextNotifier.value = _body.trim().isNotEmpty;
    }
  }

  @override
  void dispose() {
    widget.controller.removeListener(_draftListener);
    _hasTextNotifier.dispose();
    _ownedFocusNode?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final hasActiveBots = widget.liveActivities.isNotEmpty;
    final canOpenLiveControl = hasActiveBots && widget.onOpenLiveSheet != null;

    return Focus(
      onKeyEvent: _handleKeyEvent,
      child: UnifiedChatComposerShell(
        controller: widget.controller,
        focusNode: _focusNode,
        hasTextListenable: _hasTextNotifier,
        hintText: widget.hintText,
        enabled: true,
        submitting: widget.submitting,
        canInterrupt: canOpenLiveControl,
        onInterrupt: widget.onOpenLiveSheet,
        onSubmit: widget.onSubmit,
        showAttachButton:
            widget.onPickAttachments != null ||
            widget.onPickAttachmentsWithContext != null,
        pickingAttachment: widget.pickingAttachment,
        onPickAttachments: widget.onPickAttachments,
        onPickAttachmentsWithContext: widget.onPickAttachmentsWithContext,
        pendingAttachments: widget.pendingAttachments,
        onRemoveAttachment: widget.onRemoveAttachment,
        attachTooltip: context.tr('上传附件或图片'),
        sendTooltip: hasActiveBots ? context.tr('插话或排队发送') : context.tr('发送'),
        interruptTooltip: context.tr('查看运行进度或停止'),
        fadeKey: const ValueKey('botgroup-composer-bottom-fade'),
        surfaceKey: const ValueKey('botgroup-composer-surface'),
        textFieldKey: const ValueKey('botgroup-composer-text-field'),
        attachButtonKey: const ValueKey('botgroup-attach-button'),
        actionButtonKey: const ValueKey('botgroup-send-button'),
        stopButtonKey: const ValueKey('botgroup-composer-stop-button'),
        attachmentsStripKey: const ValueKey(
          'botgroup-pending-attachments-strip',
        ),
        attachmentKeyPrefix: 'botgroup-pending-attachment',
        actionIconKeyPrefix: 'botgroup-action',
        onDockHeightChanged: widget.onDockHeightChanged,
        headerWidgets: [
          ValueListenableBuilder<TextEditingValue>(
            valueListenable: widget.controller,
            builder: (context, value, _) {
              final busyMentioned = _resolveBusyMentionedMembers(
                _draft?.content ?? value.text,
              );
              final hasPendingApproval = widget.liveActivities.any(
                (a) =>
                    a.status == 'waiting_approval' ||
                    a.status == 'waiting_input',
              );
              // 无待审批且 @ 提及候选弹层展开时让位隐藏，防止多重浮层叠压。
              final hasStatusCapsule =
                  widget.statusCapsule != null &&
                  (_candidates.isEmpty || hasPendingApproval);
              final boundAsk = widget.pendingAskReply;
              if (!hasStatusCapsule &&
                  busyMentioned.isEmpty &&
                  boundAsk == null) {
                return const SizedBox.shrink();
              }
              return Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (hasStatusCapsule)
                    Padding(
                      padding: EdgeInsets.only(
                        bottom:
                            (busyMentioned.isNotEmpty || boundAsk != null)
                                ? 6
                                : 8,
                      ),
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: widget.statusCapsule!,
                      ),
                    ),
                  if (boundAsk != null)
                    _BotGroupAskReplyBindingBar(
                      target: boundAsk,
                      onClear: widget.onClearPendingAskReply,
                      bottomMargin: busyMentioned.isNotEmpty ? 6 : 8,
                    ),
                  if (busyMentioned.isNotEmpty)
                    BotGroupSteerPreviewBar(
                      busyMentionedMembers: busyMentioned,
                      preferQueue: widget.preferQueue,
                      onTogglePreferQueue: widget.onTogglePreferQueue ?? () {},
                      bottomMargin: 8,
                    ),
                ],
              );
            },
          ),
        ],
        transientOverlayWidgets: [
          if (_candidates.isNotEmpty)
            TextFieldTapRegion(
              child: ListenableBuilder(
                listenable: AppScope.of(context).chatBackgroundSettings,
                builder: (context, child) => Container(
                  key: const ValueKey('botgroup-mention-popup'),
                  margin: const EdgeInsets.only(bottom: 8),
                  constraints: const BoxConstraints(maxHeight: 220),
                  decoration: AppFloatingStyle.panel(tokens),
                  child: ClipRRect(
                    borderRadius: AppLayoutTokens.panelRadius,
                    child: child,
                  ),
                ),
                child: ListView.builder(
                  shrinkWrap: true,
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  itemCount: _candidates.length,
                  itemBuilder: (context, index) {
                    final item = _candidates[index];
                    final selected = index == _activeIndex;
                    return Material(
                      color: selected
                          ? tokens.primary.withValues(alpha: 0.12)
                          : Colors.transparent,
                      child: InkWell(
                        onTap: () => _applyMention(item),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 12,
                            vertical: 8,
                          ),
                          child: Row(
                            children: [
                              if (TaskBotAvatarScope.resolveAvatar(
                                    context,
                                    direct: item.avatar,
                                    botId: item.botId,
                                  )
                                  case final avatar?)
                                TaskBotAvatar(avatar: avatar, size: 26)
                              else
                                CircleAvatar(
                                  radius: 13,
                                  backgroundColor: tokens.primary.withValues(
                                    alpha: 0.14,
                                  ),
                                  child: Text(
                                    item.name.substring(0, 1),
                                    style: Theme.of(context)
                                        .textTheme
                                        .labelSmall
                                        ?.copyWith(color: tokens.primary),
                                  ),
                                ),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(
                                      children: [
                                        Flexible(
                                          child: Text(
                                            item.name,
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                            style: Theme.of(context)
                                                .textTheme
                                                .bodyMedium
                                                ?.copyWith(
                                                  fontWeight: FontWeight.w600,
                                                ),
                                          ),
                                        ),
                                        const SizedBox(width: 6),
                                        Text(
                                          '@${item.handle}',
                                          style: Theme.of(context)
                                              .textTheme
                                              .labelSmall
                                              ?.copyWith(color: tokens.primary),
                                        ),
                                      ],
                                    ),
                                    if (item.model != null &&
                                        item.model!.isNotEmpty)
                                      Text(
                                        '${item.roleLabel} · ${item.model}',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: Theme.of(context)
                                            .textTheme
                                            .labelSmall
                                            ?.copyWith(color: tokens.textMuted),
                                      ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    );
                  },
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// 输入栏上方的轻提示条：展示当前草稿绑定的待拍板卡片并支持手动解除绑定。
class _BotGroupAskReplyBindingBar extends StatelessWidget {
  const _BotGroupAskReplyBindingBar({
    required this.target,
    required this.onClear,
    this.bottomMargin = 8,
  });

  final PendingAskReplyTarget target;
  final VoidCallback? onClear;
  final double bottomMargin;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final sender = target.senderName?.trim() ?? '';
    final question = (target.question ?? '')
        .replaceAll(RegExp(r'\s+'), ' ')
        .trim();
    final title = sender.isNotEmpty
        ? '${context.tr('正在补充回复')} $sender'
        : context.tr('正在补充回复待拍板');
    final label = question.isNotEmpty ? '$title · $question' : title;

    return ListenableBuilder(
      listenable: AppScope.of(context).chatBackgroundSettings,
      builder: (context, child) => Container(
        key: const ValueKey('botgroup-ask-reply-binding-bar'),
        height: 36,
        margin: EdgeInsets.only(bottom: bottomMargin),
        padding: const EdgeInsets.only(left: 12, right: 2),
        decoration: AppFloatingStyle.floatingStrip(
          tokens,
          radius: BorderRadius.circular(14),
          tintAccent: tokens.warning,
          tintAlpha: isDark ? 0.14 : 0.11,
        ),
        child: child,
      ),
      child: Row(
        children: [
          Icon(
            Icons.how_to_vote_rounded,
            size: 15,
            color: isDark ? tokens.warning : tokens.textPrimary,
          ),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: tokens.textPrimary,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
          if (onClear != null)
            IconButton(
              key: const ValueKey('botgroup-ask-reply-clear-btn'),
              tooltip: context.tr('取消关联'),
              onPressed: () {
                AppHaptics.tick();
                onClear!();
              },
              icon: Icon(
                Icons.close_rounded,
                size: 16,
                color: tokens.textMuted,
              ),
              padding: EdgeInsets.zero,
              constraints: const BoxConstraints(minWidth: 36, minHeight: 36),
              visualDensity: VisualDensity.compact,
            ),
        ],
      ),
    );
  }
}
