import 'package:flutter/material.dart';
import '../routing/app_router.dart';
import '../l10n/app_text.dart';
import 'pi_historical_diff.dart';

/// 与历史补丁共用鉴权读取和单页预算，点击前不读取正文。
class SessionContentLink extends StatelessWidget {
  const SessionContentLink({
    super.key,
    required this.contentRef,
    required this.title,
    this.completeContentBuilder,
  });
  final String contentRef;
  final String title;
  final Widget Function(String text)? completeContentBuilder;
  @override
  Widget build(BuildContext context) {
    final scope = context
        .dependOnInheritedWidgetOfExactType<HistoricalDiffScope>();
    if (scope == null) return const SizedBox.shrink();
    return TextButton(
      onPressed: () => AppRouter.pushPage<void>(
        context,
        (_) => PiHistoricalDiffPage(
          contentRef: contentRef,
          path: '',
          load: scope.load,
          title: title,
          isDiff: false,
          completeContentBuilder: completeContentBuilder,
        ),
      ),
      child: Text(context.tr('查看完整内容')),
    );
  }
}
