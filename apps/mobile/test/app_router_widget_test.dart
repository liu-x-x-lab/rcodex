import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/routing/app_router.dart';
import 'package:remote_vibecoding_mobile/services/account_profile_store.dart';
import 'package:remote_vibecoding_mobile/widgets/account_avatar.dart';

class _ProfileStore extends AccountProfileStore {
  bool get listening => hasListeners;
}

void main() {
  testWidgets('模型返回值先交付，编辑器在退场后只释放一次', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: Text('home')));
    final context = tester.element(find.text('home'));
    var exits = 0;
    final result = AppRouter.pushPage<String>(
      context,
      (_) => const Text('edit'),
      onExited: () => exits++,
    );
    await tester.pumpAndSettle();
    Navigator.pop(tester.element(find.text('edit')), 'model');
    await tester.pump();
    expect(await result, 'model');
    expect(exits, 0);
    await tester.pumpAndSettle();
    expect(exits, 1);
  });

  testWidgets('图片预览淡入淡出等时，零时长可立即关闭', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: Text('home')));
    for (final duration in [const Duration(milliseconds: 100), Duration.zero]) {
      final result = AppRouter.pushFadePage<int>(
        tester.element(find.text('home')),
        (_) => const Text('image'),
        duration: duration,
      );
      await tester.pump();
      await tester.pumpAndSettle();
      final target = find.text('image');
      final route = ModalRoute.of(tester.element(target))!;
      expect(route.transitionDuration, duration);
      expect(route.reverseTransitionDuration, duration);
      expect(
        find.ancestor(of: target, matching: find.byType(FadeTransition)),
        findsWidgets,
      );
      await tester.pumpAndSettle();
      Navigator.pop(tester.element(target), 2);
      await tester.pumpAndSettle();
      expect(await result, 2);
    }
  });

  testWidgets('头像随作用域切换监听，显式仓库优先，销毁后解除监听', (tester) async {
    final first = _ProfileStore();
    final second = _ProfileStore();
    Widget page(AccountProfileStore store, {AccountProfileStore? override}) =>
        AppScope(
          dependencies: AppDependencies(accountProfile: store),
          child: MaterialApp(home: AccountUserAvatar(store: override)),
        );
    await tester.pumpWidget(page(first));
    expect(first.listening, isTrue);
    await tester.pumpWidget(page(second));
    expect(first.listening, isFalse);
    expect(second.listening, isTrue);
    await tester.pumpWidget(page(second, override: first));
    expect(first.listening, isTrue);
    expect(second.listening, isFalse);
    await tester.pumpWidget(const SizedBox());
    expect(first.listening, isFalse);
    first.dispose();
    second.dispose();
  });
}
