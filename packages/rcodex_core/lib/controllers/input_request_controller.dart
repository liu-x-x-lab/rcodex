import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/input_request.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';

import 'controller_types.dart';

const int kMaxInputRequests = 128;

class InputRequestState {
  const InputRequestState({
    this.sessionId,
    this.requests = const [],
    this.loading = false,
    this.resolvingId,
    this.error,
  });

  final String? sessionId;
  final List<InputRequestModel> requests;
  final bool loading;
  final String? resolvingId;
  final Object? error;

  InputRequestState copyWith({
    Object? sessionId = _unchanged,
    List<InputRequestModel>? requests,
    bool? loading,
    Object? resolvingId = _unchanged,
    Object? error = _unchanged,
  }) {
    return InputRequestState(
      sessionId: identical(sessionId, _unchanged)
          ? this.sessionId
          : sessionId as String?,
      requests: requests ?? this.requests,
      loading: loading ?? this.loading,
      resolvingId: identical(resolvingId, _unchanged)
          ? this.resolvingId
          : resolvingId as String?,
      error: identical(error, _unchanged) ? this.error : error,
    );
  }
}

final class InputRequestController {
  InputRequestController({
    required this.api,
    required this.config,
    this.maxRequests = kMaxInputRequests,
    this.onChanged,
  }) : assert(maxRequests > 0 && maxRequests <= kMaxInputRequests);

  final GatewayApi api;
  final AuthConfig config;
  final int maxRequests;
  final CoreStateListener<InputRequestState>? onChanged;

  InputRequestState _state = const InputRequestState();
  int _generation = 0;
  bool _disposed = false;

  InputRequestState get state => _state;

  Future<List<InputRequestModel>> load(
    String sessionId, {
    bool pendingOnly = false,
  }) async {
    final normalizedSessionId = sessionId.trim();
    if (normalizedSessionId.isEmpty) {
      throw ArgumentError.value(sessionId, 'sessionId');
    }
    final generation = ++_generation;
    _setState(
      _state.copyWith(
        sessionId: normalizedSessionId,
        requests: const [],
        loading: true,
        resolvingId: null,
        error: null,
      ),
    );
    try {
      final requests = await api.fetchInputRequests(
        config,
        normalizedSessionId,
        pendingOnly: pendingOnly,
      );
      final bounded = List<InputRequestModel>.unmodifiable(
        requests.take(maxRequests),
      );
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(requests: bounded, loading: false));
      }
      return bounded;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(loading: false, error: error));
      }
      rethrow;
    }
  }

  Future<InputRequestModel> resolve(
    InputRequestModel request, {
    required Map<String, List<String>> answers,
    String? submissionId,
    List<String> skippedQuestionIds = const [],
    bool continueAfterTurn = false,
    bool cancel = false,
  }) async {
    final requestSessionId = request.sessionId.trim();
    final sessionId = requestSessionId.isNotEmpty
        ? requestSessionId
        : _state.sessionId;
    if (sessionId == null || sessionId.isEmpty) {
      throw ArgumentError('InputRequest 缺少有效的 sessionId');
    }
    if (_state.sessionId != null &&
        _state.sessionId!.isNotEmpty &&
        _state.sessionId != sessionId) {
      throw StateError('InputRequest 不属于当前会话');
    }
    final generation = ++_generation;
    _setState(_state.copyWith(resolvingId: request.id, error: null));
    try {
      final resolved = await api.resolveInputRequest(
        config,
        sessionId: sessionId,
        requestId: request.id,
        answers: _copyAnswers(answers),
        submissionId: submissionId,
        skippedQuestionIds: List.unmodifiable(skippedQuestionIds),
        continueAfterTurn: continueAfterTurn,
        cancel: cancel,
      );
      if (_isCurrent(generation)) {
        final byId = <String, InputRequestModel>{
          for (final item in _state.requests) item.id: item,
        };
        byId[resolved.id] = resolved;
        _setState(
          _state.copyWith(
            requests: List<InputRequestModel>.unmodifiable(
              byId.values.take(maxRequests),
            ),
            resolvingId: null,
          ),
        );
      }
      return resolved;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(resolvingId: null, error: error));
      }
      rethrow;
    }
  }

  void observe(InputRequestModel incoming) {
    if (_disposed || incoming.id.isEmpty) return;
    final current = _state.requests.where((item) => item.id == incoming.id);
    final latest = current.isEmpty ? incoming : current.first.latest(incoming);
    final byId = <String, InputRequestModel>{
      for (final item in _state.requests)
        if (item.id != incoming.id) item.id: item,
    };
    byId[latest.id] = latest;
    _setState(
      _state.copyWith(
        requests: List<InputRequestModel>.unmodifiable(
          byId.values.take(maxRequests),
        ),
      ),
    );
  }

  void dispose() {
    _disposed = true;
    _generation += 1;
  }

  bool _isCurrent(int generation) => !_disposed && generation == _generation;

  void _setState(InputRequestState next) {
    if (_disposed) return;
    _state = next;
    onChanged?.call(next);
  }
}

Map<String, List<String>> _copyAnswers(Map<String, List<String>> answers) {
  return Map.unmodifiable({
    for (final entry in answers.entries)
      entry.key: List.unmodifiable(entry.value),
  });
}

const Object _unchanged = Object();
