import 'dart:ui';

import 'package:flutter_test/flutter_test.dart';
import 'package:rcodex_protocol/l10n/protocol_text.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/l10n/domains/usage_text.dart';

void main() {
  test('首次访问 AppText 即绑定共享词条，随后跟随系统语言', () {
    ProtocolText.configure(resolve: (_) => '未绑定', isEnglish: () => true);
    expect(UsageText.missingField('token'), '缺少 token。');
    expect(ProtocolText.current('执行中'), '执行中');

    AppText.setResolvedLocale(const Locale('en'));
    expect(ProtocolText.current('执行中'), 'Running');
    expect(ProtocolText.missingField('token'), 'Missing token.');
  });
}
