import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/importable_thread.dart';
import 'package:rcodex_protocol/models/remote_session.dart';
import 'package:rcodex_protocol/models/session_import_job.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';

import 'controller_types.dart';

class SessionImportState {
  const SessionImportState({
    this.payload,
    this.importingThreadId,
    this.job,
    this.importedSession,
    this.loading = false,
    this.importing = false,
    this.error,
  });

  final ImportableThreadsPayload? payload;
  final String? importingThreadId;
  final SessionImportJobModel? job;
  final RemoteSessionModel? importedSession;
  final bool loading;
  final bool importing;
  final Object? error;

  SessionImportState copyWith({
    Object? payload = _unchanged,
    Object? importingThreadId = _unchanged,
    Object? job = _unchanged,
    Object? importedSession = _unchanged,
    bool? loading,
    bool? importing,
    Object? error = _unchanged,
  }) {
    return SessionImportState(
      payload: identical(payload, _unchanged)
          ? this.payload
          : payload as ImportableThreadsPayload?,
      importingThreadId: identical(importingThreadId, _unchanged)
          ? this.importingThreadId
          : importingThreadId as String?,
      job: identical(job, _unchanged)
          ? this.job
          : job as SessionImportJobModel?,
      importedSession: identical(importedSession, _unchanged)
          ? this.importedSession
          : importedSession as RemoteSessionModel?,
      loading: loading ?? this.loading,
      importing: importing ?? this.importing,
      error: identical(error, _unchanged) ? this.error : error,
    );
  }
}

final class SessionImportController {
  SessionImportController({
    required this.api,
    required this.config,
    this.onChanged,
  });

  final GatewayApi api;
  final AuthConfig config;
  final CoreStateListener<SessionImportState>? onChanged;

  SessionImportState _state = const SessionImportState();
  int _generation = 0;
  bool _disposed = false;

  SessionImportState get state => _state;

  Future<ImportableThreadsPayload> load() async {
    final generation = ++_generation;
    _setState(_state.copyWith(loading: true, error: null));
    try {
      final payload = await api.fetchImportableThreads(config);
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(payload: payload, loading: false));
      }
      return payload;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(loading: false, error: error));
      }
      rethrow;
    }
  }

  Future<RemoteSessionModel> importThread(
    ImportableThreadModel thread, {
    String? title,
    void Function(SessionImportJobModel job)? onProgress,
  }) async {
    final threadId = thread.id.trim();
    if (threadId.isEmpty) throw ArgumentError.value(thread.id, 'thread.id');
    final generation = ++_generation;
    _setState(
      _state.copyWith(
        importingThreadId: threadId,
        job: null,
        importedSession: null,
        importing: true,
        error: null,
      ),
    );
    try {
      final session = await api.importSession(
        config,
        threadId: threadId,
        provider: thread.provider,
        title: title,
        onProgress: (job) {
          onProgress?.call(job);
          if (_isCurrent(generation)) {
            _setState(_state.copyWith(job: job));
          }
        },
      );
      if (_isCurrent(generation)) {
        _setState(
          _state.copyWith(
            importingThreadId: null,
            importedSession: session,
            importing: false,
          ),
        );
      }
      return session;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(
          _state.copyWith(
            importingThreadId: null,
            importing: false,
            error: error,
          ),
        );
      }
      rethrow;
    }
  }

  void dispose() {
    _disposed = true;
    _generation += 1;
  }

  bool _isCurrent(int generation) => !_disposed && generation == _generation;

  void _setState(SessionImportState next) {
    if (_disposed) return;
    _state = next;
    onChanged?.call(next);
  }
}

const Object _unchanged = Object();
