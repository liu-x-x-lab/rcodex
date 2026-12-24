import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_connection_screen.dart';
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

  testWidgets('展开非当前空间直接编辑该空间', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
    );
    final first = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );
    await repository.activate(first.id);
    var changes = 0;
    await tester.pumpWidget(
      MaterialApp(
        home: GatewayConnectionScreen(
          namespace: first,
          namespaceRepository: repository,
          storageService: LocalStorageService(),
          onNamespaceChanged: (_) => changes++,
        ),
      ),
    );
    await _pumpAsync(tester);
    await tester.tap(find.byIcon(Icons.edit_outlined).last);
    await tester.pumpAndSettle();
    await tester.pump();

    final nameField = tester.widget<TextField>(
      find.byKey(const ValueKey('namespace-name-field')),
    );
    expect(nameField.controller?.text, '设备 B');
    expect(find.text('当前空间连接'), findsNothing);
    expect((await repository.load()).activeId, first.id);
    expect(changes, 0);
  });

  testWidgets('点击空间主体直接切换', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
    );
    final first = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );
    final active = await repository.activate(first.id);
    GatewayNamespace? changed;

    await tester.pumpWidget(
      MaterialApp(
        home: GatewayConnectionScreen(
          namespace: active,
          namespaceRepository: repository,
          storageService: LocalStorageService(),
          onNamespaceChanged: (value) => changed = value,
        ),
      ),
    );
    await _pumpAsync(tester);

    expect(
      find.byKey(const ValueKey('gateway-namespace-card-list')),
      findsOneWidget,
    );
    expect(find.text('设备 A'), findsWidgets);
    expect(find.text('设备 B'), findsOneWidget);
    expect(find.text('切换到此空间'), findsNothing);

    await tester.tap(find.text('设备 B'));
    await tester.pump();
    expect(find.byType(AlertDialog), findsNothing);
    await tester.pump(const Duration(seconds: 5));
    expect(changed?.name, '设备 B');
    expect((await repository.load()).active?.name, '设备 B');
    expect(find.byType(TextField), findsNothing);
  });

  testWidgets('点击当前空间保持当前 Gateway 空间', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
    );
    final first = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );
    await repository.activate(first.id);

    await tester.pumpWidget(
      MaterialApp(
        home: GatewayConnectionScreen(
          namespace: first,
          namespaceRepository: repository,
          storageService: LocalStorageService(),
          onNamespaceChanged: (_) {},
        ),
      ),
    );
    await _pumpAsync(tester);

    await tester.tap(find.text('设备 A').last);
    await tester.pumpAndSettle();
    expect((await repository.load()).active?.name, '设备 A');
  });

  testWidgets('取消删除时保留目标空间', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
      clearNamespaceImageCache: (_) async {},
    );
    final first = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );
    await repository.activate(first.id);

    await tester.pumpWidget(
      MaterialApp(
        home: GatewayConnectionScreen(
          namespace: first,
          namespaceRepository: repository,
          storageService: LocalStorageService(),
          onNamespaceChanged: (_) {},
        ),
      ),
    );
    await _pumpAsync(tester);

    await tester.tap(find.byIcon(Icons.edit_outlined).last);
    await tester.pumpAndSettle();
    await tester.pump();
    await tester.ensureVisible(find.text('删除空间'));
    await tester.pump();
    await tester.tap(find.text('删除空间'));
    await tester.pump(const Duration(milliseconds: 220));

    expect(find.text('删除“设备 B”？'), findsOneWidget);
    expect(find.text('将清除这个空间在手机上的登录信息和本地缓存，不会删除服务端上的会话与数据。'), findsOneWidget);
    await tester.tap(find.widgetWithText(TextButton, '取消'));
    await tester.pump(const Duration(milliseconds: 220));

    expect((await repository.load()).namespaces, hasLength(2));
    expect(find.text('设备 B'), findsOneWidget);
  });

  testWidgets('删除非当前空间时保持当前空间且不触发切换', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
      clearNamespaceImageCache: (_) async {},
    );
    final first = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );
    await repository.activate(first.id);
    GatewayNamespace? changed;

    await tester.pumpWidget(
      MaterialApp(
        home: GatewayConnectionScreen(
          namespace: first,
          namespaceRepository: repository,
          storageService: LocalStorageService(),
          onNamespaceChanged: (value) => changed = value,
        ),
      ),
    );
    await _pumpAsync(tester);

    await tester.tap(find.byIcon(Icons.edit_outlined).last);
    await tester.pumpAndSettle();
    await tester.pump();
    await tester.ensureVisible(find.text('删除空间'));
    await tester.pump();
    await tester.tap(find.text('删除空间'));
    await tester.pump(const Duration(milliseconds: 220));
    await tester.tap(find.widgetWithText(FilledButton, '删除'));
    await _pumpAsync(tester);

    expect(changed, isNull);
    expect(find.text('设备 B'), findsNothing);
    expect((await repository.load()).active?.id, first.id);
  });

  testWidgets('删除当前空间后切换到相邻空间', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-${nextId++}',
      clearNamespaceImageCache: (_) async {},
    );
    final first = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    final second = await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );
    await repository.activate(first.id);
    GatewayNamespace? changed;

    await tester.pumpWidget(
      MaterialApp(
        home: GatewayConnectionScreen(
          namespace: first,
          namespaceRepository: repository,
          storageService: LocalStorageService(),
          onNamespaceChanged: (value) => changed = value,
        ),
      ),
    );
    await _pumpAsync(tester);

    await tester.tap(find.byIcon(Icons.edit_outlined).first);
    await tester.pumpAndSettle();
    await tester.pump();
    await tester.ensureVisible(find.text('删除空间'));
    await tester.pump();
    await tester.tap(find.text('删除空间'));
    await tester.pump(const Duration(milliseconds: 220));
    await tester.tap(find.widgetWithText(FilledButton, '删除'));
    await _pumpAsync(tester);

    expect(changed?.id, second.id);
    expect((await repository.load()).active?.id, second.id);
    await tester.ensureVisible(find.text('设备 B'));
    await tester.pump();
    await tester.tap(find.byIcon(Icons.edit_outlined).last);
    await tester.pumpAndSettle();
    await tester.pump();
    final nameField = tester.widget<TextField>(
      find.byKey(const ValueKey('namespace-name-field')),
    );
    expect(nameField.controller?.text, '设备 B');
  });

  testWidgets('删除最后一个空间后向上回调空状态', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final repository = GatewayNamespaceRepository(
      idFactory: () => 'space-a',
      clearNamespaceImageCache: (_) async {},
    );
    final namespace = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    var callbackCalled = false;
    GatewayNamespace? changed = namespace;

    await tester.pumpWidget(
      MaterialApp(
        home: GatewayConnectionScreen(
          namespace: namespace,
          namespaceRepository: repository,
          storageService: LocalStorageService(),
          onNamespaceChanged: (value) {
            callbackCalled = true;
            changed = value;
          },
        ),
      ),
    );
    await _pumpAsync(tester);

    await tester.tap(find.byIcon(Icons.edit_outlined).first);
    await tester.pumpAndSettle();
    await tester.pump();
    await tester.ensureVisible(find.text('删除空间'));
    await tester.pump();
    await tester.tap(find.text('删除空间'));
    await tester.pump(const Duration(milliseconds: 220));
    await tester.tap(find.widgetWithText(FilledButton, '删除'));
    await _pumpAsync(tester);

    expect(callbackCalled, isTrue);
    expect(changed, isNull);
    expect((await repository.load()).namespaces, isEmpty);
  });

  testWidgets('删除期间禁用空间操作并显示进度', (tester) async {
    SharedPreferences.setMockInitialValues({});
    var nextId = 0;
    final gate = Completer<void>();
    final repository = _BlockingRemoveRepository(
      gate: gate,
      idFactory: () => 'space-${nextId++}',
    );
    final first = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );
    await repository.addAndActivate(
      name: '设备 B',
      config: _config('https://two.example.com', 'token-b'),
    );
    await repository.activate(first.id);

    await tester.pumpWidget(
      MaterialApp(
        home: GatewayConnectionScreen(
          namespace: first,
          namespaceRepository: repository,
          storageService: LocalStorageService(),
          onNamespaceChanged: (_) {},
        ),
      ),
    );
    await _pumpAsync(tester);

    await tester.tap(find.byIcon(Icons.edit_outlined).last);
    await tester.pumpAndSettle();
    await tester.pump();
    await tester.ensureVisible(find.text('删除空间'));
    await tester.pump();
    await tester.tap(find.text('删除空间'));
    await tester.pump(const Duration(milliseconds: 220));
    await tester.tap(find.widgetWithText(FilledButton, '删除'));
    await tester.pump();

    expect(find.text('正在删除...'), findsOneWidget);
    expect(
      tester
          .widget<TextField>(find.byKey(const ValueKey('namespace-name-field')))
          .enabled,
      isFalse,
    );

    gate.complete();
    await _pumpAsync(tester);
    expect(find.text('设备 B'), findsNothing);
  });

  testWidgets('删除失败时保留空间并恢复删除入口', (tester) async {
    SharedPreferences.setMockInitialValues({});
    final repository = _FailingRemoveRepository();
    final namespace = await repository.createInitial(
      _config('https://one.example.com', 'token-a'),
      name: '设备 A',
    );

    await tester.pumpWidget(
      MaterialApp(
        home: GatewayConnectionScreen(
          namespace: namespace,
          namespaceRepository: repository,
          storageService: LocalStorageService(),
          onNamespaceChanged: (_) {},
        ),
      ),
    );
    await _pumpAsync(tester);

    await tester.tap(find.byIcon(Icons.edit_outlined).first);
    await tester.pumpAndSettle();
    await tester.pump();
    await tester.ensureVisible(find.text('删除空间'));
    await tester.pump();
    await tester.tap(find.text('删除空间'));
    await tester.pump(const Duration(milliseconds: 220));
    await tester.tap(find.widgetWithText(FilledButton, '删除'));
    await _pumpAsync(tester);

    expect(find.text('模拟删除失败'), findsOneWidget);
    await tester.pump(const Duration(seconds: 5));
    expect((await repository.load()).namespaces, hasLength(1));
    final deleteButton = tester.widget<TextButton>(
      find.widgetWithText(TextButton, '删除空间'),
    );
    expect(deleteButton.onPressed, isNotNull);
  });
}

Future<void> _pumpAsync(WidgetTester tester) async {
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 120));
  await tester.pump(const Duration(milliseconds: 450));
  await tester.pump(const Duration(milliseconds: 220));
}

AuthConfig _config(String baseUrl, String token) {
  return AuthConfig(baseUrl: baseUrl, username: 'alice', token: token);
}

class _BlockingRemoveRepository extends GatewayNamespaceRepository {
  _BlockingRemoveRepository({required this.gate, required super.idFactory})
    : super(clearNamespaceImageCache: (_) async {});

  final Completer<void> gate;

  @override
  Future<GatewayNamespace?> remove(String namespaceId) async {
    await gate.future;
    return super.remove(namespaceId);
  }
}

class _FailingRemoveRepository extends GatewayNamespaceRepository {
  _FailingRemoveRepository()
    : super(idFactory: () => 'space-a', clearNamespaceImageCache: (_) async {});

  @override
  Future<GatewayNamespace?> remove(String namespaceId) async {
    throw const GatewayNamespaceValidationException('模拟删除失败');
  }
}
