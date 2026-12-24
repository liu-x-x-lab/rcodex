import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/importable_thread.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_import_job.dart';
import 'package:remote_vibecoding_mobile/widgets/importable_threads_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/workspace_path_text.dart';

Map<String, dynamic> threadJson(int index, String workspacePath) => {
  'id': 'thread-$index',
  'provider': 'codex',
  'title': 'Thread $index',
  'preview': 'Preview $index',
  'workspacePath': workspacePath,
  'createdAt': '2026-07-13T00:00:00.000Z',
  'updatedAt': '2026-07-13T00:${index.toString().padLeft(2, '0')}:00.000Z',
  'hasReplayableHistory': true,
};

void main() {
  test('解析 Gateway 目录分组并保留完整路径', () {
    final payload = ImportableThreadsPayload.fromJson({
      'sources': [
        {
          'provider': 'codex',
          'enabled': true,
          'supported': true,
          'status': 'available',
          'itemCount': 12,
        },
        {
          'provider': 'deepseek-harness',
          'enabled': true,
          'supported': false,
          'status': 'unsupported',
          'itemCount': 0,
        },
      ],
      'groups': [
        {
          'workspacePath': '/Users/example/very/long/workspace/project',
          'updatedAt': '2026-07-13T00:10:00.000Z',
          'totalCount': 12,
          'truncated': true,
          'threads': List.generate(
            10,
            (index) =>
                threadJson(index, '/Users/example/very/long/workspace/project'),
          ),
        },
      ],
      'groupLimit': 100,
      'perGroupLimit': 10,
      'truncated': false,
    });

    expect(payload.groups, hasLength(1));
    expect(payload.groups.single.threads, hasLength(10));
    expect(payload.groups.single.totalCount, 12);
    expect(payload.sources, hasLength(2));
    expect(payload.sources.first.provider, 'codex');
    expect(payload.sources.first.itemCount, 12);
    expect(
      payload.sources.last.status,
      ImportableThreadSourceState.unsupported,
    );
    expect(
      payload.groups.single.workspacePath,
      '/Users/example/very/long/workspace/project',
    );
    expect(
      importableWorkspacePathDisplay(payload.groups.single.workspacePath),
      '/Users/example/very/long/workspace/project',
    );
  });

  test('旧 threads 响应按完整目录回退分组并限制十条', () {
    final payload = ImportableThreadsPayload.fromJson({
      'threads': List.generate(
        12,
        (index) => threadJson(index, r'C:\work\same-name'),
      ),
    });

    expect(payload.groups, hasLength(1));
    expect(payload.groups.single.threads, hasLength(10));
    expect(payload.groups.single.totalCount, 12);
    expect(payload.sources, isEmpty);
    expect(
      importableWorkspacePathDisplay(payload.groups.single.workspacePath),
      r'C:\work\same-name',
    );
  });

  test('分组响应在客户端限制为一百个目录', () {
    final payload = ImportableThreadsPayload.fromJson({
      'groups': List.generate(
        105,
        (index) => {
          'workspacePath': '/data/group-$index',
          'updatedAt': '2026-07-13T00:00:00.000Z',
          'totalCount': 1,
          'threads': [threadJson(index, '/data/group-$index')],
        },
      ),
    });

    expect(payload.groups, hasLength(100));
  });

  testWidgets('导入列表默认展开最近目录并支持按完整路径搜索', (tester) async {
    final groups = [
      ImportableThreadGroupModel.fromJson({
        'workspacePath': '/Users/example/very/long/workspace/project',
        'updatedAt': '2026-07-13T00:10:00.000Z',
        'totalCount': 1,
        'truncated': false,
        'threads': [
          threadJson(1, '/Users/example/very/long/workspace/project'),
        ],
      }),
      ImportableThreadGroupModel.fromJson({
        'workspacePath': '/data/deep/hidden/another-project',
        'updatedAt': '2026-07-13T00:09:00.000Z',
        'totalCount': 1,
        'truncated': false,
        'threads': [threadJson(2, '/data/deep/hidden/another-project')],
      }),
    ];

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(body: ImportableThreadsSheet(groups: groups)),
      ),
    );

    final tiles = tester
        .widgetList<ExpansionTile>(find.byType(ExpansionTile))
        .toList(growable: false);
    expect(tiles, hasLength(2));
    expect(tiles.first.initiallyExpanded, isTrue);
    expect(tiles.last.initiallyExpanded, isFalse);
    final firstPath = find.byWidgetPredicate(
      (widget) =>
          widget is WorkspacePathText &&
          widget.path == '/Users/example/very/long/workspace/project',
    );
    expect(firstPath, findsOneWidget);
    final firstDisplay = tester.widget<Text>(
      find.descendant(
        of: firstPath,
        matching: find.byKey(const ValueKey('workspace-path-display')),
      ),
    );
    expect(firstDisplay.data, endsWith('/workspace/project'));
    expect(
      find.byTooltip('/Users/example/very/long/workspace/project'),
      findsOneWidget,
    );

    await tester.enterText(find.byType(TextField), '/data/deep/hidden');
    await tester.pump();

    final filteredPath = find.byWidgetPredicate(
      (widget) =>
          widget is WorkspacePathText &&
          widget.path == '/data/deep/hidden/another-project',
    );
    expect(filteredPath, findsOneWidget);
    expect(firstPath, findsNothing);
  });

  testWidgets('导入面板在没有会话时可按需查看各运行时来源状态', (tester) async {
    final payload = ImportableThreadsPayload.fromJson({
      'sources': [
        {
          'provider': 'codex',
          'enabled': true,
          'supported': true,
          'status': 'empty',
          'itemCount': 0,
        },
        {
          'provider': 'deepseek-harness',
          'enabled': true,
          'supported': false,
          'status': 'unsupported',
          'itemCount': 0,
        },
        {
          'provider': 'pi-agent',
          'enabled': false,
          'supported': false,
          'status': 'disabled',
          'itemCount': 0,
        },
      ],
      'groups': const [],
    });

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ImportableThreadsSheet(
            groups: payload.groups,
            sources: payload.sources,
          ),
        ),
      ),
    );

    await tester.tap(find.byTooltip('导入说明'));
    await tester.pumpAndSettle();
    expect(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.text('Codex'),
      ),
      findsOneWidget,
    );
    expect(find.text('暂无历史'), findsOneWidget);
    expect(find.text('DeepSeek Harness'), findsOneWidget);
    expect(find.text('暂不支持导入'), findsNWidgets(2));
    expect(find.text('PI Agent'), findsOneWidget);
    expect(find.text('未启用'), findsNothing);
    await tester.tap(find.widgetWithText(TextButton, '关闭'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.text('当前没有可导入的已有会话。'),
      180,
      scrollable: find
          .descendant(
            of: find.byType(ImportableThreadsSheet),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.pumpAndSettle();
    expect(find.text('当前没有可导入的已有会话。').hitTestable(), findsOneWidget);
  });

  test('异常导入来源状态按未启用保守降级并限制四项', () {
    final payload = ImportableThreadsPayload.fromJson({
      'sources': [
        for (final provider in [
          'codex',
          'claude-code',
          'deepseek-harness',
          'pi-agent',
          'future-agent',
        ])
          {
            'provider': provider,
            'enabled': true,
            'supported': true,
            'status': 'future-status',
            'itemCount': 99,
          },
      ],
      'groups': const [],
    });

    expect(payload.sources, hasLength(4));
    expect(
      payload.sources.every(
        (source) => source.status == ImportableThreadSourceState.disabled,
      ),
      isTrue,
    );
    expect(payload.sources.every((source) => source.itemCount == 0), isTrue);
  });

  testWidgets('导入面板显示当前会话阶段、百分比和线性进度条', (tester) async {
    final pending = Completer<RemoteSessionModel>();
    final group = ImportableThreadGroupModel.fromJson({
      'workspacePath': '/data/project',
      'updatedAt': '2026-09-01T00:00:00.000Z',
      'totalCount': 1,
      'threads': [
        {
          'id': 'thread-1',
          'provider': 'codex',
          'title': '需要导入的会话',
          'preview': '历史内容',
          'workspacePath': '/data/project',
          'createdAt': '2026-09-01T00:00:00.000Z',
          'updatedAt': '2026-09-01T00:00:00.000Z',
          'hasReplayableHistory': true,
        },
      ],
    });

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ImportableThreadsSheet(
            groups: [group],
            onImport: (thread, onProgress) {
              onProgress(
                SessionImportJobModel.fromJson({
                  'id': 'job-1',
                  'threadId': thread.id,
                  'provider': 'codex',
                  'status': 'reading',
                  'bytesRead': 42,
                  'totalBytes': 100,
                  'progress': 42,
                  'parsedLineCount': 8,
                  'persistedEventCount': 4,
                }),
              );
              return pending.future;
            },
          ),
        ),
      ),
    );

    await tester.tap(find.text('需要导入的会话'));
    await tester.pump();

    expect(find.byType(LinearProgressIndicator), findsOneWidget);
    expect(find.text('读取历史 · 42%'), findsOneWidget);
  });

  test('支持解析 antigravity 导入来源且五项完整保留不被截断', () {
    expect(importableThreadProviderLabel('antigravity'), 'Antigravity CLI');
    final payload = ImportableThreadsPayload.fromJson({
      'sources': [
        for (final provider in [
          'codex',
          'claude-code',
          'deepseek-harness',
          'pi-agent',
          'antigravity',
        ])
          {
            'provider': provider,
            'enabled': true,
            'supported': provider != 'deepseek-harness' && provider != 'pi-agent',
            'status':
                provider == 'deepseek-harness' || provider == 'pi-agent'
                ? 'unsupported'
                : 'available',
            'itemCount': provider == 'antigravity' ? 3 : 1,
          },
      ],
      'groups': const [],
    });

    expect(payload.sources, hasLength(5));
    expect(payload.sources.last.provider, 'antigravity');
    expect(payload.sources.last.providerLabel, 'Antigravity CLI');
    expect(payload.sources.last.itemCount, 3);
  });
}
