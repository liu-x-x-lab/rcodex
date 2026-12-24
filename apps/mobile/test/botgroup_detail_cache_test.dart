import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/screens/botgroup_detail_screen.dart';
import 'package:remote_vibecoding_mobile/services/botgroup_detail_cache_service.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/chat_message_region.dart';
import 'package:remote_vibecoding_mobile/widgets/motion/staggered_message_entrance.dart';

const AuthConfig _testConfig = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'test-token',
);

BotGroupModel _makeGroup(
  String id, {
  String name = '研发群',
  String updatedAt = '2026-12-10T09:00:00Z',
}) {
  return BotGroupModel.fromJson({
    'id': id,
    'name': name,
    'description': '群简介',
    'createdAt': '2026-12-10T08:00:00Z',
    'updatedAt': updatedAt,
    'members': [
      {
        'botId': 'bot-fe',
        'role': 'dev',
        'handle': 'claude',
        'name': '前端研发',
        'provider': 'claude',
        'model': 'sonnet',
      },
    ],
    'stats': {
      'messageCount': 2,
      'activeRunCount': 0,
      'pendingApprovalCount': 0,
    },
  });
}

BotGroupMessageModel _makeMessage(int seq, String content) {
  return BotGroupMessageModel.fromJson({
    'id': 'msg-$seq',
    'seq': seq,
    'senderType': seq.isOdd ? 'user' : 'bot',
    'senderId': seq.isOdd ? 'user-1' : 'bot-fe',
    'senderName': seq.isOdd ? '管理员' : '前端研发',
    'content': content,
    'createdAt': '2026-12-10T09:00:${seq.toString().padLeft(2, '0')}Z',
  });
}

class _TimelineCall {
  const _TimelineCall({
    required this.groupId,
    required this.afterSeq,
    required this.beforeSeq,
  });

  final String groupId;
  final int? afterSeq;
  final int? beforeSeq;
}

