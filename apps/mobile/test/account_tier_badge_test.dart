import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/account_slot_header.dart';
import 'package:remote_vibecoding_mobile/widgets/account_tier_badge.dart';

void main() {
  test('档位优先匹配，未知值保留原文', () {
    for (final entry in {
      'trial': 'Free',
      'Plus': 'Plus',
      'Google AI Pro': 'Pro',
      'Team': 'Team',
      'business': 'Team',
      'max': 'Max',
      'PRO_200': 'PRO 200',
      'pro 200': 'PRO 200',
      '20x': 'ULTRA',
      'Google AI Ultra': 'ULTRA',
      'pro+': 'ULTRA',
      'Google': 'Google',
    }.entries) {
      expect(resolveAccountTier(entry.key)?.label, entry.value);
    }
    expect(resolveAccountTier(' '), isNull);
  });
  for (final theme in [
    AppThemeFactory.warmPaper(),
    AppThemeFactory.warmCharcoal(),
  ]) {
    testWidgets('320dp ${theme.brightness} 动效静态降级，长账号及切换热区', (tester) async {
      await tester.binding.setSurfaceSize(const Size(320, 700));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      int calls = 0;
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          home: Scaffold(
            body: MediaQuery(
              data: const MediaQueryData(textScaler: TextScaler.linear(2)),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 40),
                child: Column(
                  children: [
                    for (final plan in [
                      'Free',
                      'Plus',
                      'Enterprise',
                      'Pro',
                      'Ultra',
                      'Pro 200',
                      'Unknown long account tier',
                    ])
                      AccountSlotHeader(
                        id: plan,
                        name: 'longaccount1234567890@example.com',
                        plan: plan,
                        active: plan == 'Ultra',
                        loggedIn: true,
                        isDefault: false,
                        cooling: false,
                        switchKey: ValueKey(plan),
                        switching: false,
                        onSwitch: () => calls++,
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byType(AccountTierBadge), findsNWidgets(7));
      final button = find.byKey(const ValueKey('Pro 200'));
      expect(tester.getSize(button).height, greaterThanOrEqualTo(44));
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(calls, 1);
      expect(tester.takeException(), isNull);
    });
  }
}
