import 'dart:async';
import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/gateway_namespace.dart';
import '../../../models/last_active_main_target.dart';
import '../../../models/session_open_request.dart';
import '../../../services/demo/demo_mode_config.dart';
import '../../../services/gateway_namespace_repository.dart';
import '../../../services/local_storage_service.dart';
import '../../../services/session_open_request_service.dart';
import '../../shared/state/target_controller.dart';
import 'package:flutter/widgets.dart';
export '../../../services/local_storage_service.dart'
    show LocalStorageService, CachedSessionListSnapshot;
export '../../../services/gateway_namespace_repository.dart'
    show GatewayNamespaceRepository;
export '../../../services/session_open_request_service.dart'
    show SessionOpenRequestService;
import '../../../di/app_scope.dart';

class AppShellController extends TargetController {
  AppShellController({
    required this.dependencies,
    this.injectedStorage,
    this.injectedRepository,
    this.injectedRequests,
    required this.failure,
    required this.success,
  });
  final AppDependencies dependencies;
  final ValueChanged<String> failure, success;
  bool _started = false;
  bool _bootstrapping = false;
  int _bootstrapRevision = 0;
  SessionOpenRequest? _bootstrapOpenRequest;
  int _targetRevision = 0;
  late final LocalStorageService storageService =
      injectedStorage ?? LocalStorageService();
  late final GatewayNamespaceRepository namespaceRepository =
      injectedRepository ??
      GatewayNamespaceRepository(localStorageService: storageService);
  late final SessionOpenRequestService sessionOpenRequestService =
      injectedRequests ?? dependencies.sessionOpenRequest;
  late Future<AppShellBootstrapState> bootstrapFuture;
  Future<void> _sessionOpenRequestQueue = Future.value();
  StreamSubscription<SessionOpenRequest>? _sessionOpenRequestSubscription;
  String? requestedSessionId;
  String requestedTargetKind = 'session';
  int sessionOpenRequestSequence = 0;

  final LocalStorageService? injectedStorage;
  final GatewayNamespaceRepository? injectedRepository;
  final SessionOpenRequestService? injectedRequests;
  @override
  void onStart() {
    _started = true;
    dependencies.connectionPathTracker.reset();
    DemoModeConfig.registerExitHandler(() {
      if (active) {
        handleNamespaceChanged(null);
      }
    });
    _sessionOpenRequestSubscription = sessionOpenRequestService.requests.listen(
      _enqueueSessionOpenRequest,
    );
    _bootstrapping = true;
    _bootstrapRevision = _targetRevision;
    _bootstrapOpenRequest = null;
    bootstrapFuture = _loadActiveBootstrap();
  }

  @override
  void dispose() {
    if (!active) return;
    if (!_started) {
      super.dispose();
      return;
    }
    DemoModeConfig.registerExitHandler(null);
    DemoModeConfig.setDemoActive(false);
    dependencies.apnsPush.dispose();
    _sessionOpenRequestSubscription?.cancel();
    super.dispose();
  }

  void _startApnsPush(GatewayNamespaceState state, int revision) {
    if (!active || revision != _targetRevision) return;
    unawaited(
      dependencies.apnsPush.start(
        state,
        (request) {
          if (!active) return;
          if (request == null) {
            failure(AppText.current('找不到要打开的空间。'));
            return;
          }
          sessionOpenRequestService.openSession(request);
        },
        onUnbindFailure: () {
          if (active) {
            failure(AppText.current('未能关闭远程提醒，仍可能收到通知。'));
          }
        },
      ),
    );
  }

