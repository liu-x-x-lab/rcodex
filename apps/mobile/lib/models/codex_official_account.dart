import '../l10n/app_text.dart';
import 'account_cooldown.dart';

/// Codex 官方多账号槽位模型（对齐 Console `OfficialCodexAccountSlot`）。
class CodexOfficialAccountSlot {
  const CodexOfficialAccountSlot({
    required this.id,
    this.label,
    this.accountLabel,
    this.email,
    this.planType,
    this.isDefault = false,
    this.isActive = false,
    this.loggedIn,
    this.hasCredentials = false,
    this.cooldown,
  });

  final String id;
  final String? label;
  final String? accountLabel;
  final String? email;
  final String? planType;
  final bool isDefault;
  final bool isActive;
  final bool? loggedIn;
  final bool hasCredentials;
  final AccountCooldownView? cooldown;

  String get effectiveLabel {
    final l = label?.trim() ?? '';
    if (l.isNotEmpty) return l;
    final al = accountLabel?.trim() ?? '';
    if (al.isNotEmpty) return al;
    final em = email?.trim() ?? '';
    if (em.isNotEmpty) return em;
    return isDefault ? AppText.current('默认账号') : id;
  }

  bool resolveLoggedIn({
    required bool globalLoggedIn,
    required String? activeAccountId,
  }) {
    if (loggedIn != null) return loggedIn!;
    final active =
        isActive ||
        (activeAccountId != null &&
            activeAccountId.isNotEmpty &&
            id == activeAccountId);
    return active ? globalLoggedIn : hasCredentials;
  }

  List<AccountCooldownView> resolveActiveCooldowns([DateTime? now]) {
    if (cooldown == null || !cooldown!.isActiveAt(now)) return const [];
    return [cooldown!];
  }

  factory CodexOfficialAccountSlot.fromJson(Map<String, dynamic> json) {
    String? optStr(String key) {
      final raw = json[key]?.toString().trim() ?? '';
      return raw.isEmpty ? null : raw;
    }

    return CodexOfficialAccountSlot(
      id: optStr('id') ?? '',
      label: optStr('label'),
      accountLabel: optStr('accountLabel'),
      email: optStr('email'),
      planType: optStr('planType'),
      isDefault: json['isDefault'] == true,
      isActive: json['isActive'] == true,
      loggedIn: json['loggedIn'] is bool ? json['loggedIn'] as bool : null,
      hasCredentials: json['hasCredentials'] == true,
      cooldown: MobileCooldown.tryParse(json['cooldown']),
    );
  }
}

/// Codex 官方账号汇总状态（对齐 Console `OfficialCodexAccountState`）。
class CodexOfficialAccountState {
  const CodexOfficialAccountState({
    this.loggedIn = false,
    this.email,
    this.planType,
    this.accountLabel,
    this.activeAccountId,
    this.autoFailoverEnabled,
    this.accounts = const [],
  });

  final bool loggedIn;
  final String? email;
  final String? planType;
  final String? accountLabel;
  final String? activeAccountId;
  final bool? autoFailoverEnabled;
  final List<CodexOfficialAccountSlot> accounts;

  int get loggedInCount => accounts
      .where(
        (acc) => acc.resolveLoggedIn(
          globalLoggedIn: loggedIn,
          activeAccountId: activeAccountId,
        ),
      )
      .length;

  factory CodexOfficialAccountState.fromJson(Map<String, dynamic> json) {
    String? optStr(String key) {
      final raw = json[key]?.toString().trim() ?? '';
      return raw.isEmpty ? null : raw;
    }

    final rawAccounts = json['accounts'];
    final accounts = rawAccounts is List
        ? rawAccounts
              .whereType<Map>()
              .map(
                (item) => CodexOfficialAccountSlot.fromJson(
                  item.cast<String, dynamic>(),
                ),
              )
              .where((item) => item.id.isNotEmpty)
              .toList(growable: false)
        : const <CodexOfficialAccountSlot>[];

    return CodexOfficialAccountState(
      loggedIn: json['loggedIn'] == true,
      email: optStr('email'),
      planType: optStr('planType'),
      accountLabel: optStr('accountLabel'),
      activeAccountId: optStr('activeAccountId'),
      autoFailoverEnabled: json['autoFailoverEnabled'] is bool
          ? json['autoFailoverEnabled'] as bool
          : null,
      accounts: accounts,
    );
  }
}
