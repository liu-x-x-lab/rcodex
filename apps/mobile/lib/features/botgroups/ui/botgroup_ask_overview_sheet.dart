import 'botgroup_ask_overview_header.dart';
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../utils/app_haptics.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/motion/hold_to_confirm_button.dart';
import '../../../widgets/botgroups/botgroup_ask_user_parser.dart';
import 'botgroup_ask_user_helpers.dart';
import 'botgroup_ask_option_widgets.dart';

/// 弹出「Ask 拍板总览 Sheet」：供滚出视口悬浮条或长按菜单一键打开，
/// 在同一 Sheet 内即可浏览题干、点选方案并直接切换至确认发送，无需来回滚屏。
Future<void> showBotGroupAskOverviewSheet(
  BuildContext context, {
  required String? question,
  required List<String> options,
  String? senderName,
  required BotGroupAskReplyCallback onConfirmReply,
  required ValueChanged<String> onPrefillReply,
  Future<bool> Function()? onDismiss,
}) {
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: AppModalStyle.liveDetailSheetMaxHeightRatio,
    builder: (sheetCtx) => _BotGroupAskOverviewSheetBody(
      question: question,
      options: options,
      senderName: senderName,
      onConfirmReply: onConfirmReply,
      onPrefillReply: onPrefillReply,
      onDismiss: onDismiss,
    ),
  );
}

class _BotGroupAskOverviewSheetBody extends StatefulWidget {
  const _BotGroupAskOverviewSheetBody({
    required this.question,
    required this.options,
    this.senderName,
    required this.onConfirmReply,
    required this.onPrefillReply,
    this.onDismiss,
  });

  final String? question;
  final List<String> options;
  final String? senderName;
  final BotGroupAskReplyCallback onConfirmReply;
  final ValueChanged<String> onPrefillReply;
  final Future<bool> Function()? onDismiss;

  @override
  State<_BotGroupAskOverviewSheetBody> createState() =>
      _BotGroupAskOverviewSheetBodyState();
}

