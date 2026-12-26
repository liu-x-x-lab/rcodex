import 'dart:async';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/leaderboard_settings.dart';

import '../../../../../l10n/app_text.dart';
import '../../../../../theme/app_theme_tokens.dart';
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
}) {
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    maxHeightRatio: 0.78,
    showDragHandle: true,
    builder: (sheetCtx) => _LeaderboardSettingsSheetBody(
      controller: controller,
      accountDisplayName: accountDisplayName,
    ),
  );
}

class _LeaderboardSettingsSheetBody extends StatefulWidget {
  const _LeaderboardSettingsSheetBody({
    required this.controller,
    required this.accountDisplayName,
  });

  final LeaderboardPublicProfileController controller;
  final String accountDisplayName;

  @override
  State<_LeaderboardSettingsSheetBody> createState() =>
      _LeaderboardSettingsSheetBodyState();
}

class _LeaderboardSettingsSheetBodyState
    extends State<_LeaderboardSettingsSheetBody> {
  final TextEditingController _renameController = TextEditingController();
  bool _editingRename = false;

  @override
  void initState() {
    super.initState();
    unawaited(widget.controller.loadSettings());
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
    final res = await widget.controller.renamePublicDisplayName(
      _renameController.text,
    );
    if (!mounted) return;
    if (res.ok) {
      setState(() => _editingRename = false);
      AppToast.showSuccess(context, context.tr('已更新昵称'));
    } else if (res.errorMessage != null) {
      AppToast.showError(context, res.errorMessage!);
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

        return SingleChildScrollView(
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

                // 4. 已公开时允许直接修改榜单昵称
                if (c.publicOptIn && !locked) ...[
                  const SizedBox(height: 14),
                  if (!_editingRename)
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 8,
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
                                Text(
                                  c.currentPublicDisplayName ??
                                      widget.accountDisplayName,
                                  style: TextStyle(
                                    fontWeight: FontWeight.w700,
                                    color: tokens.textPrimary,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          TextButton(
                            onPressed: c.saving
                                ? null
                                : () {
                                    _renameController.text =
                                        c.currentPublicDisplayName ??
                                        widget.accountDisplayName;
                                    setState(() => _editingRename = true);
                                  },
                            style: TextButton.styleFrom(
                              minimumSize: const Size(64, 44),
                            ),
                            child: Text(context.tr('改昵称')),
                          ),
                        ],
                      ),
                    )
                  else
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: <Widget>[
                        TextField(
                          controller: _renameController,
                          enabled: !c.saving,
                          maxLength: 24,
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
                                  : () => setState(() => _editingRename = false),
                              child: Text(context.tr('取消')),
                            ),
                            const SizedBox(width: 8),
                            FilledButton(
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
