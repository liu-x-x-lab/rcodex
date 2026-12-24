import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/turn_file_undo.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';

import 'controller_types.dart';

class TurnFileUndoState {
  const TurnFileUndoState({
    this.sessionId,
    this.turnId,
    this.preview,
    this.loading = false,
    this.executing = false,
    this.error,
  });

  final String? sessionId;
  final String? turnId;
  final TurnFileUndoPreview? preview;
  final bool loading;
  final bool executing;
  final Object? error;

  TurnFileUndoState copyWith({
    Object? sessionId = _unchanged,
    Object? turnId = _unchanged,
    Object? preview = _unchanged,
    bool? loading,
    bool? executing,
    Object? error = _unchanged,
  }) {
    return TurnFileUndoState(
      sessionId: identical(sessionId, _unchanged)
          ? this.sessionId
          : sessionId as String?,
      turnId: identical(turnId, _unchanged) ? this.turnId : turnId as String?,
      preview: identical(preview, _unchanged)
          ? this.preview
          : preview as TurnFileUndoPreview?,
      loading: loading ?? this.loading,
      executing: executing ?? this.executing,
      error: identical(error, _unchanged) ? this.error : error,
    );
  }
}

final class TurnFileUndoController {
  TurnFileUndoController({
    required this.api,
    required this.config,
    this.onChanged,
  });

  final GatewayApi api;
  final AuthConfig config;
  final CoreStateListener<TurnFileUndoState>? onChanged;

  TurnFileUndoState _state = const TurnFileUndoState();
  int _generation = 0;
  bool _disposed = false;

  TurnFileUndoState get state => _state;

  Future<TurnFileUndoPreview> load({
    required String sessionId,
    required String turnId,
  }) async {
    final normalizedSessionId = sessionId.trim();
    final normalizedTurnId = turnId.trim();
    if (normalizedSessionId.isEmpty || normalizedTurnId.isEmpty) {
      throw ArgumentError('sessionId 与 turnId 不能为空');
    }
    final generation = ++_generation;
    _setState(
      _state.copyWith(
        sessionId: normalizedSessionId,
        turnId: normalizedTurnId,
        preview: null,
        loading: true,
        error: null,
      ),
    );
    try {
      final preview = await api.fetchTurnFileUndo(
        config,
        sessionId: normalizedSessionId,
        turnId: normalizedTurnId,
      );
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(preview: preview, loading: false));
      }
      return preview;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(loading: false, error: error));
      }
      rethrow;
    }
  }

  Future<TurnFileUndoPreview> execute(TurnFileUndoRequest request) async {
    final sessionId = _state.sessionId;
    final turnId = _state.turnId;
    if (sessionId == null || turnId == null) {
      throw StateError('请先加载要撤销的回合');
    }
    final generation = ++_generation;
    _setState(_state.copyWith(executing: true, error: null));
    try {
      final preview = await api.executeTurnFileUndo(
        config,
        sessionId: sessionId,
        turnId: turnId,
        request: request,
      );
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(preview: preview, executing: false));
      }
      return preview;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(executing: false, error: error));
      }
      rethrow;
    }
  }

  void dispose() {
    _disposed = true;
    _generation += 1;
  }

  bool _isCurrent(int generation) => !_disposed && generation == _generation;

  void _setState(TurnFileUndoState next) {
    if (_disposed) return;
    _state = next;
    onChanged?.call(next);
  }
}

const Object _unchanged = Object();
