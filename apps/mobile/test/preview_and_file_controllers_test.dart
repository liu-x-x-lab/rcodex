import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_files_controller.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_file_diff_controller.dart';
import 'package:remote_vibecoding_mobile/features/workspace/state/botgroup_html_preview_controller.dart';
import 'package:remote_vibecoding_mobile/features/workspace/state/directory_picker_controller.dart';
import 'package:remote_vibecoding_mobile/features/workspace/state/inline_visualization_controller.dart';
import 'package:remote_vibecoding_mobile/features/workspace/state/mermaid_preview_controller.dart';
import 'package:remote_vibecoding_mobile/features/workspace/state/svg_preview_controller.dart';
import 'package:remote_vibecoding_mobile/features/workspace/state/workspace_text_file_viewer_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/botgroup.dart';
import 'package:remote_vibecoding_mobile/models/session_change.dart';

const config = AuthConfig(
  baseUrl: 'https://example.test',
  username: 'u',
  token: 't',
);

class _Api extends GatewayApi {
  final pages = <Completer<BotGroupDirectoryListingModel>>[];
  final diff = Completer<SessionFileDiffChunkModel>();
  int requests = 0;
  Future<BotGroupDirectoryListingModel> list(
    BotGroupFileScope scope,
    String path,
  ) {
    final pending = Completer<BotGroupDirectoryListingModel>();
    pages.add(pending);
    return pending.future;
  }

  @override
  Future<SessionFileDiffChunkModel> fetchSessionFileDiff(
    AuthConfig config,
    String sessionId, {
    required String path,
    int cursor = 0,
  }) {
    requests++;
    return diff.future;
  }
}

SessionFileDiffController _diff(_Api api, String path) =>
    SessionFileDiffController(
      config: config,
      gatewayApi: api,
      sessionId: 's',
      workspacePath: '/project',
      file: SessionChangedFileModel.fromJson({'path': path}),
    );
BotGroupFilesController _files(_Api api) => BotGroupFilesController(
  config: config,
  gatewayApi: api,
  initialScope: BotGroupFileScope.deliverables,
  targetId: 'group',
  fetchListing: api.list,
);

void main() {
  test('预览和文件控制器未启动时重复释放，随后初始化不触发请求', () {
    final api = _Api();
    for (final c in [
      _files(api),
      _diff(api, 'a'),
      BotGroupHtmlPreviewController(staticSandbox: false),
      MermaidPreviewController(),
      SvgPreviewController(),
      WorkspaceTextFileViewerController(initialSource: true),
      InlineVisualizationController(
        config: config,
        gatewayApi: api,
        sessionId: 's',
        file: 'chart',
      ),
      DirectoryPickerController(
        config: config,
        gatewayApi: api,
        initialPath: '',
        allowedRoots: const [],
        defaultRoot: '/project',
        allowAddingRoots: false,
      ),
    ]) {
      c.dispose();
      c.dispose();
      c.initialize();
      expect(c.active, isFalse);
    }
    expect(api.requests, 0);
    expect(api.pages, isEmpty);
  });
  test('HTML 重载忽略过期进度和错误，下载互斥且失败后可重试', () async {
    final c = BotGroupHtmlPreviewController(staticSandbox: true)..initialize();
    addTearDown(c.dispose);
    final old = c.startPage();
    final current = c.startPage();
    c.updateProgress(current, 42);
    c.updateProgress(old, 99);
    c.finish(old, error: true);
    expect(c.progress, 42);
    expect(c.failed, isFalse);
    c.finish(current);
    expect(c.progress, 100);
    final pending = Completer<void>();
    final first = c.download(() => pending.future);
    await c.download(() => fail('重复下载'));
    pending.completeError(StateError('失败'));
    await expectLater(first, throwsStateError);
    expect(c.downloading, isFalse);
    await c.download(() async {});
  });
  test('群文件切目录后旧错误不得清空新目录', () async {
    final api = _Api();
    final c = _files(api)
      ..initialize()
      ..initialize();
    addTearDown(c.dispose);
    final latest = c.loadDirectory('new');
    expect(api.pages, hasLength(2));
    api.pages.last.complete(
      const BotGroupDirectoryListingModel(
        groupId: 'group',
        scope: BotGroupFileScope.deliverables,
        workspaceKind: '',
        path: 'new',
        entries: [],
        totalCount: 0,
      ),
    );
    await latest;
    api.pages.first.completeError(Exception('旧目录'));
    await Future<void>.delayed(Duration.zero);
    expect(c.currentPath, 'new');
    expect(c.listing?.path, 'new');
    expect(c.error, isNull);
  });
  test('差异请求防重，销毁后旧回包失效，越界路径不能读取', () async {
    final api = _Api();
    final c = _diff(api, '/project/a')
      ..initialize()
      ..initialize();
    expect(c.relativePath(), 'a');
    await c.loadDiff();
    expect(api.requests, 1);
    c.dispose();
    api.diff.completeError(Exception('旧差异'));
    await Future<void>.delayed(Duration.zero);
    expect(c.diffError, isNull);
    final outside = _diff(api, '/elsewhere/a');
    addTearDown(outside.dispose);
    expect(outside.relativePath, throwsException);
  });
}
