import 'package:flutter/material.dart';
import '../../../models/auth_config.dart';
import '../../../models/token_usage_dashboard.dart';
import '../../../services/token_usage_dashboard_service.dart';
import '../../../services/token_usage_poster_share_service.dart';

typedef UsageService = TokenUsageDashboardService;
typedef UsageShareService = TokenUsagePosterShareService;

class TokenUsageDashboardController extends ChangeNotifier {
  TokenUsageDashboardController({
    required this.config,
    required this.namespaceId,
    required this.service,
    required this.onSuccess,
    required this.onError,
  }) {
    dashboard = peekPeriod(period);
    loading = dashboard == null;
  }
  final AuthConfig config;
  final String namespaceId;
  final UsageService service;
  final VoidCallback onSuccess;
  final ValueChanged<String> onError;
  TokenUsageDashboardModel? peekPeriod(TokenUsagePeriod value) =>
      service.peek(namespaceId, config, value);
  Future<TokenUsageDashboardModel> loadPeriod(TokenUsagePeriod value) =>
      service.load(namespaceId, config, value);
  TokenUsageDashboardModel? get shareData =>
      (dashboard?.totalTokens ?? 0) > 0 ? dashboard : null;

  bool _disposed = false;
  bool get _active => !_disposed;
  void change(VoidCallback update) {
    if (!_active) return;
    update();
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }

  TokenUsagePeriod period = TokenUsagePeriod.today;
  TokenUsageDashboardModel? dashboard;
  String? selectedDate;
  DateTime? _nodeToday;
  DateTime get today {
    final now = DateTime.now();
    return _nodeToday ?? DateTime.utc(now.year, now.month, now.day);
  }

  void chooseDay(DateTime day) {
    final diff = today.difference(day).inDays;
    if (diff < 0 || diff > 365) return;
    if (diff < 2) {
      changePeriod(
        diff == 0 ? TokenUsagePeriod.today : TokenUsagePeriod.yesterday,
      );
    } else {
      changePeriod(
        TokenUsagePeriod.date,
        day.toIso8601String().substring(0, 10),
      );
    }
  }

  bool loading = true;
  bool refreshingPricing = false;
  bool periodFallbackNotice = false;
  bool fallbackNoticeDismissed = false;
  String? errorMessage;
  bool detailedTrend = false;
  TokenUsageTrendPointModel? selectedTrendPoint;
  int rankingTab = 0;
  bool efficiencyExpanded = false;
  int _loadGeneration = 0;
  Future<void> load({
    bool forceRefresh = false,
    bool fromInitState = false,
  }) async {
    if (!_active) return;
    final gen = ++_loadGeneration;
    if (!fromInitState && _active) {
      change(() {
        loading = true;
        errorMessage = null;
      });
    }
    try {
      final data = await service.load(
        namespaceId,
        config,
        period,
        selectedDate: selectedDate,
        forceRefresh: forceRefresh,
      );
      if (!_active || gen != _loadGeneration) return;
      change(() {
        dashboard = data;
        period = data.period;
        selectedDate = data.period == TokenUsagePeriod.date
            ? data.selectedDate
            : null;
        // 热力图固定以网关今日收尾，与当前查询周期无关。
        final last = data.dailyActivity?.days.lastOrNull?.date;
        if (last != null) {
          _nodeToday = DateTime.tryParse('${last}T00:00Z') ?? _nodeToday;
        }
        selectedTrendPoint = null;
        loading = false;
        if (data.isPeriodFallback) {
          periodFallbackNotice = true;
          fallbackNoticeDismissed = false;
        }
      });
    } catch (error) {
      if (!_active || gen != _loadGeneration) return;
      change(() {
        loading = false;
        errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> refreshPricing() async {
    if (!_active || refreshingPricing) return;
    change(() => refreshingPricing = true);
    try {
      await service.refreshPricing(config);

      if (!_active) return;
      await load(forceRefresh: true);
      if (!_active) return;

      if (errorMessage != null) {
        onError(errorMessage!);
      } else if (!loading) {
        onSuccess();
      }
    } catch (error) {
      if (!_active) return;
      onError(error.toString().replaceFirst("Exception: ", ""));
    } finally {
      if (_active) change(() => refreshingPricing = false);
    }
  }

  void changePeriod(TokenUsagePeriod value, [String? date]) {
    if (period == value && selectedDate == date) return;
    change(() {
      period = value;
      selectedDate = date;
      dashboard = service.peek(namespaceId, config, value, selectedDate: date);
      loading = true;
      selectedTrendPoint = null;
      errorMessage = null;
      periodFallbackNotice = false;
    });
    load(forceRefresh: true);
  }
}
