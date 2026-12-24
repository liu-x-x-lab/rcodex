import 'package:flutter/material.dart';
import 'package:remote_vibecoding_mobile/models/provider_capabilities.dart';
import 'package:remote_vibecoding_mobile/features/sessions/ui/session_draft_attachments.dart';
import 'dart:async';
import 'package:remote_vibecoding_mobile/models/session_attachment.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/session_creation_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/models/workspace_roots.dart';
import 'package:remote_vibecoding_mobile/models/session_provider_selection.dart';
import 'package:remote_vibecoding_mobile/models/session_type.dart';
import 'package:remote_vibecoding_mobile/models/gateway_protocol_capabilities.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/local_storage_service.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';

class _Api extends Fake implements GatewayApi {
  final roots = Completer<WorkspaceRootsModel>();
  final result = Completer<RemoteSessionModel>();
  int calls = 0;
  @override
  Future<WorkspaceRootsModel> fetchWorkspaceRoots(AuthConfig config) =>
      roots.future;
  @override
  Future<GatewayProtocolCapabilitiesModel> fetchProtocolCapabilities(
    AuthConfig config,
  ) async => const GatewayProtocolCapabilitiesModel(
    assistantSessions: AssistantSessionCapabilityModel(
      supported: true,
      reason: null,
    ),
  );
  final uploads = <String>[],
      requests = <String>[],
      sent = <String>[],
      deleted = <String>[];
  bool failSecond = true, dropReply = false;
  final draft = RemoteSessionModel.fromJson({
    'id': 'draft',
    'pendingFirstTurn': true,
  });
  final activated = RemoteSessionModel.fromJson({'id': 'draft'});
  @override
  dynamic noSuchMethod(Invocation invocation) {
    final args = invocation.namedArguments;
    if (invocation.memberName == #createSession &&
        args[#deferFirstTurn] == true) {
      requests.add(args[#clientRequestId] as String);
      expect(args[#prompt], '');
      expect(args[#hasAttachments], true);
      return Future.value(draft);
    }
    if (invocation.memberName == #uploadSessionAttachments) {
      final name =
          (args[#files] as List<PendingSessionAttachmentModel>).single.name;
      uploads.add(name);
      if (failSecond && name == 'b.png') throw Exception('offline');
      return Future.value([
        SessionAttachmentModel.fromJson({'id': name}),
      ]);
    }
    if (invocation.memberName == #continueSession) {
      expect(args[#sessionId], 'draft');
      expect(
        (args[#attachments] as List<SessionAttachmentModel>).first.id,
        uploads.first,
      );
      sent.add(args[#prompt] as String);
      if (dropReply) throw TimeoutException('offline');
      return Future.value(activated);
    }
    if (invocation.memberName == #fetchSession) return Future.value(activated);
    if (invocation.memberName == #deleteSession) {
      deleted.add(args[#sessionId] as String);
      return Future<void>.value();
    }
    if (invocation.memberName != #createSession) {
      return super.noSuchMethod(invocation);
    }
    calls++;
    expect(invocation.namedArguments[#providerConfigId], 'p');
    expect(invocation.namedArguments[#prompt], '测试');
    return result.future;
  }
}

void main() {
  const config = AuthConfig(
    baseUrl: 'http://localhost',
    username: 'u',
    token: '',
  );
  const provider = SessionProviderSelection(
    provider: 'codex',
    providerConfigId: 'p',
    label: 'p',
  );
  const roots = WorkspaceRootsModel(
    roots: ['/work', '/work'],
    defaultRoot: '/work',
  );
  final session = RemoteSessionModel.fromJson({'id': 's'});
  late _Api api;
  late SessionCreationController c;
  late LocalStorageService storage;
  late bool active;
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    active = true;
    api = _Api();
    storage = LocalStorageService();
    c = SessionCreationController(
      api: api,
      namespaceId: 'n',
      config: config,
      storageService: storage,
      agentProviderRepository: AgentProviderRepository(api: api),
      isCurrent: () => active,
    );
  });
  const images = [
    PendingSessionAttachmentModel(name: 'a.png', path: '/a', size: 2),
    PendingSessionAttachmentModel(name: 'b.png', path: '/b', size: 2),
  ];
  testWidgets('草稿文件芯片可查看文件名并移除', (tester) async {
    addTearDown(c.dispose);
    c.attachments.addAttachments(const [
      PendingSessionAttachmentModel(name: 'spec.md', path: '/spec.md', size: 3),
    ]);
    await tester.pumpWidget(
      MaterialApp(home: Scaffold(body: DraftAttachmentStrip(c))),
    );
    expect(find.textContaining('spec.md'), findsOneWidget);
    await tester.tap(find.byIcon(Icons.close_rounded));
    expect(c.attachments.pendingAttachments, isEmpty);
  });
  test('日常助手首条纯文件不补正文', () async {
    addTearDown(c.dispose);
    api.roots.complete(roots);
    await c.ensureCreationMetadataLoaded();
    c.selectSessionType(SessionType.assistant);
    c.selectSessionProvider(
      SessionProviderSelection(
        provider: 'codex',
        providerConfigId: 'p',
        label: 'p',
        defaultModel: 'test-model',
        capabilities: ProviderCapabilitiesModel.fallback(
          sessionProvider: 'codex',
        ),
      ),
    );
    c.attachments.addAttachments(const [
      PendingSessionAttachmentModel(name: 'spec.md', path: '/spec.md', size: 3),
    ]);
    final created = <RemoteSessionModel>[];
    await c.createSession('', created.add);
    expect(c.creatingAssistantSession, isTrue);
    expect(c.error, isNull);
    expect(api.uploads, ['spec.md']);
    expect(api.sent, ['']);
    expect(created.single.id, 'draft');
  });
  test('纯图失败保留附件和请求号，仅补传失败项，成功清空', () async {
    addTearDown(c.dispose);
    final created = <RemoteSessionModel>[];
    c.selectSessionProvider(provider);
    c.attachments.addAttachments(images);
    await c.createSession('', created.add);
    expect(c.attachments.pendingAttachments, images);
    expect(c.error, isNotNull);
    expect(created, isEmpty);
    api.failSecond = false;
    await c.createSession('', created.add);
    expect(api.requests.toSet(), hasLength(1));
    expect(api.uploads, ['a.png', 'b.png', 'b.png']);
    expect(api.sent, ['']);
    expect(created.single.id, 'draft');
    expect(c.attachments.pendingAttachments, isEmpty);
    expect(api.deleted, isEmpty);
  });
  test('切目录删除暂存保留图片，放弃后清空', () async {
    addTearDown(c.dispose);
    c.selectSessionProvider(provider);
    c.attachments.addAttachments(images);
    await c.createSession('描述', (_) => fail('不应成功'));
    c.chooseWorkspace('/other');
    expect(api.deleted, ['draft']);
    expect(c.attachments.pendingAttachments, images);
    c.abandonAttachments();
    expect(c.attachments.pendingAttachments, isEmpty);
  });
  test('图文激活完成后丢失回包，重试不重复发送', () async {
    addTearDown(c.dispose);
    c.selectSessionProvider(provider);
    c.attachments.addAttachments(images.take(1));
    api.dropReply = true;
    final created = <RemoteSessionModel>[];
    await c.createSession('描述', created.add);
    expect(created, isEmpty);
    await c.createSession('描述', created.add);
    expect(created.single.id, 'draft');
    expect(api.sent, ['描述']);
    expect(api.deleted, isEmpty);
  });
  test('目录去重，加载会话类型和 Provider，用户切换后持久化', () async {
    addTearDown(c.dispose);
    await storage.saveLastSessionType(SessionType.assistant);
    await storage.saveSessionProviderPreference('n', config, 'last');
    api.roots.complete(roots);
    await c.ensureCreationMetadataLoaded();
    expect(c.workspaceRoots, ['/work']);
    expect(c.workspace, '/work');
    expect(c.selectedSessionType, SessionType.assistant);
    expect(c.selectedProviderConfigId, 'last');
    c.selectSessionType(SessionType.development);
    c.selectSessionProvider(provider);
    await Future<void>.delayed(Duration.zero);
    expect(await storage.loadLastSessionType(), SessionType.development);
    expect(await storage.loadSessionProviderPreference('n', config), 'p');
    expect(c.providerSelectionReady, isTrue);
  });
  test('迟到的偏好和根目录不能覆盖手动选择', () async {
    addTearDown(c.dispose);
    await storage.saveLastSessionType(SessionType.assistant);
    final pending = c.ensureCreationMetadataLoaded();
    c.openDraft('/work/child');
    c.selectSessionProvider(provider);
    api.roots.complete(roots);
    await pending;
    expect(c.workspace, '/work/child');
    expect(c.selectedProviderConfigId, 'p');
    expect(c.selectedSessionType, SessionType.development);
  });
  test('无效输入不提交，连点仅创建一次并释放闸门', () async {
    addTearDown(c.dispose);
    final created = <RemoteSessionModel>[];
    c.selectSessionProvider(provider);
    await c.createSession(' ', created.add);
    expect(c.error, isNotEmpty);
    final pending = c.createSession('测试', created.add);
    await c.createSession('测试', created.add);
    expect(c.creating, isTrue);
    expect(api.calls, 1);
    api.result.complete(session);
    await pending;
    expect(created, [session]);
    expect(c.creating, isFalse);
    expect(c.error, isNull);
  });
  test('相同文案重新发起后旧回执只更新列表，保留新草稿', () async {
    addTearDown(c.dispose);
    c.selectSessionProvider(provider);
    final version = c.draftVersion;
    final created = <RemoteSessionModel>[];
    final pending = c.createSession('测试', created.add);
    c.restart(
      RemoteSessionModel.fromJson({
        'id': 'other',
        'workspacePath': '/changed',
        'prompt': '测试',
      }),
    );
    api.result.complete(session);
    await pending;
    expect(created, [session]);
    expect(c.draftVersion, isNot(version));
    expect(c.workspace, '/changed');
    expect(c.sessionCreateDraftInitialized, isTrue);
  });
  test('创建失败保留草稿并解锁', () async {
    addTearDown(c.dispose);
    c.selectSessionProvider(provider);
    final pending = c.createSession('测试', (_) => fail('失败不能跳转'));
    api.result.completeError(Exception('断开'));
    await pending;
    expect(c.error, '断开');
    expect(c.creating, isFalse);
    expect(c.sessionCreateDraftInitialized, isTrue);
  });
  for (final dispose in [false, true]) {
    test(dispose ? '释放后忽略回包' : '切空间后忽略回包', () async {
      c.selectSessionProvider(provider);
      final pending = c.createSession('测试', (_) => fail('已失效'));
      final load = c.loadWorkspaceRoots();
      if (dispose) {
        c.dispose();
      } else {
        active = false;
        addTearDown(c.dispose);
      }
      api.roots.complete(roots);
      api.result.complete(session);
      await Future.wait([pending, load]);
      expect(c.workspaceRoots, isNot(contains('/work')));
    });
  }
}
