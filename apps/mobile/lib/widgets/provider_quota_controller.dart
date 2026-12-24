import 'dart:async';
import 'package:flutter/material.dart';
import '../l10n/app_text.dart';
import '../models/provider_quota_summary.dart';
import '../features/providers/state/provider_quota_controller.dart'
    hide GatewayApi;
export '../features/providers/state/provider_quota_controller.dart'
    hide GatewayApi;

class QuotaAccountButton extends StatefulWidget {
  const QuotaAccountButton(this.controller, this.item, {super.key});
  final ProviderQuotaSummaryController? controller;
  final ProviderQuotaSummaryItem item;
  @override
  State<QuotaAccountButton> createState() => _QuotaAccountButtonState();
}

class _QuotaAccountButtonState extends State<QuotaAccountButton> {
  Timer? _timer;
  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    final item = widget.item;
    _timer?.cancel();
    if (c == null || !c.supported(item)) return const SizedBox.shrink();
    final ms =
        c.deadline(item.itemKey)?.difference(DateTime.now()).inMilliseconds ??
        0;
    if (ms > 0) {
      _timer = Timer(Duration(milliseconds: ms.clamp(1, 1000)), () {
        if (mounted) setState(() {});
      });
    }
    return IconButton(
      key: ValueKey('quota-refresh-${item.itemKey}'),
      tooltip:
          '${context.tr(item.error == null ? "刷新额度" : "重试")} · ${item.accountLabel ?? item.email ?? item.accountId}',
      onPressed: ms > 0 || item.refreshing || c.loading
          ? null
          : () => c.refreshAccount(item),
      icon: ms > 0
          ? Text(
              '${(ms / 1000).ceil()}s',
              style: Theme.of(context).textTheme.labelSmall,
            )
          : Icon(
              item.refreshing
                  ? Icons.hourglass_top_rounded
                  : Icons.refresh_rounded,
              size: 18,
            ),
    );
  }
}
