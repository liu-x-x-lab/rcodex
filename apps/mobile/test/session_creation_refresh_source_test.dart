import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'session_screen_sources.dart';

void main() {
  test('新建表单使用局部通知，去掉首帧焦点和自动键盘动画', () {
    final source = sessionsSourceCode();
    final open = source.substring(
      source.indexOf('Future<void> _openCreateSessionDraftForWorkspace'),
      source.indexOf('Future<void> _showNamespaceQuickSwitch'),
    );
    final composer = File(
      'lib/features/sessions/ui/session_inline_composer.dart',
    ).readAsStringSync();
    expect(
      open,
      contains("Listenable.merge([_shell.creation, _promptFocusNode])"),
    );
    expect(
      File(
        'lib/features/sessions/state/session_creation_controller.dart',
      ).readAsStringSync(),
      contains("providerSelectionReady = false"),
    );
    expect(open, contains('SessionCreationPane('));
    expect(open, isNot(contains('showAppModalBottomSheet')));
    expect(open, contains('_shell.startDraft(requestedWorkspace)'));
    expect(source, contains('creation.openDraft(requestedWorkspace)'));
    expect(open, isNot(contains('addPostFrameCallback')));
    expect(open, isNot(contains('AnimatedPadding')));
    expect(composer, isNot(contains('autofocus: !elevated')));
    final providerCallbacks = open.substring(
      open.indexOf('SessionProviderSelector('),
      open.indexOf('SessionAgentPresetSelector('),
    );
    expect(providerCallbacks, isNot(contains('refreshComposer();')));
  });
}
