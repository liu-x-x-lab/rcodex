import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/extensions/state/codex_extensions_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/codex_extension.dart';
import 'package:remote_vibecoding_mobile/models/extension_center.dart';

const config = AuthConfig(
  baseUrl: 'https://example.com',
  username: 'test',
  token: 'test',
);

class _Api extends ExtensionsApi {
  final requests = <Completer<CodexExtensionListModel<CodexSkillModel>>>[];
  @override
  Future<List<ExtensionSourceModel>> fetchExtensionSources(
    AuthConfig config,
  ) async => [
    for (final id in ['a', 'b'])
      ExtensionSourceModel(
        sourceId: id,
        runtime: ExtensionRuntimeType.codex,
        displayName: id,
        enabled: true,
        availability: ExtensionSourceAvailability.available,
        categories: const [
          ExtensionCategoryModel(
            id: 'skills',
            requiresWorkspace: true,
            label: 'Skills',
            mode: ExtensionCategoryMode.manage,
          ),
        ],
      ),
  ];
  @override
  Future<CodexExtensionListModel<CodexSkillModel>> fetchCodexSkills(
    AuthConfig config, {
    required String workspacePath,
    bool refresh = false,
  }) {
    final request = Completer<CodexExtensionListModel<CodexSkillModel>>();
    requests.add(request);
    return request.future;
  }
}

void main() {
  late _Api api;
  late CodexExtensionsController c;
  setUp(() {
    api = _Api();
    c = CodexExtensionsController(
      config: config,
      workspacePath: '/workspace',
      gatewayApi: api,
      confirmUninstall: (_) async => false,
      open: (_) async => true,
      onError: (_) {},
      onSuccess: (_) {},
      onNotice: (_) {},
    );
  });
  test('切换来源后旧错误不会污染当前分类', () async {
    addTearDown(c.dispose);
    final first = c.loadSources();
    await Future<void>.delayed(Duration.zero);
    c.selectSource('b');
    expect(api.requests.length, 2);
    api.requests.last.complete(
      const CodexExtensionListModel(items: [], errors: [], truncated: false),
    );
    api.requests.first.completeError(Exception('old'));
    await first;
    expect(c.selectedSource?.sourceId, 'b');
    expect(c.currentCategoryError(), isNull);
    expect(c.currentCategoryLoading(), isFalse);
  });
  testWidgets('搜索防抖只提交末次输入并在销毁时取消', (tester) async {
    c.setQuery('a');
    c.setQuery(' B ');
    await tester.pump(const Duration(milliseconds: 179));
    expect(c.query, isEmpty);
    await tester.pump(const Duration(milliseconds: 1));
    expect(c.query, 'b');
    c.setQuery('c');
    c.dispose();
    await tester.pump(const Duration(milliseconds: 180));
    expect(c.query, 'b');
  });
}
