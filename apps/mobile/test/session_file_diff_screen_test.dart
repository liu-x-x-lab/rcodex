import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/models/session_change.dart';
import 'package:remote_vibecoding_mobile/screens/session_file_diff_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/widgets/code_page_content.dart';
import 'support/code_reader_test_support.dart';

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'test',
  token: 'test',
);

Future<void> _mount(
  WidgetTester tester,
  _Api api, {
  String path = '/workspace/lib/main.dart',
  String root = '/workspace',
  bool large = false,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      home: SessionFileDiffScreen(
        config: _config,
        sessionId: 'test',
        workspacePath: root,
        gatewayApi: api,
        file: SessionChangedFileModel(
          path: path,
          status: 'modified',
          insertions: 2,
          deletions: 1,
          hasLargeDiff: large,
          summary: '',
          updatedAt: null,
        ),
      ),
    ),
  );
  await settleCodeReader(tester);
}

void main() {
  testWidgets('追加差异跨页保持hunk行号，切换代码保留页码与滚动', (tester) async {
    final api = _Api()
      ..multiChunk = true
      ..codeText = List.generate(600, (i) => 'final value$i = $i;\n').join();
    await _mount(tester, api);
    await tester.tap(find.text('加载更多'));
    await settleCodeReader(tester);
    expect(api.cursors, [0, 300]);
    final diff = tester
        .widget<CodePageContent>(find.byType(CodePageContent))
        .document;
    expect(diff.rows(1).last.newLine, 300);
    await tester.tap(find.text('当前代码'));
    await settleCodeReader(tester);
    await tester.tap(find.byTooltip('下一页'));
    await tester.pumpAndSettle();
    await tester.drag(
      find.byKey(const ValueKey('code-vertical-scroll')),
      const Offset(0, -220),
    );
    await tester.pumpAndSettle();
    final offset = tester
        .widget<SingleChildScrollView>(
          find.byKey(const ValueKey('code-vertical-scroll')),
        )
        .controller!
        .offset;
    await tester.tap(find.text('差异'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('当前代码'));
    await tester.pumpAndSettle();
    expect(find.text('2 / 3'), findsOneWidget);
    expect(
      tester
          .widget<SingleChildScrollView>(
            find.byKey(const ValueKey('code-vertical-scroll')),
          )
          .controller!
          .offset,
      offset,
    );
    expect(api.paths, hasLength(1));
  });

  testWidgets('当前代码按需读取，切换复用且刷新重新读取', (tester) async {
    final api = _Api();
    await _mount(tester, api);
    expect(api.paths, isEmpty);
    expect(api.cursors, [0]);
    await tester.tap(find.text('当前代码'));
    await settleCodeReader(tester);
    expect(api.paths, ['lib/main.dart']);
    expect(find.text('工作区当前文件'), findsOneWidget);
    await tester.tap(find.text('差异'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('当前代码'));
    await settleCodeReader(tester);
    expect(api.paths, hasLength(1));
    await tester.tap(find.byTooltip('刷新'));
    await settleCodeReader(tester);
    expect(api.paths, hasLength(2));
  });

  testWidgets('大diff无需先加载即可查看完整代码', (tester) async {
    final api = _Api();
    await _mount(tester, api, large: true);
    expect(api.cursors, isEmpty);
    await tester.tap(find.text('当前代码'));
    await settleCodeReader(tester);
    expect(api.paths, hasLength(1));
    expect(api.cursors, isEmpty);
  });

  testWidgets('Windows绝对路径按主机风格转换', (tester) async {
    final api = _Api();
    await _mount(
      tester,
      api,
      path: r'C:\work\app\lib\main.dart',
      root: r'C:\work\app',
    );
    await tester.tap(find.text('当前代码'));
    await settleCodeReader(tester);
    expect(api.paths, ['lib/main.dart']);
  });

  testWidgets('工作区外路径不发起文件读取', (tester) async {
    final api = _Api();
    await _mount(tester, api, path: '/other/main.dart');
    await tester.tap(find.text('当前代码'));
    await settleCodeReader(tester);
    expect(api.paths, isEmpty);
    expect(find.text('当前文件暂时无法读取，可切回差异查看改动'), findsOneWidget);
    await tester.tap(find.text('差异'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('diff-reader')), findsOneWidget);
  });

  testWidgets('文件读取失败可重试，不影响差异', (tester) async {
    final api = _Api()..fail = true;
    await _mount(tester, api);
    await tester.tap(find.text('当前代码'));
    await settleCodeReader(tester);
    expect(find.text('重试'), findsOneWidget);
    api.fail = false;
    await tester.tap(find.text('重试'));
    await settleCodeReader(tester);
    expect(api.paths, hasLength(2));
    expect(find.text('工作区当前文件'), findsOneWidget);
  });

  testWidgets('退出后异步返回不会更新已销毁页面', (tester) async {
    final api = _Api()..pending = Completer<RemoteDocumentModel>();
    await _mount(tester, api);
    await tester.tap(find.text('当前代码'));
    await tester.pump();
    await tester.pumpWidget(const MaterialApp(home: SizedBox()));
    api.pending!.complete(
      const RemoteDocumentModel(title: 'main', markdown: 'code', sourceUrl: ''),
    );
    await tester.pump();
    expect(tester.takeException(), isNull);
  });
}

class _Api extends GatewayApi {
  final paths = <String>[];
  final cursors = <int>[];
  bool fail = false;
  bool multiChunk = false;
  String codeText = 'void main() {}';
  Completer<RemoteDocumentModel>? pending;

  @override
  Future<SessionFileDiffChunkModel> fetchSessionFileDiff(
    AuthConfig config,
    String sessionId, {
    required String path,
    int cursor = 0,
  }) async {
    cursors.add(cursor);
    if (multiChunk) {
      return SessionFileDiffChunkModel(
        path: path,
        diff: cursor == 0
            ? '@@ -0,0 +1,300 @@\n${List.filled(299, '+new').join('\n')}'
            : '+last',
        cursor: cursor,
        nextCursor: cursor == 0 ? 300 : null,
        truncated: cursor == 0,
        maxLines: 300,
      );
    }
    return SessionFileDiffChunkModel(
      path: path,
      diff: '@@ -1 +1 @@\n-old\n+new\n',
      cursor: cursor,
      truncated: false,
      maxLines: 300,
    );
  }

  @override
  Future<RemoteDocumentModel> fetchSessionTextFile(
    AuthConfig config, {
    required String sessionId,
    required String path,
  }) async {
    paths.add(path);
    if (fail) throw Exception('文件已不存在');
    if (pending != null) return pending!.future;
    return RemoteDocumentModel(
      title: 'main',
      markdown: codeText,
      sourceUrl: '',
    );
  }
}
