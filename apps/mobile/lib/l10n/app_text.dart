// dart format width=130
import 'package:flutter/widgets.dart';
import 'package:rcodex_protocol/l10n/protocol_text.dart';

import 'app_locale_preset.dart';
import 'domains/auth_gateway_translations.dart';
import 'domains/botgroups_translations.dart';
import 'domains/common_translations.dart';
import 'domains/compact_translations.dart';
import 'domains/leaderboard_translations.dart';
import 'domains/memory_files_translations.dart';
import 'domains/provider_usage_translations.dart';
import 'domains/sessions_translations.dart';
import 'domains/settings_appearance_translations.dart';
import 'domains/taskbots_translations.dart';
import 'pi_model_translations.dart';
import 'schedule_translations.dart';

extension AppTextBuildContext on BuildContext {
  String tr(String source) => AppText.current(source);

  String trCompact(String source) => AppText.currentCompact(source);
}

class AppText {
  const AppText._();

  // 普通词表编译期合并。紧凑模式不回退到日程词表，保持原有优先级。
  static const _english = <String, String>{
    ...authGatewayEnglish,
    ...botgroupsEnglish,
    ...commonEnglish,
    ...leaderboardEnglish,
    ...memoryFilesEnglish,
    ...providerUsageEnglish,
    ...sessionsEnglish,
    ...settingsAppearanceEnglish,
    ...taskbotsEnglish,
  };

  static AppLocalePreset _localePreset = AppLocalePreset.system;
  static Locale _resolvedLocale = const Locale('zh');
  static bool _initialized = false;

  static void initialize() {
    if (_initialized) return;
    // 首个协议模型可能早于系统语言解析创建，先绑定读取当前状态的回调。
    ProtocolText.configure(resolve: current, isEnglish: () => isCurrentEnglish);
    _initialized = true;
  }

  static void setLocalePreset(AppLocalePreset preset) {
    _localePreset = preset;
    initialize();
  }

  static void setResolvedLocale(Locale locale) {
    _resolvedLocale = locale;
    initialize();
  }

  static Locale get _effectiveLocale {
    initialize();
    return switch (_localePreset) {
      AppLocalePreset.en => const Locale('en'),
      AppLocalePreset.zh => const Locale('zh'),
      AppLocalePreset.system => _resolvedLocale,
    };
  }

  static String current(String source) => translate(source, _effectiveLocale);

  static bool get isCurrentEnglish => _effectiveLocale.languageCode == 'en';

  static String codePageRange(int count) => '1–$count';

  static String translate(String source, Locale locale) {
    if (locale.languageCode != 'en') return source;
    final translated = _english[source] ?? piModelEnglish[source] ?? scheduleEnglish[source];
    if (translated != null) {
      return translated;
    }
    final rateLimitDetailMatch = RegExp(r'^尝试过于频繁，请 (\d+) 秒后重试$').firstMatch(source);
    if (rateLimitDetailMatch != null) {
      return 'Too many attempts. Retry in ${rateLimitDetailMatch.group(1)}s';
    }
    final rateLimitButtonMatch = RegExp(r'^请 (\d+) 秒后重试$').firstMatch(source);
    if (rateLimitButtonMatch != null) {
      return 'Retry in ${rateLimitButtonMatch.group(1)}s';
    }
    return source;
  }

  static String currentCompact(String source) => translateCompact(source, _effectiveLocale);

  static String translateCompact(String source, Locale locale) {
    if (locale.languageCode != 'en') return source;
    return compactEnglish[source] ?? _english[source] ?? piModelEnglish[source] ?? source;
  }
}
