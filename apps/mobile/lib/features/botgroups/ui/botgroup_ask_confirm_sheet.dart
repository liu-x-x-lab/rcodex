import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../utils/app_haptics.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/motion/hold_to_confirm_button.dart';
import '../../../widgets/botgroups/botgroup_ask_user_parser.dart';
import 'botgroup_ask_user_helpers.dart';

/// 弹出「拍板确认轻面板」：二次确认后发送，或填入输入框补充说明，避免手机误触直发。
Future<void> showBotGroupAskConfirmSheet(
  BuildContext context, {
  required ParsedAskUserOption option,
  String? senderName,
  required BotGroupAskReplyCallback onConfirmReply,
  required ValueChanged<String> onPrefillReply,
}) {
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: AppModalStyle.liveDetailSheetMaxHeightRatio,
    builder: (sheetCtx) => _BotGroupAskConfirmSheetBody(
      option: option,
      senderName: senderName,
      onConfirmReply: onConfirmReply,
      onPrefillReply: onPrefillReply,
    ),
  );
}

class _BotGroupAskConfirmSheetBody extends StatefulWidget {
  const _BotGroupAskConfirmSheetBody({
    required this.option,
    this.senderName,
    required this.onConfirmReply,
    required this.onPrefillReply,
  });

  final ParsedAskUserOption option;
  final String? senderName;
  final BotGroupAskReplyCallback onConfirmReply;
  final ValueChanged<String> onPrefillReply;

  @override
  State<_BotGroupAskConfirmSheetBody> createState() =>
      _BotGroupAskConfirmSheetBodyState();
}

class _BotGroupAskConfirmSheetBodyState
    extends State<_BotGroupAskConfirmSheetBody> {
  bool _submitting = false;
  String? _errorText;

  Future<void> _handleConfirm() async {
    if (_submitting) return;
    AppHaptics.action();
    setState(() {
      _submitting = true;
      _errorText = null;
    });
    final replyText = formatBotGroupAskOptionReply(widget.option);
    bool ok = false;
    try {
      ok = await widget.onConfirmReply(replyText);
    } catch (_) {
      ok = false;
    }
    if (!mounted) return;
    if (ok) {
      Navigator.of(context).pop();
      return;
    }
    setState(() {
      _submitting = false;
      _errorText = context.tr('发送失败，请重试或填入输入框手动发送');
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final replyPreview = formatBotGroupAskOptionReply(widget.option);

    return PopScope(
      canPop: !_submitting,
      child: Padding(
        key: const ValueKey('botgroup-ask-confirm-sheet'),
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(
                    Icons.help_outline_rounded,
                    size: 18,
                    color: tokens.warning,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      context.tr('确认拍板方案'),
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  if (widget.senderName != null &&
                      widget.senderName!.trim().isNotEmpty)
                    Text(
                      widget.senderName!.trim(),
                      style: Theme.of(context).textTheme.labelMedium?.copyWith(
                        color: tokens.textMuted,
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 12),
              ConstrainedBox(
                constraints: BoxConstraints(
                  maxHeight: MediaQuery.sizeOf(context).height * 0.35,
                ),
                child: SingleChildScrollView(
                  child: Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: tokens.primarySoft.withValues(alpha: 0.36),
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                        color: tokens.primary.withValues(alpha: 0.38),
                      ),
                    ),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Container(
                          width: 24,
                          height: 24,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: tokens.primarySoft,
                            shape: BoxShape.circle,
                          ),
                          child: Text(
                            widget.option.key,
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(
                                  color: tokens.primary,
                                  fontWeight: FontWeight.w700,
                                ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            widget.option.label,
                            style: Theme.of(
                              context,
                            ).textTheme.bodyMedium?.copyWith(height: 1.45),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              if (_errorText != null) ...[
                const SizedBox(height: 10),
                Text(
                  _errorText!,
                  style: Theme.of(
                    context,
                  ).textTheme.labelSmall?.copyWith(color: tokens.danger),
                ),
              ],
              const SizedBox(height: 16),
              if (isHighRiskAskOption(widget.option.label))
                HoldToConfirmButton(
                  key: const ValueKey('botgroup-ask-confirm-send-btn'),
                  label: context.tr('长按确认执行'),
                  icon: Icons.rocket_launch_outlined,
                  submitting: _submitting,
                  hasError: _errorText != null,
                  accentColor: tokens.warning,
                  minHeight: 48,
                  expandWidth: true,
                  onConfirmed: _handleConfirm,
                )
              else
                SizedBox(
                  width: double.infinity,
                  height: 48,
                  child: FilledButton(
                    key: const ValueKey('botgroup-ask-confirm-send-btn'),
                    onPressed: _submitting ? null : _handleConfirm,
                    child: _submitting
                        ? const SizedBox.square(
                            dimension: 18,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : Text(context.tr('确认并发送')),
                  ),
                ),
              const SizedBox(height: 8),
              SizedBox(
                width: double.infinity,
                height: 44,
                child: OutlinedButton(
                  key: const ValueKey('botgroup-ask-confirm-prefill-btn'),
                  onPressed: _submitting
                      ? null
                      : () {
                          Navigator.of(context).pop();
                          widget.onPrefillReply('$replyPreview\n');
                        },
                  child: Text(context.tr('填入输入框补充')),
                ),
              ),
              const SizedBox(height: 10),
              Center(
                child: Text(
                  context.tr('轻点空白处或下滑取消'),
                  style: Theme.of(
                    context,
                  ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
