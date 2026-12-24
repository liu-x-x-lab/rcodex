import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../models/provider_quota_summary.dart';
import '../theme/app_theme_tokens.dart';

/// 格式化 Antigravity 额度重置倒计时。
String formatAntigravityQuotaResetCountdown(
  DateTime? resetTime, {
  DateTime? now,
}) {
  if (resetTime == null) return '';
  final current = now ?? DateTime.now();
  if (resetTime.millisecondsSinceEpoch <= 86400000) return '';
  final diffMin = resetTime.difference(current).inMinutes;
  final safeMin = diffMin < 0 ? 0 : diffMin;
  if (safeMin < 60) {
    return '$safeMin${AppText.current('分')}';
  }
  final hours = safeMin ~/ 60;
  final mins = safeMin % 60;
  if (hours < 24) {
    return mins > 0
        ? '$hours${AppText.current('时')}$mins${AppText.current('分')}'
        : '$hours${AppText.current('时')}';
  }
  final days = hours ~/ 24;
  return '$days${AppText.current('天')}${hours % 24}${AppText.current('时')}';
}

/// 格式化额度探测时间（刚刚 / N 分钟前 / N 小时前 / 日期）。
String formatAntigravityRelativeCheckedAt(String? iso, {DateTime? now}) {
  final raw = iso?.trim() ?? '';
  if (raw.isEmpty) return '';
  final parsed = DateTime.tryParse(raw);
  if (parsed == null) return '';
  final current = now ?? DateTime.now();
  final diffMin = current.difference(parsed).inMinutes;
  final safeMin = diffMin < 0 ? 0 : diffMin;
  if (safeMin < 1) return AppText.current('刚刚');
  if (safeMin < 60) return '$safeMin ${AppText.current('分钟前')}';
  final hours = safeMin ~/ 60;
  if (hours < 24) return '$hours ${AppText.current('小时前')}';
  final local = parsed.toLocal();
  final m = local.month.toString().padLeft(2, '0');
  final d = local.day.toString().padLeft(2, '0');
  return '${local.year}-$m-$d';
}

/// 单个 Antigravity 账号槽位下的同屏额度对比网格（按模型组 + 时间窗口渲染）。
class AntigravityQuotaRowGrid extends StatelessWidget {
  const AntigravityQuotaRowGrid({
    super.key,
    required this.quota,
    required this.quotaCheckedAt,
    required this.loggedIn,
    this.onRelogin,
    this.reloginEnabled = true,
  });

  final ProviderQuotaAntigravitySnapshot? quota;
  final String? quotaCheckedAt;
  final bool loggedIn;
  final VoidCallback? onRelogin;
  final bool reloginEnabled;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    final mutedStyle = textTheme.labelSmall?.copyWith(
      color: colors.onSurfaceVariant,
    );

    if (!loggedIn) {
      return Padding(
        padding: const EdgeInsets.only(top: 6),
        child: Wrap(
          spacing: 8,
          runSpacing: 4,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(
              AppText.current('尚未完成 Google 授权登录，无法读取模型额度。'),
              style: mutedStyle,
            ),
            if (onRelogin != null)
              TextButton.icon(
                onPressed: reloginEnabled ? onRelogin : null,
                style: TextButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 2,
                  ),
                  minimumSize: Size.zero,
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                icon: const Icon(Icons.login_rounded, size: 15),
                label: Text(AppText.current('立即重登')),
              ),
          ],
        ),
      );
    }

    final groups = quota?.groups
            .where((g) => g.buckets.isNotEmpty)
            .toList(growable: false) ??
        const <ProviderQuotaAntigravityGroup>[];
    if (groups.isEmpty) {
      final fallbackNote = quota?.note?.trim().isNotEmpty == true
          ? quota!.note!.trim()
          : quotaCheckedAt?.trim().isNotEmpty == true
          ? AppText.current('暂未返回模型组额度数据，可点击右侧刷新。')
          : AppText.current('点击刷新即可同屏拉取该账号的模型额度。');
      return Padding(
        padding: const EdgeInsets.only(top: 6),
        child: Text(fallbackNote, style: mutedStyle),
      );
    }

    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (var gi = 0; gi < groups.length; gi++) ...[
            if (gi > 0) const SizedBox(height: 8),
            if (groups[gi].name.trim().isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Text(
                  groups[gi].name.trim(),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: textTheme.labelSmall?.copyWith(
                    color: colors.onSurface,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            for (var bi = 0; bi < groups[gi].buckets.length; bi++) ...[
              if (bi > 0) const SizedBox(height: 5),
              _BucketBarRow(bucket: groups[gi].buckets[bi]),
            ],
          ],
        ],
      ),
    );
  }
}

class _BucketBarRow extends StatelessWidget {
  const _BucketBarRow({required this.bucket});

  final ProviderQuotaAntigravityBucket bucket;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final tokens = Theme.of(context).extension<AppThemeTokens>();
    final rem = bucket.remainingPercent.round().clamp(0, 100);
    final winLabel = switch (bucket.window.trim()) {
      'weekly' => AppText.current('周额度'),
      '5h' => '5h',
      _ => bucket.window.trim().isNotEmpty
          ? bucket.window.trim()
          : bucket.name.trim(),
    };
    final resetText = formatAntigravityQuotaResetCountdown(bucket.resetTime);
    final rightLabel = resetText.isNotEmpty
        ? '${AppText.current('重置')} $resetText'
        : rem >= 100
        ? AppText.current('满额')
        : '';
    final barColor = rem <= 10
        ? (tokens?.danger ?? colors.error)
        : rem <= 30
        ? (tokens?.warning ?? Colors.amber.shade700)
        : (tokens?.success ?? const Color(0xFF1F7A4D));

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                '${winLabel.isNotEmpty ? '$winLabel · ' : ''}${AppText.current('剩余')} $rem%',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: colors.onSurfaceVariant,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ),
            if (rightLabel.isNotEmpty) ...[
              const SizedBox(width: 8),
              Text(
                rightLabel,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: colors.onSurfaceVariant,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ],
        ),
        const SizedBox(height: 3),
        ClipRRect(
          borderRadius: BorderRadius.circular(999),
          child: LinearProgressIndicator(
            value: rem / 100,
            minHeight: 4,
            backgroundColor: colors.surfaceContainerHighest,
            valueColor: AlwaysStoppedAnimation<Color>(barColor),
          ),
        ),
      ],
    );
  }
}
