import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/leaderboard_settings.dart';

import '../../../../../l10n/app_text.dart';
import '../../../../../l10n/domains/leaderboard_translations.dart';
import '../../../../../theme/app_theme_tokens.dart';
import '../../../../../widgets/app_modal_bottom_sheet.dart';
import '../../state/public_profile_controller.dart';

/// 加入公开榜 BottomSheet（0.78 封顶，PopScope 未保存退出拦截，失败不清空草稿）。
Future<bool?> showLeaderboardOptInSheet(
  BuildContext context, {
  required LeaderboardPublicProfileController controller,
  required String accountDisplayName,
  int? simulatedRank,
  double? beatPercent,
}) {
  return showAppModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: 0.78,
    showDragHandle: true,
    builder: (sheetCtx) => _LeaderboardOptInSheetBody(
      controller: controller,
      accountDisplayName: accountDisplayName,
      simulatedRank: simulatedRank,
      beatPercent: beatPercent,
    ),
  );
}

class _LeaderboardOptInSheetBody extends StatefulWidget {
  const _LeaderboardOptInSheetBody({
    required this.controller,
    required this.accountDisplayName,
    this.simulatedRank,
    this.beatPercent,
  });

  final LeaderboardPublicProfileController controller;
  final String accountDisplayName;
  final int? simulatedRank;
  final double? beatPercent;

  @override
  State<_LeaderboardOptInSheetBody> createState() =>
      _LeaderboardOptInSheetBodyState();
}

