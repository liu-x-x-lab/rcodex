import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_namespace.dart';
import 'package:remote_vibecoding_mobile/screens/gateway_connection_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_namespace_repository.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';

class NamespaceManagementFixture {
  NamespaceManagementFixture._(this.repository, this.first, this.second);

  final GatewayNamespaceRepository repository;
  final GatewayNamespace first;
  final GatewayNamespace second;
  final changes = <GatewayNamespace?>[];

  static Future<NamespaceManagementFixture> create({
    GatewayNamespaceRepository? repository,
  }) async {
    var id = 0;
    repository ??= GatewayNamespaceRepository(
      idFactory: () => 'space-${id++}',
      clearNamespaceImageCache: (_) async {},
    );
    final first = await repository.createInitial(
      const AuthConfig(
        baseUrl: 'https://one.example.com',
        username: 'alice',
        token: 'token-a',
      ),
      name: '设备 A',
    );
    final second = await repository.addAndActivate(
      name: '设备 B',
      config: const AuthConfig(
        baseUrl: 'https://two.example.com',
        username: 'bob',
        token: 'token-b',
      ),
    );
    await repository.activate(first.id);
    return NamespaceManagementFixture._(repository, first, second);
  }

  Future<void> mount(
    WidgetTester tester, {
    ThemeData? theme,
    double scale = 1,
    double keyboardInset = 0,
    GlobalKey? captureKey,
  }) async {
    await tester.pumpWidget(
      RepaintBoundary(
        key: captureKey,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: theme ?? AppThemeFactory.professionalLight(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context).copyWith(
              textScaler: TextScaler.linear(scale),
              viewInsets: EdgeInsets.only(bottom: keyboardInset),
            ),
            child: child!,
          ),
          home: GatewayConnectionScreen(
            namespace: first,
            namespaceRepository: repository,
            storageService: LocalStorageService(),
            onNamespaceChanged: changes.add,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }
}

Finder namespaceCard(GatewayNamespace namespace) =>
    find.byKey(ValueKey('gateway-namespace-card-${namespace.id}'));

Finder namespaceField(GatewayNamespace namespace, String label) =>
    find.descendant(
      of: find.byKey(ValueKey('space-editor-${namespace.id}')),
      matching: find.widgetWithText(TextField, label),
    );

Finder namespaceAction(GatewayNamespace namespace, String label) =>
    find.descendant(
      of: find.byKey(ValueKey('space-editor-${namespace.id}')),
      matching: find.text(label),
    );

Future<void> tapNamespaceControl(WidgetTester tester, Finder target) async {
  await tester.ensureVisible(target);
  await tester.pump();
  expect(target.hitTestable(), findsOneWidget);
  await tester.tap(target);
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 450));
  if (find.byKey(const ValueKey('app-toast')).evaluate().isNotEmpty) {
    await tester.pump(const Duration(seconds: 2));
  }
}

Future<void> toggleNamespace(WidgetTester tester, GatewayNamespace namespace) =>
    tapNamespaceControl(
      tester,
      find.byKey(ValueKey('namespace-edit-${namespace.id}')),
    );

Future<void> editNamespaceField(
  WidgetTester tester,
  GatewayNamespace namespace,
  String label,
  String value,
) async {
  final field = namespaceField(namespace, label);
  await tester.ensureVisible(field);
  await tester.pump();
  await tester.enterText(field, value);
  await tester.pump();
}
