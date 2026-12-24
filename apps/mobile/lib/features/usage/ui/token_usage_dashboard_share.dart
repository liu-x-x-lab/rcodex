part of '../../../screens/token_usage_dashboard_screen.dart';

extension _DashboardShare on _TokenUsageDashboardScreenState {
  void _openShareSheet() {
    final data = _c.shareData;
    if (data == null) {
      AppToast.show(context, context.tr('当前周期暂无战绩可分享'));
      return;
    }
    final resolvedName =
        widget.displayName ??
        AppScope.read(
          context,
        ).accountProfile.effectiveDisplayNameFor(widget.config);
    unawaited(
      showTokenUsageShareSheet(
        context,
        initialData: data,
        initialPeriod: _c.period,
        displayName: resolvedName,
        shareService: widget.shareService,
        onPeekPeriod: _c.peekPeriod,
        onLoadPeriod: _c.loadPeriod,
      ),
    );
  }
}
