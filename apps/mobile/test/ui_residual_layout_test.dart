import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/importable_thread.dart';
import 'package:remote_vibecoding_mobile/models/input_request.dart';
import 'package:remote_vibecoding_mobile/screens/login_screen.dart';
import 'package:remote_vibecoding_mobile/services/auth_service.dart';
import 'package:remote_vibecoding_mobile/services/input_request_interaction_controller.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_modal_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/importable_threads_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/input_request_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_overview_widgets.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_action_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_add_sheet.dart';

import 'support/settings_review.dart';

void main() {
  setUpAll(loadSettingsReviewFonts);
  testWidgets('待处理选择短屏大字号可滚到末项并返回原答案', (tester) async {
    final key = GlobalKey();
    String? selected;
    final controller = InputRequestInteractionController();
    addTearDown(controller.dispose);
    final request = InputRequestModel.fromJson({
      'id': 'review',
      'sessionId': 'review',
      'status': 'pending',
      'summary': '选择接下来的操作',
      'threadId': 'internal-thread-id',
      'questions': [
        {
          'id': 'question',
          'header': '操作',
          'question': '如何继续？',
          'options': [
            for (var index = 0; index < 8; index++)
              {'label': '选项 $index', 'description': '查看相关内容后继续当前任务'},
          ],
        },
      ],
    });
    await _pumpReview(
      tester,
      key: key,
      theme: AppThemeFactory.professionalLight(),
      width: 320,
      scale: 2,
      child: Scaffold(
        body: Builder(
          builder: (context) => TextButton(
            onPressed: () => showAppModalBottomSheet<void>(
              context: context,
              isScrollControlled: true,
              builder: (_) => InputRequestBottomSheet(
                request: request,
                controller: controller,
                onSubmit: (_, answer) async {
                  selected = answer.answers['question']!.single;
                  return request;
                },
              ),
            ),
            child: const Text('打开选择'),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开选择'));
    await tester.pumpAndSettle();
    expect(find.textContaining('internal-thread-id'), findsNothing);
    expect(tester.takeException(), isNull);
    await captureSettingsReview(tester, key, 'input-request-320');
    await tester.scrollUntilVisible(
      find.text('选项 7'),
      200,
      scrollable: find.byType(Scrollable).last,
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('选项 7'));
    await tester.pumpAndSettle();
    expect(selected, isNull);
    await tester.tap(find.text('提交回答'));
    await tester.pumpAndSettle();
    expect(selected, '选项 7');
    expect(tester.takeException(), isNull);
  });

  testWidgets('会话用量窄屏大字号可完整读到末项', (tester) async {
    final key = GlobalKey();
    await _pumpReview(
      tester,
      key: key,
      theme: AppThemeFactory.developerDark(),
      width: 320,
      scale: 1.6,
      child: const Scaffold(
        body: SafeArea(
          child: SingleChildScrollView(
            padding: EdgeInsets.all(16),
            child: SessionOverviewSection(
              title: '用量',
              subtitle: '12:00:00 更新',
              child: SessionUsageOverview(
                currentValue: '12.5K',
                totalValue: '126K',
                inputOutputValue: '100K / 26K',
                cacheReasoningValue: '30K / 12K',
                contextLimitValue: '400K',
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await captureSettingsReview(tester, key, 'session-usage-dark-320');
    await tester.ensureVisible(find.text('400K'));
    await tester.pumpAndSettle();
    expect(find.text('400K').hitTestable(), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
  for (final settingsFlow in [false, true]) {
    testWidgets('登录入口 $settingsFlow 在320dp双倍字号和键盘下可提交', (tester) async {
      final auth = _ReviewAuth();
      final key = GlobalKey();
      AuthConfig? result;
      await _pumpReview(
        tester,
        key: key,
        theme: AppThemeFactory.professionalLight(),
        width: 320,
        scale: 2,
        child: LoginScreen(
          storageService: LocalStorageService(),
          authService: auth,
          settingsFlow: settingsFlow,
          persistAuthConfig: false,
          onLoginSuccess: (value) => result = value,
        ),
      );
      expect(tester.takeException(), isNull);
      await captureSettingsReview(tester, key, 'login-$settingsFlow-320');
      if (!settingsFlow) {
        await tester.tap(find.text('手动连接服务器'));
        await tester.pumpAndSettle();
      }
      final toggle = find.byKey(const ValueKey('login-mode-toggle-btn'));
      await tester.ensureVisible(toggle);
      await tester.pumpAndSettle();
      await tester.tap(toggle);
      await tester.pumpAndSettle();
      tester.view.viewInsets = const FakeViewPadding(bottom: 280);
      await tester.pumpAndSettle();
      final password = find.widgetWithText(TextFormField, '密码');
      await tester.ensureVisible(password);
      await tester.pumpAndSettle();
      await tester.enterText(password, 'test-password');
      final captcha = find.byKey(const Key('captcha-answer-field'));
      await tester.ensureVisible(captcha);
      await tester.pumpAndSettle();
      await tester.enterText(captcha, '7');
      final submit = find.byKey(const ValueKey('login-submit-btn'));
      await tester.ensureVisible(submit);
      await tester.pumpAndSettle();
      expect(submit.hitTestable(), findsOneWidget);
      expect(tester.getRect(submit).bottom, lessThanOrEqualTo(460));
      await captureSettingsReview(tester, key, 'login-$settingsFlow-keyboard');
      await tester.tap(submit);
      await tester.pumpAndSettle();
      expect(result?.token, 'review-token');
      expect(auth.loginCount, 1);
      expect(tester.takeException(), isNull);
    });
  }

  final themes = {
    'light': AppThemeFactory.professionalLight(),
    'warmPaper': AppThemeFactory.warmPaper(),
    'dark': AppThemeFactory.developerDark(),
  };
  for (final theme in themes.entries) {
    testWidgets('会话操作 ${theme.key} 大字号下分支与附件入口可达', (tester) async {
      final key = GlobalKey();
      SessionDetailAction? action;
      SessionAddAction? addAction;
      await _pumpReview(
        tester,
        key: key,
        theme: theme.value,
        width: 320,
        scale: 1.6,
        child: Scaffold(
          body: Builder(
            builder: (context) => Column(
              children: [
                TextButton(
                  child: const Text('会话操作'),
                  onPressed: () async {
                    action = await showAppModalBottomSheet<SessionDetailAction>(
                      context: context,
                      isScrollControlled: true,
                      builder: (_) => const SessionActionSheet(
                        canConfigureModel: true,
                        supportsBranch: true,
                        canBranch: true,
                        supportsMemory: true,
                        canConfigureMemory: true,
                        hasBranchSource: true,
                      ),
                    );
                  },
                ),
                TextButton(
                  child: const Text('添加'),
                  onPressed: () async {
                    addAction = await showAppModalBottomSheet<SessionAddAction>(
                      context: context,
                      isScrollControlled: true,
                      builder: (_) => const SessionAddSheet(canAttach: true),
                    );
                  },
                ),
              ],
            ),
          ),
        ),
      );
      await tester.tap(find.text('会话操作'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await captureSettingsReview(tester, key, 'session-actions-${theme.key}');
      await tester.ensureVisible(find.text('诊断事件'));
      await tester.pumpAndSettle();
      expect(find.text('诊断事件').hitTestable(), findsOneWidget);
      await tester.ensureVisible(find.text('分支到新聊天'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('分支到新聊天'));
      await tester.pumpAndSettle();
      expect(action, SessionDetailAction.branch);
      await tester.tap(find.text('添加'));
      await tester.pumpAndSettle();
      await captureSettingsReview(tester, key, 'session-add-${theme.key}');
      await tester.tap(find.text('文件'));
      await tester.pumpAndSettle();
      expect(addAction, SessionAddAction.files);
      expect(tester.takeException(), isNull);
    });

    testWidgets('导入 ${theme.key} 来源区可滚走且键盘下可搜索导入', (tester) async {
      final key = GlobalKey();
      ImportableThreadModel? imported;
      final payload = ImportableThreadsPayload.fromJson({
        'sources': [
          for (final provider in [
            'codex',
            'claude-code',
            'pi-agent',
            'deepseek-harness',
          ])
            {
              'provider': provider,
              'enabled': true,
              'supported': true,
              'status': 'available',
              'itemCount': 1000,
            },
        ],
        'groups': [
          for (var group = 0; group < 100; group++)
            {
              'workspacePath': '/workspace/project-$group',
              'totalCount': 10,
              'threads': [
                for (var index = 0; index < 10; index++)
                  {
                    'id': '$group-$index',
                    'provider': 'codex',
                    'title': '会话 $group-$index',
                    'preview': '继续整理移动界面与工作区',
                    'workspacePath': '/workspace/project-$group',
                    'hasReplayableHistory': true,
                  },
              ],
            },
        ],
      });
      await _pumpReview(
        tester,
        key: key,
        theme: theme.value,
        width: theme.key == 'warmPaper' ? 390 : 320,
        scale: theme.key == 'warmPaper' ? 1 : 1.6,
        child: Scaffold(
          body: Builder(
            builder: (context) => Center(
              child: FilledButton(
                onPressed: () async {
                  imported =
                      await showAppModalBottomSheet<ImportableThreadModel>(
                        context: context,
                        isScrollControlled: true,
                        builder: (_) => ImportableThreadsSheet(
                          groups: payload.groups,
                          sources: payload.sources,
                        ),
                      );
                },
                child: const Text('导入'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('导入'));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      // 100 个目录、每目录 10 条的上限下，只构建靠近视口的目录。
      expect(find.byType(ExpansionTile).evaluate().length, lessThan(10));
      await captureSettingsReview(tester, key, 'import-${theme.key}');
      final search = find.widgetWithText(TextField, '搜索目录或会话');
      await tester.ensureVisible(search);
      await tester.pumpAndSettle();
      await tester.tap(search);
      tester.view.viewInsets = const FakeViewPadding(bottom: 280);
      await tester.pumpAndSettle();
      await tester.enterText(search, '会话 99-9');
      await tester.pumpAndSettle();
      final target = find.widgetWithText(ListTile, '会话 99-9');
      await tester.scrollUntilVisible(
        target,
        160,
        scrollable: find
            .descendant(
              of: find.byType(ImportableThreadsSheet),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      await tester.pumpAndSettle();
      expect(target.hitTestable(), findsOneWidget);
      expect(tester.getRect(target).bottom, lessThanOrEqualTo(448));
      await captureSettingsReview(tester, key, 'import-${theme.key}-keyboard');
      await tester.tap(target);
      await tester.pumpAndSettle();
      expect(imported?.id, '99-9');
      expect(tester.takeException(), isNull);
    });
  }
}

Future<void> _pumpReview(
  WidgetTester tester, {
  required GlobalKey key,
  required ThemeData theme,
  required double width,
  required double scale,
  required Widget child,
}) async {
  tester.view.physicalSize = Size(width, 740);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(tester.view.resetViewInsets);
  await tester.pumpWidget(
    RepaintBoundary(
      key: key,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: theme,
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(
            textScaler: TextScaler.linear(scale),
            padding: const EdgeInsets.fromLTRB(8, 24, 8, 24),
            viewPadding: const EdgeInsets.fromLTRB(8, 24, 8, 24),
          ),
          child: child!,
        ),
        home: child,
      ),
    ),
  );
  await tester.pumpAndSettle();
}

class _ReviewAuth extends AuthService {
  int loginCount = 0;

  @override
  Future<AuthCaptchaChallenge> fetchCaptcha(
    String baseUrl,
  ) async => AuthCaptchaChallenge(
    captchaId: 'review',
    imageSvg:
        '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="56"><text x="20" y="36">3 + 4 = ?</text></svg>',
    expiresInSeconds: 120,
  );

  @override
  Future<AuthConfig> login({
    required String baseUrl,
    required String username,
    required String password,
    required String captchaId,
    required String captchaAnswer,
  }) async {
    loginCount++;
    return AuthConfig(
      baseUrl: baseUrl,
      username: username,
      token: 'review-token',
    );
  }
}
