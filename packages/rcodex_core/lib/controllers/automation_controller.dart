import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/schedule_configuration.dart';
import 'package:rcodex_protocol/models/schedule_draft.dart';
import 'package:rcodex_protocol/services/gateway_api.dart';

import 'controller_types.dart';

const int kMaxAutomationDrafts = 20;

class AutomationState {
  const AutomationState({
    this.sessionId,
    this.drafts = const [],
    this.configuration,
    this.loading = false,
    this.saving = false,
    this.error,
  });

  final String? sessionId;
  final List<ScheduleDraftModel> drafts;
  final ScheduleConfigurationData? configuration;
  final bool loading;
  final bool saving;
  final Object? error;

  AutomationState copyWith({
    Object? sessionId = _unchanged,
    List<ScheduleDraftModel>? drafts,
    Object? configuration = _unchanged,
    bool? loading,
    bool? saving,
    Object? error = _unchanged,
  }) {
    return AutomationState(
      sessionId: identical(sessionId, _unchanged)
          ? this.sessionId
          : sessionId as String?,
      drafts: drafts ?? this.drafts,
      configuration: identical(configuration, _unchanged)
          ? this.configuration
          : configuration as ScheduleConfigurationData?,
      loading: loading ?? this.loading,
      saving: saving ?? this.saving,
      error: identical(error, _unchanged) ? this.error : error,
    );
  }
}

final class AutomationController {
  AutomationController({
    required this.api,
    required this.config,
    this.maxDrafts = kMaxAutomationDrafts,
    this.onChanged,
  }) : assert(maxDrafts > 0 && maxDrafts <= kMaxAutomationDrafts);

  final GatewayApi api;
  final AuthConfig config;
  final int maxDrafts;
  final CoreStateListener<AutomationState>? onChanged;

  AutomationState _state = const AutomationState();
  int _generation = 0;
  bool _disposed = false;

  AutomationState get state => _state;

  Future<List<ScheduleDraftModel>> loadPending(String sessionId) async {
    final normalizedSessionId = sessionId.trim();
    if (normalizedSessionId.isEmpty) {
      throw ArgumentError.value(sessionId, 'sessionId');
    }
    final generation = ++_generation;
    _setState(
      _state.copyWith(
        sessionId: normalizedSessionId,
        loading: true,
        error: null,
      ),
    );
    try {
      final drafts = await api.fetchPendingScheduleDrafts(
        config,
        normalizedSessionId,
        limit: maxDrafts,
      );
      final bounded = List<ScheduleDraftModel>.unmodifiable(
        drafts.take(maxDrafts),
      );
      if (!_isCurrent(generation)) return bounded;
      _setState(_state.copyWith(drafts: bounded, loading: false));
      return bounded;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(loading: false, error: error));
      }
      rethrow;
    }
  }

  Future<ScheduleDraftModel> resolve(
    ScheduleDraftModel draft, {
    required bool confirm,
  }) async {
    final generation = ++_generation;
    _setState(_state.copyWith(saving: true, error: null));
    try {
      final resolved = await api.resolveScheduleDraft(
        config,
        draft: draft,
        confirm: confirm,
      );
      if (_isCurrent(generation)) {
        final nextDrafts = [
          for (final item in _state.drafts)
            if (item.id != resolved.id && item.isPending) item,
        ];
        _setState(
          _state.copyWith(
            drafts: List<ScheduleDraftModel>.unmodifiable(
              nextDrafts.take(maxDrafts),
            ),
            saving: false,
          ),
        );
      }
      return resolved;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(saving: false, error: error));
      }
      rethrow;
    }
  }

  Future<ScheduleConfigurationData> loadConfiguration(
    ScheduleDraftModel draft,
  ) async {
    final generation = ++_generation;
    _setState(_state.copyWith(loading: true, error: null));
    try {
      final configuration = await api.fetchScheduleConfiguration(config, draft);
      if (_isCurrent(generation)) {
        _setState(
          _state.copyWith(configuration: configuration, loading: false),
        );
      }
      return configuration;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(loading: false, error: error));
      }
      rethrow;
    }
  }

  Future<ScheduleDraftModel> saveConfiguration({
    required ScheduleDraftModel draft,
    required Map<String, dynamic> settings,
    int? expectedVersion,
  }) async {
    final generation = ++_generation;
    _setState(_state.copyWith(saving: true, error: null));
    try {
      final updated = await api.saveScheduleConfiguration(
        config,
        draft: draft,
        settings: Map<String, dynamic>.unmodifiable(settings),
        expectedVersion: expectedVersion,
      );
      if (_isCurrent(generation)) {
        final nextDrafts = [
          for (final item in _state.drafts)
            if (item.id == updated.id) updated else item,
        ];
        _setState(
          _state.copyWith(
            drafts: List<ScheduleDraftModel>.unmodifiable(
              nextDrafts.take(maxDrafts),
            ),
            saving: false,
          ),
        );
      }
      return updated;
    } catch (error) {
      if (_isCurrent(generation)) {
        _setState(_state.copyWith(saving: false, error: error));
      }
      rethrow;
    }
  }

  void dispose() {
    _disposed = true;
    _generation += 1;
  }

  bool _isCurrent(int generation) => !_disposed && generation == _generation;

  void _setState(AutomationState next) {
    if (_disposed) return;
    _state = next;
    onChanged?.call(next);
  }
}

const Object _unchanged = Object();
