import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import '../../../services/hidden_session_batch_deleter.dart';

class HiddenSessionSelectionController extends ChangeNotifier {
  bool _disposed = false;
  bool _managing = false, _expanded = false, _deleting = false;
  Set<String> _ids = {};
  bool contains(String id) => _ids.contains(id);
  bool get managing => _managing;
  bool get expanded => _expanded;
  bool get deleting => _deleting;
  Set<String> get ids => Set.unmodifiable(_ids);

  void toggleExpanded() {
    if (_disposed || _deleting || _confirming) return;
    _expanded = !_expanded;
    notifyListeners();
  }

  void enter([RemoteSessionModel? session]) {
    if (_disposed || _deleting || _confirming) return;
    _managing = true;
    _expanded = true;
    if (session != null && canBatchDeleteHiddenSession(session)) {
      _ids.add(session.id);
    }
    notifyListeners();
  }

  void exit() {
    if (_disposed || _deleting || _confirming || (!_managing && _ids.isEmpty)) {
      return;
    }
    _managing = false;
    _ids.clear();
    notifyListeners();
  }

  void toggle(RemoteSessionModel session) {
    if (_disposed ||
        _deleting ||
        _confirming ||
        !canBatchDeleteHiddenSession(session)) {
      return;
    }
    if (!_ids.add(session.id)) _ids.remove(session.id);
    notifyListeners();
  }

  Set<String> _eligible(Iterable<RemoteSessionModel> sessions) =>
      sessions.where(canBatchDeleteHiddenSession).map((s) => s.id).toSet();
  void toggleAll(Iterable<RemoteSessionModel> sessions) {
    if (_disposed || _deleting || _confirming) return;
    final eligible = _eligible(sessions);
    if (eligible.isEmpty) {
      _clearIds();
      return;
    }
    _ids = eligible.every(_ids.contains) ? {} : eligible;
    notifyListeners();
  }

  Future<HiddenSessionBatchDeleteResult?> deleteSelected({
    required List<RemoteSessionModel> Function() sessions,
    required Future<bool> Function(int) confirm,
    required HiddenSessionDelete deleteSession,
    required VoidCallback onStart,
  }) async {
    if (_disposed || _deleting || _confirming) return null;
    final selected = _ids.intersection(_eligible(sessions()));
    if (selected.isEmpty) {
      _clearIds();
      return null;
    }
    _confirming = true;
    try {
      if (!await confirm(selected.length) || _disposed) return null;
    } finally {
      _confirming = false;
    }
    // 弹窗期间可能收到运行状态更新，只删除仍然可选的已确认项。
    selected.retainAll(_eligible(sessions()));
    if (selected.isEmpty) {
      _clearIds();
      return null;
    }
    _deleting = true;
    try {
      onStart();
      notifyListeners();
      final result = await const HiddenSessionBatchDeleter(
        maxConcurrent: 3,
      ).delete(sessionIds: selected, deleteSession: deleteSession);
      if (_disposed) return null;
      _ids = result.failures.keys.toSet();
      _managing = _ids.isNotEmpty;
      return result;
    } finally {
      _deleting = false;
      if (!_disposed) notifyListeners();
    }
  }

  void _clearIds() {
    _ids.clear();
    notifyListeners();
  }

  bool _confirming = false;
  @override
  void dispose() {
    _disposed = true;
    _ids.clear();
    super.dispose();
  }
}
