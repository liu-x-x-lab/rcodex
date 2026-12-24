part of 'live_botgroup_plan_bar.dart';

class _PlanFacepile extends StatelessWidget {
  const _PlanFacepile({
    required this.activities,
    required this.memberById,
    required this.cutoutColor,
    required this.size,
    required this.avatarBuilder,
  });

  final List<BotGroupLiveActivityModel> activities;
  final Map<String, BotGroupMemberModel> memberById;
  final Color cutoutColor;
  final double size;
  final Widget Function(BotGroupLiveActivityModel act, double size)
  avatarBuilder;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final total = activities.length;
    if (total == 1) {
      return avatarBuilder(activities.first, size);
    }
    final hasOverflow = total >= 4;
    final visibleCount = math.min(total, 3);
    final step = size * 0.65;
    final stackWidth = size + (visibleCount - 1) * step + 2;

    return SizedBox(
      width: stackWidth,
      height: size + 2,
      child: Stack(
        clipBehavior: Clip.none,
        alignment: Alignment.centerLeft,
        children: [
          for (var i = visibleCount - 1; i >= 0; i -= 1)
            Positioned(
              left: i * step,
              child: Container(
                width: size + 2,
                height: size + 2,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: cutoutColor,
                  border: Border.all(color: cutoutColor, width: 1.5),
                ),
                alignment: Alignment.center,
                child: hasOverflow && i == 2
                    ? CircleAvatar(
                        radius: size / 2,
                        backgroundColor: tokens.primarySoft,
                        child: Text(
                          '+${total - 2}',
                          style: TextStyle(
                            fontSize: size * 0.44,
                            fontWeight: FontWeight.w700,
                            color: tokens.primary,
                            height: 1.0,
                          ),
                        ),
                      )
                    : avatarBuilder(activities[i], size - 1),
              ),
            ),
        ],
      ),
    );
  }
}
