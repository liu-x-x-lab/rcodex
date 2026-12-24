import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../l10n/domains/bot_memory_text.dart';
import 'package:rcodex_protocol/models/botgroup.dart';
import '../../../utils/app_haptics.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/motion/hold_to_confirm_button.dart';
import '../../../widgets/botgroups/botgroup_ask_user_parser.dart';
import '../../../di/app_scope.dart';
import 'botgroup_ask_user_helpers.dart';
import 'botgroup_ask_card_sections.dart';
import 'botgroup_ask_pending_view.dart';

/// 移动端 BOT 群「待你拍板」问答卡片：
/// - 监听聊天壁纸设置服务切换亮/暗×纯色/壁纸四象限半透明质感；
/// - 选项单选高亮、原地双钮确认（「补充说明」+「确认选择方案 X」/高危 0.8s 长按）与低调「自定义回复…」互斥展开；
/// - 已拍板自动折叠为 32dp 透明单行，可展开只读回顾；多子问题保留「填入模板去回复」。
class BotGroupAskUserCard extends StatefulWidget {
  const BotGroupAskUserCard({
    super.key,
    this.question,
    this.options = const [],
    this.senderName,
    this.status,
    required this.resolved,
    this.resolvedSummary,
    this.sending = false,
    this.dismissing = false,
    required this.onConfirmReply,
    required this.onPrefillReply,
    this.onDismiss,
  });

  final String? question;
  final List<String> options;
  final String? senderName;
  final BotGroupAskUserStatus? status;
  final bool resolved;
  final String? resolvedSummary;
  final bool sending;
  final bool dismissing;
  final BotGroupAskReplyCallback onConfirmReply;
  final ValueChanged<String> onPrefillReply;
  final VoidCallback? onDismiss;

  @override
  State<BotGroupAskUserCard> createState() => _BotGroupAskUserCardState();
}

class _BotGroupAskUserCardState extends State<BotGroupAskUserCard> {
  final TextEditingController _customController = TextEditingController();
  String? _selectedKey;
  bool _inlineSubmitting = false;
  String? _inlineError;
  bool _customExpanded = false;
  bool _customSubmitting = false;
  String? _customError;
  bool _resolvedExpanded = false;
  bool _dismissedExpanded = false;
  String? _localResolvedSummary;
  int _contentRevision = 0;
  late List<String> _options;

  @override
  void initState() {
    super.initState();
    // 保留独立快照，父层可能原地更新选项列表。
    _options = List.of(widget.options, growable: false);
  }

  BotGroupAskUserStatus get _effectiveStatus =>
      widget.status ??
      (widget.resolved
          ? BotGroupAskUserStatus.resolved
          : BotGroupAskUserStatus.pending);

  @override
  void didUpdateWidget(covariant BotGroupAskUserCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    final oldStatus =
        oldWidget.status ??
        (oldWidget.resolved
            ? BotGroupAskUserStatus.resolved
            : BotGroupAskUserStatus.pending);
    final nextStatus = _effectiveStatus;
    final questionChanged = oldWidget.question != widget.question;
    final optionsChanged = !listEquals(_options, widget.options);
    if (optionsChanged) {
      _options = List.of(widget.options, growable: false);
    }
    final reopened =
        oldStatus != BotGroupAskUserStatus.pending &&
        nextStatus == BotGroupAskUserStatus.pending;
    if (questionChanged || optionsChanged || reopened) {
      _contentRevision++;
      _localResolvedSummary = null;
    }
    if (oldStatus != nextStatus || questionChanged || optionsChanged) {
      _selectedKey = null;
      _inlineSubmitting = false;
      _inlineError = null;
      // 仅更新选项时保留同一问题下的自定义草稿，选项确认则必须重新选择。
      final keepDraft =
          !questionChanged &&
          oldStatus == nextStatus &&
          nextStatus == BotGroupAskUserStatus.pending;
      if (!keepDraft) {
        _customExpanded = false;
        _customController.clear();
      }
      _customSubmitting = false;
      _customError = null;
      _resolvedExpanded = false;
      _dismissedExpanded = false;
    }
  }

  @override
  void dispose() {
    _customController.dispose();
    super.dispose();
  }

