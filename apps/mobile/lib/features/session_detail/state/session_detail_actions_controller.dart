import 'dart:async';
import 'package:flutter/foundation.dart';
import 'session_detail_data.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import '../../../services/remote_session_snapshot_reconciler.dart';

class SessionDetailActionsController extends ChangeNotifier {
  bool _disposed = false;
  bool branchingSession = false;
  bool savingSettings = false;
  bool revertingTurn = false;
  bool searchOpen = false;
  String? searchTargetTimestamp;
  final Set<String> undoneFileTurns = {};
  Timer? _searchHighlightTimer;
  @override
  void dispose() {
    _disposed = true;
    _searchHighlightTimer?.cancel();
    super.dispose();
  }

  Future<void> branchSession({
    required Future<RemoteSessionModel?> Function() choose,
    required bool Function() sameConnection,
    required bool Function() isCurrent,
    required ValueChanged<RemoteSessionModel> changed,
    required Future<void> Function(RemoteSessionModel) open,
    required ValueChanged<String> onError,
  }) async {
    if (_disposed || branchingSession || savingSettings || !isCurrent()) return;
    branchingSession = true;
    notifyListeners();
    try {
      final branch = await choose();
      if (_disposed || branch == null || !sameConnection()) return;
      changed(branch);
      // 后台返回的分支只更新列表，避免抢走用户当前阅读位置。
      if (!_disposed && isCurrent()) await open(branch);
    } catch (e) {
      if (!_disposed && isCurrent()) {
        onError(e.toString().replaceFirst('Exception: ', ''));
      }
    } finally {
      branchingSession = false;
      if (!_disposed) notifyListeners();
    }
  }

  Future<void> saveSettings(
    Future<RemoteSessionModel?> Function() save, {
    required SessionDetailData data,
    required bool rebuild,
    required Future<void> Function(RemoteSessionModel) replace,
    required VoidCallback onSuccess,
    required ValueChanged<String> onError,
  }) async {
    if (_disposed || savingSettings || branchingSession || !data.active) return;
    savingSettings = true;
    data.errorMessage = null;
    notifyListeners();
    try {
      final session = await save();
      if (_disposed || !data.active || session == null) return;
      if (rebuild) {
        // 替换可能保留当前页面，仍需由 finally 解锁后续保存。
        await replace(session);
        return;
      }
      final nextSession = reconcileRemoteSessionSnapshot(data.session, session);
      data.change(() {
        data.session = nextSession;
        data.pending.inputRequestController.updateSessionStatus(
          data.session.status,
        );
      });
      data.onChanged(nextSession);
      data.runtime.syncProviderBindingStateForSession(nextSession);
      data.onInteraction();

      onSuccess();
    } catch (e) {
      if (_disposed || !data.active) return;
      final message = e.toString().replaceFirst('Exception: ', '');
      data.errorMessage = message;
      onError(message);
    } finally {
      savingSettings = false;
      if (!_disposed) notifyListeners();
    }
  }

  Future<void> revertTurnFiles(
    String turnId,
    Future<String?> Function() dialog,
  ) async {
    if (_disposed || revertingTurn) return;
    revertingTurn = true;
    try {
      final state = await dialog();
      if (_disposed || state == null) return;
      if (state == 'undone') {
        undoneFileTurns.add(turnId);
        if (undoneFileTurns.length > 128) {
          undoneFileTurns.remove(undoneFileTurns.first);
        }
      } else if (state == 'ready') {
        undoneFileTurns.remove(turnId);
      }

      notifyListeners();
    } finally {
      revertingTurn = false;
    }
  }

  void openMessageSearch() {
    if (_disposed || searchOpen) return;
    searchOpen = true;
    notifyListeners();
  }

  void closeMessageSearch() {
    if (_disposed || !searchOpen) return;
    searchOpen = false;
    notifyListeners();
  }

  void jumpToSearchHit(String timestamp) {
    if (_disposed) return;
    _searchHighlightTimer?.cancel();
    searchTargetTimestamp = timestamp;
    _searchHighlightTimer = Timer(const Duration(seconds: 4), () {
      if (!_disposed) {
        searchTargetTimestamp = null;
        notifyListeners();
      }
    });
    notifyListeners();
  }
}
