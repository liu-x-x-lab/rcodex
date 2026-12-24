import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/provider_quota_summary.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/account_tier_badge.dart';
import 'package:remote_vibecoding_mobile/widgets/provider_quota_card.dart';

void main() {
  for (final theme in [
    AppThemeFactory.warmPaper(),
    AppThemeFactory.warmCharcoal(),
  ]) {
    for (final compact in [false, true]) {
      testWidgets(
        '320dp ${theme.brightness} compact=$compact 档位、计费方式与生效态互不混淆',
        (tester) async {
          await tester.binding.setSurfaceSize(const Size(320, 700));
          addTearDown(() => tester.binding.setSurfaceSize(null));
          Future<void> render(
            String? plan, {
            String kind = 'rate-limits',
            String? tier,
            bool active = true,
          }) async {
            final item = ProviderQuotaSummaryItem.fromJson({
              'providerId': 'p',
              'providerName': '很长的模型服务名称1234567890123456789',
              'providerType': kind == 'antigravity' ? 'antigravity' : 'codex',
              'kind': kind,
              'accountId': 'account',
              'accountLabel': 'very-long-account-label-123456789@example.com',
              'isActive': active,
              'snapshot': {'planType': plan, 'isActive': true},
              if (kind == 'antigravity')
                'antigravity': {
                  'tierName': tier,
                  'version': '1.2.3',
                  'isActive': true,
                },
            });
            await tester.pumpWidget(
              MaterialApp(
                theme: theme,
                home: Scaffold(
                  body: SingleChildScrollView(
                    padding: const EdgeInsets.all(16),
                    child: ProviderQuotaCard(item: item, compact: compact),
                  ),
                ),
              ),
            );
            await tester.pumpAndSettle();
            expect(tester.takeException(), isNull);
          }

          final badge = find.byType(AccountTierBadge);
          final glow = find.byType(AccountTierGlow);
          for (final entry in {
            'Free': 'Free',
            'Plus': 'Plus',
            'enterprise': 'Enterprise',
            'Pro': 'Pro',
            'PRO_200': 'PRO 200',
          }.entries) {
            await render(entry.key);
            expect(
              find.descendant(of: badge, matching: find.text(entry.value)),
              findsOneWidget,
            );
            expect(tester.getSize(badge).height, compact ? 20 : 22);
            expect(
              tester.getSize(badge).width,
              lessThanOrEqualTo(compact ? 96 : 116),
            );
            expect(
              glow,
              entry.key == 'PRO_200' ? findsOneWidget : findsNothing,
            );
          }
          await render(
            'Pro',
            kind: 'antigravity',
            tier: 'Google AI Ultra',
            active: false,
          );
          expect(find.text('ULTRA'), findsOneWidget);
          expect(glow, findsNothing);
          await render('Plus', kind: 'antigravity', tier: ' UNKNOWN ');
          expect(find.text('Plus'), findsOneWidget);
          await render(null, kind: 'antigravity', tier: 'none');
          expect(badge, findsNothing);
          expect(find.text('v1.2.3'), findsOneWidget);
          await render('Ultra', kind: 'balance');
          expect(find.text('余额'), findsOneWidget);
          expect(badge, findsNothing);
          for (final raw in [
            null,
            ' ',
            'unknown',
            'None',
            'n/a',
            'unset',
            'api',
            'PAYG',
            'Codex',
            'v1.2.3',
          ]) {
            await render(raw);
            expect(badge, findsNothing);
            expect(glow, findsNothing);
          }
        },
      );
    }
  }
}
