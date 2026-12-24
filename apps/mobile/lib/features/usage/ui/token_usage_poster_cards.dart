part of 'token_usage_share_poster_view.dart';

class _MixEntry {
  const _MixEntry({required this.label, required this.ratio});
  final String label;
  final double ratio;
}

class _PosterMultiModelMixCard extends StatelessWidget {
  const _PosterMultiModelMixCard({
    super.key,
    required this.items,
    required this.palette,
  });

  final List<_MixEntry> items;
  final _PosterPalette palette;

  @override
  Widget build(BuildContext context) {
    final colors = <Color>[palette.accent, palette.success, palette.amber];
    final top = items.first;
    final usedRatio = items
        .fold<double>(0, (sum, item) => sum + item.ratio)
        .clamp(0.0, 1.0);
    final remainder = math.max(0.0, 1.0 - usedRatio);

    return Container(
      height: 62,
      decoration: BoxDecoration(
        color: palette.surface,
        borderRadius: BorderRadius.circular(14),
      ),
      padding: const EdgeInsets.fromLTRB(12, 9, 12, 9),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Row(
            children: [
              Text(
                context.tr('多模型协同'),
                style: TextStyle(
                  fontSize: 10.5,
                  fontWeight: FontWeight.w700,
                  color: palette.ink,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  '${context.tr('主力')} ${top.label} · ${(top.ratio * 100).toStringAsFixed(0)}%',
                  textAlign: TextAlign.end,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w600,
                    color: palette.accent,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ],
          ),
          ClipRRect(
            borderRadius: BorderRadius.circular(999),
            child: SizedBox(
              height: 6,
              child: Row(
                children: [
                  for (var i = 0; i < items.length; i += 1) ...[
                    if (i > 0) SizedBox(width: 2.5),
                    if (items[i].ratio > 0)
                      Expanded(
                        flex: math.max(1, (items[i].ratio * 1000).round()),
                        child: Container(color: colors[i % colors.length]),
                      ),
                  ],
                  if (remainder > 0.01) ...[
                    const SizedBox(width: 2.5),
                    Expanded(
                      flex: math.max(1, (remainder * 1000).round()),
                      child: Container(color: palette.surfaceSoft),
                    ),
                  ],
                ],
              ),
            ),
          ),
          Row(
            children: [
              for (var i = 0; i < items.length; i += 1) ...[
                if (i > 0) const SizedBox(width: 10),
                Flexible(
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Container(
                        width: 5.5,
                        height: 5.5,
                        decoration: BoxDecoration(
                          color: colors[i % colors.length],
                          shape: BoxShape.circle,
                        ),
                      ),
                      const SizedBox(width: 4),
                      Flexible(
                        child: Text(
                          '${items[i].label} ${(items[i].ratio * 100).toStringAsFixed(0)}%',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 9.5,
                            fontWeight: FontWeight.w500,
                            color: palette.muted,
                            fontFeatures: const [FontFeature.tabularFigures()],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ],
          ),
        ],
      ),
    );
  }
}

class _PosterTicketStub extends StatelessWidget {
  const _PosterTicketStub({
    super.key,
    required this.palette,
    required this.safeUser,
    required this.dateStamp,
  });

  final _PosterPalette palette;
  final String safeUser;
  final String dateStamp;

  @override
  Widget build(BuildContext context) {
    final isEn = AppText.isCurrentEnglish;
    return SizedBox(
      height: 132,
      child: Stack(
        children: [
          Positioned.fill(child: ColoredBox(color: palette.stubBg)),
          Positioned.fill(
            child: CustomPaint(
              painter: _TicketPerforationPainter(
                dashColor: palette.dash,
                notchColor: palette.notch,
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 16, 20, 14),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.center,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: Alignment.centerLeft,
                        child: RichText(
                          text: TextSpan(
                            style: TextStyle(
                              fontSize: 16.5,
                              height: 1.28,
                              fontWeight: FontWeight.w700,
                              letterSpacing: -0.2,
                              color: palette.ink,
                            ),
                            children: [
                              TextSpan(text: context.tr('随时随地，\n指挥你的 AI 团队')),
                              TextSpan(
                                text: isEn ? '.' : '。',
                                style: TextStyle(color: palette.accent),
                              ),
                            ],
                          ),
                        ),
                      ),
                      Text(
                        context.tr('开源自托管 · 多 Agent · 手机随时接管'),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 10,
                          fontWeight: FontWeight.w500,
                          color: palette.secondary,
                        ),
                      ),
                      Row(
                        children: [
                          Flexible(
                            child: Text(
                              safeUser.isNotEmpty
                                  ? '$safeUser · $dateStamp'
                                  : dateStamp,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 10.5,
                                color: palette.muted,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Text(
                            'rcodex.org',
                            style: TextStyle(
                              fontSize: 10.5,
                              fontWeight: FontWeight.w700,
                              letterSpacing: 0.2,
                              color: palette.accent,
                              fontFeatures: const [
                                FontFeature.tabularFigures(),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 14),
                SizedBox(
                  width: 78,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Container(
                        key: const ValueKey('token-usage-poster-qr-code'),
                        width: 66,
                        height: 66,
                        padding: const EdgeInsets.all(5.5),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(10),
                          border: palette.isDark
                              ? null
                              : Border.all(
                                  color: const Color(0xFFDCD9D0),
                                  width: 0.75,
                                ),
                        ),
                        child: CustomPaint(
                          painter: _StaticQrMatrixPainter(
                            matrix: kRcodexWebsiteQrMatrix,
                            moduleColor: const Color(0xFF141413),
                          ),
                        ),
                      ),
                      const SizedBox(height: 5),
                      FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(
                          context.tr('扫码体验 rCodex'),
                          maxLines: 1,
                          style: TextStyle(
                            fontSize: 8.8,
                            fontWeight: FontWeight.w500,
                            color: palette.muted,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