class _BotGroupAskOverviewSheetBodyState
    extends State<_BotGroupAskOverviewSheetBody> {
  final TextEditingController _customController = TextEditingController();
  ParsedAskUserOption? _selected;
  bool _customMode = false;
  bool _submitting = false;
  bool _dismissing = false;
  String? _errorText;

  Future<void> _handleDismiss() async {
    final dismiss = widget.onDismiss;
    if (dismiss == null || _submitting || _dismissing) return;
    AppHaptics.tick();
    setState(() {
      _dismissing = true;
      _errorText = null;
    });
    var ok = false;
    try {
      ok = await dismiss();
    } catch (_) {
      ok = false;
    }
    if (!mounted) return;
    if (ok) {
      Navigator.of(context).pop();
      return;
    }
    setState(() {
      _dismissing = false;
      _errorText = context.tr('忽略拍板失败');
    });
  }

  @override
  void dispose() {
    _customController.dispose();
    super.dispose();
  }

  Future<void> _confirmSelected() async {
    final replyText = _customMode
        ? _customController.text.trim()
        : (_selected != null ? formatBotGroupAskOptionReply(_selected!) : '');
    if (replyText.isEmpty || _submitting) return;
    AppHaptics.action();
    setState(() {
      _submitting = true;
      _errorText = null;
    });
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
    final parsed = parseAskUserDecision(widget.question, widget.options);
    final tokens = context.appThemeTokens;
    final selected = _selected;
    final surface = AskCardSurfaceTokens.resolve(context, tokens);
    final reduceMotion = MediaQuery.maybeDisableAnimationsOf(context) ?? false;

    return PopScope(
      canPop: !_submitting,
      child: Padding(
        key: const ValueKey('botgroup-ask-overview-sheet'),
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            buildAskOverviewHeader(
              context,
              confirming: selected != null || _customMode,
              senderName: widget.senderName,
              onDismiss: widget.onDismiss == null ? null : _handleDismiss,
              submitting: _submitting,
              dismissing: _dismissing,
            ),
            const SizedBox(height: 12),
            Flexible(
              child: SingleChildScrollView(
                child: _customMode
                    ? Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (parsed.prompt.isNotEmpty) ...[
                            Text(
                              parsed.prompt,
                              style: Theme.of(context).textTheme.bodySmall
                                  ?.copyWith(
                                    color: tokens.textSecondary,
                                    height: 1.4,
                                  ),
                            ),
                            const SizedBox(height: 10),
                          ],
                          TextField(
                            key: const ValueKey(
                              'botgroup-ask-overview-custom-input',
                            ),
                            controller: _customController,
                            enabled: !_submitting,
                            autofocus: true,
                            minLines: 2,
                            maxLines: 5,
                            decoration: InputDecoration(
                              hintText: context.tr('输入自定义方案或补充意见…'),
                              border: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(10),
                              ),
                              focusedBorder: OutlineInputBorder(
                                borderRadius: BorderRadius.circular(10),
                                borderSide: BorderSide(
                                  color: tokens.primary,
                                  width: 1.5,
                                ),
                              ),
                            ),
                            onChanged: (_) => setState(() {}),
                          ),
                        ],
                      )
                    : selected != null
                    ? Container(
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
                                selected.key,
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
                                selected.label,
                                style: Theme.of(
                                  context,
                                ).textTheme.bodyMedium?.copyWith(height: 1.45),
                              ),
                            ),
                          ],
                        ),
                      )
                    : Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          if (parsed.prompt.isNotEmpty) ...[
                            Text(
                              parsed.prompt,
                              style: Theme.of(
                                context,
                              ).textTheme.bodyMedium?.copyWith(height: 1.45),
                            ),
                            const SizedBox(height: 12),
                          ],
                          for (
                            var i = 0;
                            i < parsed.options.length;
                            i += 1
                          ) ...[
                            if (i > 0) const SizedBox(height: 8),
                            AskOptionTile(
                              option: parsed.options[i],
                              display: parseAskOptionDisplay(
                                parsed.options[i].label,
                              ),
                              interactive: parsed.interactiveChoices,
                              resolved: false,
                              selected: selected?.key == parsed.options[i].key,
                              disabled: _submitting,
                              surface: surface,
                              reduceMotion: reduceMotion,
                              onTap: () => setState(() {
                                _selected = parsed.options[i];
                                _errorText = null;
                              }),
                            ),
                          ],
                          if (parsed.options.isNotEmpty)
                            const SizedBox(height: 8),
                          AskCustomInputSection(
                            expanded: false,
                            submitting: _submitting,
                            disabled: _submitting,
                            controller: _customController,
                            errorText: null,
                            surface: surface,
                            onToggleExpand: () => setState(() {
                              _customMode = true;
                              _selected = null;
                              _errorText = null;
                            }),
                            onChanged: () {},
                            onSubmit: _confirmSelected,
                          ),
                        ],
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
            if (_customMode) ...[
              const SizedBox(height: 14),
              SizedBox(
                width: double.infinity,
                height: 48,
                child: FilledButton(
                  key: const ValueKey('botgroup-ask-overview-custom-send-btn'),
                  onPressed:
                      (_submitting || _customController.text.trim().isEmpty)
                      ? null
                      : _confirmSelected,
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
                  onPressed: _submitting
                      ? null
                      : () => setState(() {
                          _customMode = false;
                          _errorText = null;
                        }),
                  child: Text(context.tr('返回选项列表')),
                ),
              ),
            ] else if (selected != null) ...[
              const SizedBox(height: 16),
              if (isHighRiskAskOption(selected.label))
                HoldToConfirmButton(
                  label: context.tr('长按确认执行'),
                  icon: Icons.rocket_launch_outlined,
                  submitting: _submitting,
                  hasError: _errorText != null,
                  accentColor: tokens.warning,
                  minHeight: 48,
                  expandWidth: true,
                  onConfirmed: _confirmSelected,
                )
              else
                SizedBox(
                  width: double.infinity,
                  height: 48,
                  child: FilledButton(
                    onPressed: _submitting ? null : _confirmSelected,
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
              Row(
                children: [
                  Expanded(
                    child: SizedBox(
                      height: 44,
                      child: OutlinedButton(
                        onPressed: _submitting
                            ? null
                            : () => setState(() {
                                _selected = null;
                                _errorText = null;
                              }),
                        child: Text(context.tr('重选方案')),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: SizedBox(
                      height: 44,
                      child: OutlinedButton(
                        onPressed: _submitting
                            ? null
                            : () {
                                Navigator.of(context).pop();
                                widget.onPrefillReply(
                                  '${formatBotGroupAskOptionReply(selected)}\n',
                                );
                              },
                        child: Text(context.tr('填入补充')),
                      ),
                    ),
                  ),
                ],
              ),
            ] else if (!parsed.interactiveChoices) ...[
              const SizedBox(height: 14),
              SizedBox(
                width: double.infinity,
                height: 44,
                child: FilledButton.tonalIcon(
                  onPressed: () {
                    Navigator.of(context).pop();
                    widget.onPrefillReply(formatBotGroupAskTemplate(parsed));
                  },
                  icon: const Icon(Icons.edit_note_rounded, size: 18),
                  label: Text(context.tr('填入模板去回复')),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
