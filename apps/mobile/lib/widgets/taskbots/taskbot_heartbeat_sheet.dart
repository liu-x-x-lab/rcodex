import 'package:flutter/material.dart';

import '../../features/taskbots/state/taskbot_access.dart';
import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/taskbot.dart';
import '../../theme/app_modal_style.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_modal_bottom_sheet.dart';
import '../app_toast.dart';

/// 小助手 Heartbeat 主动巡检配置、HEARTBEAT.md 清单编辑与立即巡检面板。
Future<void> showTaskBotHeartbeatSheet(
  BuildContext context, {
  required AuthConfig config,
  required TaskBotModel bot,
  required GatewayApi gatewayApi,
  VoidCallback? onUpdated,
  ValueChanged<TaskBotModel>? onBotUpdated,
}) {
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    maxWidth: AppModalStyle.processSheetMaxWidth,
    maxHeightRatio: AppModalStyle.liveDetailSheetMaxHeightRatio,
    builder: (sheetContext) => _TaskBotHeartbeatSheetBody(
      config: config,
      bot: bot,
      gatewayApi: gatewayApi,
      onUpdated: onUpdated,
      onBotUpdated: onBotUpdated,
    ),
  );
}

class _TaskBotHeartbeatSheetBody extends StatefulWidget {
  const _TaskBotHeartbeatSheetBody({
    required this.config,
    required this.bot,
    required this.gatewayApi,
    this.onUpdated,
    this.onBotUpdated,
  });

  final AuthConfig config;
  final TaskBotModel bot;
  final GatewayApi gatewayApi;
  final VoidCallback? onUpdated;
  final ValueChanged<TaskBotModel>? onBotUpdated;

  @override
  State<_TaskBotHeartbeatSheetBody> createState() =>
      _TaskBotHeartbeatSheetBodyState();
}

