import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../../models/taskbot.dart';
import '../../../models/botgroup.dart';
import '../../../models/gateway_namespace.dart';
import '../../../models/last_active_main_target.dart';
import '../../../models/remote_session.dart';
import '../../../models/session_startup_policy.dart';
import '../../../services/local_storage_service.dart';
import '../../../services/gateway_api.dart';
import '../../../services/apns_push_service.dart';
import '../../../controllers/session_list_controller.dart';
import './session_preferences_controller.dart';
import './session_creation_controller.dart';
import './sessions_drawer_catalog_controller.dart';
import './drawer_live_activities.dart';

abstract class SessionHomeSelection extends ChangeNotifier {
  SessionHomeSelection({
    required this.api,
    required this.namespace,
    required this.storage,
    required this.liveService,
    required this.prefs,
    required this.creation,
    required this.catalog,
    required this.isCurrent,
  }) {
    sessionListController = SessionListController(
      loadPage: ({required visibility, required limit, cursor}) {
        return api.fetchSessionPage(
          namespace.config,
          visibility: visibility,
          limit: limit,
          cursor: cursor,
        );
      },
    );
  }
  final GatewayApi api;
  final GatewayNamespace namespace;
  final LocalStorageService storage;
  final ApnsPushService liveService;
  final SessionPreferencesController prefs;
  final SessionCreationController creation;
  final SessionsDrawerCatalogController catalog;
  final bool Function() isCurrent;
  bool _disposed = false;
  bool get active => !_disposed && isCurrent();
  @override
  void dispose() {
    _disposed = true;
    sessionListController.reset();
    super.dispose();
  }

  @protected
  void change(VoidCallback update) {
    if (!active) return;
    update();
    notifyListeners();
  }

  late final SessionListController sessionListController;
  bool loading = true;
  String? errorMessage;
  List<RemoteSessionModel> sessions = const [];
  String? selectedSessionId;
  DateTime? lastRefreshAt;
  bool sessionCreateDraftOpen = false;
  TaskBotModel? selectedTaskBot;

  BotGroupModel? selectedBotGroup;

  LastActiveMainTarget? restoringMainTarget;
  void restoreFailed(LastActiveMainTargetKind kind, Object? selected) {
    if (restoringMainTarget?.kind != kind || selected != null) return;
    change(() {
      restoringMainTarget = null;
      _fallbackToDefaultSessionViewOnMissingTarget();
    });
  }

  void fallbackToDefaultAfterFailedOpen() {
    if (selectedTaskBot != null || selectedBotGroup != null) return;
    change(() {
      restoringMainTarget = null;
      _fallbackToDefaultSessionViewOnMissingTarget();
    });
  }

  Future<void> persistMainTarget(
    String namespaceId,
    LastActiveMainTarget target,
  ) async {
    if (namespace.config.isDemo) return;
    await storage.saveLastActiveMainTarget(namespaceId, target);
  }

  Future<void> clearStaleMainTargetIfMatching(
    String namespaceId,
    LastActiveMainTargetKind kind,
    String targetId,
  ) async {
    if (namespace.config.isDemo) return;
    await storage.clearLastActiveMainTargetIfMatching(
      namespaceId,
      kind: kind,
      targetId: targetId,
    );
  }

  void _fallbackToDefaultSessionViewOnMissingTarget() {
    final fallbackSessionId = resolveSelectedSessionId(sessions);
    selectedSessionId = fallbackSessionId;
    if (fallbackSessionId == null && !loading) {
      sessionCreateDraftOpen = true;
      unawaited(creation.ensureCreationMetadataLoaded());
    }
  }

