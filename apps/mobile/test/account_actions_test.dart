import 'dart:ui' show DisplayFeature, DisplayFeatureType, DisplayFeatureState;
import 'package:flutter/material.dart';
import 'package:remote_vibecoding_mobile/widgets/account_actions.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/provider_quota_summary.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_tokens.dart';
import 'package:remote_vibecoding_mobile/widgets/official_codex_account_panel.dart';

class _Repo extends AgentProviderRepository {
  final calls = <String>[];
  bool pending = false;
  @override
  Future<Map<String, dynamic>> officialAccount(
    AuthConfig config,
    String providerId,
  ) async => {
    'loggedIn': true,
    'activeAccountId': 'a',
    'pendingLogin': pending ? {'loginId': 'new'} : null,
    'accounts': [
      {
        'id': 'a',
        'isDefault': true,
        'label': '用户个人账号12345678901234567890',
        'loggedIn': true,
        'planType': 'PRO 200',
      },
      {'id': 'b', 'loggedIn': true, 'label': '备用', 'planType': 'Plus'},
    ],
  };
  @override
  Future<ProviderQuotaSummaryModel> fetchProviderQuotaSummary(
    AuthConfig config, {
    bool refresh = false,
    QuotaQuery? query,
  }) async => const ProviderQuotaSummaryModel(items: [], fetchedAt: '');
  @override
  Future<Map<String, dynamic>> codexAccountAction(
    AuthConfig config,
    String providerId,
    String action, {
    String? accountId,
    String? label,
  }) async {
    calls.add('$action:$accountId');
    if (action == 'label') throw Exception('备注保存失败');
    pending = true;
    return {
      'loginId': 'new',
      'accountId': 'c',
      'mode': 'new',
      'userCode': 'ABC',
    };
  }
}

void main() {
  testWidgets('折叠屏账号菜单沿触发器对齐并使用完整屏宽', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(780, 800);
    tester.view.displayFeatures = const [
      DisplayFeature(
        bounds: Rect.fromLTWH(370, 0, 20, 800),
        type: DisplayFeatureType.hinge,
        state: DisplayFeatureState.postureFlat,
      ),
    ];
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDisplayFeatures);
    for (final left in [true, false]) {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Stack(
              children: [
                Positioned(
                  left: left ? 310 : 400,
                  top: 100,
                  child: AccountActions(
                    prefix: 'test',
                    loggedIn: true,
                    logoutOnly: false,
                    enabled: true,
                    onAction: (_) {},
                  ),
                ),
              ],
            ),
          ),
        ),
      );
      await tester.tap(find.byKey(const ValueKey('test-more')));
      await tester.pumpAndSettle();
      final rect = tester.getRect(find.byKey(const ValueKey('test-menu')));
      final trigger = tester.getRect(find.byKey(const ValueKey('test-more')));
      expect(
        left ? rect.left : rect.right,
        closeTo(left ? trigger.left : trigger.right, .1),
      );
      expect(rect.left, lessThan(370));
      expect(rect.right, greaterThan(390));
      await tester.tapAt(const Offset(5, 5));
      await tester.pumpAndSettle();
    }
  });

  for (final theme in [
    AppThemeFactory.warmPaper(),
    AppThemeFactory.warmCharcoal(),
  ]) {
    testWidgets('320dp ${theme.brightness} 账号菜单、备注失败、授权等待及重复操作保护', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(const Size(320, 740));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final repo = _Repo();
      await tester.pumpWidget(
        MaterialApp(
          theme: theme,
          home: Scaffold(
            body: SingleChildScrollView(
              padding: const EdgeInsets.all(22),
              child: OfficialCodexAccountPanel(
                config: const AuthConfig(
                  baseUrl: 'https://example.invalid',
                  username: 'test',
                  token: 'test',
                ),
                providerId: 'p',
                repository: repo,
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      Future<void> tap(String key) async {
        final button = find.byKey(ValueKey(key));
        await tester.ensureVisible(button);
        await tester.pumpAndSettle();
        await tester.tap(button);
        await tester.pumpAndSettle();
      }

      expect(find.text('刷新'), findsOneWidget);
      expect(find.text('退出官方账号'), findsNothing);
      await tap('codex-a-more');
      final tokens = tester.element(find.text('退出登录')).appThemeTokens;
      for (final pair in [
        (tokens.danger, tokens.surface),
        (tokens.textPrimary, tokens.surface),
        (tokens.textPrimary, tokens.surfaceSoft),
        (tokens.textSecondary, tokens.surface),
      ]) {
        final values = [pair.$1.computeLuminance(), pair.$2.computeLuminance()]
          ..sort();
        expect(
          (values.last + 0.05) / (values.first + 0.05),
          greaterThanOrEqualTo(4.5),
        );
      }

      expect(find.text('退出登录'), findsOneWidget);
      expect(find.text('移除账号'), findsNothing);
      await tester.tapAt(const Offset(1, 1));
      await tester.pumpAndSettle();
      await tap('codex-b-more');
      expect(find.text('移除账号'), findsOneWidget);
      await tap('codex-b-edit');
      await tester.enterText(find.byType(TextField), '新备注');
      await tap('codex-note-b-save');
      expect(find.text('新备注'), findsOneWidget);
      expect(repo.calls, ['label:b']);
      await tester.tap(find.text('取消'));
      await tester.pumpAndSettle();
      await tap('codex-account-add-btn');
      await tester.pump(const Duration(seconds: 4));
      await tester.pumpAndSettle();
      expect(find.text('取消授权'), findsOneWidget);
      expect(
        tester
            .widget<IconButton>(find.byKey(const Key('codex-b-more')))
            .onPressed,
        isNull,
      );
      expect(repo.calls, ['label:b', 'login:null']);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }
}
