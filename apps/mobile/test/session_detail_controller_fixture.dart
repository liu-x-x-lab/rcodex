import 'dart:async';
import 'package:remote_vibecoding_mobile/models/session_attachment.dart';

import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_detail_data.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_composer_attachment_controller.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_runtime_config_controller.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_pending_action_controller.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_detail_cache_coordinator.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_live_sync_controller.dart';
import 'package:remote_vibecoding_mobile/models/auth_config.dart';
import 'package:remote_vibecoding_mobile/models/gateway_event.dart';
import 'package:remote_vibecoding_mobile/models/remote_session.dart';
import 'package:remote_vibecoding_mobile/services/agent_provider_repository.dart';
import 'package:remote_vibecoding_mobile/services/gateway_api.dart';
import 'package:remote_vibecoding_mobile/services/gateway_socket.dart';
import 'package:remote_vibecoding_mobile/services/generated_image_cache_service.dart';
import 'package:remote_vibecoding_mobile/services/session_conversation_store.dart';
import 'package:remote_vibecoding_mobile/services/session_detail_cache_service.dart';
import 'package:remote_vibecoding_mobile/services/session_live_event_batcher.dart';
import 'package:remote_vibecoding_mobile/services/session_sync_scheduler.dart';
import 'package:remote_vibecoding_mobile/services/sound_cue_service.dart';

RemoteSessionModel detailSession({String? turn, String id = 's'}) =>
    RemoteSessionModel.fromJson({
      'id': id,
      'provider': 'codex',
      'title': 'test',
      'status': turn == null ? 'completed' : 'running',
      'activeTurnId': turn,
      'lastUpdatedAt': turn == null
          ? '2026-12-19T10:00:00Z'
          : '2026-12-19T09:00:00Z',
    });

class DetailSocket extends Fake implements GatewaySocket {
  final events = StreamController<GatewayEvent>.broadcast();
  final connections = StreamController<bool>.broadcast();
  int binds = 0;
  String? disconnected;
  @override
  bool get isConnected => false;
  @override
  Stream<bool> get connectionState => connections.stream;
  @override
  Stream<GatewayEvent> connect(
    AuthConfig config, {
    String? sessionId,
    bool? includeRaw,
    bool summaryOnly = false,
    String clientType = 'app',
  }) {
    binds++;
    return events.stream;
  }

  @override
  Future<void> disconnectSession(String sessionId) async {
    disconnected = sessionId;
  }
}

class DetailApi extends Fake implements GatewayApi {
  final result = Completer<RemoteSessionModel>();
  final calls = <Invocation>[];
  int reads = 0;
  @override
  Future<RemoteSessionModel> fetchSession(
    AuthConfig config,
    String sessionId,
  ) async {
    reads++;
    return detailSession();
  }

  @override
  dynamic noSuchMethod(Invocation invocation) {
    if (invocation.memberName == #uploadSessionAttachments) {
      calls.add(invocation);
      return Future.value([
        SessionAttachmentModel.fromJson({
          'id': 'file',
          'kind': 'file',
          'originalName': 'spec.md',
        }),
      ]);
    }
    if (!{
      #continueSession,
      #interruptSession,
      #forkSession,
      #updateSessionMemoryMode,
    }.contains(invocation.memberName)) {
      return super.noSuchMethod(invocation);
    }
    calls.add(invocation);
    return result.future;
  }
}

class _SilentSound extends Fake implements SoundCueService {
  @override
  Future<void> playForEvent(GatewayEvent event) async {}
}

class DetailFixture {
  static const config = AuthConfig(
    baseUrl: 'http://localhost',
    username: 'u',
    token: '',
  );
  final socket = DetailSocket();
  final api = DetailApi();
  final changes = <RemoteSessionModel>[];
  final requests = <SessionSyncRequest>[];
  final events = <GatewayEvent>[];
  final store = SessionDetailCacheService();
  bool foreground = true, refresh = false;
  void Function()? onSync;
  Future<bool> Function() loadRaw = () async => false;
  late final data = SessionDetailData(
    namespaceId: 'n',
    config: config,
    initialSession: detailSession(),
    gatewayApi: api,
    conversationStore: SessionConversationStore(),
    pending: SessionPendingActionController(
      api,
      config,
      's',
      onError: (_) {},
      onInteraction: () {},
      scheduleLiveRefreshNow: () {},
      closePendingSheetIfOpen: () {},
      refreshLiveState: () async {},
    ),
    runtime: SessionRuntimeConfigController(
      api,
      AgentProviderRepository(api: api),
      current,
      'n',
      config,
    ),
    attachments: SessionComposerAttachmentController(),
    soundCueService: _SilentSound(),
    onChanged: changes.add,
    onInteraction: () {},
    syncTurnElapsedTimer: () {},
    syncWakelockState: () async {},
    handleMessageListUpdated: ({bool forceScrollToBottom = false}) {},
  )..loading = false;
  RemoteSessionModel current() => data.session;
  late final cache = SessionDetailCacheCoordinator(data, store);
  late final live = SessionLiveSyncController(
    data: data,
    cache: cache,
    socket: socket,
    ownsSocket: false,
    foreground: () => foreground,
    keepRefreshing: () => refresh,
    reconciling: () => false,
    execute: (request, _) async {
      requests.add(request);
      onSync?.call();
    },
    onEvent: events.add,
    loadRaw: () => loadRaw(),
    batcher: SessionLiveEventBatcher(scheduleFlush: (_) {}, onFlush: (_) {}),
    images: GeneratedImageCacheService(),
  );
  void dispose() {
    live.dispose();
    cache.dispose();
    data.pending.dispose();
    data.runtime.dispose();
    data.attachments.dispose();
    data.dispose();
    unawaited(socket.events.close());
    unawaited(socket.connections.close());
  }
}
