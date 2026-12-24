import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/services/account_profile_store.dart';
import 'package:remote_vibecoding_mobile/services/chat_background_settings_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/account_avatar.dart';
import 'package:remote_vibecoding_mobile/widgets/botgroups/botgroup_workflow_cards.dart';
import 'package:remote_vibecoding_mobile/widgets/unified_chat_composer_shell.dart';

class _Background extends ChatBackgroundSettingsService {
  bool active = false;
  bool get subscribed => hasListeners;
  @override
  bool hasActiveWallpaperFor(Brightness brightness) => active;
  void enable() {
    active = true;
    notifyListeners();
  }
}

class _Profile extends AccountProfileStore {
  String name;
  _Profile(this.name);
  bool get subscribed => hasListeners;
  @override
  String effectiveDisplayNameFor(AuthConfig? config) => name;
  void rename(String next) {
    name = next;
    notifyListeners();
  }
}

void main() {
  testWidgets('输入栏仅跟随当前壁纸，切换作用域保留输入并解绑原监听', (tester) async {
    final a = _Background(), b = _Background();
    final text = TextEditingController(text: '保留草稿');
    final focus = FocusNode();
    final hasText = ValueNotifier(true);
    addTearDown(a.dispose);
    addTearDown(b.dispose);
    addTearDown(text.dispose);
    addTearDown(focus.dispose);
    addTearDown(hasText.dispose);
    const key = ValueKey('surface');
    Future<void> mount(_Background background) => tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: AppScope(
            dependencies: AppDependencies(chatBackgroundSettings: background),
            child: UnifiedChatComposerShell(
              surfaceKey: key,
              controller: text,
              focusNode: focus,
              hasTextListenable: hasText,
              hintText: '输入',
              enabled: true,
              submitting: false,
              onSubmit: () {},
            ),
          ),
        ),
      ),
    );
    Color? surface() =>
        (tester.widget<AnimatedContainer>(find.byKey(key)).decoration
                as BoxDecoration)
            .color;
    await mount(a);
    final original = surface();
    expect(a.subscribed, isTrue);
    a.enable();
    await tester.pumpAndSettle();
    expect(surface(), isNot(original));
    await mount(b);
    expect(a.subscribed, isFalse);
    expect(b.subscribed, isTrue);
    expect(surface(), original);
    expect(text.text, '保留草稿');
    await tester.pumpWidget(const SizedBox.shrink());
    expect(b.subscribed, isFalse);
  });

  testWidgets('群消息昵称与头像共享当前账号，旧账号的更新不串入', (tester) async {
    final a = _Profile('甲'), b = _Profile('乙');
    addTearDown(a.dispose);
    addTearDown(b.dispose);
    Future<void> mount(_Profile profile) => tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: AppScope(
            dependencies: AppDependencies(accountProfile: profile),
            child: const BotGroupMessageCard(
              message: BotGroupMessageModel(
                id: 'm',
                seq: 1,
                groupId: 'g',
                senderType: 'user',
                senderName: '管理员',
                content: '收到',
                kind: 'chat',
                createdAt: '2026-12-07T10:00:00.000Z',
              ),
            ),
          ),
        ),
      ),
    );
    await mount(a);
    expect(find.text('甲'), findsOneWidget);
    a.rename('更新昵称');
    await tester.pump();
    expect(find.text('更新昵称'), findsOneWidget);
    await mount(b);
    expect(a.subscribed, isFalse);
    expect(
      tester.widget<AccountUserAvatar>(find.byType(AccountUserAvatar)).store,
      same(b),
    );
    a.rename('迟到回包');
    await tester.pump();
    expect(find.text('乙'), findsOneWidget);
    expect(find.text('迟到回包'), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
    expect(b.subscribed, isFalse);
  });
}
