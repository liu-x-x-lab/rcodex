import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/group_decision_status.dart';
import 'package:remote_vibecoding_mobile/features/sessions/ui/session_draft_input.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/taskbot.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/taskbots/taskbot_avatar.dart';
import 'package:remote_vibecoding_mobile/widgets/unified_chat_composer_shell.dart';

void main() {
  test('旧标志与空未决列表冲突时清除角标，旧网关保留拍板', () {
    expect(
      const BotGroupStatsModel(
        pendingAsk: true,
        hasPendingAsksField: true,
      ).hasOpenDecision,
      isFalse,
    );
    expect(const BotGroupStatsModel(pendingAsk: true).hasOpenDecision, isTrue);
    expect(
      const BotGroupStatsModel(activeWorkerCount: 1).hasOpenDecision,
      isFalse,
    );
  });
  test('优先当前图片、缓存图片，空配置按成员稳定区分', () {
    const image = TaskBotAvatarConfig(mediaUrl: '/taskbots/avatars/a.png');
    const other = TaskBotAvatarConfig(mediaUrl: '/taskbots/avatars/b.png');
    const blank = TaskBotAvatarConfig();
    final choose = TaskBotAvatarScope.chooseAvatar;
    expect(choose('a', member: image, direct: other), same(image));
    expect(choose('a', direct: blank, cached: image), same(image));
    expect(choose('a', direct: blank)!.palette, choose('a')!.palette);
    expect(choose('a')!.mascot, isNot(choose('b')!.mascot));
  });
  for (final draft in [true, false]) {
    testWidgets('iOS 横屏回车保持多行且不发送 draft=$draft', (tester) async {
      await tester.binding.setSurfaceSize(const Size(640, 320));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      final text = TextEditingController();
      final focus = FocusNode();
      final hasText = ValueNotifier(true);
      addTearDown(text.dispose);
      addTearDown(focus.dispose);
      addTearDown(hasText.dispose);
      int sent = 0;
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper().copyWith(
            platform: TargetPlatform.iOS,
          ),
          home: Scaffold(
            body: AppScope(
              dependencies: AppDependencies(),
              child: Builder(
                builder: (context) => draft
                    ? sessionDraftInput(
                        context,
                        compact: true,
                        elevated: false,
                        fastModeActive: false,
                        ultraModeActive: false,
                        canSubmit: true,
                        creating: false,
                        assistant: false,
                        controller: text,
                        focus: focus,
                        refresh: () {},
                        dismiss: () {},
                        submit: () => sent++,
                      )
                    : UnifiedChatComposerShell(
                        surfaceKey: const ValueKey('surface'),
                        controller: text,
                        focusNode: focus,
                        hasTextListenable: hasText,
                        hintText: '输入',
                        enabled: true,
                        submitting: false,
                        onSubmit: () => sent++,
                      ),
              ),
            ),
          ),
        ),
      );
      final field = tester.widget<EditableText>(find.byType(EditableText));
      expect(field.keyboardType, TextInputType.multiline);
      expect(field.textInputAction, TextInputAction.newline);
      expect(field.maxLines, greaterThan(1));
      await tester.enterText(find.byType(EditableText), '第一行\n第二行');
      await tester.testTextInput.receiveAction(TextInputAction.newline);
      await tester.pump();
      expect(sent, 0);
      expect(focus.hasFocus, isTrue);
      expect(text.text, '第一行\n第二行');
    });
  }
}