  Future<AppShellBootstrapState> _loadActiveBootstrap() async {
    final revision = _targetRevision;
    // 与本地空间加载并行等待冷启动深链（超级岛/通知/悬浮窗），
    // 确保首帧挂载 SessionsScreen 前已确定目标，杜绝先闪默认会话再跳转。
    final results = await Future.wait<Object?>([
      namespaceRepository.load(),
      sessionOpenRequestService
          .initialize()
          .timeout(const Duration(milliseconds: 500), onTimeout: () {}),
    ]);
    final state = results[0] as GatewayNamespaceState;
    if (!active || revision != _targetRevision) {
      return const AppShellBootstrapState(namespace: null);
    }

    final initialRequest = _bootstrapOpenRequest;
    _bootstrapping = false;
    _bootstrapOpenRequest = null;
    if (initialRequest != null) {
      try {
        final switchingSpace = state.active?.id != initialRequest.namespaceId;
        final targetNs = switchingSpace
            ? await namespaceRepository.activate(initialRequest.namespaceId)
            : state.active!;
        if (!active || revision != _targetRevision) {
          return const AppShellBootstrapState(namespace: null);
        }
        if (switchingSpace) {
          dependencies.connectionPathTracker.reset();
          if (initialRequest.notifySpaceSwitch) {
            success(AppText.current('已切换至对应节点'));
          }
          unawaited(
            dependencies.p2pTunnel.disconnect(reason: 'session_open_switch'),
          );
        }
        final initialMainTarget = initialRequest.targetKind != 'session'
            ? await storageService.loadLastActiveMainTarget(targetNs.id)
            : null;
        if (!active || revision != _targetRevision) {
          return const AppShellBootstrapState(namespace: null);
        }
        requestedSessionId = initialRequest.sessionId;
        requestedTargetKind = initialRequest.targetKind;
        final nextState = switchingSpace
            ? await namespaceRepository.load()
            : state;
        _startApnsPush(nextState, revision);
        return AppShellBootstrapState(
          namespace: targetNs,
          initialMainTarget: initialMainTarget,
        );
      } catch (_) {
        if (!active || revision != _targetRevision) {
          return const AppShellBootstrapState(namespace: null);
        }
        requestedSessionId = null;
        requestedTargetKind = 'session';
        failure(AppText.current('找不到要打开的空间。'));
      }
    }

    final loaded = await _loadNamespaceBootstrap(state.active);
    _startApnsPush(state, revision);
    return loaded;
  }

  Future<AppShellBootstrapState> _loadNamespaceBootstrap(
    GatewayNamespace? target,
  ) async {
    if (target == null || target.isDemo) {
      return AppShellBootstrapState(namespace: target);
    }
    // 在 AppShell 启动加载期并行预读最近停留主视图与会话缓存，保证进入主壳首帧直达目标页面。
    final results = await Future.wait<Object?>([
      storageService.loadLastActiveMainTarget(target.id),
      storageService.loadCachedSessionList(
        target.config,
        namespaceId: target.id,
      ),
    ]);
    return AppShellBootstrapState(
      namespace: target,
      initialMainTarget: results[0] as LastActiveMainTarget?,
      initialCachedSessionList: results[1] as CachedSessionListSnapshot?,
    );
  }

  void handleLoginSuccess(AuthConfig config) {
    if (!active) return;
    _targetRevision++;
    _bootstrapping = false;
    _bootstrapOpenRequest = null;
    dependencies.connectionPathTracker.reset();
    unawaited(dependencies.p2pTunnel.disconnect(reason: 'login_reset'));
    if (config.isDemo) {
      DemoModeConfig.setDemoActive(true);
      dependencies.demoGateway.reset();
      change(() {
        requestedSessionId = null;
        requestedTargetKind = 'session';
        bootstrapFuture = Future.value(
          AppShellBootstrapState(
            namespace: DemoModeConfig.createDemoNamespace(),
          ),
        );
      });
      return;
    }
    DemoModeConfig.setDemoActive(false);
    change(() {
      requestedSessionId = null;
      requestedTargetKind = 'session';
      bootstrapFuture = namespaceRepository
          .createInitial(config)
          .then(_loadNamespaceBootstrap);
    });
  }

