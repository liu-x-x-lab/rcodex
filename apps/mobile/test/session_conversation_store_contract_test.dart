import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'session_screen_sources.dart';

void main() {
  test('会话流水只有 SessionConversationStore 一个状态所有者', () {
    final storeFile = File('lib/services/session_conversation_store.dart');
    final screenSource = sessionDetailSourceCode();
    final cacheSource = File(
      'lib/services/session_detail_cache_service.dart',
    ).readAsStringSync();

    expect(storeFile.existsSync(), isTrue);
    final storeSource = storeFile.existsSync()
        ? storeFile.readAsStringSync()
        : '';
    expect(storeSource, contains('class SessionConversationStore'));
    expect(screenSource, contains('SessionConversationStore'));
    expect(screenSource, isNot(contains('SessionConversationWindowMode')));
    expect(
      screenSource,
      isNot(contains('SessionConversationWindowController')),
    );
    expect(
      RegExp(r'List<ChatMessageModel>\s+_messages\s*=').hasMatch(screenSource),
      isFalse,
    );
    expect(cacheSource, contains('SessionConversationStoreSnapshot'));
    expect(cacheSource, isNot(contains('required this.messages')));
    expect(cacheSource, isNot(contains('required this.window')));
  });

  test('滚到底部和发送新需求不会切换或重置数据窗口', () {
    final screenSource = sessionDetailSourceCode();

    expect(screenSource, isNot(contains('_returnToLatest')));
    expect(screenSource, isNot(contains('_isViewingHistory')));
    expect(screenSource, isNot(contains('_returningToLatest')));
    expect(screenSource, isNot(contains('resetHistory:')));
  });

  test('旧双窗口实现和测试已经删除', () {
    expect(
      File('lib/services/session_conversation_window.dart').existsSync(),
      isFalse,
    );
    expect(
      File('test/session_conversation_window_test.dart').existsSync(),
      isFalse,
    );
  });
}
