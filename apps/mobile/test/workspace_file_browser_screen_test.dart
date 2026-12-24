import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/directory_entry.dart';
import 'package:remote_vibecoding_mobile/models/remote_document.dart';
import 'package:remote_vibecoding_mobile/models/session_change.dart';
import 'package:remote_vibecoding_mobile/models/workspace_git_status.dart';
import 'package:remote_vibecoding_mobile/models/workspace_git_history.dart';
import 'package:remote_vibecoding_mobile/screens/workspace_file_browser_screen.dart';
import 'package:remote_vibecoding_mobile/screens/workspace_text_file_viewer_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'support/code_reader_test_support.dart';

void main() {
  testWidgets('文件浏览页新增只读Git，切换后才请求且重复切换复用快照', (tester) async {
    final api = _FakeWorkspaceFileGatewayApi();
    await tester.pumpWidget(
      MaterialApp(
        home: WorkspaceFileBrowserScreen(
          config: _config,
          sessionId: 'session-1',
          workspacePath: '/workspace',
          gatewayApi: api,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(api.gitReads, 0);
    await tester.tap(find.text('Git'));
    await tester.pumpAndSettle();
    expect(api.gitReads, 1);
    expect(find.byTooltip('上传文件'), findsNothing);
    expect(find.text('main'), findsOneWidget);
    await tester.tap(find.widgetWithText(Tab, '文件'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Git'));
    await tester.pumpAndSettle();
    expect(api.gitReads, 1);
    await tester.tap(find.byTooltip('刷新'));
    await tester.pumpAndSettle();
    expect(api.gitReads, 2);
  });
  testWidgets('文件页可以查看代码文件并保持紧凑条目', (tester) async {
    final gatewayApi = _FakeWorkspaceFileGatewayApi();

    await tester.pumpWidget(
      MaterialApp(
        home: WorkspaceFileBrowserScreen(
          config: _config,
          sessionId: 'session-1',
          workspacePath: '/workspace',
          gatewayApi: gatewayApi,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('app.dart'), findsOneWidget);
    expect(find.text('文件可直接查看，也可引用给会话。'), findsOneWidget);
    expect(find.byTooltip('上传文件'), findsOneWidget);

    final tileBox = tester.renderObject<RenderBox>(
      find.ancestor(of: find.text('app.dart'), matching: find.byType(ListTile)),
    );
    expect(tileBox.size.height, lessThan(72));

    final row = tester.getRect(find.widgetWithText(ListTile, 'app.dart'));
    await tester.tap(find.text('app.dart'));
    await tester.pumpAndSettle();
    final menu = find.byKey(const ValueKey('workspace-entry-menu'));
    expect(tester.getRect(menu).top, closeTo(row.bottom + 6, 1));
    expect(tester.getSize(menu).width, inInclusiveRange(196, 248));
    for (final label in ['app.dart', '查看', '引用', '复制路径']) {
      expect(
        find.descendant(of: menu, matching: find.text(label)),
        findsOneWidget,
      );
    }
    expect(find.text('取消'), findsNothing);
    expect(find.text('lib/app.dart'), findsNothing);
    await tester.tapAt(const Offset(8, 8));
    await tester.pumpAndSettle();
    expect(gatewayApi.openedPath, isNull);
    expect(menu, findsNothing);

    await tester.tap(find.text('app.dart'));
    await tester.pumpAndSettle();
    expect(find.text('查看'), findsOneWidget);

    await tester.tap(find.text('查看'));
    await settleCodeReader(tester);

    expect(gatewayApi.openedPath, 'lib/app.dart');
    expect(find.text('app.dart'), findsOneWidget);
    expect(find.text('void main() {}'), findsOneWidget);
  });

  testWidgets('文件页查看 Markdown 文件默认进入渲染预览并保留 H1', (tester) async {
    final gatewayApi = _FakeWorkspaceFileGatewayApi();

    await tester.pumpWidget(
      MaterialApp(
        home: WorkspaceFileBrowserScreen(
          config: _config,
          sessionId: 'session-1',
          workspacePath: '/workspace',
          gatewayApi: gatewayApi,
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('README.md'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('查看'));
    await tester.pumpAndSettle();

    expect(gatewayApi.openedPath, 'README.md');
    expect(find.byType(WorkspaceTextFileViewerScreen), findsOneWidget);
    expect(find.text('项目说明'), findsOneWidget);
    expect(find.text('点击即可查看渲染效果。'), findsOneWidget);
    expect(find.byTooltip('源码'), findsOneWidget);
  });
}

const _config = AuthConfig(
  baseUrl: 'http://127.0.0.1:8787',
  username: 'tester',
  token: 'token',
);

class _FakeWorkspaceFileGatewayApi extends GatewayApi {
  _FakeWorkspaceFileGatewayApi();

  String? openedPath;
  int gitReads = 0;

  @override
  Future<WorkspaceGitHistoryPage> fetchWorkspaceGitHistory(
    AuthConfig config, {
    required String workspacePath,
    String? cursor,
    int limit = 10,
  }) async => WorkspaceGitHistoryPage.fromJson({
    'state': 'repository',
    'entries': <Map<String, dynamic>>[],
  });

  @override
  Future<WorkspaceGitStatusModel> fetchWorkspaceGitStatus(
    AuthConfig config, {
    required String workspacePath,
    int offset = 0,
    int limit = 50,
  }) async {
    gitReads++;
    return WorkspaceGitStatusModel.fromJson({
      'state': 'repository',
      'branch': 'main',
      'offset': 0,
      'entries': <Map<String, dynamic>>[],
      'counts': {'staged': 0, 'unstaged': 0, 'untracked': 0},
    });
  }

  @override
  Future<SessionChangesSummaryModel> fetchSessionChanges(
    AuthConfig config,
    String sessionId,
  ) async {
    return SessionChangesSummaryModel.empty();
  }

  @override
  Future<({List<DirectoryEntryModel> entries, String? parentPath, String path})>
  listWorkspaceDirectory(
    AuthConfig config, {
    required String workspacePath,
    String path = '',
  }) async {
    return (
      path: '',
      parentPath: null,
      entries: const [
        DirectoryEntryModel(
          name: 'lib',
          path: 'lib',
          type: 'directory',
          size: null,
          modifiedAt: '2026-06-26T00:00:00.000Z',
        ),
        DirectoryEntryModel(
          name: 'app.dart',
          path: 'lib/app.dart',
          type: 'file',
          size: 14,
          modifiedAt: '2026-06-26T00:00:00.000Z',
        ),
        DirectoryEntryModel(
          name: 'README.md',
          path: 'README.md',
          type: 'file',
          size: 42,
          modifiedAt: '2026-06-26T00:00:00.000Z',
        ),
      ],
    );
  }

  @override
  Future<RemoteDocumentModel> fetchWorkspaceFile(
    AuthConfig config, {
    required String workspacePath,
    required String path,
  }) async {
    openedPath = path;
    if (path == 'README.md') {
      return const RemoteDocumentModel(
        title: 'README.md',
        markdown: '# 项目说明\n\n点击即可查看渲染效果。',
        sourceUrl: 'workspace://README.md',
      );
    }
    return const RemoteDocumentModel(
      title: 'app',
      markdown: 'void main() {}',
      sourceUrl: 'workspace://lib/app.dart',
    );
  }
}
