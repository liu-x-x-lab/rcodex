import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'session_screen_sources.dart';

void main() {
  test('App 会话正文不再展示或传递 Provider 标识', () {
    final sessionDetailScreen = sessionDetailSourceCode();
    final scaffold = [
      'lib/features/session_detail/ui/session_detail_scaffold_view.dart',
      'lib/features/session_detail/ui/session_detail_bars.dart',
    ].map((path) => File(path).readAsStringSync()).join('\n');
    final conversationViewport = [
      'lib/features/session_detail/ui/session_conversation_viewport_view.dart',
      'lib/features/session_detail/ui/session_conversation_rows.dart',
      'lib/features/session_detail/state/session_viewport_coordinator.dart',
    ].map((path) => File(path).readAsStringSync()).join('\n');
    final thinkingProcess = File(
      'lib/widgets/session_detail/session_thinking_process.dart',
    ).readAsStringSync();
    final conversationSource =
        '$scaffold\n$conversationViewport\n$thinkingProcess';

    expect(conversationViewport, isNot(contains('_StandaloneProviderHeader')));
    expect(thinkingProcess, isNot(contains('_ProviderHeader')));
    expect(conversationSource, isNot(contains('providerKey')));
    expect(conversationSource, isNot(contains('providerName')));
    expect(conversationSource, isNot(contains('provider_icon.dart')));
    expect(
      sessionDetailScreen,
      isNot(contains('ProviderIcon.resolveProviderKey')),
    );
  });
}