  String _firstLineSummary(String raw) {
    for (final line in raw.split(RegExp(r'\r?\n'))) {
      final cleaned = line
          .trim()
          .replaceFirst(RegExp(r'^[-*•>\s]+'), '')
          .trim();
      if (cleaned.isNotEmpty) return cleaned;
    }
    return '';
  }

  String _buildResolvedSummary(
    BuildContext context,
    ParsedAskUserDecision parsed,
  ) {
    final external = _firstLineSummary(widget.resolvedSummary ?? '');
    if (external.isNotEmpty) return external;
    final local = _firstLineSummary(_localResolvedSummary ?? '');
    if (local.isNotEmpty) return local;
    final promptFirst = _firstLineSummary(parsed.prompt);
    if (promptFirst.isNotEmpty) return promptFirst;
    if (parsed.options.isNotEmpty) return parsed.options.first.label;
    return context.tr('已完成确认');
  }

  Future<void> _submitInlineSelection(ParsedAskUserOption option) async {
    if (_inlineSubmitting ||
        _customSubmitting ||
        widget.sending ||
        widget.dismissing) {
      return;
    }
    final replyText = formatBotGroupAskOptionReply(option);
    AppHaptics.action();
    setState(() {
      _inlineSubmitting = true;
      _inlineError = null;
    });
    final revision = _contentRevision;
    bool ok = false;
    try {
      ok = await widget.onConfirmReply(replyText);
    } catch (_) {
      ok = false;
    }
    if (!mounted || revision != _contentRevision) return;
    if (ok) {
      setState(() {
        _localResolvedSummary = replyText;
        _selectedKey = null;
        _inlineSubmitting = false;
        _inlineError = null;
      });
      return;
    }
    // 失败时保留当前选中项与操作区，方便用户直接重试或补充说明。
    setState(() {
      _inlineSubmitting = false;
      _inlineError = context.tr('发送失败，请重试或补充说明');
    });
  }

  Future<void> _submitCustomReply() async {
    final trimmed = _customController.text.trim();
    if (trimmed.isEmpty ||
        _customSubmitting ||
        _inlineSubmitting ||
        widget.sending ||
        widget.dismissing) {
      return;
    }
    AppHaptics.action();
    setState(() {
      _customSubmitting = true;
      _customError = null;
    });
    final revision = _contentRevision;
    bool ok = false;
    try {
      ok = await widget.onConfirmReply(trimmed);
    } catch (_) {
      ok = false;
    }
    if (!mounted || revision != _contentRevision) return;
    if (ok) {
      _customController.clear();
      setState(() {
        _localResolvedSummary = trimmed;
        _customSubmitting = false;
        _customExpanded = false;
        _selectedKey = null;
      });
      return;
    }
    setState(() {
      _customSubmitting = false;
      _customError = context.tr('发送失败，请重试或填入输入框手动发送');
    });
  }

  @override
  Widget build(BuildContext context) {
    final parsed = parseAskUserDecision(widget.question, widget.options);
    if (parsed.prompt.isEmpty && parsed.options.isEmpty) {
      return const SizedBox.shrink();
    }

    final tokens = context.appThemeTokens;
    final reduceMotion = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    final busy =
        widget.sending ||
        widget.dismissing ||
        _inlineSubmitting ||
        _customSubmitting;
    final status = _effectiveStatus;

    return ListenableBuilder(
      listenable: AppScope.of(context).chatBackgroundSettings,
      builder: (context, _) {
        final surface = AskCardSurfaceTokens.resolve(context, tokens);
        if (status == BotGroupAskUserStatus.dismissed) {
          return buildDismissedView(
            context,
            parsed,
            tokens,
            surface,
            reduceMotion,
            widget.senderName,
            _firstLineSummary(parsed.prompt),
            _dismissedExpanded,
            () => setState(() => _dismissedExpanded = !_dismissedExpanded),
          );
        }
        if (status == BotGroupAskUserStatus.resolved) {
          return buildResolvedView(
            context,
            parsed,
            tokens,
            surface,
            reduceMotion,
            widget.senderName,
            _buildResolvedSummary(context, parsed),
            _resolvedExpanded,
            () => setState(() => _resolvedExpanded = !_resolvedExpanded),
          );
        }
        return buildPendingAskView(
          context,
          parsed,
          tokens,
          surface,
          reduceMotion,
          busy,
          senderName: widget.senderName,
          dismissing: widget.dismissing,
          onDismiss: widget.onDismiss,
          onPrefillReply: widget.onPrefillReply,
          selectedKey: _selectedKey,
          customExpanded: _customExpanded,
          customSubmitting: _customSubmitting,
          customController: _customController,
          customError: _customError,
          onSelect: (key) => setState(() {
            // 再点已选项取消选中，点击未选项直接切换，并与自定义编辑互斥。
            _selectedKey = _selectedKey == key ? null : key;
            _inlineError = null;
            _customExpanded = false;
            _customError = null;
          }),
          onToggleExpand: () => setState(() {
            _customExpanded = !_customExpanded;
            _customError = null;
            if (_customExpanded) {
              // 打开自定义输入时自动收起预设选中态与底部确认条，保持单聚焦。
              _selectedKey = null;
              _inlineError = null;
            }
          }),
          onChanged: () => setState(() {}),
          onSubmit: _submitCustomReply,

          actionBar: (option) =>
              _buildInlineActionBar(context, option, tokens, surface, busy),
        );
      },
    );
  }

