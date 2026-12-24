import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/importable_thread.dart';
import 'package:remote_vibecoding_mobile/models/importable_thread_filter.dart';

void main() {
  final groups = [
    ImportableThreadGroupModel.fromJson({
      'workspacePath': r'C:\Work\Project',
      'totalCount': 30,
      'truncated': true,
      'threads': [
        _thread('same', 'codex', 'Build API', 'Old Notes'),
        _thread('same', 'claude-code', 'Design UI', 'New Notes'),
      ],
    }),
    ImportableThreadGroupModel.fromJson({
      'workspacePath': '/data/other',
      'threads': [_thread('other', 'codex', 'Read logs', 'TRACE output')],
    }),
  ];

  test('无筛选复用原数据并保留总量与截断提示', () {
    expect(filterImportableThreadGroups(groups), same(groups));
    expect(groups.first.totalCount, 30);
    expect(groups.first.truncated, isTrue);
  });

  test('路径匹配仍遵守来源过滤，不修改原始数据', () {
    final result = filterImportableThreadGroups(
      groups,
      query: r' c:\work ',
      provider: 'claude-code',
    );
    expect(result, hasLength(1));
    expect(result.single.threads.single.provider, 'claude-code');
    expect(result.single.totalCount, 1);
    expect(result.single.truncated, isFalse);
    expect(groups.first.threads, hasLength(2));
    expect(groups.first.totalCount, 30);
  });

  test('搜索标题预览和来源名称，不区分大小写', () {
    expect(
      filterImportableThreadGroups(groups, query: 'TRACE').single.workspacePath,
      '/data/other',
    );
    expect(
      filterImportableThreadGroups(
        groups,
        query: 'design',
      ).single.threads.single.id,
      'same',
    );
    expect(
      filterImportableThreadGroups(
        groups,
        query: 'CLAUDE CODE',
      ).single.threads.single.provider,
      'claude-code',
    );
    expect(
      filterImportableThreadGroups(
        groups,
        query: 'trace',
        provider: 'claude-code',
      ),
      isEmpty,
    );
  });

  test('来源状态缺失时从会话回退，重复来源不重复显示', () {
    expect(importableThreadFilterProviders(groups, const []), [
      'codex',
      'claude-code',
    ]);
  });

  test('筛选只展示启用且支持的来源，实际历史仍能保留入口', () {
    final sources = [
      ImportableThreadSourceModel.fromJson({
        'provider': 'codex',
        'enabled': true,
        'supported': true,
        'status': 'empty',
        'itemCount': 0,
      }),
      ImportableThreadSourceModel.fromJson({
        'provider': 'claude-code',
        'enabled': false,
        'supported': true,
        'status': 'disabled',
        'itemCount': 0,
      }),
      ImportableThreadSourceModel.fromJson({
        'provider': 'deepseek-harness',
        'enabled': true,
        'supported': false,
        'status': 'unsupported',
        'itemCount': 0,
      }),
    ];
    expect(importableThreadFilterProviders(const [], sources), ['codex']);
    expect(importableThreadFilterProviders(groups, sources), [
      'codex',
      'claude-code',
    ]);

    final withAntigravity = [
      ...sources,
      ImportableThreadSourceModel.fromJson({
        'provider': 'antigravity',
        'enabled': true,
        'supported': true,
        'status': 'available',
        'itemCount': 2,
      }),
    ];
    expect(importableThreadFilterProviders(const [], withAntigravity), [
      'codex',
      'antigravity',
    ]);
  });
}

Map<String, Object> _thread(
  String id,
  String provider,
  String title,
  String preview,
) => {
  'id': id,
  'provider': provider,
  'title': title,
  'preview': preview,
  'workspacePath': '/original/path',
};
