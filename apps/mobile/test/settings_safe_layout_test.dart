import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/approval_rule.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/screens/settings_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_floating_app_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/approval_rule_console_widgets.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_scaffold.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_surface.dart';
import 'package:remote_vibecoding_mobile/widgets/settings_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'support/settings_review.dart';

void main() {
  setUpAll(loadSettingsReviewFonts);
  final themes = {
    'light': AppThemeFactory.professionalLight(),
    'warmPaper': AppThemeFactory.warmPaper(),
    'warm-charcoal': AppThemeFactory.warmCharcoal(),
    'dark': AppThemeFactory.developerDark(),
  };
  for (final entry in themes.entries) {
    for (final width in [320.0, 390.0]) {
      testWidgets('设置 ${entry.key} ${width.toInt()}dp 安全距离与底部操作可达', (
        tester,
      ) async {
        SharedPreferences.setMockInitialValues({});
        tester.view.physicalSize = Size(width, 844);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        final key = GlobalKey();
        await tester.pumpWidget(
          MaterialApp(
            theme: entry.value,
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(context).copyWith(
                padding: const EdgeInsets.fromLTRB(8, 24, 8, 24),
                viewPadding: const EdgeInsets.fromLTRB(8, 24, 8, 24),
                textScaler: TextScaler.linear(width == 320 ? 1.6 : 1),
              ),
              child: child!,
            ),
            home: RepaintBoundary(
              key: key,
              child: SettingsScreen(
                namespace: const GatewayNamespace(
                  id: 'review',
                  name: '我的工作空间',
                  config: AuthConfig(
                    baseUrl: 'https://gateway.example.com',
                    username: 'review',
                    token: 'test',
                  ),
                ),
                namespaceRepository: GatewayNamespaceRepository(),
                storageService: LocalStorageService(),
                onNamespaceChanged: (_) {},
                serviceStatusLabel: '已连接',
                lastRefreshAt: null,
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        final card = tester.getRect(find.byType(SettingsSurface).first);
        expect(card.left, greaterThanOrEqualTo(width == 320 ? 18 : 20));
        expect(card.right, lessThanOrEqualTo(width - (width == 320 ? 18 : 20)));
        expect(
          card.top,
          greaterThan(tester.getRect(find.byType(AppFloatingAppBar)).bottom),
        );
        await captureSettingsReview(
          tester,
          key,
          'settings-${entry.key}-${width.toInt()}',
        );
        await tester.scrollUntilVisible(
          find.text('退出当前空间'),
          250,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        expect(find.text('退出当前空间').hitTestable(), findsOneWidget);
        expect(tester.getRect(find.text('退出当前空间')).bottom, lessThan(820));
        expect(tester.takeException(), isNull);
      });
    }
  }

  testWidgets('320dp 双倍字号与键盘同时存在时末项可编辑保存', (tester) async {
    tester.view.physicalSize = const Size(320, 740);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var saved = false;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.professionalLight(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: const TextScaler.linear(2),
            viewInsets: const EdgeInsets.only(bottom: 280),
            padding: const EdgeInsets.only(top: 24),
            viewPadding: const EdgeInsets.only(top: 24, bottom: 24),
          ),
          child: child!,
        ),
        home: SettingsScaffold(
          scrollBodyBehindAppBar: true,
          appBar: const AppFloatingAppBar(title: Text('连接设置')),
          body: SettingsPageBody(
            children: [
              SettingsPanel(
                children: [
                  SettingsSwitchRow(
                    icon: Icons.cloud_outlined,
                    title: '自动选择可用连接',
                    subtitle: '连接发生变化时使用当前可用的地址',
                    value: true,
                    onChanged: (_) {},
                  ),
                  const SettingsItemGap(),
                  const SettingsInfoRow(
                    icon: Icons.link,
                    title: '当前连接',
                    value: 'https://gateway.example.com/a/very/long/path',
                  ),
                  const SettingsFormBlock(
                    label: '主地址',
                    child: TextField(key: ValueKey('last-field')),
                  ),
                ],
              ),
              const SettingsSectionGap(),
              FilledButton(
                onPressed: () => saved = true,
                child: const Text('保存'),
              ),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.byKey(const ValueKey('last-field')),
      180,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await tester.enterText(
      find.byKey(const ValueKey('last-field')),
      'https://example.com',
    );
    await tester.pumpAndSettle();
    final field = tester.getRect(find.byKey(const ValueKey('last-field')));
    expect(
      field.top,
      greaterThanOrEqualTo(
        tester.getRect(find.byType(AppFloatingAppBar)).bottom,
      ),
    );
    expect(field.bottom, lessThanOrEqualTo(460));
    await tester.scrollUntilVisible(
      find.text('保存'),
      140,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    expect(
      tester.getSize(find.byType(FilledButton)).height,
      greaterThanOrEqualTo(48),
    );
    await tester.tap(find.text('保存'));
    expect(saved, isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('授权详情双倍字号长路径可滚动至删除操作', (tester) async {
    tester.view.physicalSize = const Size(320, 740);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    var deleted = false;
    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.developerDark(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(2)),
          child: child!,
        ),
        home: SettingsScaffold(
          body: SettingsPageBody(
            children: [
              ApprovalRuleConsoleCard(
                rule: const ApprovalRuleModel(
                  id: 'r',
                  workspacePath: '/workspace/project/long/path',
                  requestMethod: 'item/commandExecution/requestApproval',
                  createdAt: '2026-10-15',
                  commandPreview: 'flutter analyze',
                ),
                workspaceLabel: 'project-with-a-long-workspace-name',
                createdAtLabel: '2026-10-15 12:00',
                expanded: true,
                deleting: false,
                onToggleExpanded: () {},
                onDelete: () => deleted = true,
              ),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.text('删除规则'),
      180,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('删除规则'));
    expect(deleted, isTrue);
    expect(tester.takeException(), isNull);
  });
}