  Widget _buildInlineActionBar(
    BuildContext context,
    ParsedAskUserOption selectedOption,
    AppThemeTokens tokens,
    AskCardSurfaceTokens surface,
    bool busy,
  ) {
    final replyPreview = formatBotGroupAskOptionReply(selectedOption);
    final isHighRisk = isHighRiskAskOption(selectedOption.label);

    return Column(
      key: const ValueKey('botgroup-ask-inline-actions'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SizedBox(height: 10),
        Divider(height: 0.5, thickness: 0.5, color: surface.dividerColor),
        const SizedBox(height: 9),
        if (_inlineError != null) ...[
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
            decoration: BoxDecoration(
              color: tokens.dangerSoft,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Text(
              _inlineError!,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: tokens.danger,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const SizedBox(height: 8),
        ],
        Row(
          children: [
            OutlinedButton(
              key: const ValueKey('botgroup-ask-inline-prefill-btn'),
              onPressed: busy
                  ? null
                  : () => widget.onPrefillReply('$replyPreview\n'),
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(0, 40),
                padding: const EdgeInsets.symmetric(horizontal: 14),
                foregroundColor: tokens.textPrimary,
                backgroundColor: surface.optionBg,
                side: BorderSide(color: surface.dividerColor, width: 0.8),
                shape: const StadiumBorder(),
                textStyle: Theme.of(context).textTheme.labelMedium?.copyWith(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                ),
              ),
              child: Text(context.tr('补充说明')),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: isHighRisk
                  ? HoldToConfirmButton(
                      key: const ValueKey('botgroup-ask-inline-send-btn'),
                      label: BotMemoryText.botGroupConfirmOption(selectedOption.key, hold: true),
                      icon: Icons.rocket_launch_outlined,
                      submitting: _inlineSubmitting,
                      hasError: _inlineError != null,
                      accentColor: tokens.warning,
                      minHeight: 40,
                      expandWidth: true,
                      onConfirmed: () => _submitInlineSelection(selectedOption),
                    )
                  : SizedBox(
                      height: 40,
                      child: FilledButton(
                        key: const ValueKey('botgroup-ask-inline-send-btn'),
                        onPressed: busy
                            ? null
                            : () => _submitInlineSelection(selectedOption),
                        style: FilledButton.styleFrom(
                          backgroundColor: tokens.primary,
                          foregroundColor: surface.onAccentFg,
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          shape: const StadiumBorder(),
                          textStyle: Theme.of(context).textTheme.labelMedium
                              ?.copyWith(
                                fontSize: 13,
                                fontWeight: FontWeight.w700,
                              ),
                        ),
                        child: _inlineSubmitting
                            ? SizedBox.square(
                                dimension: 16,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: surface.onAccentFg,
                                ),
                              )
                            : Text(
                                BotMemoryText.botGroupConfirmOption(selectedOption.key, hold: false),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                      ),
                    ),
            ),
          ],
        ),
      ],
    );
  }
}