void main() {
  group('BotGroupDetailCacheService', () {
    test('buildKey 规范化 baseUrl 末尾斜杠并按三维隔离', () {
      expect(
        BotGroupDetailCacheService.buildKey(
          'http://127.0.0.1:8787/',
          'ns-1',
          'grp-1',
        ),
        BotGroupDetailCacheService.buildKey(
          ' http://127.0.0.1:8787 ',
          'ns-1',
          'grp-1',
        ),
      );
      expect(
        BotGroupDetailCacheService.buildKey(
          'http://127.0.0.1:8787',
          'ns-1',
          'grp-1',
        ),
        isNot(
          BotGroupDetailCacheService.buildKey(
            'http://127.0.0.1:8787',
            'ns-2',
            'grp-1',
          ),
        ),
      );
    });

    test('超出 groupLimit 时按 LRU 顺序淘汰且保留近期访问群', () {
      final cache = BotGroupDetailCacheService(groupLimit: 2);
      cache.put(
        _testConfig.baseUrl,
        'ns-1',
        'grp-1',
        BotGroupDetailCacheEntry(
          group: _makeGroup('grp-1'),
          messages: [_makeMessage(1, '第一条')],
          latestSeq: 1,
          hasMore: false,
          liveActivities: const [],
        ),
      );
      cache.put(
        _testConfig.baseUrl,
        'ns-1',
        'grp-2',
        BotGroupDetailCacheEntry(
          group: _makeGroup('grp-2'),
          messages: [_makeMessage(1, '第二条')],
          latestSeq: 1,
          hasMore: false,
          liveActivities: const [],
        ),
      );

      // 命中 grp-1 刷新 LRU 顺序，使 grp-2 成为最久未访问。
      expect(cache.get(_testConfig.baseUrl, 'ns-1', 'grp-1'), isNotNull);

      cache.put(
        _testConfig.baseUrl,
        'ns-1',
        'grp-3',
        BotGroupDetailCacheEntry(
          group: _makeGroup('grp-3'),
          messages: [_makeMessage(1, '第三条')],
          latestSeq: 1,
          hasMore: false,
          liveActivities: const [],
        ),
      );

      expect(cache.length, 2);
      expect(cache.get(_testConfig.baseUrl, 'ns-1', 'grp-1'), isNotNull);
      expect(cache.get(_testConfig.baseUrl, 'ns-1', 'grp-2'), isNull);
      expect(cache.get(_testConfig.baseUrl, 'ns-1', 'grp-3'), isNotNull);
    });

    test('超出 cacheByteLimit 时按 LRU 顺序淘汰直到满足字节上限', () {
      final cache = BotGroupDetailCacheService(
        groupLimit: 8,
        cacheByteLimit: 3000,
      );
      cache.put(
        _testConfig.baseUrl,
        'ns-1',
        'grp-1',
        BotGroupDetailCacheEntry(
          group: _makeGroup('grp-1'),
          messages: [_makeMessage(1, 'x' * 200)],
          latestSeq: 1,
          hasMore: false,
          liveActivities: const [],
        ),
      );
      cache.put(
        _testConfig.baseUrl,
        'ns-1',
        'grp-2',
        BotGroupDetailCacheEntry(
          group: _makeGroup('grp-2'),
          messages: [_makeMessage(1, 'y' * 200)],
          latestSeq: 1,
          hasMore: false,
          liveActivities: const [],
        ),
      );
      cache.put(
        _testConfig.baseUrl,
        'ns-1',
        'grp-3',
        BotGroupDetailCacheEntry(
          group: _makeGroup('grp-3'),
          messages: [_makeMessage(1, 'z' * 200)],
          latestSeq: 1,
          hasMore: false,
          liveActivities: const [],
        ),
      );

      expect(cache.totalBytes, lessThanOrEqualTo(3000));
      expect(cache.get(_testConfig.baseUrl, 'ns-1', 'grp-1'), isNull);
      expect(cache.get(_testConfig.baseUrl, 'ns-1', 'grp-2'), isNotNull);
      expect(cache.get(_testConfig.baseUrl, 'ns-1', 'grp-3'), isNotNull);
    });

    test('单群消息超出上限时仅保留最新消息并强制标记 hasMore=true', () {
      final cache = BotGroupDetailCacheService(maxMessagesPerGroupLimit: 3);
      cache.put(
        _testConfig.baseUrl,
        'ns-1',
        'grp-1',
        BotGroupDetailCacheEntry(
          group: _makeGroup('grp-1'),
          messages: [
            _makeMessage(1, 'm1'),
            _makeMessage(2, 'm2'),
            _makeMessage(3, 'm3'),
            _makeMessage(4, 'm4'),
            _makeMessage(5, 'm5'),
          ],
          latestSeq: 5,
          hasMore: false,
          liveActivities: const [],
        ),
      );

      final cached = cache.get(_testConfig.baseUrl, 'ns-1', 'grp-1');
      expect(cached, isNotNull);
      expect(cached!.messages.map((m) => m.seq), [3, 4, 5]);
      expect(cached.hasMore, isTrue);

      cache.remove(_testConfig.baseUrl, 'ns-1', 'grp-1');
      expect(cache.length, 0);
      expect(cache.totalBytes, 0);

      cache.put(
        _testConfig.baseUrl,
        'ns-1',
        'grp-2',
        BotGroupDetailCacheEntry(
          group: _makeGroup('grp-2'),
          messages: [_makeMessage(1, 'm1')],
          latestSeq: 1,
          hasMore: false,
          liveActivities: const [],
        ),
      );
      cache.clear();
      expect(cache.length, 0);
      expect(cache.totalBytes, 0);
    });
  });

  group('BotGroupDetailScreen 热缓存与增量回退', () {
    testWidgets('群聊首屏失败后重试，输入位置与草稿不变', (tester) async {
      final first = Completer<BotGroupTimelineResponse>();
      final retry = Completer<BotGroupTimelineResponse>();
      var requests = 0;
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: BotGroupDetailScreen(
            config: _testConfig,
            namespaceId: 'ns-1',
            initialGroup: _makeGroup('retry'),
            detailCache: BotGroupDetailCacheService(),
            fetchTimeline: ({beforeSeq, afterSeq}) =>
                ++requests == 1 ? first.future : retry.future,
          ),
        ),
      );
      await tester.pump(const Duration(milliseconds: 201));
      final field = find.byKey(const ValueKey('botgroup-composer-text-field'));
      await tester.enterText(field, '保留草稿');
      await tester.pump();
      final surface = find.byKey(const ValueKey('botgroup-composer-surface'));
      final position = tester.getRect(surface);
      first.completeError(Exception('网络异常'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      expect(find.text('消息加载失败'), findsOneWidget);
      expect(tester.getRect(surface), position);
      await tester.tap(find.text('重试'));
      await tester.pump();
      expect(requests, 2);
      expect(find.byType(ChatSkeleton), findsNothing);
      await tester.pump(const Duration(milliseconds: 201));
      expect(find.byType(ChatSkeleton), findsOneWidget);
      retry.complete(
        BotGroupTimelineResponse(
          group: _makeGroup('retry'),
          messages: [_makeMessage(1, '恢复成功')],
          latestSeq: 1,
          hasMore: false,
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      expect(find.text('恢复成功'), findsOneWidget);
      expect(tester.widget<TextField>(field).controller!.text, '保留草稿');
      expect(tester.getRect(surface), position);
      await tester.pumpWidget(const SizedBox.shrink());
    });

    testWidgets('冷未命中先展示加载态并在拉取后写入缓存，再进入直接水合无闪烁', (
      WidgetTester tester,
    ) async {
      final cache = BotGroupDetailCacheService();
      final calls = <_TimelineCall>[];
      final coldCompleter = Completer<BotGroupTimelineResponse>();

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: BotGroupDetailScreen(
            config: _testConfig,
            namespaceId: 'ns-1',
            initialGroup: _makeGroup('grp-1', name: '旧群名'),
            detailCache: cache,
            fetchTimeline: ({beforeSeq, afterSeq}) {
              calls.add(
                _TimelineCall(
                  groupId: 'grp-1',
                  afterSeq: afterSeq,
                  beforeSeq: beforeSeq,
                ),
              );
              return coldCompleter.future;
            },
          ),
        ),
      );

      expect(find.byType(ChatSkeleton), findsNothing);
      await tester.pump(const Duration(milliseconds: 201));
      expect(find.byType(ChatSkeleton), findsOneWidget);
      expect(calls.length, 1);
      expect(calls.first.afterSeq, isNull);

      coldCompleter.complete(
        BotGroupTimelineResponse(
          group: _makeGroup('grp-1', name: '服务端群名'),
          messages: [
            _makeMessage(1, '冷启动第一条消息'),
            _makeMessage(2, '冷启动第二条消息'),
          ],
          latestSeq: 2,
          hasMore: false,
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));

      expect(find.byType(StaggeredMessageEntrance), findsNothing);
      expect(find.text('冷启动第一条消息'), findsOneWidget);
      expect(find.text('冷启动第二条消息'), findsOneWidget);
      expect(cache.get(_testConfig.baseUrl, 'ns-1', 'grp-1'), isNotNull);

      // 销毁页面后再次进入：命中热缓存，且带更新的 initialGroup。
      await tester.pumpWidget(const MaterialApp(home: SizedBox.shrink()));
      await tester.pump();

      final incrementalCompleter = Completer<BotGroupTimelineResponse>();
      calls.clear();

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: BotGroupDetailScreen(
            config: _testConfig,
            namespaceId: 'ns-1',
            initialGroup: _makeGroup(
              'grp-1',
              name: '更新后的群名称',
              updatedAt: '2026-12-10T10:00:00Z',
            ),
            detailCache: cache,
            fetchTimeline: ({beforeSeq, afterSeq}) {
              calls.add(
                _TimelineCall(
                  groupId: 'grp-1',
                  afterSeq: afterSeq,
                  beforeSeq: beforeSeq,
                ),
              );
              return incrementalCompleter.future;
            },
          ),
        ),
      );

      // 首帧即渲染缓存消息，无转圈，无 StaggeredMessageEntrance 重播动画。
      expect(find.byType(ChatSkeleton), findsNothing);
      expect(find.byType(StaggeredMessageEntrance), findsNothing);
      expect(find.text('冷启动第一条消息'), findsOneWidget);
      expect(find.text('冷启动第二条消息'), findsOneWidget);
      expect(find.text('更新后的群名称'), findsOneWidget);
      expect(calls.length, 1);
      expect(calls.first.afterSeq, 2);

      // 后台增量返回新消息，追加渲染并更新缓存。
      incrementalCompleter.complete(
        BotGroupTimelineResponse(
          group: _makeGroup(
            'grp-1',
            name: '更新后的群名称',
            updatedAt: '2026-12-10T10:00:05Z',
          ),
          messages: [_makeMessage(3, '后台增量补齐第三条')],
          latestSeq: 3,
          hasMore: false,
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(seconds: 1));

      expect(find.text('后台增量补齐第三条'), findsOneWidget);
      expect(cache.get(_testConfig.baseUrl, 'ns-1', 'grp-1')!.latestSeq, 3);

      await tester.pumpWidget(const MaterialApp(home: SizedBox.shrink()));
      await tester.pump();
    });

    testWidgets('增量同步遇到 hasMore=true 断层或 latestSeq 回退时静默全量回退且不闪 loading', (
      WidgetTester tester,
    ) async {
      final cache = BotGroupDetailCacheService();
      cache.put(
        _testConfig.baseUrl,
        'ns-1',
        'grp-gap',
        BotGroupDetailCacheEntry(
          group: _makeGroup('grp-gap'),
          messages: [_makeMessage(10, '缓存历史消息10')],
          latestSeq: 10,
          hasMore: false,
          liveActivities: const [],
        ),
      );

      final calls = <_TimelineCall>[];
      final silentFullCompleter = Completer<BotGroupTimelineResponse>();

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: BotGroupDetailScreen(
            config: _testConfig,
            namespaceId: 'ns-1',
            initialGroup: _makeGroup('grp-gap'),
            detailCache: cache,
            fetchTimeline: ({beforeSeq, afterSeq}) async {
              calls.add(
                _TimelineCall(
                  groupId: 'grp-gap',
                  afterSeq: afterSeq,
                  beforeSeq: beforeSeq,
                ),
              );
              if (afterSeq == 10) {
                return BotGroupTimelineResponse(
                  group: _makeGroup('grp-gap'),
                  messages: [_makeMessage(11, '断层局部消息11')],
                  latestSeq: 11,
                  hasMore: true,
                );
              }
              return silentFullCompleter.future;
            },
          ),
        ),
      );

      // 处理增量返回并触发静默全量回退。
      await tester.pump();

      expect(calls.length, 2);
      expect(calls[0].afterSeq, 10);
      expect(calls[1].afterSeq, isNull);
      // 静默回退期间不闪现转圈，旧缓存消息仍可见。
      expect(find.byType(ChatSkeleton), findsNothing);
      expect(find.text('缓存历史消息10'), findsOneWidget);

      silentFullCompleter.complete(
        BotGroupTimelineResponse(
          group: _makeGroup('grp-gap'),
          messages: [_makeMessage(80, '全量回退最新消息80')],
          latestSeq: 80,
          hasMore: true,
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));

      expect(find.text('全量回退最新消息80'), findsOneWidget);
      expect(cache.get(_testConfig.baseUrl, 'ns-1', 'grp-gap')!.latestSeq, 80);

      // 销毁并模拟服务端 seq 重置（latestSeq < _latestSeq）同样走静默全量回退。
      await tester.pumpWidget(const MaterialApp(home: SizedBox.shrink()));
      await tester.pump();

      calls.clear();
      final resetFullCompleter = Completer<BotGroupTimelineResponse>();

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: BotGroupDetailScreen(
            config: _testConfig,
            namespaceId: 'ns-1',
            initialGroup: _makeGroup('grp-gap'),
            detailCache: cache,
            fetchTimeline: ({beforeSeq, afterSeq}) async {
              calls.add(
                _TimelineCall(
                  groupId: 'grp-gap',
                  afterSeq: afterSeq,
                  beforeSeq: beforeSeq,
                ),
              );
              if (afterSeq == 80) {
                return BotGroupTimelineResponse(
                  group: _makeGroup('grp-gap'),
                  messages: const [],
                  latestSeq: 2,
                  hasMore: false,
                );
              }
              return resetFullCompleter.future;
            },
          ),
        ),
      );
      await tester.pump();

      expect(calls.length, 2);
      expect(calls[0].afterSeq, 80);
      expect(calls[1].afterSeq, isNull);
      expect(find.byType(ChatSkeleton), findsNothing);

      resetFullCompleter.complete(
        BotGroupTimelineResponse(
          group: _makeGroup('grp-gap'),
          messages: [_makeMessage(2, '重置后最新消息2')],
          latestSeq: 2,
          hasMore: false,
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));

      expect(find.text('重置后最新消息2'), findsOneWidget);
      expect(cache.get(_testConfig.baseUrl, 'ns-1', 'grp-gap')!.latestSeq, 2);

      await tester.pumpWidget(const MaterialApp(home: SizedBox.shrink()));
      await tester.pump();
    });

    testWidgets('didUpdateWidget 切群保存旧群并同步水合新群', (
      WidgetTester tester,
    ) async {
      final cache = BotGroupDetailCacheService();
      cache.put(
        _testConfig.baseUrl,
        'ns-1',
        'grp-a',
        BotGroupDetailCacheEntry(
          group: _makeGroup('grp-a', name: '群A'),
          messages: [_makeMessage(1, '群A缓存消息')],
          latestSeq: 1,
          hasMore: false,
          liveActivities: const [],
        ),
      );
      cache.put(
        _testConfig.baseUrl,
        'ns-1',
        'grp-b',
        BotGroupDetailCacheEntry(
          group: _makeGroup('grp-b', name: '群B'),
          messages: [_makeMessage(5, '群B缓存消息')],
          latestSeq: 5,
          hasMore: false,
          liveActivities: const [],
        ),
      );

      final calls = <_TimelineCall>[];
      final pendingA = Completer<BotGroupTimelineResponse>();
      final pendingB = Completer<BotGroupTimelineResponse>();

      Future<BotGroupTimelineResponse> Function({
        int? beforeSeq,
        int? afterSeq,
      }) makeHandleFetch(String expectedGroupId) {
        return ({beforeSeq, afterSeq}) {
          calls.add(
            _TimelineCall(
              groupId: expectedGroupId,
              afterSeq: afterSeq,
              beforeSeq: beforeSeq,
            ),
          );
          return expectedGroupId == 'grp-a'
              ? pendingA.future
              : pendingB.future;
        };
      }

      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: BotGroupDetailScreen(
            config: _testConfig,
            namespaceId: 'ns-1',
            initialGroup: _makeGroup('grp-a', name: '群A'),
            detailCache: cache,
            fetchTimeline: makeHandleFetch('grp-a'),
          ),
        ),
      );
      expect(find.text('群A缓存消息'), findsOneWidget);

      // 切到 grp-b：直接水合 grp-b 缓存并保留 grp-a 缓存。
      await tester.pumpWidget(
        MaterialApp(
          theme: AppThemeFactory.warmPaper(),
          home: BotGroupDetailScreen(
            config: _testConfig,
            namespaceId: 'ns-1',
            initialGroup: _makeGroup('grp-b', name: '群B'),
            detailCache: cache,
            fetchTimeline: makeHandleFetch('grp-b'),
          ),
        ),
      );

      expect(find.byType(ChatSkeleton), findsNothing);
      expect(find.text('群B缓存消息'), findsOneWidget);
      expect(cache.get(_testConfig.baseUrl, 'ns-1', 'grp-a'), isNotNull);
      expect(calls.last.groupId, 'grp-b');
      expect(calls.last.afterSeq, 5);

      pendingA.complete(
        BotGroupTimelineResponse(
          group: _makeGroup('grp-a', name: '群A'),
          messages: [_makeMessage(2, '群A过期异步响应不应污染群B')],
          latestSeq: 2,
          hasMore: false,
        ),
      );
      pendingB.complete(
        BotGroupTimelineResponse(
          group: _makeGroup('grp-b', name: '群B'),
          messages: [_makeMessage(6, '群B增量消息6')],
          latestSeq: 6,
          hasMore: false,
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(seconds: 1));

      expect(find.text('群B增量消息6'), findsOneWidget);
      expect(find.text('群A过期异步响应不应污染群B'), findsNothing);
      expect(cache.get(_testConfig.baseUrl, 'ns-1', 'grp-b')!.latestSeq, 6);

      await tester.pumpWidget(const MaterialApp(home: SizedBox.shrink()));
      await tester.pump();
    });
  });
}
