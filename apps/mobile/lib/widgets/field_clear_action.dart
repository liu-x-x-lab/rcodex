import 'package:flutter/material.dart';
import '../l10n/app_text.dart';
import '../theme/app_theme_tokens.dart';
import 'app_toast.dart';

class FieldClearAction extends StatelessWidget {
  const FieldClearAction(
    this.controller,
    this.focus, {
    super.key,
    this.trailing,
    this.paste,
    this.token = false,
    this.onClear,
    this.enabled = true,
  });
  final TextEditingController controller;
  final FocusNode focus;
  final Widget? trailing, paste;
  final bool token, enabled;
  final VoidCallback? onClear;

  void _clear(BuildContext context) {
    final saved = controller.value;
    controller.clear();
    onClear?.call();
    focus.requestFocus();
    if (token && saved.text.length >= 16) {
      AppToast.show(
        context,
        context.tr('已清空'),
        duration: const Duration(milliseconds: 2500),
        actionLabel: context.tr('撤销'),
        onAction: () {
          // 切换表单或用户已继续输入时绝不覆盖新值。
          if (!context.mounted ||
              focus.context == null ||
              controller.text.isNotEmpty) {
            return;
          }
          controller.value = saved;
          focus.requestFocus();
        },
      );
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([focus, controller]),
    builder: (context, _) {
      final clear = enabled && focus.hasFocus && controller.text.isNotEmpty;
      return Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (clear)
            SizedBox.square(
              dimension: 44,
              child: IconButton(
                tooltip: context.tr('清空'),
                onPressed: () => _clear(context),
                icon: Icon(
                  Icons.cancel_rounded,
                  size: 17,
                  color: context.appThemeTokens.textMuted,
                ),
              ),
            )
          else if (controller.text.isEmpty && paste != null)
            paste!,
          if (trailing != null)
            Stack(
              alignment: Alignment.centerLeft,
              children: [
                trailing!,
                if (clear)
                  IgnorePointer(
                    child: Container(
                      width: 1,
                      height: 16,
                      margin: const EdgeInsets.only(left: 2),
                      color: context.appThemeTokens.textMuted.withValues(
                        alpha: .2,
                      ),
                    ),
                  ),
              ],
            ),
        ],
      );
    },
  );
}
