import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/workspace/state/workspace_file_browser_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/directory_entry.dart';

typedef _Page = ({
  String path,
  String? parentPath,
  List<DirectoryEntryModel> entries,
});

class _Api extends GatewayApi {
  final calls = <String, Completer<_Page>>{};
  @override
  Future<_Page> listWorkspaceDirectory(
    AuthConfig config, {
    required String workspacePath,
    String path = '',
  }) => (calls[path] = Completer<_Page>()).future;
}

void main() {
  test('切换目录后旧错误与销毁后的成功回包均不改动当前路径', () async {
    final api = _Api();
    final c = WorkspaceFileBrowserController(
      config: const AuthConfig(baseUrl: '', username: '', token: ''),
      gatewayApi: api,
      workspacePath: '/repo',
      sessionId: 's',
      locate: (items, _) => items,
    );
    final old = c.loadDirectory('old');
    final latest = c.loadDirectory('new');
    api.calls['new']!.complete((
      path: 'new',
      parentPath: '',
      entries: <DirectoryEntryModel>[],
    ));
    await latest;
    api.calls['old']!.completeError(Exception('late'));
    await old;
    expect(c.directoryErrorMessage, isNull);
    expect(c.currentPath, 'new');
    expect(c.loadingDirectory, isFalse);
    final last = c.loadDirectory('last');
    c.dispose();
    api.calls['last']!.complete((
      path: 'last',
      parentPath: null,
      entries: <DirectoryEntryModel>[],
    ));
    await last;
    expect(c.currentPath, 'new');
  });
}
