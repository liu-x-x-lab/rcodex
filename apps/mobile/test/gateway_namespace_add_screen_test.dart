import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_namespace_add_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const widgetChannel = MethodChannel('rcodex/widget');

  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(widgetChannel, (call) async => true);
  });

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(widgetChannel, null);
  });

  testWidgets('添加空间先校验必填且不可重复的名称', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final repository = GatewayNamespaceRepository(idFactory: () => 'space-a');
    await repository.createInitial(
      const AuthConfig(
        baseUrl: 'https://one.example.com',
        username: 'alice',
        token: 'token-a',
      ),
      name: '家庭电脑',
    );

    await tester.pumpWidget(
      MaterialApp(
        home: GatewayNamespaceAddScreen(
          namespaceRepository: repository,
          storageService: LocalStorageService(),
        ),
      ),
    );
    await tester.pump();

    await tester.tap(find.text('手动输入地址登录'));
    await tester.pump();
    expect(find.text('请填写空间名称。'), findsOneWidget);
    expect(find.byType(GatewayNamespaceAddScreen), findsOneWidget);

    await tester.enterText(
      find.byKey(const ValueKey('new-namespace-name-field')),
      '  家庭电脑  ',
    );
    await tester.tap(find.text('手动输入地址登录'));
    await tester.pump();

    expect(find.text('空间名称已存在。'), findsOneWidget);
    expect(find.byType(GatewayNamespaceAddScreen), findsOneWidget);
  });

  testWidgets('添加空间手动登录支持完整 Gateway 地址', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final repository = GatewayNamespaceRepository(idFactory: () => 'space-a');

    await tester.pumpWidget(
      MaterialApp(
        home: GatewayNamespaceAddScreen(
          namespaceRepository: repository,
          storageService: LocalStorageService(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.enterText(
      find.byKey(const ValueKey('new-namespace-name-field')),
      '远程电脑',
    );
    await tester.tap(find.text('手动输入地址登录'));
    await tester.pumpAndSettle();

    expect(find.widgetWithText(TextFormField, 'Gateway 地址'), findsOneWidget);
    expect(find.text('端口'), findsNothing);
  });
}
