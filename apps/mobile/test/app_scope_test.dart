import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/service_registry.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/routing/app_router.dart';
import 'package:remote_vibecoding_mobile/services/session_open_request_service.dart';

void main() {
  testWidgets('未挂载时回退，根容器覆盖服务并跨页面保留', (tester) async {
    await tester.pumpWidget(
      Builder(
        builder: (ctx) {
          expect(AppScope.maybeOf(ctx), isNull);
          expect(
            AppScope.of(ctx).sessionOpenRequest,
            same(ServiceRegistry.sessionOpenRequest),
          );
          return const SizedBox();
        },
      ),
    );
    final requests = SessionOpenRequestService();
    final dependencies = AppDependencies(sessionOpenRequest: requests);
    await tester.pumpWidget(
      AppScope(
        dependencies: dependencies,
        child: MaterialApp(
          home: Builder(
            builder: (context) => TextButton(
              onPressed: () {
                AppRouter.openSettings(context, (ctx) {
                  expect(AppScope.of(ctx).sessionOpenRequest, same(requests));
                  return const Scaffold(body: Text('设置'));
                });
              },
              child: const Text('打开'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('打开'));
    await tester.pumpAndSettle();
    expect(find.text('设置'), findsOneWidget);
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.text('打开'), findsOneWidget);
  });
}
