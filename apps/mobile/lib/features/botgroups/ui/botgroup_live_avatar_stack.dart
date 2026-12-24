import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/live_capsule_shell.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';

class LiveAvatarStack extends StatelessWidget {
  const LiveAvatarStack({
    super.key,
    required this.activities,
    required this.memberById,
    required this.cutoutColor,
    required this.isDark,
    required this.keyboardOpen,
    required this.hasWaiting,
  });

  final List<BotGroupLiveActivityModel> activities;
  final Map<String, BotGroupMemberModel> memberById;
  final Color cutoutColor;
  final bool isDark;
  final bool keyboardOpen;
  final bool hasWaiting;

  Widget _buildBotCircleAvatar(
    BuildContext context,
    BotGroupLiveActivityModel act,
    double size,
  ) {
    final tokens = context.appThemeTokens;
    final avatar = TaskBotAvatarScope.resolveAvatar(
      context,
      direct: act.botAvatar,
      member: memberById[act.botId]?.avatar,
      botId: act.botId,
    );
    if (avatar != null) {
      return TaskBotAvatar(avatar: avatar, size: size);
    }
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: tokens.primary.withValues(alpha: 0.16),
      ),
      alignment: Alignment.center,
      child: Text(
        act.botName.isNotEmpty ? act.botName.substring(0, 1) : 'B',
        style: TextStyle(
          fontSize: size * 0.48,
          fontWeight: FontWeight.w700,
          color: tokens.primary,
          height: 1.0,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final total = activities.length;
    if (total == 0) return const SizedBox.shrink();

    final tokens = context.appThemeTokens;
    final avatarSize = keyboardOpen ? 20.0 : 22.0;
    final step = keyboardOpen ? 13.5 : 15.0;
    final hasOverflow = total >= 4;
    final itemCount = total <= 3 ? total : 3;
    final stackWidth = avatarSize + (itemCount - 1) * step + 3.0;
    final stackHeight = avatarSize + 4.0;
    final restrainedRing = total >= 3;

    // 左压右 Z-Order：倒序绘制，使首位（index 0）位于最顶层完整露全脸。
    return SizedBox(
      width: stackWidth,
      height: stackHeight,
      child: Stack(
        clipBehavior: Clip.none,
        alignment: Alignment.centerLeft,
        children: [
          for (var i = itemCount - 1; i >= 0; i -= 1)
            if (i == 0)
              Positioned(
                left:
                    (hasWaiting ||
                        restrainedRing ||
                        AppMotion.isReduced(context))
                    ? 0.0
                    : 0.25,
                child: LiveCapsuleLeadAvatar(
                  avatarSize: avatarSize,
                  cutoutColor: cutoutColor,
                  isWaiting: hasWaiting,
                  restrainedRing: restrainedRing,
                  avatarBuilder: (innerSize) => _buildBotCircleAvatar(
                    context,
                    activities.first,
                    innerSize,
                  ),
                ),
              )
            else if (hasOverflow && i == 2)
              Positioned(
                left: 1.5 + i * step,
                child: Container(
                  width: avatarSize,
                  height: avatarSize,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: isDark
                        ? (Color.lerp(cutoutColor, Colors.white, 0.08) ??
                              tokens.primarySoft)
                        : tokens.primarySoft,
                    border: Border.all(color: cutoutColor, width: 1.5),
                  ),
                  alignment: Alignment.center,
                  child: Text(
                    '+${total - 2}',
                    style: TextStyle(
                      fontSize: keyboardOpen ? 8.5 : 9.5,
                      fontWeight: FontWeight.w700,
                      color: tokens.textPrimary,
                      height: 1.0,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
              )
            else
              Positioned(
                left: 1.5 + i * step,
                child: Container(
                  width: avatarSize,
                  height: avatarSize,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: cutoutColor,
                    border: Border.all(color: cutoutColor, width: 1.5),
                  ),
                  child: ClipOval(
                    child: _buildBotCircleAvatar(
                      context,
                      activities[i],
                      avatarSize - 3.0,
                    ),
                  ),
                ),
              ),
        ],
      ),
    );
  }
}
