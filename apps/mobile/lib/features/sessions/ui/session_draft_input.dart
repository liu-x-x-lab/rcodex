import 'package:flutter/material.dart';
import '../../../di/app_scope.dart';
import '../state/session_creation_controller.dart';
import 'session_draft_attachments.dart';
import '../../../theme/app_composer_theme.dart';
import '../../../theme/app_system_ui.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/session_input_mode_aura.dart';
import '../../../l10n/app_text.dart';

Widget sessionDraftInput(
  BuildContext context, {
  SessionCreationController? creation,
  required bool compact,
  required bool elevated,
  required bool fastModeActive,
  required bool ultraModeActive,
  required bool canSubmit,
  required bool creating,
  required bool assistant,
  required TextEditingController controller,
  required FocusNode focus,
  required VoidCallback refresh,
  required VoidCallback dismiss,
  required VoidCallback submit,
}) {
  final visibleHeight = AppViewportHeight.of(context);
  final colorScheme = Theme.of(context).colorScheme;
  final tokens = context.appThemeTokens;
  final composerTheme = Theme.of(context).extension<AppComposerTheme>();
  final composerRadius = BorderRadius.circular(compact ? 24 : 28);
  final appearance = AppScope.maybeOf(context)?.appearanceSettings;
  Widget buildInput(bool enterToSend) => Container(
    padding: EdgeInsets.all(compact ? 3 : 4),
    decoration:
        composerTheme?.decorationFor(hasFocus: focus.hasFocus) ??
        BoxDecoration(
          color: tokens.surface,
          borderRadius: composerRadius,
          boxShadow: [
            BoxShadow(
              color: tokens.primary.withValues(alpha: canSubmit ? 0.1 : 0.05),
              blurRadius: 22,
              offset: const Offset(0, 10),
            ),
          ],
          border: Border.all(
            color: tokens.primary.withValues(alpha: canSubmit ? 0.08 : 0.05),
          ),
        ),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (creation != null &&
            creation.attachments.pendingAttachments.isNotEmpty)
          DraftAttachmentStrip(creation),
        Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            if (creation != null) DraftAttachmentButton(creation),
            Expanded(
              child: ConstrainedBox(
                constraints: BoxConstraints(minHeight: compact ? 44 : 52),
                child: Align(
                  alignment: Alignment.centerLeft,
                  heightFactor: 1.0,
                  child: TextField(
                    key: const ValueKey('session-create-prompt'),
                    controller: controller,
                    focusNode: focus,
                    enabled: !creating,
                    // 只改变空输入的默认行数，保留草稿页造型、换行和八行扩展。
                    minLines: 1,
                    // 单行会让系统回车结束编辑，横屏也保留多行语义。
                    maxLines: visibleHeight < 460
                        ? 2
                        : elevated
                        ? (compact ? 2 : 3)
                        : 8,
                    // 单行时在右侧圆钮高度内纵向居中，多行再自然向下撑高。
                    textAlignVertical: TextAlignVertical.center,
                    keyboardType: enterToSend
                        ? TextInputType.text
                        : TextInputType.multiline,
                    textInputAction: enterToSend
                        ? TextInputAction.send
                        : TextInputAction.newline,
                    // 保留组词范围，避免系统完成编辑先清空选词状态。
                    onEditingComplete: enterToSend ? () {} : null,
                    onSubmitted: !enterToSend
                        ? null
                        : (_) {
                            final value = controller.value;
                            if (!canSubmit ||
                                creating ||
                                (value.text.trim().isEmpty &&
                                    (creation
                                            ?.attachments
                                            .pendingAttachments
                                            .isEmpty ??
                                        true))) {
                              return;
                            }
                            if (value.composing.isValid &&
                                !value.composing.isCollapsed) {
                              return;
                            }
                            submit();
                          },
                    onChanged: (_) => refresh(),
                    onTapOutside: (_) => dismiss(),
                    decoration: InputDecoration(
                      isDense: true,
                      hintText: context.tr(
                        assistant ? '想聊点什么？' : '描述一下你现在要做什么',
                      ),
                      hintMaxLines: 1,
                      border: InputBorder.none,
                      // 首页与会话页都由外层表面绘制聚焦边框。
                      focusedBorder: composerTheme == null
                          ? null
                          : InputBorder.none,
                      fillColor: composerTheme == null
                          ? null
                          : Colors.transparent,
                      hintStyle: Theme.of(context).textTheme.bodyMedium
                          ?.copyWith(color: colorScheme.onSurfaceVariant),
                      contentPadding: EdgeInsets.fromLTRB(
                        16,
                        compact ? 8 : 10,
                        12,
                        compact ? 8 : 10,
                      ),
                    ),
                  ),
                ),
              ),
            ),
            SizedBox(
              width: 44,
              height: compact ? 44 : 52,
              child: (focus.hasFocus || !elevated)
                  ? IconButton(
                      tooltip: context.tr('收起键盘'),
                      onPressed: dismiss,
                      visualDensity: compact
                          ? VisualDensity.compact
                          : VisualDensity.standard,
                      icon: const Icon(Icons.keyboard_hide_rounded),
                    )
                  : const SizedBox.shrink(),
            ),
            SizedBox(
              width: compact ? 44 : 52,
              height: compact ? 44 : 52,
              child: FilledButton(
                key: const ValueKey('session-create-send'),
                onPressed: canSubmit
                    ? () {
                        submit();
                      }
                    : null,
                style: FilledButton.styleFrom(
                  backgroundColor: tokens.primary,
                  foregroundColor: tokens.onDarkAction,
                  padding: EdgeInsets.zero,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(compact ? 20 : 24),
                  ),
                  elevation: 0,
                ),
                child: creating
                    ? SizedBox.square(
                        dimension: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: tokens.onDarkAction,
                        ),
                      )
                    : Icon(
                        Icons.arrow_upward_rounded,
                        size: 20,
                        semanticLabel: context.tr('发送'),
                      ),
              ),
            ),
          ],
        ),
      ],
    ),
  );
  Widget inputBox() => ListenableBuilder(
    listenable: Listenable.merge([appearance]),
    builder: (context, _) {
      final enterToSend = appearance?.enterToSend ?? false;
      return buildInput(enterToSend);
    },
  );
  if (!fastModeActive && !ultraModeActive) {
    return inputBox();
  }
  return Stack(
    children: [
      inputBox(),
      Positioned.fill(
        child: SessionInputModeAura(
          fastEnabled: fastModeActive,
          ultraEnabled: ultraModeActive,
          borderRadius: composerRadius,
        ),
      ),
    ],
  );
}
