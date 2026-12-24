export '../../../services/gateway_api.dart' show GatewayApi;
import 'dart:async';
import 'package:http/http.dart' as http;
import 'package:flutter/foundation.dart';
import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/provider_quota_summary.dart';
import '../../../services/gateway_api.dart';

typedef ProviderQuotaLoader =
    Future<ProviderQuotaSummaryModel> Function(
      AuthConfig config, {
      bool refresh,
      QuotaQuery? query,
    });

class _QuotaRun {
  final done = Completer<void>();
  Timer? timer;
  Completer<void>? request;
  void stop() {
    timer?.cancel();
    if (request?.isCompleted == false) request!.complete();
    if (!done.isCompleted) done.complete();
  }
}

class ProviderQuotaSummaryController extends ChangeNotifier {
  ProviderQuotaSummaryController({
    required this.config,
    GatewayApi gatewayApi = const GatewayApi(),
    ProviderQuotaLoader? loader,
  }) : _loader = loader ?? gatewayApi.fetchProviderQuotaSummary;
  final AuthConfig config;
  final ProviderQuotaLoader _loader;
  ProviderQuotaSummaryModel? summary;
  bool loading = true, refreshing = false, _disposed = false;
  String? error;
  _QuotaRun? _full;
  final _rows = <String, _QuotaRun>{};
  final _deadlines = <String, DateTime>{};
  void _cancel() {
    _full?.stop();
    for (final row in _rows.values) {
      row.stop();
    }
    _rows.clear();
  }

  @override
  void dispose() {
    _disposed = true;
    _cancel();
    super.dispose();
  }

  Future<void> load({bool refresh = false, bool clearPrevious = false}) async {
    if (_disposed) return;
    _cancel();
    if (clearPrevious) {
      summary = null;
      _deadlines.clear();
    }
    loading = true;
    refreshing = refresh;
    error = null;
    final run = _full = _QuotaRun();
    notifyListeners();
    await _read(run, refresh: refresh);
  }

  bool supported(ProviderQuotaSummaryItem item) =>
      summary?.supportsAccountRefresh == true &&
      item.loggedIn != false &&
      item.accountId?.isNotEmpty == true &&
      item.providerId.isNotEmpty &&
      (item.kind == 'rate-limits' || item.kind == 'antigravity');

  DateTime? deadline(String key) => _deadlines[key];
  void _delay(String key, int? ms) {
    if (ms != null && ms > 0) {
      _deadlines[key] = DateTime.now().add(Duration(milliseconds: ms));
    }
  }

  void _replace(ProviderQuotaSummaryItem item) {
    summary = summary?.withItems([
      for (final old in summary!.items)
        if (old.itemKey == item.itemKey) item else old,
    ]);
    notifyListeners();
  }

  Future<void> refreshAccount(ProviderQuotaSummaryItem item) async {
    final key = item.itemKey;
    final current = summary?.items.where((i) => i.itemKey == key).firstOrNull;
    if (_disposed ||
        loading ||
        current == null ||
        !supported(current) ||
        current.refreshing ||
        deadline(key)?.isAfter(DateTime.now()) == true) {
      return;
    }
    _rows[key]?.stop();
    final run = _rows[key] = _QuotaRun();
    _replace(current.display(busy: true));
    await _read(run, refresh: true, target: current);
  }

  Future<void> _read(
    _QuotaRun run, {
    bool refresh = false,
    ProviderQuotaSummaryItem? target,
    String? batch,
    int? after,
    int retry = 0,
    int legacy = 0,
  }) async {
    if (run.done.isCompleted) return;
    try {
      final abort = run.request = Completer<void>();
      final result = await _loader(
        config,
        refresh: refresh,
        query: QuotaQuery(
          target: target,
          batchId: batch,
          after: after,
          abort: abort.future,
        ),
      ).timeout(const Duration(seconds: 20));
      if (run.done.isCompleted) return;
      if (batch != null &&
          (result.batchId != batch ||
              result.revision == null ||
              result.revision! < after!)) {
        throw Exception(AppText.current('读取模型额度失败'));
      }
      final cursor = result.batchId != null && result.revision != null;
      final pending =
          result.pending == true ||
          ((!cursor || result.pending == null) &&
              result.items.any((i) => i.refreshing));
      if (target == null) {
        loading = false;
        refreshing = false;
        final previous = {
          for (final i in summary?.items ?? <ProviderQuotaSummaryItem>[])
            i.itemKey: i,
        };
        final incoming = {for (final i in result.items) i.itemKey: i};
        final values = <ProviderQuotaSummaryItem>[];
        // 批次内按首包顺序显示。单行完成后仍持有该行，直到下次全量查询。
        for (final key in <String>{
          if (batch != null) ...previous.keys,
          ...incoming.keys,
        }) {
          final item = incoming[key];
          if (item == null) continue;
          final old = previous[key];
          if (_rows.containsKey(key) && old != null && item.loggedIn != false) {
            values.add(old);
            continue;
          }
          _delay(key, item.retryAfterMs);
          values.add(
            item.display(
              busy: pending && item.refreshing,
              failure: item.error,
              previous: old,
            ),
          );
        }
        summary = result.withItems(values);
        notifyListeners();
      } else {
        final item = result.items
            .where((i) => i.itemKey == target.itemKey && i.kind == target.kind)
            .firstOrNull;
        if (item != null) {
          _delay(item.itemKey, item.retryAfterMs ?? result.retryAfterMs);
          _replace(
            item.display(busy: pending, failure: item.error, previous: target),
          );
        } else if (!pending || result.items.isNotEmpty) {
          throw Exception(AppText.current('读取模型额度失败'));
        }
      }
      if (!pending || run.done.isCompleted) return;
      // 正常路径立即续接，旧网关没有游标时才延迟补拉一次。
      if (cursor) {
        unawaited(
          _read(
            run,
            target: target,
            batch: result.batchId,
            after: result.revision,
          ),
        );
      } else if (legacy == 0) {
        run.timer = Timer(
          const Duration(milliseconds: 1800),
          () => _read(run, target: target, legacy: 1),
        );
      }
    } catch (e) {
      if (run.done.isCompleted) return;
      if (run.request?.isCompleted == false) run.request!.complete();
      if (batch != null &&
          retry < 2 &&
          (e is TimeoutException || e is http.ClientException)) {
        run.timer = Timer(
          Duration(milliseconds: 500 * (retry + 1)),
          () => _read(
            run,
            target: target,
            batch: batch,
            after: after,
            retry: retry + 1,
          ),
        );
        return;
      }
      run.stop();
      final message = e.toString().replaceFirst('Exception: ', '');
      if (target != null) {
        _replace(target.display(busy: false, failure: message));
      } else {
        loading = false;
        refreshing = false;
        error = message;
        summary = summary?.withItems([
          for (final i in summary!.items)
            if (_rows.containsKey(i.itemKey))
              i
            else
              i.display(busy: false, failure: i.error),
        ]);
        notifyListeners();
      }
    }
  }
}
