import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/importable_thread.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_import_job.dart';
import 'package:remote_vibecoding_mobile/theme/app_theme_factory.dart';
import 'package:remote_vibecoding_mobile/widgets/app_modal_bottom_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';
import 'package:remote_vibecoding_mobile/widgets/importable_threads_sheet.dart';
import 'package:remote_vibecoding_mobile/widgets/importable_thread_sources.dart';
import 'package:remote_vibecoding_mobile/widgets/workspace_path_text.dart';

void main() {
  tearDown(AppToast.dismiss);

  testWidgets('来源与搜索取交集，导入保留真实来源和会话 ID', (tester) async {
    Object? result;
    await _pump(tester, onResult: (value) => result = value);
    await tester.tap(find.byKey(const ValueKey('import-source-claude-code')));
    await tester.pumpAndSettle();
    expect(find.text('Codex 会话'), findsNothing);
    expect(find.text('Claude 会话'), findsOneWidget);
    await tester.enterText(find.byType(TextField), '/data/second');
    await tester.pumpAndSettle();
    expect(find.text('Claude 会话'), findsNothing);
    expect(find.text('第二个 Claude'), findsOneWidget);
    await tester.tap(find.byTooltip('清除搜索'));
    await tester.pumpAndSettle();
    expect(find.text('Codex 会话'), findsNothing);
    expect(find.text('Claude 会话'), findsOneWidget);
    await tester.tap(find.text('第二个 Claude'));
    await tester.pumpAndSettle();
    final selected = result! as ImportableThreadModel;
    expect(selected.provider, 'claude-code');
    expect(selected.id, 'second');
  });

  testWidgets('旧响应没有来源状态时仍能按历史来源筛选', (tester) async {
    await _pump(tester, includeSources: false);
    await tester.tap(find.byKey(const ValueKey('import-source-claude-code')));
    await tester.pumpAndSettle();
    expect(find.text('Codex 会话'), findsNothing);
    expect(find.text('Claude 会话'), findsOneWidget);
  });

  testWidgets('无匹配提示可以清空搜索并保留来源选择', (tester) async {
    await _pump(tester);
    await tester.tap(find.byKey(const ValueKey('import-source-claude-code')));
    await tester.enterText(find.byType(TextField), '不存在的历史');
    await tester.pumpAndSettle();
    expect(find.text('没有匹配的会话'), findsOneWidget);
    expect(find.text('当前没有可导入的已有会话。'), findsNothing);
    await tester.tap(find.widgetWithText(TextButton, '清除搜索'));
    await tester.pumpAndSettle();
    expect(find.text('Claude 会话'), findsOneWidget);
    expect(find.text('Codex 会话'), findsNothing);
  });

  testWidgets('不同来源的同 ID 仅标记当前导入项并冻结筛选', (tester) async {
    final pending = Completer<RemoteSessionModel>();
    var calls = 0;
    await _pump(
      tester,
      onImport: (thread, onProgress) {
        calls++;
        onProgress(
          SessionImportJobModel.fromJson({
            'id': 'job',
            'threadId': thread.id,
            'provider': thread.provider,
            'status': 'reading',
            'progress': 42,
          }),
        );
        return pending.future;
      },
    );
    await tester.tap(find.text('Claude 会话'));
    await tester.pump();
    expect(find.text('读取历史 · 42%'), findsOneWidget);
    expect(find.byType(LinearProgressIndicator), findsOneWidget);
    expect(tester.widget<TextField>(find.byType(TextField)).enabled, isFalse);
    await tester.tap(find.byKey(const ValueKey('import-source-codex')));
    await tester.tap(find.text('Codex 会话'));
    await tester.pump();
    expect(calls, 1);
    expect(find.text('Claude 会话'), findsOneWidget);
    expect(find.text('Codex 会话'), findsOneWidget);
  });

  testWidgets('导入错误可复制并允许保留筛选后重试', (tester) async {
    var calls = 0;
    Object? result;
    await _pump(
      tester,
      onResult: (value) => result = value,
      onImport: (thread, _) async {
        calls++;
        if (calls == 1) throw Exception('归档读取失败');
        return RemoteSessionModel.fromJson({
          'id': 'imported',
          'provider': thread.provider,
          'title': thread.title,
          'status': 'completed',
        });
      },
    );
    await tester.enterText(find.byType(TextField), 'Claude 会话');
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ListTile, 'Claude 会话'));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(SelectableText, '归档读取失败'), findsOneWidget);
    await tester.tap(find.widgetWithText(TextButton, '关闭'));
    await tester.pumpAndSettle();
    expect(
      tester.widget<TextField>(find.byType(TextField)).controller!.text,
      'Claude 会话',
    );
    await tester.tap(find.widgetWithText(ListTile, 'Claude 会话'));
    await tester.pumpAndSettle();
    expect(calls, 2);
    expect((result! as RemoteSessionModel).id, 'imported');
  });

  testWidgets('目录长按复制完整路径且不会收起会话', (tester) async {
    String? copied;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          copied = (call.arguments as Map)['text'] as String;
        }
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
        SystemChannels.platform,
        null,
      ),
    );
    await _pump(tester);
    await tester.longPress(
      find.byWidgetPredicate(
        (widget) => widget is WorkspacePathText && widget.path == '/data/first',
      ),
    );
    await tester.pumpAndSettle();
    expect(copied, '/data/first');
    expect(find.text('Codex 会话').hitTestable(), findsOneWidget);
    AppToast.dismiss();
  });

  testWidgets('未支持的来源不进入筛选，说明区区分能力与启用状态', (tester) async {
    await _pump(tester, empty: true);
    expect(find.text('DeepSeek Harness'), findsNothing);
    expect(find.text('PI Agent'), findsNothing);
    await tester.tap(find.byTooltip('导入说明'));
    await tester.pumpAndSettle();
    expect(find.text('DeepSeek Harness'), findsOneWidget);
    expect(find.text('PI Agent'), findsOneWidget);
    expect(find.text('暂不支持导入'), findsNWidgets(2));
    expect(find.text('未启用'), findsOneWidget);
    expect(find.text('暂无历史'), findsOneWidget);
    expect(find.textContaining('启用此 Provider'), findsNothing);
  });

  testWidgets('异常来源协议状态保持未启用提示，不误报 Codex 能力缺失', (tester) async {
    final source = ImportableThreadSourceModel.fromJson({
      'provider': 'codex',
      'enabled': true,
      'supported': true,
      'status': 'unknown',
    });
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () => showImportableThreadSources(context, [source]),
              child: const Text('说明'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('说明'));
    await tester.pumpAndSettle();
    expect(find.text('未启用'), findsOneWidget);
    expect(find.text('暂不支持导入'), findsNothing);
  });

  testWidgets('连点导入说明仅弹出单个说明弹窗', (tester) async {
    await _pump(tester);
    final infoBtn = find.byTooltip('导入说明');
    await tester.tap(infoBtn);
    await tester.tap(infoBtn, warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(find.text('导入说明'), findsOneWidget);
    expect(
      find.text('来源是创建历史会话的 Agent，例如 Codex、Claude Code 或 Antigravity CLI。'),
      findsOneWidget,
    );
  });

  testWidgets('导入来源包含 antigravity 时显示 Antigravity CLI 筛选药丸与状态', (tester) async {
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
          'provider': 'antigravity',
          'enabled': true,
          'supported': true,
          'status': 'available',
          'itemCount': 1,
        },
      ],
      'groups': [
        {
          'workspacePath': '/data/agy-ws',
          'threads': [
            _thread('agy-1', 'antigravity', 'AGY 历史会话', '/data/agy-ws'),
          ],
        },
      ],
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: AppThemeFactory.warmPaper(),
        home: Scaffold(
          body: ImportableThreadsSheet(
            groups: payload.groups,
            sources: payload.sources,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const ValueKey('import-source-antigravity')), findsOneWidget);
    expect(find.text('Antigravity CLI'), findsOneWidget);
    expect(find.textContaining('AGY 历史会话'), findsOneWidget);

    await tester.tap(find.byTooltip('导入说明'));
    await tester.pumpAndSettle();
    expect(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.text('Antigravity CLI'),
      ),
      findsOneWidget,
    );
    expect(find.text('可导入 · 1'), findsOneWidget);
  });
}

