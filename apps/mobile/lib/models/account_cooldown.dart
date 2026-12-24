import 'package:flutter/material.dart';
import '../l10n/app_text.dart';
import 'package:rcodex_protocol/models/account_cooldown.dart';
export 'package:rcodex_protocol/models/account_cooldown.dart';

/// 共享协议尚未保留窗口类型，移动端在账号响应入口补读可选字段。
class MobileCooldown extends AccountCooldownView {
  MobileCooldown(AccountCooldownView value, this.windowType)
    : super(
        active: value.active,
        scopeKey: value.scopeKey,
        scopeLabel: value.scopeLabel,
        cooldownUntil: value.cooldownUntil,
        remainingSeconds: value.remainingSeconds,
        reason: value.reason,
      );
  final String windowType;
  static MobileCooldown? tryParse(Object? raw) {
    final value = AccountCooldownView.tryParse(raw);
    if (value == null || raw is! Map) return null;
    return MobileCooldown(
      value,
      raw['windowType']?.toString().trim().toLowerCase() ?? '',
    );
  }
}

extension AccountCooldownLabel on AccountCooldownView {
  String formatRecoveryLabel(BuildContext context, {DateTime? now}) {
    final ref = (now ?? DateTime.now()).toLocal();
    final en = AppText.isCurrentEnglish;
    if (!isActiveAt(ref)) {
      return en ? 'Resetting soon · Tap to refresh' : '冷却即将解除 · 点击刷新';
    }
    final parsed = DateTime.tryParse(cooldownUntil.trim())?.toLocal();
    final target = parsed != null && parsed.millisecondsSinceEpoch > 86400000
        ? parsed
        : ref.add(Duration(seconds: remainingSeconds));
    final window = this is MobileCooldown
        ? (this as MobileCooldown).windowType
        : '';
    final weekly = window == 'weekly' || window == 'week';
    final prefix = weekly
        ? (en ? 'Weekly cooldown' : '周冷却中')
        : window == '5h'
        ? (en ? '5h cooldown' : '5h 冷却中')
        : (en ? 'Cooldown' : '冷却中');
    final scoped = scopeKey.trim().isNotEmpty && scopeKey != '*'
        ? "${scopeLabel ?? scopeKey} "
        : '';
    String two(int n) => n.toString().padLeft(2, '0');
    final time = '${two(target.hour)}:${two(target.minute)}';
    // 用日历日比较，避免夏令时切换时误判明天。
    final tomorrow = DateTime(ref.year, ref.month, ref.day + 1);
    final nextYear = target.year != ref.year;
    final left = target.difference(ref);
    final h = left.inHours, m = left.inMinutes % 60;
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];
    var date = '';
    if (nextYear ||
        weekly ||
        h >= 24 ||
        remainingSeconds >= 86400 ||
        !target.isBefore(DateTime(ref.year, ref.month, ref.day + 2))) {
      date = en
          ? '${months[target.month - 1]} ${target.day}${nextYear ? ", ${target.year}" : ""} '
          : '${nextYear ? "${target.year}/" : ""}${two(target.month)}/${two(target.day)} ';
    } else if (!target.isBefore(tomorrow)) {
      date = en ? 'Tomorrow ' : '明日 ';
    }
    final duration = h >= 24
        ? (en ? '${h ~/ 24}d ${h % 24}h' : '${h ~/ 24}天${h % 24}时')
        : h > 0
        ? (en ? '${h}h ${m}m' : '$h小时$m分')
        : m > 0
        ? (en ? '${m}m' : '$m分')
        : (en ? '<1m' : '不足1分钟');
    final label = en
        ? '$scoped$prefix · Resets $date$time'
        : '$scoped$prefix · 预计 $date$time 恢复';
    return nextYear
        ? label
        : en
        ? '$label (~$duration)'
        : '$label（约$duration）';
  }
}