  void handleNamespaceChanged(GatewayNamespace? namespace) {
    if (!active) return;
    _targetRevision++;
    _bootstrapping = false;
    _bootstrapOpenRequest = null;
    dependencies.connectionPathTracker.reset();
    unawaited(dependencies.p2pTunnel.disconnect(reason: 'namespace_changed'));
    if (namespace == null || !namespace.isDemo) {
      DemoModeConfig.setDemoActive(false);
      dependencies.demoGateway.reset();
    } else {
      DemoModeConfig.setDemoActive(true);
    }
    change(() {
      requestedSessionId = null;
      requestedTargetKind = 'session';
      bootstrapFuture = _loadNamespaceBootstrap(namespace);
    });
  }

  void _enqueueSessionOpenRequest(SessionOpenRequest request) {
    final revision = _targetRevision;
    final requestSequence = ++sessionOpenRequestSequence;
    if (_bootstrapping && revision == _bootstrapRevision) {
      _bootstrapOpenRequest = request;
      return;
    }
    // 空间切换会写入活动配置，必须保持点击顺序，避免并发完成顺序反转。
    _sessionOpenRequestQueue = _sessionOpenRequestQueue.then((_) async {
      if (active && revision == _targetRevision) {
        await _handleSessionOpenRequest(request, requestSequence, revision);
      }
    });
  }

  bool _isSameGatewayConfig(AuthConfig left, AuthConfig right) {
    return left.baseUrl == right.baseUrl &&
        left.lanBaseUrl == right.lanBaseUrl &&
        left.connectionMode == right.connectionMode &&
        left.username == right.username &&
        left.token == right.token;
  }

  Future<void> _handleSessionOpenRequest(
    SessionOpenRequest request,
    int requestSequence,
    int revision,
  ) async {
    try {
      final currentBootstrap = await bootstrapFuture;
      final previousNs = currentBootstrap.namespace;
      final switchingSpace = previousNs?.id != request.namespaceId;
      final namespace = await namespaceRepository.activate(request.namespaceId);
      if (!active ||
          revision != _targetRevision ||
          requestSequence != sessionOpenRequestSequence) {
        return;
      }
      final configChanged =
          previousNs != null &&
          !_isSameGatewayConfig(previousNs.config, namespace.config);
      final shouldReplaceBootstrap = switchingSpace || configChanged;
      if (switchingSpace) {
        dependencies.connectionPathTracker.reset();
        if (request.notifySpaceSwitch) {
          success(AppText.current('已切换至对应节点'));
        }
        unawaited(
          dependencies.p2pTunnel.disconnect(reason: 'session_open_switch'),
        );
      }
      if (!shouldReplaceBootstrap) {
        // 同空间且连接配置未变时保留原 bootstrapFuture，避免 FutureBuilder 掉回 waiting 重建整棵 SessionsScreen。
        change(() {
          requestedSessionId = request.sessionId;
          requestedTargetKind = request.targetKind;
        });
        return;
      }
      LastActiveMainTarget? initialMainTarget;
      if (request.targetKind != 'session') {
        initialMainTarget = await storageService.loadLastActiveMainTarget(
          namespace.id,
        );
        if (!active ||
            revision != _targetRevision ||
            requestSequence != sessionOpenRequestSequence) {
          return;
        }
      }
      change(() {
        requestedSessionId = request.sessionId;
        requestedTargetKind = request.targetKind;
        bootstrapFuture = Future.value(
          AppShellBootstrapState(
            namespace: namespace,
            initialMainTarget: initialMainTarget,
          ),
        );
      });
    } catch (_) {
      if (!active ||
          revision != _targetRevision ||
          requestSequence != sessionOpenRequestSequence) {
        return;
      }
      change(() {
        requestedSessionId = null;
        requestedTargetKind = 'session';
      });
      failure(AppText.current('找不到要打开的空间。'));
    }
  }
}

class AppShellBootstrapState {
  const AppShellBootstrapState({
    required this.namespace,
    this.initialMainTarget,
    this.initialCachedSessionList,
  });

  final GatewayNamespace? namespace;
  final LastActiveMainTarget? initialMainTarget;
  final CachedSessionListSnapshot? initialCachedSessionList;
}
