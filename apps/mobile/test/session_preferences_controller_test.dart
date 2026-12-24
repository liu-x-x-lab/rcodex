import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/session_preferences_controller.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/session_edge_switcher.dart';
import 'package:remote_vibecoding_mobile/models/workspace_session_group.dart';
import 'package:remote_vibecoding_mobile/services/session_edge_settings_service.dart';
import 'package:remote_vibecoding_mobile/services/session_result_seen_store.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';

class _UnavailableStorage extends LocalStorageService {
  @override
  Future<void> saveCollapsedWorkspacePaths(List<String> paths) async =>
      throw Exception('无法写入');
}

void main() {
  late SessionPreferencesController c;
  late LocalStorageService storage;
  late SessionEdgeSettingsService edge;
  final sessions = <RemoteSessionModel>[];
  var active = true;
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    sessions.clear();
    active = true;
    storage = LocalStorageService();
    edge = SessionEdgeSettingsService();
    c = SessionPreferencesController(
      namespaceId: 'n',
      storageService: storage,
      edge: edge,
      seen: SessionResultSeenStore(),
      isCurrent: () => active,
      sessions: () => sessions,
      selectedId: () => null,
    );
    addTearDown(edge.dispose);
  });
  test('偏好写入失败不回滚当前分组，也不抛异步异常', () async {
    c.dispose();
    c = SessionPreferencesController(
      namespaceId: 'n',
      storageService: _UnavailableStorage(),
      edge: edge,
      seen: SessionResultSeenStore(),
      isCurrent: () => active,
      sessions: () => sessions,
      selectedId: () => null,
    );
    addTearDown(c.dispose);
    final group = WorkspaceSessionGroup(
      groupKey: 'g',
      workspacePath: '/work',
      title: 'work',
      sessions: [],
      latestActivityAt: DateTime.now(),
      priority: 1,
      isAssistantGroup: false,
    );

    await c.toggleWorkspaceGroupCollapsed(group);
    expect(c.isWorkspaceGroupCollapsed(group), isTrue);
    await c.toggleWorkspaceGroupCollapsed(group);
    expect(c.isWorkspaceGroupCollapsed(group), isFalse);
  });
  test('分组折叠互斥且持久化，边缘开关与位置同步', () async {
    addTearDown(c.dispose);
    final group = WorkspaceSessionGroup(
      groupKey: 'g',
      workspacePath: '/work',
      title: 'work',
      sessions: [],
      latestActivityAt: DateTime.now(),
      priority: 1,
      isAssistantGroup: false,
    );
    await c.loadWorkspaceGroupExpansionPreferences();
    await c.toggleWorkspaceGroupCollapsed(group);
    expect(c.collapsedWorkspaceGroups, contains('g'));
    expect(await storage.loadCollapsedWorkspacePaths(), contains('g'));
    await c.toggleWorkspaceGroupCollapsed(group);
    expect(c.isWorkspaceGroupCollapsed(group), isFalse);
    expect(await storage.loadExpandedWorkspacePaths(), contains('g'));
    await edge.saveEnabled(false);
    expect(c.edgeEnabled, isFalse);
    final pending = c.loadSessionEdgePlacement();
    c.updateSessionEdgePlacement(
      const SessionEdgePlacement(
        side: SessionEdgeSide.left,
        verticalFraction: 2,
      ),
    );
    await pending;
    expect(c.edgePlacement.verticalFraction, 1);
    expect(
      (await storage.loadSessionEdgePlacement()).side,
      SessionEdgeSide.left,
    );
  });
  test('新结果标为未读，交互后清除并持久化', () async {
    addTearDown(c.dispose);
    await c.refreshSessionResultUnread();
    final now = DateTime.now().toUtc().toIso8601String();
    sessions.add(
      RemoteSessionModel.fromJson({
        'id': 'x',
        'title': '结果',
        'status': 'completed',
        'finishedAt': now,
        'lastUpdatedAt': now,
        'createdAt': now,
      }),
    );
    await c.refreshSessionResultUnread();
    expect(c.unreadSessionIds, {'x'});
    c.markSessionInteraction('x');
    expect(c.unreadSessionIds, isEmpty);
    await Future<void>.delayed(Duration.zero);
    await c.refreshSessionResultUnread();
    expect(c.unreadSessionIds, isEmpty);
    expect(c.lastSessionInteractionAt, isNotNull);
  });
  test('切空间或释放后不接受偏好通知', () async {
    var changes = 0;
    c.addListener(() => changes++);
    final pending = c.loadSessionEdgePlacement();
    active = false;
    await pending;
    await edge.saveEnabled(false);
    c.dispose();
    await edge.saveEnabled(true);
    expect(changes, 0);
  });
}
