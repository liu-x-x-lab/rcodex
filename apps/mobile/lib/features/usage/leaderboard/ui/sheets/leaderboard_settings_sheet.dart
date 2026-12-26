import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/leaderboard_settings.dart';

import '../../../../../l10n/app_text.dart';
import '../../../../../services/account_profile_store.dart';
import '../../../../../theme/app_theme_tokens.dart';
import '../../../../../widgets/account_avatar.dart';
import '../../../../../widgets/app_modal_bottom_sheet.dart';
import '../../../../../widgets/app_toast.dart';
import '../../../../../widgets/settings_segmented_control.dart';
import '../../state/public_profile_controller.dart';
import 'leaderboard_opt_in_sheet.dart';

/// 匿名统计与公开排行榜设置 Sheet（用量页与设置页共享同一控制器与无框表单）。
Future<void> showLeaderboardSettingsSheet(
  BuildContext context, {
  required LeaderboardPublicProfileController controller,
  required String accountDisplayName,
  AuthConfig? config,
  AccountProfileStore? accountProfileStore,
  VoidCallback? onOpenAccountProfile,
}) {
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: 0.78,
    showDragHandle: true,
    builder: (sheetCtx) => _LeaderboardSettingsSheetBody(
      controller: controller,
      accountDisplayName: accountDisplayName,
      config: config,
      accountProfileStore: accountProfileStore,
      onOpenAccountProfile: onOpenAccountProfile,
    ),
  );
}

class _LeaderboardSettingsSheetBody extends StatefulWidget {
  const _LeaderboardSettingsSheetBody({
    required this.controller,
    required this.accountDisplayName,
    this.config,
    this.accountProfileStore,
    this.onOpenAccountProfile,
  });

  final LeaderboardPublicProfileController controller;
  final String accountDisplayName;
  final AuthConfig? config;
  final AccountProfileStore? accountProfileStore;
  final VoidCallback? onOpenAccountProfile;

  @override
  State<_LeaderboardSettingsSheetBody> createState() =>
      _LeaderboardSettingsSheetBodyState();
}

