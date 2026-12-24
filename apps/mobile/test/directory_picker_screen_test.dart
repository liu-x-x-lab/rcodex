import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/directory_entry.dart';
import 'package:remote_vibecoding_mobile/models/workspace_roots.dart';
import 'package:remote_vibecoding_mobile/screens/directory_picker_screen.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/widgets/app_toast.dart';

const config = AuthConfig(baseUrl: '', username: '', token: '');

class _DirectoryApi extends GatewayApi {
  _DirectoryApi({this.withinRoots, this.parent, this.truncated = false});
  final bool? withinRoots;
  final String? parent;
  final bool truncated;
  final browsed = <String>[];
  final added = <String>[];
  final authorization = Completer<({String path, WorkspaceRootsModel roots})>();

  @override
  Future<DirectoryListing> listDirectory(
    AuthConfig config,
    String path, {
    bool directoriesOnly = false,
    bool allowOutsideRoots = false,
  }) async {
    expect(directoriesOnly, isTrue);
    expect(allowOutsideRoots, isTrue);
    browsed.add(path);
    if (path == '/missing') throw Exception('目录不存在');
    return (
      path: path,
      parentPath: parent,
      truncated: truncated,
      isWithinAllowedRoots: withinRoots,
      entries: const <DirectoryEntryModel>[],
    );
  }

  @override
  Future<({String path, WorkspaceRootsModel roots})> addWorkspaceRoot(
    AuthConfig config,
    String path,
  ) {
    added.add(path);
    return authorization.future;
  }
}

Future<List<String?>> _open(
  WidgetTester tester,
  _DirectoryApi api, {
  String initial = '/projects/app',
}) async {
  final results = <String?>[];
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: Builder(
          builder: (context) => TextButton(
            onPressed: () async {
              results.add(
                await Navigator.of(context).push<String>(
                  MaterialPageRoute(
                    builder: (_) => DirectoryPickerScreen(
                      config: config,
                      initialPath: initial,
                      allowedRoots: const ['/projects/app'],
                      gatewayApi: api,
                    ),
                  ),
                ),
              );
            },
            child: const Text('选择'),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('选择'));
  await tester.pumpAndSettle();
  return results;
}

void main() {
  testWidgets('旧网关缺少覆盖字段时已有授权直接返回，显示单个根入口', (tester) async {
    final api = _DirectoryApi();
    final results = await _open(tester, api, initial: '/projects/app/sub');
    expect(find.byType(ChoiceChip), findsOneWidget);
    final up = find.widgetWithIcon(IconButton, Icons.arrow_upward);
    expect(tester.widget<IconButton>(up).onPressed, isNull);
    await tester.tap(find.byType(FilledButton));
    await tester.pumpAndSettle();
    expect(results, ['/projects/app/sub']);
    expect(api.added, isEmpty);
  });

  testWidgets('可从截断列表直达外部目录，授权成功后回填规范路径', (tester) async {
    final api = _DirectoryApi(withinRoots: false, truncated: true);
    final results = await _open(tester, api);
    expect(find.text('仅显示前 500 个子目录，可输入完整路径直达'), findsOneWidget);
    // 网关判定优先于初始根快照，浏览外部目录不会提前授权。
    expect(find.text('该目录尚未授权，选中后将自动加入授权工作区'), findsOneWidget);
    await tester.enterText(find.byType(TextField), '/projects/app ');
    await tester.pump();
    expect(
      tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNull,
    );
    await tester.tap(find.byIcon(Icons.arrow_forward));
    await tester.pumpAndSettle();
    expect(api.browsed, ['/projects/app', '/projects/app ']);
    expect(api.added, isEmpty);
    await tester.tap(find.byType(FilledButton));
    await tester.pump();
    expect(api.added, ['/projects/app ']);
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    expect(
      tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNull,
    );
    expect(results, isEmpty);
    api.authorization.complete((
      path: '/canonical/app ',
      roots: WorkspaceRootsModel.fromRoots(['/canonical/app ']),
    ));
    await tester.pumpAndSettle();
    expect(results, ['/canonical/app ']);
    expect(find.text('已自动加入可授权工作区'), findsOneWidget);
    AppToast.dismiss();
    await tester.pump();
  });

  testWidgets('授权失败可重试，输入无效目录无法误用上一个目录', (tester) async {
    final api = _DirectoryApi(withinRoots: false, parent: '');
    final results = await _open(tester, api);
    await tester.tap(find.byType(FilledButton));
    api.authorization.completeError(Exception('目录不可授权'));
    await tester.pumpAndSettle();
    expect(find.text('目录不可授权'), findsOneWidget);
    expect(results, isEmpty);
    expect(
      tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNotNull,
    );
    await tester.enterText(find.byType(TextField), '/missing');
    await tester.testTextInput.receiveAction(TextInputAction.go);
    await tester.pumpAndSettle();
    expect(find.text('目录不存在'), findsOneWidget);
    expect(
      tester.widget<FilledButton>(find.byType(FilledButton)).onPressed,
      isNull,
    );
    expect(api.added, ['/projects/app']);
    expect(results, isEmpty);
  });

  testWidgets('当前网关已有授权时使用服务端状态，不重复添加', (tester) async {
    final api = _DirectoryApi(withinRoots: true, parent: '/elsewhere');
    final results = await _open(tester, api, initial: '/elsewhere/sub');
    await tester.tap(find.byIcon(Icons.arrow_upward));
    await tester.pumpAndSettle();
    expect(api.browsed, ['/elsewhere/sub', '/elsewhere']);
    await tester.tap(find.byType(FilledButton));
    await tester.pumpAndSettle();
    expect(results, ['/elsewhere']);
    expect(api.added, isEmpty);
  });

  testWidgets('授权期间有其他页面覆盖时保留导航栈，返回后可直接确认', (tester) async {
    final api = _DirectoryApi(withinRoots: false);
    final results = await _open(tester, api);
    await tester.tap(find.byType(FilledButton));
    await tester.pump();
    final navigator = tester.state<NavigatorState>(find.byType(Navigator));
    unawaited(
      navigator.push<void>(
        MaterialPageRoute(builder: (_) => const Scaffold(body: Text('临时页面'))),
      ),
    );
    await tester.pump();
    api.authorization.complete((
      path: '/canonical',
      roots: WorkspaceRootsModel.fromRoots(['/canonical']),
    ));
    await tester.pumpAndSettle();
    expect(find.text('临时页面'), findsOneWidget);
    expect(results, isEmpty);
    navigator.pop();
    await tester.pumpAndSettle();
    expect(find.widgetWithText(ChoiceChip, '/canonical'), findsOneWidget);
    await tester.tap(find.byType(FilledButton));
    await tester.pumpAndSettle();
    expect(results, ['/canonical']);
    expect(api.added, ['/projects/app']);
  });
}
