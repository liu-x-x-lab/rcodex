import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/agent_timeline_item.dart';
import 'package:remote_vibecoding_mobile/models/session_change.dart';
import 'package:remote_vibecoding_mobile/services/agent_timeline_window.dart';
import 'session_screen_sources.dart';

void main() {
  test('最新页合并按 itemId 去重并只保留最近 2000 条', () {
    final current = AgentTimelinePage(
      items: [_item(2001, text: 'WebSocket 新结果')],
      latestSequence: 2001,
    );
    final latest = AgentTimelinePage(
      items: [
        for (var sequence = 1; sequence <= 2000; sequence++) _item(sequence),
      ],
      hasMore: true,
      nextCursor: 'cursor-1',
      snapshotSequence: 2000,
      latestSequence: 2000,
    );

    final merged = AgentTimelineWindow.mergeLatestPage(current, latest);

    expect(merged.items, hasLength(AgentTimelineWindow.maxItems));
    expect(merged.items.first.itemId, 'item-2');
    expect(merged.items.last.itemId, 'item-2001');
    expect(merged.items.last.text, 'WebSocket 新结果');
    expect(merged.latestSequence, 2001);
    expect(merged.hasMore, isTrue);
    expect(merged.nextCursor, 'cursor-1');
  });

  test('实时更新不能用旧 sequence 覆盖完成态', () {
    final current = AgentTimelinePage(
      items: [_item(1, lastSequence: 3, text: '完整回答')],
      latestSequence: 3,
    );

    final merged = AgentTimelineWindow.mergeLivePage(
      current,
      AgentTimelinePage(
        items: [_item(1, lastSequence: 2, text: '旧的部分回答')],
        latestSequence: 2,
      ),
    );

    expect(merged.items.single.text, '完整回答');
    expect(merged.latestSequence, 3);
  });

  test('前插旧页保留旧侧窗口并推进历史游标', () {
    final current = AgentTimelinePage(
      items: [_item(3), _item(4), _item(5)],
      hasMore: true,
      nextCursor: 'cursor-3',
      snapshotSequence: 5,
      latestSequence: 5,
    );

    final merged = AgentTimelineWindow.prependOlderPage(
      current,
      AgentTimelinePage(
        items: [_item(1), _item(2)],
        hasMore: false,
        snapshotSequence: 5,
        latestSequence: 7,
      ),
      maxItems: 3,
    );

    expect(merged.items.map((item) => item.itemId), [
      'item-1',
      'item-2',
      'item-3',
    ]);
    expect(merged.hasMore, isFalse);
    expect(merged.nextCursor, isNull);
    expect(merged.latestSequence, 7);
  });

  test('sequence 连续批次不误报，真正缺口要求重新对账', () {
    const current = AgentTimelinePage(items: [], latestSequence: 10);

    expect(
      AgentTimelineWindow.hasSequenceGap(
        current,
        AgentTimelinePage(items: [_item(11), _item(12)], latestSequence: 12),
      ),
      isFalse,
    );
    expect(
      AgentTimelineWindow.hasSequenceGap(
        current,
        AgentTimelinePage(items: [_item(12)], latestSequence: 12),
      ),
      isTrue,
    );
  });

  test('timeline 合并只保留窗口内轮次文件摘要', () {
    final current = AgentTimelinePage(
      items: [
        _item(2, turnId: 'turn-2'),
        _item(3, turnId: 'turn-3'),
      ],
      turnFileCounts: const {'turn-2': 1, 'turn-3': 1},
      turnFileChanges: {
        'turn-2': _turnFiles('old.dart'),
        'turn-3': _turnFiles('keep.dart'),
      },
    );
    final incoming = AgentTimelinePage(
      items: [_item(4, turnId: 'turn-4')],
      turnFileCounts: const {'turn-4': 2},
      turnFileChanges: {'turn-4': _turnFiles('new.dart', totalCount: 2)},
    );

    final merged = AgentTimelineWindow.mergeLatestPage(
      current,
      incoming,
      maxItems: 2,
    );

    expect(merged.items.map((item) => item.turnId), ['turn-3', 'turn-4']);
    expect(merged.turnFileChanges.keys, {'turn-3', 'turn-4'});
    expect(merged.turnFileCounts, {'turn-3': 1, 'turn-4': 2});
  });

  test('timeline incoming 摘要覆盖同轮旧值', () {
    final merged = AgentTimelineWindow.mergeLivePage(
      AgentTimelinePage(
        items: [_item(3, turnId: 'turn-3')],
        turnFileCounts: const {'turn-3': 1},
        turnFileChanges: {'turn-3': _turnFiles('old.dart')},
      ),
      AgentTimelinePage(
        items: [_item(3, lastSequence: 4, turnId: 'turn-3')],
        turnFileCounts: const {'turn-3': 2},
        turnFileChanges: {'turn-3': _turnFiles('new.dart', totalCount: 2)},
      ),
    );

    expect(merged.turnFileCounts['turn-3'], 2);
    expect(merged.turnFileChanges['turn-3']!.files.single.path, 'new.dart');
  });

  test('最新 Timeline 超过体积预算时只淘汰旧侧且不截断单条内容', () {
    final merged = AgentTimelineWindow.mergeLatestPage(
      AgentTimelinePage.empty,
      AgentTimelinePage(
        items: [
          _item(1, text: 'a' * 900, turnId: 'turn-1'),
          _item(2, text: 'b' * 900, turnId: 'turn-2'),
        ],
        turnFileCounts: const {'turn-1': 1, 'turn-2': 1},
        turnFileChanges: {
          'turn-1': _turnFiles('old.dart'),
          'turn-2': _turnFiles('latest.dart'),
        },
      ),
      maxItems: 100,
      maxBytes: 1400,
    );

    expect(merged.items, hasLength(1));
    expect(merged.items.single.itemId, 'item-2');
    expect(merged.items.single.text, 'b' * 900);
    expect(merged.turnFileCounts, {'turn-2': 1});
    expect(merged.turnFileChanges.keys, {'turn-2'});
  });

  test('历史 Timeline 超过体积预算时保留更早一侧', () {
    final merged = AgentTimelineWindow.prependOlderPage(
      AgentTimelinePage(
        items: [
          _item(3, text: 'c' * 900),
          _item(4, text: 'd' * 900),
        ],
      ),
      AgentTimelinePage(
        items: [
          _item(1, text: 'a' * 900),
          _item(2, text: 'b' * 900),
        ],
      ),
      maxItems: 100,
      maxBytes: 1400,
    );

    expect(merged.items, hasLength(1));
    expect(merged.items.single.itemId, 'item-1');
    expect(merged.items.single.text, 'a' * 900);
  });

  test('SessionDetail build 不再执行 Timeline 全量合并', () {
    final source = sessionDetailSourceCode();

    expect(source, isNot(contains('final effectiveMessages =')));
    expect(source, isNot(contains('messages: effectiveMessages')));
  });
}

AgentTimelineItem _item(
  int sequence, {
  int? lastSequence,
  String? text,
  String? turnId,
}) {
  return AgentTimelineItem(
    itemId: 'item-$sequence',
    sessionId: 'session-1',
    kind: 'assistant-message',
    createdAt: DateTime.utc(
      2026,
      9,
      20,
    ).add(Duration(seconds: sequence)).toIso8601String(),
    turnId: turnId,
    text: text ?? '消息 $sequence',
    status: 'completed',
    firstSequence: sequence,
    lastSequence: lastSequence ?? sequence,
  );
}

SessionTurnFileChangesModel _turnFiles(String path, {int totalCount = 1}) {
  return SessionTurnFileChangesModel(
    files: [
      SessionChangedFileModel(
        path: path,
        status: 'modified',
        insertions: 1,
        deletions: 0,
        hasLargeDiff: false,
        summary: '',
        updatedAt: null,
      ),
    ],
    totalCount: totalCount,
    truncated: totalCount > 1,
  );
}
