import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/di/app_scope.dart';
import 'package:remote_vibecoding_mobile/features/sessions/ui/session_draft_input.dart';
import 'package:remote_vibecoding_mobile/models/workspace_file_reference.dart';
import 'package:remote_vibecoding_mobile/services/app_appearance_settings_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/unified_chat_composer_shell.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('默认换行，重复保存不重复通知，重建服务保留偏好', () async {
    final service = AppAppearanceSettingsService();
    await service.initialize();
    expect(service.enterToSend, isFalse);
    int changes = 0;
    service.addListener(() => changes++);
    await service.saveEnterToSend(true);
    await service.saveEnterToSend(true);
    expect(changes, 1);
    final restored = AppAppearanceSettingsService();
    await restored.initialize();
    expect(restored.enterToSend, isTrue);
  });

  for (final draft in [true, false]) {
    testWidgets('回车切换保留草稿，组词与忙碌时不发，空白不会中断 draft=$draft', (tester) async {
      final settings = AppAppearanceSettingsService();
      final controller = TextEditingController();
      final focus = FocusNode();
      final hasText = ValueNotifier(false);
      addTearDown(settings.dispose);
      addTearDown(controller.dispose);
      addTearDown(focus.dispose);
      addTearDown(hasText.dispose);
      int sent = 0, stopped = 0;
      void submit() => sent++;
      Future<void> mount({
        bool busy = false,
        bool interrupting = false,
        bool enabled = true,
        bool file = false,
        bool scoped = true,
      }) async {
        final child = Builder(
          builder: (context) => draft
              ? sessionDraftInput(
                  context,
                  compact: false,
                  elevated: false,
                  fastModeActive: false,
                  ultraModeActive: false,
                  canSubmit: enabled,
                  creating: busy,
                  assistant: false,
                  controller: controller,
                  focus: focus,
                  refresh: () {},
                  dismiss: () {},
                  submit: submit,
                )
              : UnifiedChatComposerShell(
                  controller: controller,
                  focusNode: focus,
                  hasTextListenable: hasText,
                  hintText: '输入',
                  enabled: enabled,
                  submitting: busy,
                  interrupting: interrupting,
                  canInterrupt: true,
                  onInterrupt: () => stopped++,
                  onSubmit: submit,
                  pendingWorkspaceFileRefs: file
                      ? const [
                          WorkspaceFileReferenceModel(
                            name: 'a',
                            path: 'a',
                            size: 1,
                            modifiedAt: null,
                          ),
                        ]
                      : const [],
                ),
        );
        await tester.pumpWidget(
          MaterialApp(
            theme: AppThemeFactory.warmPaper(),
            home: Scaffold(
              body: scoped
                  ? AppScope(
                      dependencies: AppDependencies(
                        appearanceSettings: settings,
                      ),
                      child: child,
                    )
                  : child,
            ),
          ),
        );
      }

      final input = find.byType(EditableText);
      EditableText field() => tester.widget<EditableText>(input);
      Future<void> send() async {
        await tester.testTextInput.receiveAction(TextInputAction.send);
        await tester.pump();
      }

      await mount();
      expect(field().textInputAction, TextInputAction.newline);
      await tester.enterText(input, '  ');
      await settings.saveEnterToSend(true);
      await tester.pump();
      expect(field().textInputAction, TextInputAction.send);
      expect(field().keyboardType, TextInputType.text);
      expect(controller.text, '  ');
      await send();
      expect(sent, 0);
      expect(stopped, 0);
      hasText.value = true;
      tester.testTextInput.updateEditingValue(
        const TextEditingValue(
          text: 'ni',
          composing: TextRange(start: 0, end: 2),
          selection: TextSelection.collapsed(offset: 2),
        ),
      );
      await tester.pump();
      await send();
      expect(sent, 0);
      expect(controller.value.composing.isCollapsed, isFalse);
      await tester.enterText(input, '你好\n第二行');
      await send();
      if (!draft) await send();
      expect(sent, 1);
      await tester.pump(const Duration(milliseconds: 350));
      await mount(busy: true);
      field().onSubmitted?.call(controller.text);
      await mount(enabled: false);
      field().onSubmitted?.call(controller.text);
      if (!draft) {
        await mount(interrupting: true);
        field().onSubmitted?.call(controller.text);
      }
      expect(sent, 1);
      expect(stopped, 0);
      await mount();
      await settings.saveEnterToSend(false);
      await tester.pump();
      expect(field().keyboardType, TextInputType.multiline);
      expect(field().onSubmitted, isNull);
      expect(controller.text, '你好\n第二行');
      await settings.saveEnterToSend(true);
      if (!draft) {
        hasText.value = false;
        controller.clear();
        await mount(file: true);
        field().onSubmitted!('');
        expect(sent, 2);
      }
      await mount(scoped: false);
      expect(field().textInputAction, TextInputAction.newline);
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }
}
