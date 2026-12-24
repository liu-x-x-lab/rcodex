import 'package:flutter/material.dart';

import '../../features/session_detail/state/input_request_access.dart';
import '../../l10n/app_text.dart';
import '../../models/input_request.dart';
import '../../theme/app_settings_style.dart';
import '../../theme/app_theme_tokens.dart';

class InputRequestScope
    extends InheritedNotifier<InputRequestInteractionController> {
  const InputRequestScope({
    super.key,
    required InputRequestInteractionController controller,
    required this.onOpen,
    required super.child,
  }) : super(notifier: controller);
  final ValueChanged<InputRequestModel> onOpen;
  static InputRequestScope? maybeOf(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<InputRequestScope>();
}

String inputRequestStatusLabel(InputRequestModel request) =>
    AppText.current(switch (request.status) {
      'pending' => '待回答',
      'sending' => '正在确认发送',
      'uncertain' => '发送结果待确认',
      'submitted' => '已回答',
      'expired' => '本轮已结束',
      _ => '已关闭',
    });

class InputRequestCard extends StatelessWidget {
  const InputRequestCard({
    super.key,
    required this.request,
    this.actorName,
    this.margin = const EdgeInsets.only(right: 8),
  });
  final InputRequestModel request;
  final String? actorName;
  final EdgeInsetsGeometry margin;

  @override
  Widget build(BuildContext context) {
    final scope = InputRequestScope.maybeOf(context);
    final current = scope?.notifier?.current(request) ?? request;
    final tokens = context.appThemeTokens;
    void open() {
      if (scope == null) return;
      final latest = scope.notifier!.current(current);
      if (current.isPending && !latest.isPending) return;
      scope.onOpen(latest);
    }

    final statusText = inputRequestStatusLabel(current);
    final titleText = (actorName != null && actorName!.trim().isNotEmpty)
        ? '${actorName!.trim()} · $statusText'
        : statusText;
    final largeText = MediaQuery.textScalerOf(context).scale(14) > 20;
    final button = current.isPending
        ? FilledButton(
            onPressed: open,
            style: FilledButton.styleFrom(
              minimumSize: const Size(48, 40),
              padding: const EdgeInsets.symmetric(horizontal: 14),
              tapTargetSize: MaterialTapTargetSize.padded,
            ),
            child: Text(context.tr('回答问题')),
          )
        : TextButton(
            onPressed: open,
            style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
            child: Text(context.tr(current.canContinue ? '继续回答' : '查看回答')),
          );
    // 与助手消息共用时间线的完整内容宽度，避免卡片按内部文本收缩后被右侧截断。
    return Container(
      width: double.infinity,
      margin: margin,
      child: Material(
        key: ValueKey('input-request-card-${current.id}'),
        color: tokens.surfaceSoft,
        borderRadius: AppSettingsStyle.panelRadius,
        child: InkWell(
          borderRadius: AppSettingsStyle.panelRadius,
          onTap: scope != null && current.isPending ? open : null,
          // 内部按钮保留键盘焦点和读屏操作，整卡只扩展触控区域。
          excludeFromSemantics: true,
          canRequestFocus: false,
          child: Padding(
            padding: EdgeInsets.fromLTRB(12, largeText ? 12 : 4, 12, 12),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(
                      Icons.question_answer_outlined,
                      size: 18,
                      color: tokens.primary,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        titleText,
                        maxLines: largeText ? 2 : 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.labelLarge,
                      ),
                    ),
                    if (scope != null && !largeText) button,
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  current.questions.firstOrNull?.question ?? current.summary,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: Theme.of(context).textTheme.bodyMedium,
                ),
                if (scope != null && largeText) ...[
                  const SizedBox(height: 8),
                  SizedBox(width: double.infinity, child: button),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