class _LeaderboardOptInSheetBodyState
    extends State<_LeaderboardOptInSheetBody> {
  late final TextEditingController _nameController;
  late bool _editingName;
  String? _inlineError;
  bool _submitting = false;

  bool get _initialNameValid =>
      LeaderboardNameValidator.validPublicName(widget.accountDisplayName);

  bool get _hasUnsavedDraft =>
      _nameController.text.trim() != widget.accountDisplayName.trim() &&
      _nameController.text.trim().isNotEmpty;

  @override
  void initState() {
    super.initState();
    final initialText = _initialNameValid
        ? widget.accountDisplayName.trim()
        : '';
    _nameController = TextEditingController(text: initialText);
    _editingName = !_initialNameValid;
  }

  @override
  void dispose() {
    _nameController.dispose();
    super.dispose();
  }

  Future<bool> _confirmDiscard() async {
    final result = await showDialog<bool>(
      context: context,
      builder: (dialogCtx) => AlertDialog(
        title: Text(dialogCtx.tr('未保存的修改')),
        content: Text(dialogCtx.tr('离开后当前输入将不会保存，确定离开吗？')),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(dialogCtx).pop(false),
            child: Text(dialogCtx.tr('继续编辑')),
          ),
          TextButton(
            onPressed: () => Navigator.of(dialogCtx).pop(true),
            child: Text(dialogCtx.tr('放弃离开')),
          ),
        ],
      ),
    );
    return result == true;
  }

  Future<void> _submit() async {
    if (_submitting) return;
    final candidate = _editingName
        ? _nameController.text.trim()
        : widget.accountDisplayName.trim();
    if (!LeaderboardNameValidator.validPublicName(candidate)) {
      setState(() {
        _editingName = true;
        _inlineError = context.tr('昵称需为 2–24 个字符，且不能包含网址或受限词。');
      });
      return;
    }

    setState(() {
      _submitting = true;
      _inlineError = null;
    });
    final res = await widget.controller.joinLeaderboard(
      displayName: candidate,
      originalAccountName: widget.accountDisplayName.trim(),
      enableTelemetryIfNeeded: true,
    );
    if (!mounted) return;
    if (res.ok) {
      Navigator.of(context).pop(true);
    } else {
      // 失败保留全部昵称草稿，并在顶部展示单条内联报错。
      setState(() {
        _submitting = false;
        _inlineError = res.errorMessage ?? context.tr('暂时无法连接榜单服务，请稍后重试。');
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final needEnable = !widget.controller.telemetryEnabled;
    final candidate = _editingName
        ? _nameController.text.trim()
        : widget.accountDisplayName.trim();
    final canSubmit =
        !_submitting && LeaderboardNameValidator.validPublicName(candidate);

    return PopScope(
      canPop: !_submitting && !_hasUnsavedDraft,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop || _submitting) return;
        final discard = await _confirmDiscard();
        if (discard && context.mounted) {
          Navigator.of(context).pop(false);
        }
      },
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            Text(
              context.tr(needEnable ? '开启并加入公开榜' : '加入公开榜'),
              style: Theme.of(context).textTheme.titleMedium?.copyWith(
                fontWeight: FontWeight.w700,
                color: tokens.textPrimary,
              ),
            ),
            const SizedBox(height: 8),
            Text(
              context.tr('仅公开榜单头像、昵称与聚合用量，随时可撤出。'),
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.textSecondary,
              ),
            ),
            if (!widget.controller.publicOptIn &&
                (widget.simulatedRank ??
                        widget.controller.latestBoardProbe?.me?.simulatedRank) !=
                    null) ...[
              const SizedBox(height: 12),
              Builder(
                builder: (context) {
                  final simRank =
                      widget.simulatedRank ??
                      widget.controller.latestBoardProbe!.me!.simulatedRank!;
                  final beat =
                      widget.beatPercent ??
                      widget.controller.latestBoardProbe?.me?.beatPercent;
                  return Container(
                    key: const ValueKey('opt-in-simulated-rank-banner'),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 10,
                    ),
                    decoration: BoxDecoration(
                      color: tokens.surfaceSoft,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Row(
                      children: <Widget>[
                        Icon(
                          Icons.emoji_events_outlined,
                          size: 16,
                          color: tokens.primary,
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            '${context.tr('模拟排名')} #$simRank${beat != null ? ' · ${LeaderboardText.beatPercentLabel(beat)}' : ''}',
                            style: Theme.of(context).textTheme.labelMedium
                                ?.copyWith(
                                  color: tokens.textPrimary,
                                  fontWeight: FontWeight.w600,
                                  fontFeatures: const [
                                    FontFeature.tabularFigures(),
                                  ],
                                ),
                          ),
                        ),
                      ],
                    ),
                  );
                },
              ),
            ],
            if (_inlineError != null) ...[
              const SizedBox(height: 12),
              Container(
                key: const ValueKey('opt-in-inline-error'),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: Color.alphaBlend(tokens.dangerSoft, tokens.surface),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Text(
                  _inlineError!,
                  style: TextStyle(
                    fontSize: 12.5,
                    color: tokens.danger,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
            ],
            if (widget.controller.partialNotice != null) ...[
              const SizedBox(height: 10),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: Color.alphaBlend(tokens.warningSoft, tokens.surface),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Text(
                  widget.controller.partialNotice!,
                  style: TextStyle(fontSize: 12.5, color: tokens.warning),
                ),
              ),
            ],
            const SizedBox(height: 14),
            if (!_editingName)
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 10,
                ),
                decoration: BoxDecoration(
                  color: tokens.surfaceSoft,
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Row(
                  children: <Widget>[
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Text(
                            context.tr('榜单昵称'),
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(color: tokens.textMuted),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            widget.accountDisplayName.trim(),
                            style: TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w700,
                              color: tokens.textPrimary,
                            ),
                          ),
                        ],
                      ),
                    ),
                    TextButton(
                      onPressed: _submitting
                          ? null
                          : () => setState(() => _editingName = true),
                      style: TextButton.styleFrom(
                        minimumSize: const Size(64, 44),
                      ),
                      child: Text(context.tr('改昵称')),
                    ),
                  ],
                ),
              )
            else ...[
              TextField(
                key: const ValueKey('opt-in-nickname-field'),
                controller: _nameController,
                enabled: !_submitting,
                autofocus: !_initialNameValid,
                maxLength: 24,
                onChanged: (_) => setState(() => _inlineError = null),
                decoration: InputDecoration(
                  labelText: context.tr('榜单昵称'),
                  hintText: context.tr('请输入 2–24 位个性昵称'),
                  filled: true,
                  fillColor: tokens.surfaceSoft,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                context.tr('修改昵称将同步更新账号昵称与公开榜单展示。'),
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: tokens.textMuted,
                ),
              ),
            ],
            const SizedBox(height: 18),
            FilledButton(
              key: const ValueKey('opt-in-submit-btn'),
              onPressed: canSubmit ? _submit : null,
              style: FilledButton.styleFrom(
                minimumSize: const Size.fromHeight(46),
              ),
              child: _submitting
                  ? SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: tokens.onDarkAction,
                      ),
                    )
                  : Text(context.tr(needEnable ? '开启并加入公开榜' : '加入公开榜')),
            ),
          ],
        ),
      ),
    );
  }
}