class _LeaderboardSettingsSheetBodyState
    extends State<_LeaderboardSettingsSheetBody> {
  final TextEditingController _renameController = TextEditingController();
  bool _editingRename = false;
  String? _renameInlineError;

  bool get _hasUnsavedRename {
    if (!_editingRename) return false;
    final baseline =
        (widget.controller.currentPublicDisplayName ??
                widget.accountDisplayName)
            .trim();
    return _renameController.text.trim() != baseline;
  }

  Future<bool> _confirmDiscardRename() async {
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

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(widget.controller.loadSettings());
    });
  }

  @override
  void dispose() {
    _renameController.dispose();
    super.dispose();
  }

  Future<void> _toggleTelemetry(bool next) async {
    final res = await widget.controller.setTelemetryEnabled(next);
    if (!mounted) return;
    if (res.ok) {
      AppToast.showSuccess(context, context.tr('已保存设置'));
    } else if (res.errorMessage != null) {
      AppToast.showError(context, res.errorMessage!);
    }
  }

  Future<void> _changeInterval(int minutes) async {
    final res = await widget.controller.setReportIntervalMinutes(minutes);
    if (!mounted) return;
    if (res.ok) {
      AppToast.showSuccess(context, context.tr('已保存设置'));
    } else if (res.errorMessage != null) {
      AppToast.showError(context, res.errorMessage!);
    }
  }

  Future<void> _togglePublic(bool next) async {
    if (next) {
      final joined = await showLeaderboardOptInSheet(
        context,
        controller: widget.controller,
        accountDisplayName:
            widget.controller.currentPublicDisplayName ??
            widget.accountDisplayName,
      );
      if (mounted && joined == true) {
        AppToast.showSuccess(context, context.tr('已加入公开榜'));
      }
      return;
    }
    final res = await widget.controller.leaveLeaderboard();
    if (!mounted) return;
    if (res.ok) {
      AppToast.showSuccess(context, context.tr('已撤出公开榜'));
    } else if (res.errorMessage != null) {
      AppToast.showError(context, res.errorMessage!);
    }
  }

  Future<void> _submitRename() async {
    setState(() => _renameInlineError = null);
    final res = await widget.controller.renamePublicDisplayName(
      _renameController.text,
    );
    if (!mounted) return;
    if (res.ok) {
      setState(() {
        _editingRename = false;
        _renameInlineError = null;
      });
      AppToast.showSuccess(context, context.tr('已更新昵称'));
    } else if (res.errorMessage != null) {
      setState(() => _renameInlineError = res.errorMessage);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return ListenableBuilder(
      listenable: widget.controller,
      builder: (context, _) {
        final c = widget.controller;
        final report = c.reportSettings;
        final locked = c.lockedByEnv;

        return PopScope(
          canPop: !c.saving && !_hasUnsavedRename,
          onPopInvokedWithResult: (didPop, _) async {
            if (didPop || c.saving) return;
            final discard = await _confirmDiscardRename();
            if (discard && context.mounted) {
              Navigator.of(context).pop();
            }
          },
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                Text(
                  context.tr('公开设置'),
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                    color: tokens.textPrimary,
                  ),
                ),
                if (_renameInlineError != null) ...[
                  const SizedBox(height: 10),
                  Container(
                    key: const ValueKey('settings-rename-inline-error'),
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: Color.alphaBlend(
                        tokens.dangerSoft,
                        tokens.surface,
                      ),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Text(
                      _renameInlineError!,
                      style: TextStyle(
                        fontSize: 12.5,
                        color: tokens.danger,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                ],
              if (c.errorMessage != null) ...[
                const SizedBox(height: 10),
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: Color.alphaBlend(tokens.dangerSoft, tokens.surface),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Row(
                    children: <Widget>[
                      Expanded(
                        child: Text(
                          c.errorMessage!,
                          style: TextStyle(fontSize: 12.5, color: tokens.danger),
                        ),
                      ),
                      TextButton(
                        onPressed: c.loading
                            ? null
                            : () => c.loadSettings(forceRefresh: true),
                        style: TextButton.styleFrom(
                          foregroundColor: tokens.danger,
                          minimumSize: const Size(52, 44),
                        ),
                        child: Text(context.tr('重试')),
                      ),
                    ],
                  ),
                ),
              ],
              if (c.partialNotice != null) ...[
                const SizedBox(height: 10),
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: Color.alphaBlend(tokens.warningSoft, tokens.surface),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Text(
                    c.partialNotice!,
                    style: TextStyle(fontSize: 12.5, color: tokens.warning),
                  ),
                ),
              ],
              const SizedBox(height: 14),
              if (c.loading && report == null)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 28),
                  child: Center(child: CircularProgressIndicator()),
                )
              else ...[
                Container(
                  decoration: BoxDecoration(
                    color: tokens.surfaceSoft,
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: Column(
                    children: <Widget>[
                      // 1. 匿名统计开关
                      Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 14,
                          vertical: 8,
                        ),
                        child: Row(
                          children: <Widget>[
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: <Widget>[
                                  Text(
                                    context.tr('匿名统计'),
                                    style: TextStyle(
                                      fontWeight: FontWeight.w600,
                                      color: tokens.textPrimary,
                                    ),
                                  ),
                                  if (locked)
                                    Text(
                                      context.tr('已由环境变量关闭'),
                                      style: Theme.of(context)
                                          .textTheme
                                          .labelSmall
                                          ?.copyWith(color: tokens.textMuted),
                                    ),
                                ],
                              ),
                            ),
                            Switch.adaptive(
                              key: const ValueKey('settings-telemetry-switch'),
                              value: c.telemetryEnabled,
                              onChanged: (locked || c.saving)
                                  ? null
                                  : _toggleTelemetry,
                            ),
                          ],
                        ),
                      ),
                      Divider(
                        height: 0.5,
                        thickness: 0.5,
                        indent: 14,
                        color: tokens.border,
                      ),
                      // 2. 公开参与排行榜开关
                      Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 14,
                          vertical: 8,
                        ),
                        child: Row(
                          children: <Widget>[
                            Expanded(
                              child: Text(
                                context.tr('公开参与排行榜'),
                                style: TextStyle(
                                  fontWeight: FontWeight.w600,
                                  color: locked
                                      ? tokens.textMuted
                                      : tokens.textPrimary,
                                ),
                              ),
                            ),
                            Switch.adaptive(
                              key: const ValueKey('settings-public-optin-switch'),
                              value: c.publicOptIn,
                              onChanged: (locked || c.saving)
                                  ? null
                                  : _togglePublic,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),

                // 3. 自动上报频率
                if (report != null && !locked) ...[
                  const SizedBox(height: 14),
                  Text(
                    context.tr('自动上报频率'),
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(
                      color: tokens.textMuted,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 8),
                  SettingsSegmentedControl<int>(
                    compact: true,
                    segments: <ButtonSegment<int>>[
                      for (final minutes in kLeaderboardReportIntervals)
                        ButtonSegment<int>(
                          value: minutes,
                          enabled: !c.saving,
                          label: Text(_intervalLabel(context, minutes)),
                        ),
                    ],
                    selected: <int>{report.tokenReportIntervalMinutes},
                    onSelectionChanged: (set) {
                      if (set.isNotEmpty) _changeInterval(set.first);
                    },
                  ),
                ],

                // 4. 榜单名片（头像 + 昵称 + 改昵称 / 更换头像入口）
                if (c.publicOptIn && !locked) ...[
                  const SizedBox(height: 14),
                  if (!_editingRename)
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 10,
                      ),
                      decoration: BoxDecoration(
                        color: tokens.surfaceSoft,
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Wrap(
                        alignment: WrapAlignment.spaceBetween,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        spacing: 10,
                        runSpacing: 6,
                        children: <Widget>[
                          Row(
                            mainAxisSize: MainAxisSize.min,
                            children: <Widget>[
                              if (widget.config != null) ...[
                                AccountUserAvatar(
                                  key: const ValueKey(
                                    'settings-leaderboard-profile-avatar',
                                  ),
                                  size: 36,
                                  authConfig: widget.config,
                                  store: widget.accountProfileStore,
                                ),
                                const SizedBox(width: 10),
                              ],
                              Flexible(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: <Widget>[
                                    Text(
                                      context.tr('榜单昵称'),
                                      style: Theme.of(context)
                                          .textTheme
                                          .labelSmall
                                          ?.copyWith(color: tokens.textMuted),
                                    ),
                                    Text(
                                      c.currentPublicDisplayName ??
                                          widget.accountDisplayName,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(
                                        fontWeight: FontWeight.w700,
                                        color: tokens.textPrimary,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                          Row(
                            mainAxisSize: MainAxisSize.min,
                            children: <Widget>[
                              if (widget.onOpenAccountProfile != null &&
                                  widget.config?.isDemo != true)
                                TextButton(
                                  key: const ValueKey(
                                    'settings-leaderboard-change-avatar-btn',
                                  ),
                                  onPressed: c.saving
                                      ? null
                                      : widget.onOpenAccountProfile,
                                  style: TextButton.styleFrom(
                                    minimumSize: const Size(64, 44),
                                  ),
                                  child: Text(context.tr('更换头像')),
                                ),
                              TextButton(
                                key: const ValueKey(
                                  'settings-leaderboard-rename-btn',
                                ),
                                onPressed: c.saving
                                    ? null
                                    : () {
                                        _renameController.text =
                                            c.currentPublicDisplayName ??
                                            widget.accountDisplayName;
                                        setState(() {
                                          _editingRename = true;
                                          _renameInlineError = null;
                                        });
                                      },
                                style: TextButton.styleFrom(
                                  minimumSize: const Size(64, 44),
                                ),
                                child: Text(context.tr('改昵称')),
                              ),
                            ],
                          ),
                        ],
                      ),
                    )
                  else
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: <Widget>[
                        TextField(
                          key: const ValueKey(
                            'settings-leaderboard-rename-field',
                          ),
                          controller: _renameController,
                          enabled: !c.saving,
                          maxLength: 24,
                          onChanged: (_) {
                            if (_renameInlineError != null) {
                              setState(() => _renameInlineError = null);
                            }
                          },
                          decoration: InputDecoration(
                            labelText: context.tr('榜单昵称'),
                            filled: true,
                            fillColor: tokens.surfaceSoft,
                          ),
                        ),
                        const SizedBox(height: 6),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.end,
                          children: <Widget>[
                            TextButton(
                              onPressed: c.saving
                                  ? null
                                  : () => setState(() {
                                      _editingRename = false;
                                      _renameInlineError = null;
                                    }),
                              child: Text(context.tr('取消')),
                            ),
                            const SizedBox(width: 8),
                            FilledButton(
                              key: const ValueKey(
                                'settings-leaderboard-rename-save-btn',
                              ),
                              onPressed: c.saving ? null : _submitRename,
                              child: Text(context.tr('保存')),
                            ),
                          ],
                        ),
                      ],
                    ),
                ],
              ],
            ],
          ),
        ),
        );
      },
    );
  }

  String _intervalLabel(BuildContext context, int minutes) {
    return switch (minutes) {
      60 => context.tr('每 1 小时'),
      180 => context.tr('每 3 小时'),
      360 => context.tr('每 6 小时'),
      1440 => context.tr('每天'),
      _ => '${minutes}m',
    };
  }
}
