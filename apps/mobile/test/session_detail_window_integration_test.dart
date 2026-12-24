import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'session_screen_sources.dart';

void main() {
  test('SessionDetail 只通过单一 Store 修改会话数据', () {
    final source = sessionDetailSourceCode();

    expect(source, contains('SessionConversationStore'));
    expect(
      File(
        'lib/features/session_detail/state/session_recent_reader.dart',
      ).readAsStringSync(),
      contains('data.conversationStore.commitRemoteBatch('),
    );
    expect(source, contains('SessionHistoryReader('));
    final reader = File(
      'lib/features/session_detail/state/session_history_reader.dart',
    ).readAsStringSync();
    expect(reader, contains('_conversationStore.prependOlderBatch('));
    expect(source, contains('applyLiveBatch('));
    expect(source, isNot(contains('List<GatewayEvent> _events =')));
    expect(source, isNot(contains('List<ChatMessageModel> _messages =')));
    expect(source, isNot(contains('AgentTimelinePage _latestTimelinePage =')));
    expect(source, isNot(contains('AgentTimelinePage _visibleTimelinePage =')));
    expect(source, isNot(contains('bool _userBrowsingHistory =')));
    expect(source, isNot(contains('bool _eventWindowAtLatest =')));
    expect(source, isNot(contains('SessionConversationWindowMode')));
    expect(source, isNot(contains('_returnToLatest')));
    expect(source, isNot(contains('_events = appendSessionEventWindow')));
    expect(source, isNot(contains('AgentTimelineWindow.mergeLivePage(')));
    expect(source, isNot(contains('AgentTimelineWindow.prependOlderPage(')));
    expect(source, isNot(contains('HistoryPrependScrollAnchor')));
    expect(source, isNot(contains('_historyPrependScrollAnchor')));
    expect(source, isNot(contains('_events = mergeOlderSessionEventWindow')));
  });
}