  void botsUpdated(List<TaskBotModel> bots) {
    final namespaceId = namespace.id;
    DrawerLiveActivities(liveService, namespace).botsUpdated(bots);
    if (selectedTaskBot == null &&
        restoringMainTarget?.kind != LastActiveMainTargetKind.taskbot &&
        selectedBotGroup == null) {
      return;
    }
    TaskBotModel? refreshedTarget;
    String? missingTargetId;
    change(() {
      final restoringTargetId =
          restoringMainTarget?.kind == LastActiveMainTargetKind.taskbot
          ? restoringMainTarget!.targetId
          : null;
      final currentId = selectedTaskBot?.id ?? restoringTargetId;
      if (currentId != null) {
        final matched = bots.cast<TaskBotModel?>().firstWhere(
          (item) => item?.id == currentId,
          orElse: () => null,
        );
        selectedTaskBot = matched;
        if (restoringMainTarget?.kind == LastActiveMainTargetKind.taskbot) {
          restoringMainTarget = null;
        }
        if (matched != null) {
          refreshedTarget = matched;
        } else {
          missingTargetId = currentId;
          _fallbackToDefaultSessionViewOnMissingTarget();
        }
      }
    });
    if (refreshedTarget != null) {
      unawaited(
        persistMainTarget(
          namespaceId,
          LastActiveMainTarget.taskbot(refreshedTarget!),
        ),
      );
    } else if (missingTargetId != null) {
      unawaited(
        clearStaleMainTargetIfMatching(
          namespaceId,
          LastActiveMainTargetKind.taskbot,
          missingTargetId!,
        ),
      );
    }
  }

  void groupsUpdated(List<BotGroupModel> groups) {
    final namespaceId = namespace.id;
    DrawerLiveActivities(liveService, namespace).groupsUpdated(groups);
    if (selectedBotGroup == null && _restoringBotGroupId == null) return;
    BotGroupModel? refreshedTarget;
    change(() {
      final restoringTargetId = _restoringBotGroupId;
      final currentId = selectedBotGroup?.id ?? restoringTargetId;
      if (currentId == null) return;
      final matched = catalog.groups.cast<BotGroupModel?>().firstWhere(
        (item) => item?.id == currentId,
        orElse: () => null,
      );
      // 群列表缺项可能是瞬时读取异常，保留当前群快照和持久化目标。
      if (matched != null) {
        selectedBotGroup = matched;
        refreshedTarget = matched;
      }
      if (restoringTargetId != null) {
        restoringMainTarget = null;
        if (selectedBotGroup == null) {
          _fallbackToDefaultSessionViewOnMissingTarget();
        }
      }
    });
    if (refreshedTarget != null) {
      unawaited(
        persistMainTarget(
          namespaceId,
          LastActiveMainTarget.botgroup(refreshedTarget!),
        ),
      );
    }
  }

  String? get _restoringBotGroupId =>
      restoringMainTarget?.kind == LastActiveMainTargetKind.botgroup
      ? restoringMainTarget!.targetId
      : null;

  void handleBotGroupDeleted(String groupId) {
    catalog.removeGroup(groupId);
    final wasActive = (selectedBotGroup?.id ?? _restoringBotGroupId) == groupId;
    change(() {
      if (!wasActive) return;
      restoringMainTarget = null;
      selectedBotGroup = null;
      _fallbackToDefaultSessionViewOnMissingTarget();
    });
    if (!wasActive) return;
    final fallbackSessionId = selectedSessionId;
    if (fallbackSessionId != null) {
      unawaited(
        persistMainTarget(
          namespace.id,
          LastActiveMainTarget.session(fallbackSessionId),
        ),
      );
    } else {
      unawaited(
        clearStaleMainTargetIfMatching(
          namespace.id,
          LastActiveMainTargetKind.botgroup,
          groupId,
        ),
      );
    }
  }

  String? resolveSelectedSessionId(List<RemoteSessionModel> sessions) {
    return resolveStartupSelectedSessionId(
      sessions: sessions,
      currentSelectedSessionId: selectedSessionId,
      lastInteractionAt: prefs.lastSessionInteractionAt,
    );
  }

  Future<void> saveSessionListCache() async {
    if (namespace.config.isDemo) return;
    await storage.saveCachedSessionList(
      namespace.config,
      namespaceId: namespace.id,
      sessions: sessions,
      selectedSessionId: selectedSessionId,
      lastInteractionAt:
          prefs.lastSessionInteractionAt ??
          DateTime.fromMillisecondsSinceEpoch(0),
    );
  }

  RemoteSessionModel? get selectedSession {
    final selectedId = selectedSessionId;
    if (selectedId == null) {
      return null;
    }

    for (final session in sessions) {
      if (session.id == selectedId && !session.isHidden) {
        return session;
      }
    }
    return null;
  }
}
