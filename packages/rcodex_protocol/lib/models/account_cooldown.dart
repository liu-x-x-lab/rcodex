/// 账号或模型组冷却状态视图（对齐后端 `AccountCooldownView`）。
class AccountCooldownView {
  const AccountCooldownView({
    required this.active,
    required this.scopeKey,
    this.scopeLabel,
    required this.cooldownUntil,
    this.remainingSeconds = 0,
    this.reason,
  });

  final bool active;
  final String scopeKey;
  final String? scopeLabel;
  final String cooldownUntil;
  final int remainingSeconds;
  final String? reason;

  bool isActiveAt([DateTime? now]) {
    if (!active) return false;
    final ref = now ?? DateTime.now();
    final until = DateTime.tryParse(cooldownUntil.trim());
    if (until != null && until.millisecondsSinceEpoch > 86400000) {
      return until.isAfter(ref);
    }
    return remainingSeconds > 0;
  }

  static AccountCooldownView? tryParse(Object? raw) {
    if (raw is! Map) return null;
    final map = raw.cast<String, dynamic>();
    final cooldownUntil = map['cooldownUntil']?.toString().trim() ?? '';
    final remainingRaw = map['remainingSeconds'];
    final remainingSeconds = remainingRaw is num && remainingRaw.isFinite
        ? remainingRaw.round()
        : 0;
    final scopeKey = (map['scopeKey']?.toString().trim().isNotEmpty == true)
        ? map['scopeKey'].toString().trim()
        : '*';
    final scopeLabel = map['scopeLabel']?.toString().trim();
    final reason = map['reason']?.toString().trim();
    return AccountCooldownView(
      active: map['active'] == true,
      scopeKey: scopeKey,
      scopeLabel: scopeLabel != null && scopeLabel.isNotEmpty
          ? scopeLabel
          : null,
      cooldownUntil: cooldownUntil,
      remainingSeconds: remainingSeconds,
      reason: reason != null && reason.isNotEmpty ? reason : null,
    );
  }

  static List<AccountCooldownView> mergeActiveList({
    Object? rawList,
    Object? rawSingle,
    DateTime? now,
  }) {
    final candidates = <AccountCooldownView>[];
    if (rawList is List) {
      for (final item in rawList) {
        final parsed = tryParse(item);
        if (parsed != null) candidates.add(parsed);
      }
    }
    final single = tryParse(rawSingle);
    if (single != null) {
      candidates.add(single);
    }
    final byScope = <String, AccountCooldownView>{};
    for (final item in candidates) {
      if (!item.isActiveAt(now)) continue;
      byScope.putIfAbsent(item.scopeKey, () => item);
    }
    return List.unmodifiable(byScope.values);
  }
}