class _TaskBotHeartbeatSheetBodyState
    extends State<_TaskBotHeartbeatSheetBody> {
  final TextEditingController _checklistController = TextEditingController();
  final TextEditingController _startController = TextEditingController(
    text: '09:00',
  );
  final TextEditingController _endController = TextEditingController(
    text: '22:00',
  );

  bool _loading = true;
  bool _saving = false;
  bool _runningNow = false;
  String? _error;

  bool _enabled = false;
  int _everyMinutes = 30;
  bool _activeHoursEnabled = false;
  String _timezone = 'Asia/Shanghai';
  bool _suppressOk = true;
  bool _skipWhenBusy = true;
  bool _notifyOnAlert = true;
  String? _model;
  TaskBotHeartbeatState _state = const TaskBotHeartbeatState();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _checklistController.dispose();
    _startController.dispose();
    _endController.dispose();
    super.dispose();
  }

  void _applyView(TaskBotHeartbeatView view) {
    _enabled = view.heartbeat.enabled;
    _everyMinutes = view.heartbeat.everyMinutes;
    _activeHoursEnabled = view.heartbeat.activeHours.enabled;
    _startController.text = view.heartbeat.activeHours.start;
    _endController.text = view.heartbeat.activeHours.end;
    _timezone = view.heartbeat.activeHours.timezone;
    _suppressOk = view.heartbeat.suppressOk;
    _skipWhenBusy = view.heartbeat.skipWhenBusy;
    _notifyOnAlert = view.heartbeat.notifyOnAlert;
    _model = view.heartbeat.model;
    _state = view.state;
    _checklistController.text = view.checklist;
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final view = await widget.gatewayApi.fetchTaskBotHeartbeat(
        widget.config,
        widget.bot.id,
      );
      if (!mounted) return;
      setState(() {
        _applyView(view);
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error.toString().replaceFirst('Exception: ', '');
        _loading = false;
      });
    }
  }

  Future<void> _save() async {
    if (_saving) return;
    setState(() => _saving = true);
    try {
      final hb = TaskBotHeartbeatConfig(
        enabled: _enabled,
        everyMinutes: _everyMinutes,
        activeHours: TaskBotHeartbeatActiveHours(
          enabled: _activeHoursEnabled,
          start: _startController.text.trim().isNotEmpty
              ? _startController.text.trim()
              : '09:00',
          end: _endController.text.trim().isNotEmpty
              ? _endController.text.trim()
              : '22:00',
          timezone: _timezone,
        ),
        suppressOk: _suppressOk,
        skipWhenBusy: _skipWhenBusy,
        notifyOnAlert: _notifyOnAlert,
        model: _model,
      );
      final updatedBot = await widget.gatewayApi.updateTaskBotHeartbeat(
        widget.config,
        widget.bot.id,
        hb,
      );
      await widget.gatewayApi.saveTaskBotCoreFiles(
        widget.config,
        widget.bot.id,
        heartbeat: _checklistController.text,
      );
      if (!mounted) return;
      widget.onBotUpdated?.call(updatedBot);
      AppToast.show(context, context.tr('巡检配置与清单已保存'));
      widget.onUpdated?.call();
      await _load();
    } catch (error) {
      if (mounted) AppToast.showError(context, error.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _runNow() async {
    if (_runningNow) return;
    setState(() => _runningNow = true);
    try {
      final view = await widget.gatewayApi.runTaskBotHeartbeatNow(
        widget.config,
        widget.bot.id,
      );
      if (!mounted) return;
      setState(() => _applyView(view));
      widget.onUpdated?.call();
      AppToast.show(context, context.tr('已执行一次主动巡检'));
    } catch (error) {
      if (mounted) AppToast.showError(context, error.toString());
    } finally {
      if (mounted) setState(() => _runningNow = false);
    }
  }

  String _outcomeLabel(BuildContext context, String outcome) {
    return switch (outcome) {
      'ok_silent' => context.tr('无异常（静默）'),
      'alerted' => context.tr('发现异常已提醒'),
      'skipped_empty' => context.tr('清单为空跳过'),
      'skipped_busy' => context.tr('对话忙时跳过'),
      'skipped_quiet_hours' => context.tr('静默时段跳过'),
      'failed' => context.tr('执行失败'),
      _ => outcome,
    };
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
          child: Row(
            children: [
              Icon(Icons.monitor_heart_outlined, color: tokens.primary),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '${widget.bot.name} · ${context.tr('主动巡检')}',
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    Text(
                      context.tr('按周期检查 HEARTBEAT.md 清单，无异常静默不打扰'),
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: tokens.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
              FilledButton.tonalIcon(
                onPressed: _loading || _runningNow ? null : _runNow,
                icon: _runningNow
                    ? const SizedBox(
                        width: 14,
                        height: 14,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.play_arrow_rounded, size: 16),
                label: Text(context.tr('立即巡检')),
              ),
            ],
          ),
        ),
        const Divider(height: 1),
        Flexible(
          fit: FlexFit.loose,
          child: _loading
              ? const Padding(
                  padding: EdgeInsets.all(28),
                  child: Center(child: CircularProgressIndicator()),
                )
              : _error != null
              ? Padding(
                  padding: const EdgeInsets.all(24),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(_error!, textAlign: TextAlign.center),
                      const SizedBox(height: 12),
                      FilledButton(
                        onPressed: _load,
                        child: Text(context.tr('重试')),
                      ),
                    ],
                  ),
                )
              : SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      SwitchListTile.adaptive(
                        contentPadding: EdgeInsets.zero,
                        title: Text(context.tr('开启主动巡检')),
                        subtitle: Text(
                          _state.running
                              ? context.tr('巡检正在执行中…')
                              : context.tr('定期按清单后台巡查状态与异常'),
                        ),
                        value: _enabled,
                        onChanged: (v) => setState(() => _enabled = v),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        context.tr('巡检周期'),
                        style: Theme.of(context).textTheme.labelMedium
                            ?.copyWith(fontWeight: FontWeight.w600),
                      ),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        children: [15, 30, 60, 120]
                            .map(
                              (mins) => ChoiceChip(
                                label: Text(
                                  mins < 60 ? '$mins 分钟' : '${mins ~/ 60} 小时',
                                ),
                                selected: _everyMinutes == mins,
                                onSelected: (_) =>
                                    setState(() => _everyMinutes = mins),
                              ),
                            )
                            .toList(growable: false),
                      ),
                      const SizedBox(height: 12),
                      SwitchListTile.adaptive(
                        contentPadding: EdgeInsets.zero,
                        title: Text(context.tr('仅在活跃时段巡检')),
                        value: _activeHoursEnabled,
                        onChanged: (v) =>
                            setState(() => _activeHoursEnabled = v),
                      ),
                      if (_activeHoursEnabled)
                        Row(
                          children: [
                            Expanded(
                              child: TextField(
                                controller: _startController,
                                decoration: InputDecoration(
                                  labelText: context.tr('开始时间'),
                                  hintText: '09:00',
                                  isDense: true,
                                ),
                              ),
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: TextField(
                                controller: _endController,
                                decoration: InputDecoration(
                                  labelText: context.tr('结束时间'),
                                  hintText: '22:00',
                                  isDense: true,
                                ),
                              ),
                            ),
                          ],
                        ),
                      SwitchListTile.adaptive(
                        contentPadding: EdgeInsets.zero,
                        title: Text(context.tr('无异常静默（HEARTBEAT_OK）')),
                        value: _suppressOk,
                        onChanged: (v) => setState(() => _suppressOk = v),
                      ),
                      SwitchListTile.adaptive(
                        contentPadding: EdgeInsets.zero,
                        title: Text(context.tr('智能体忙碌时跳过本轮')),
                        value: _skipWhenBusy,
                        onChanged: (v) => setState(() => _skipWhenBusy = v),
                      ),
                      SwitchListTile.adaptive(
                        contentPadding: EdgeInsets.zero,
                        title: Text(context.tr('发现异常时推送通知')),
                        value: _notifyOnAlert,
                        onChanged: (v) => setState(() => _notifyOnAlert = v),
                      ),
                      const SizedBox(height: 12),
                      Text(
                        'HEARTBEAT.md · ${context.tr('巡检清单')}',
                        style: Theme.of(context).textTheme.labelMedium
                            ?.copyWith(fontWeight: FontWeight.w600),
                      ),
                      const SizedBox(height: 6),
                      TextField(
                        controller: _checklistController,
                        minLines: 5,
                        maxLines: 10,
                        decoration: InputDecoration(
                          hintText: context.tr(
                            '- 检查最近任务是否有失败或超时\n- 检查服务健康状态',
                          ),
                          border: const OutlineInputBorder(),
                        ),
                      ),
                      const SizedBox(height: 12),
                      FilledButton.icon(
                        onPressed: _saving ? null : _save,
                        icon: _saving
                            ? const SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : const Icon(Icons.save_outlined, size: 18),
                        label: Text(context.tr('保存')),
                      ),
                      if (_state.recentRuns.isNotEmpty) ...[
                        const SizedBox(height: 20),
                        Text(
                          context.tr('最近巡检记录'),
                          style: Theme.of(context).textTheme.labelMedium
                              ?.copyWith(fontWeight: FontWeight.w600),
                        ),
                        const SizedBox(height: 8),
                        for (final run in _state.recentRuns.take(8))
                          Container(
                            margin: const EdgeInsets.only(bottom: 8),
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: tokens.surfaceSoft,
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text(
                                        _outcomeLabel(context, run.outcome),
                                        style: Theme.of(context)
                                            .textTheme
                                            .labelMedium
                                            ?.copyWith(
                                              fontWeight: FontWeight.w600,
                                            ),
                                      ),
                                    ),
                                    Text(
                                      run.startedAt.length >= 16
                                          ? run.startedAt.substring(5, 16)
                                          : run.startedAt,
                                      style: Theme.of(context)
                                          .textTheme
                                          .labelSmall
                                          ?.copyWith(color: tokens.textMuted),
                                    ),
                                  ],
                                ),
                                if (run.summary != null &&
                                    run.summary!.trim().isNotEmpty) ...[
                                  const SizedBox(height: 4),
                                  Text(
                                    run.summary!.trim(),
                                    maxLines: 3,
                                    overflow: TextOverflow.ellipsis,
                                    style: Theme.of(context)
                                        .textTheme
                                        .bodySmall
                                        ?.copyWith(
                                          color: tokens.textSecondary,
                                        ),
                                  ),
                                ],
                              ],
                            ),
                          ),
                      ],
                    ],
                  ),
                ),
        ),
      ],
    );
  }
}
