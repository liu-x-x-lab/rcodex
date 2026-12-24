import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/l10n/app_locale_preset.dart';
import 'package:remote_vibecoding_mobile/l10n/app_text.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/directory_entry.dart';
import 'package:remote_vibecoding_mobile/models/workspace_file_reference.dart';
import 'package:remote_vibecoding_mobile/screens/experience_preferences_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/widgets/session_input_bar.dart';
import 'package:remote_vibecoding_mobile/widgets/session_detail/session_add_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/workspace_file_reference_sheet.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues({'app_locale_preset': 'en'});
    AppText.setLocalePreset(AppLocalePreset.en);
  });

  tearDown(() {
    AppText.setLocalePreset(AppLocalePreset.zh);
  });

  // 仅指定字体会把视口覆盖成零尺寸，输入栏会误入矮屏滚动布局。
  const smallView = MediaQueryData(
    size: Size(375, 812),
    textScaler: TextScaler.linear(1.4),
  );

  Future<void> useSmallLargeTextView(WidgetTester tester) async {
    tester.view.physicalSize = smallView.size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
  }

  testWidgets('英文输入栏在小屏和大字体下不溢出', (tester) async {
    await useSmallLargeTextView(tester);
    final controller = TextEditingController();
    addTearDown(controller.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: MediaQuery(
          data: smallView,
          child: Scaffold(
            body: SessionInputBar(
              controller: controller,
              enabled: true,
              submitting: false,
              actionLabel: 'Send',
              onSubmit: () {},
              onOpenAddMenu: () {},
            ),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));

    final textField = tester.widget<TextField>(find.byType(TextField));
    expect(textField.decoration?.hintText, 'Describe what you need…');
    expect(textField.decoration?.hintMaxLines, 1);
    expect(find.text('Continue'), findsOneWidget);
    await tester.tap(find.text('Continue'));
    await tester.pump();
    expect(controller.text, 'Continue');
    expect(tester.takeException(), isNull);
  });

  testWidgets('英文体验偏好页在小屏和大字体下不溢出', (tester) async {
    await useSmallLargeTextView(tester);

    await tester.pumpWidget(
      const MaterialApp(
        home: MediaQuery(
          data: smallView,
          child: ExperiencePreferencesScreen(),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 500));

    expect(find.text('Appearance & Display'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('英文底部添加面板在小屏和大字体下不溢出', (tester) async {
    await useSmallLargeTextView(tester);

    await tester.pumpWidget(
      const MaterialApp(
        home: MediaQuery(
          data: smallView,
          child: Scaffold(body: SessionAddSheet(canAttach: true)),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('File references'), findsOneWidget);
    expect(find.text('Camera'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('英文文件引用目录和搜索在小屏大字体下不溢出', (tester) async {
    await useSmallLargeTextView(tester);

    await tester.pumpWidget(
      MaterialApp(
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: const TextScaler.linear(1.4)),
          child: child!,
        ),
        home: const Scaffold(
          body: WorkspaceFileReferenceSheet(
            config: _config,
            workspacePath: '/workspace',
            initialSelection: [],
            gatewayApi: _EnglishLayoutGatewayApi(),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Reference workspace file'), findsOneWidget);
    expect(find.text('source'), findsOneWidget);
    expect(tester.takeException(), isNull);

    await tester.enterText(
      find.byKey(const ValueKey('workspace-reference-search')),
      'configuration',
    );
    await tester.pump(const Duration(milliseconds: 320));
    await tester.pumpAndSettle();

    expect(find.text('Search the entire workspace'), findsOneWidget);
    expect(find.text('configuration_service.dart'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
);

class _EnglishLayoutGatewayApi extends GatewayApi {
  const _EnglishLayoutGatewayApi();

  @override
  Future<({List<DirectoryEntryModel> entries, String? parentPath, String path})>
  listWorkspaceDirectory(
    AuthConfig config, {
    required String workspacePath,
    String path = '',
  }) async {
    return (
      path: '',
      parentPath: null,
      entries: const [
        DirectoryEntryModel(
          name: 'source',
          path: 'source',
          type: 'directory',
          size: null,
          modifiedAt: '2026-08-12T00:00:00.000Z',
        ),
        DirectoryEntryModel(
          name: 'README-with-a-long-project-name.md',
          path: 'README-with-a-long-project-name.md',
          type: 'file',
          size: 1024,
          modifiedAt: '2026-08-12T00:00:00.000Z',
        ),
      ],
    );
  }

  @override
  Future<List<WorkspaceFileReferenceModel>> searchWorkspaceFiles(
    AuthConfig config, {
    required String workspacePath,
    required String query,
  }) async {
    return const [
      WorkspaceFileReferenceModel(
        name: 'configuration_service.dart',
        path: 'source/platform/configuration_service.dart',
        size: 2048,
        modifiedAt: '2026-08-12T00:00:00.000Z',
      ),
    ];
  }
}
