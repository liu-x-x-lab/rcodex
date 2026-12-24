part of 'botgroup_markdown_mentions.dart';

/// 独立左对齐成员接手消息条目（对齐 Console `BotGroupClaimMessages`）：
/// - 有具体分工说明 `note` 时展示完整消息条目（32dp 头像 + 元信息头 + 状态胶囊 + 可展开正文）；
/// - `note` 为空时取消“已接手跟进。”假消息：已完成自动隐去，进行中展示极轻单行状态条，失败/中断展示紧凑单行提示。
class BotGroupClaimMessageItem extends StatefulWidget {
  const BotGroupClaimMessageItem({
    super.key,
    required this.userMessageSeq,
    this.userCreatedAt,
    required this.claim,
    required this.claimsCount,
    required this.members,
    required this.messages,
    required this.liveActivities,
    required this.isLatestUserTurn,
    this.onOpenLiveSheet,
  });

  final int userMessageSeq;
  final String? userCreatedAt;
  final BotGroupClaimItem claim;
  final int claimsCount;
  final List<BotGroupMemberModel> members;
  final List<BotGroupMessageModel> messages;
  final List<BotGroupLiveActivityModel> liveActivities;
  final bool isLatestUserTurn;
  final ValueChanged<String>? onOpenLiveSheet;

  @override
  State<BotGroupClaimMessageItem> createState() =>
      _BotGroupClaimMessageItemState();
}

class _BotGroupClaimMessageItemState extends State<BotGroupClaimMessageItem> {
  bool _expandedNote = false;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final claim = widget.claim;
    final info = resolveBotGroupClaimDisplay(
      userMessageSeq: widget.userMessageSeq,
      userCreatedAt: widget.userCreatedAt,
      claim: claim,
      claimsCount: widget.claimsCount,
      members: widget.members,
      messages: widget.messages,
      liveActivities: widget.liveActivities,
      isLatestUserTurn: widget.isLatestUserTurn,
    );
    final member = info.member;
    final targetBotId = info.targetBotId;
    final displayName = info.displayName;
    final trimmedNote = claim.note.trim();

    if (trimmedNote.isEmpty) {
      return _buildCompactEmptyNoteClaim(
        context,
        tokens: tokens,
        member: member,
        targetBotId: targetBotId,
        displayName: displayName,
        status: info.status,
      );
    }

    final roleLabel = member != null ? botGroupRoleLabel(member.role) : '';
    final modelAndEffort = formatBotGroupModelAndEffort(
      model: member?.model,
      provider: member?.provider,
      reasoningEffort: member?.reasoningEffort,
    );
    final timeLabel = formatBotGroupMessageClock(widget.userCreatedAt);

    return Row(
      key: ValueKey('botgroup-claim-msg-${widget.userMessageSeq}-$targetBotId'),
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _buildMemberAvatar(
          context,
          tokens: tokens,
          member: member,
          displayName: displayName,
          size: 32,
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Wrap(
                      spacing: 6,
                      runSpacing: 2,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        Text(
                          displayName,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.labelMedium
                              ?.copyWith(
                                fontWeight: FontWeight.w700,
                                color: tokens.textPrimary,
                              ),
                        ),
                        if (roleLabel.isNotEmpty)
                          Text(
                            roleLabel,
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(
                                  color: tokens.primary,
                                  fontWeight: FontWeight.w600,
                                ),
                          ),
                        if (modelAndEffort != null)
                          Text(
                            modelAndEffort,
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(color: tokens.textMuted),
                          ),
                        if (timeLabel.isNotEmpty)
                          Text(
                            timeLabel,
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(
                                  color: tokens.textMuted,
                                  fontFeatures: const [
                                    FontFeature.tabularFigures(),
                                  ],
                                ),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 6),
                  _buildStatusBadge(context, info.status, targetBotId),
                ],
              ),
              const SizedBox(height: 3),
              GestureDetector(
                onTap: () => setState(() => _expandedNote = !_expandedNote),
                child: Text(
                  trimmedNote,
                  maxLines: _expandedNote ? null : 4,
                  overflow: _expandedNote
                      ? TextOverflow.visible
                      : TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    color: tokens.textSecondary,
                    height: 1.45,
                  ),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
