import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'session_screen_sources.dart';

void main() {
  test('会话 Screen 与 Viewport 不得直接写滚动位置', () {
    final screenSource = sessionDetailSourceCode();
    final viewportSource = [
      'lib/features/session_detail/ui/session_conversation_viewport_view.dart',
      'lib/features/session_detail/ui/session_conversation_rows.dart',
      'lib/features/session_detail/state/session_viewport_coordinator.dart',
    ].map((path) => File(path).readAsStringSync()).join('\n');

    for (final source in [screenSource, viewportSource]) {
      expect(source, isNot(contains('.jumpTo(')));
      expect(source, isNot(contains('.animateTo(')));
      expect(source, isNot(contains('Scrollable.ensureVisible')));
    }
    expect(screenSource, isNot(contains('SessionAutoFollowController')));
    expect(screenSource, isNot(contains('_autoScrollRequestId')));
    expect(
      screenSource,
      isNot(contains('_historyScrollInteractionGeneration')),
    );
  });
}