Future<void> _pump(
  WidgetTester tester, {
  bool includeSources = true,
  bool empty = false,
  ImportExistingThread? onImport,
  ValueChanged<Object?>? onResult,
}) async {
  tester.view.physicalSize = const Size(390, 800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  final payload = ImportableThreadsPayload.fromJson({
    if (includeSources)
      'sources': [
        {
          'provider': 'codex',
          'enabled': true,
          'supported': true,
          'status': empty ? 'empty' : 'available',
          'itemCount': empty ? 0 : 1,
        },
        {
          'provider': 'claude-code',
          'enabled': !empty,
          'supported': true,
          'status': empty ? 'disabled' : 'available',
          'itemCount': empty ? 0 : 2,
        },
        {
          'provider': 'deepseek-harness',
          'enabled': false,
          'supported': false,
          'status': 'disabled',
          'itemCount': 0,
        },
        {
          'provider': 'pi-agent',
          'enabled': true,
          'supported': false,
          'status': 'unsupported',
          'itemCount': 0,
        },
      ],
    'groups': empty
        ? []
        : [
            {
              'workspacePath': '/data/first',
              'threads': [
                _thread('same-id', 'codex', 'Codex 会话', '/data/first'),
                _thread('same-id', 'claude-code', 'Claude 会话', '/data/first'),
              ],
            },
            {
              'workspacePath': '/data/second',
              'threads': [
                _thread('second', 'claude-code', '第二个 Claude', '/data/second'),
              ],
            },
          ],
  });
  await tester.pumpWidget(
    MaterialApp(
      theme: AppThemeFactory.warmPaper(),
      home: Scaffold(
        body: Builder(
          builder: (context) => TextButton(
            onPressed: () async {
              final result = await showAppModalBottomSheet<Object>(
                context: context,
                isScrollControlled: true,
                builder: (_) => ImportableThreadsSheet(
                  groups: payload.groups,
                  sources: payload.sources,
                  onImport: onImport,
                ),
              );
              onResult?.call(result);
            },
            child: const Text('打开导入'),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('打开导入'));
  await tester.pumpAndSettle();
}

Map<String, Object> _thread(
  String id,
  String provider,
  String title,
  String path,
) => {
  'id': id,
  'provider': provider,
  'title': title,
  'preview': '会话历史预览',
  'workspacePath': path,
  'hasReplayableHistory': true,
};
