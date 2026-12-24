import 'dart:async';
import 'package:flutter/foundation.dart';
import 'session_detail_data.dart';
import 'session_live_sync_controller.dart';
import 'session_detail_cache_coordinator.dart';
import 'session_detail_events.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import '../../../services/remote_session_snapshot_reconciler.dart';

abstract class SessionTurnRecovery extends ChangeNotifier {
  SessionTurnRecovery(this.data, this.live, this.cache);
  final SessionDetailData data;
  final SessionLiveSyncController live;
  final SessionDetailCacheCoordinator cache;
  bool _disposed = false;
  bool get mounted => !_disposed && data.active;
  @protected
  void change(VoidCallback update) {
    if (!mounted) return;
    update();
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  bool submittingPrompt = false;

  bool interruptingTurn = false;
  String? interruptRequestedTurnId;
  bool reconcilingSubmissionSession = false;
  bool get hasPendingInterruptRequest =>
      interruptRequestedTurnId != null &&
      data.session.activeTurnId == interruptRequestedTurnId &&
      isRunningLikeStatus(data.session.status) &&
      data.session.hasActiveTurn;

  bool get showInterruptProgress =>
      interruptingTurn || hasPendingInterruptRequest;

  void syncInterruptRequestState(RemoteSessionModel session) {
    // 中断后仍可能返回同一轮在运行或等审批；轮次变化或离开这些状态才解锁。
    if (interruptRequestedTurnId == null) {
      return;
    }

    final stillSameTurn = session.activeTurnId == interruptRequestedTurnId;
    final stillRunning = isRunningLikeStatus(session.status);
    if (!stillSameTurn || !stillRunning || !session.hasActiveTurn) {
      interruptRequestedTurnId = null;
    }
  }

  bool get interruptRequested => hasPendingInterruptRequest;

  Future<void> reconcileAfterSubmissionFailure() async {
    if (!mounted || reconcilingSubmissionSession) return;
    reconcilingSubmissionSession = true;
    try {
      final activeRefresh = live.activeSessionSyncFuture;
      if (activeRefresh != null) await activeRefresh;
      if (mounted) await _reconcileFailure(interrupt: false);
    } finally {
      reconcilingSubmissionSession = false;
    }
  }

  Future<bool> reconcileAfterInterruptFailure() =>
      _reconcileFailure(interrupt: true);
  Future<bool> _reconcileFailure({required bool interrupt}) async {
    if (!mounted) return false;
    try {
      final session = await data.gatewayApi.fetchSession(
        data.config,
        data.initialSession.id,
      );
      if (!mounted) {
        return false;
      }

      final previousSession = data.session;
      final nextSession = reconcileRemoteSessionSnapshot(
        previousSession,
        session,
      );
      change(() {
        syncInterruptRequestState(nextSession);
        data.session = nextSession;
        data.pending.inputRequestController.updateSessionStatus(
          data.session.status,
        );
      });
      data.onChanged(nextSession);
      data.runtime.syncProviderBindingStateForSession(nextSession);
      if (interrupt) {
        live.scheduleTerminalEventReconcile(previousSession, nextSession);
      }
      playTerminalCueForObservedTransition(
        data.soundCueService,
        previousSession: previousSession,
        nextSession: nextSession,
      );
      live.syncLiveRefreshState();
      data.syncTurnElapsedTimer();
      unawaited(data.syncWakelockState());
      cache.saveDetailCache();
      return isTerminalStatus(nextSession.status);
    } catch (_) {
      return false;
    }
  }
}
