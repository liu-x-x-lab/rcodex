import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../../models/auth_config.dart';
import '../../../models/remote_session.dart';
import '../../../services/gateway_api.dart';

typedef MutationResult = ({
  RemoteSessionModel? session,
  String? error,
  bool deleted,
});

class SessionMutationController extends ChangeNotifier {
  SessionMutationController(this.api, this.config, this.isCurrent);
  final GatewayApi api;
  final AuthConfig config;
  final bool Function() isCurrent;
  bool _disposed = false;
  bool get active => !_disposed && isCurrent();
  bool _busy = false;
  bool _branch = false;
  bool get busy => _busy;
  bool get mutating => _busy && !_branch;
  bool get branchingFromDrawer => _busy && _branch;
  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  Future<MutationResult?> _run(
    Future<RemoteSessionModel?> Function() action, {
    bool branch = false,
    bool delete = false,
  }) async {
    if (!active || busy) return null;
    _busy = true;
    _branch = branch;
    notifyListeners();
    try {
      final updated = await action();
      if (!active || (!delete && updated == null)) return null;
      return (session: updated, error: null, deleted: delete);
    } catch (e) {
      return active
          ? (
              session: null,
              error: e.toString().replaceFirst('Exception: ', ''),
              deleted: false,
            )
          : null;
    } finally {
      _busy = false;
      _branch = false;
      if (active) notifyListeners();
    }
  }

  Future<MutationResult?> branchFromDrawer(
    Future<RemoteSessionModel?> Function() choose,
  ) => _run(choose, branch: true);
  Future<MutationResult?> deleteSession(String id) => _run(() async {
    await api.deleteSession(config, sessionId: id);
    return null;
  }, delete: true);
  Future<MutationResult?> renameSession(String id, String name) => _run(
    () =>
        api.updateSessionDisplayName(config, sessionId: id, displayName: name),
  );
  Future<MutationResult?> hideSession(String id) =>
      _run(() => api.hideSession(config, sessionId: id));
  Future<MutationResult?> unhideSession(String id) =>
      _run(() => api.unhideSession(config, sessionId: id));
  Future<MutationResult?> pinSession(String id) =>
      _run(() => api.pinSession(config, sessionId: id));
  Future<MutationResult?> unpinSession(String id) =>
      _run(() => api.unpinSession(config, sessionId: id));
}
