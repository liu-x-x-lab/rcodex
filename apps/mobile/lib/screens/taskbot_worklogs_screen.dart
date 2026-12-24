import '../features/taskbots/state/taskbot_worklogs_controller.dart';
import '../widgets/target_controller_state.dart';
import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../l10n/domains/bot_memory_text.dart';
import '../models/auth_config.dart';
import '../models/taskbot.dart';
import '../models/taskbot_worklog.dart';
import '../theme/app_theme_tokens.dart';

/// 按日期和来源查看智能体工作流水及当日统计。
class TaskBotWorklogsScreen extends StatefulWidget {
  const TaskBotWorklogsScreen({
    super.key,
    required this.config,
    required this.bot,
    this.gatewayApi = const GatewayApi(),
  });

  final AuthConfig config;
  final TaskBotModel bot;
  final GatewayApi gatewayApi;

  @override
  State<TaskBotWorklogsScreen> createState() => _TaskBotWorklogsScreenState();
}

class _TaskBotWorklogsScreenState extends State<TaskBotWorklogsScreen>
    with
        TargetControllerState<
          TaskBotWorklogsScreen,
          TaskBotWorklogsController
        > {
  TaskBotWorklogsController get c => controller;
  @override
  Object identityOf(TaskBotWorklogsScreen page) =>
      (page.config, page.gatewayApi, page.bot.id);
  @override
  TaskBotWorklogsController createController() => TaskBotWorklogsController(
    config: widget.config,
    gatewayApi: widget.gatewayApi,
    botId: widget.bot.id,
  );
  static const _sources = [
    ('all', '全部'),
    ('group', '协作群'),
    ('chat', '单聊'),
    ('task', '任务'),
    ('heartbeat', '巡检'),
  ];

  String _formatTime(String iso) {
    final dt = DateTime.tryParse(iso)?.toLocal();
    if (dt == null) return '';
    return '${dt.hour.toString().padLeft(2, '0')}:${dt.minute.toString().padLeft(2, '0')}';
  }

  String _formatDuration(int? ms) {
    if (ms == null || ms <= 0) return '';
    if (ms < 1000) return '${ms}ms';
    final sec = ms / 1000;
    return '${sec.toStringAsFixed(sec >= 10 ? 0 : 1)}s';
  }

  @override
  Widget buildPage(BuildContext context, TaskBotWorklogsController c) {
    final tokens = context.appThemeTokens;
    final result = c.result;
    final dates = {
      if (c.selectedDate != null && c.selectedDate!.isNotEmpty) c.selectedDate!,
      if (result != null) ...result.availableDates,
    }.toList(growable: false);

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(context.tr('工作流水')),
            Text(
              widget.bot.name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(
                context,
              ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
            ),
          ],
        ),
        actions: [
          IconButton(
            tooltip: context.tr('刷新'),
            onPressed: c.loading ? null : () => unawaited(c.load()),
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: SafeArea(
        top: false,
        child: c.loading && result == null
            ? const Center(child: CircularProgressIndicator())
            : c.error != null && result == null
            ? Center(
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(c.error!, textAlign: TextAlign.center),
                      const SizedBox(height: 12),
                      FilledButton(
                        onPressed: () => unawaited(c.load()),
                        child: Text(context.tr('重试')),
                      ),
                    ],
                  ),
                ),
              )
            : RefreshIndicator(
                onRefresh: () => c.load(),
                child: ListView(
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.fromLTRB(14, 8, 14, 24),
                  children: [
                    if (dates.isNotEmpty)
                      SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        child: Row(
                          children: dates
                              .map((date) {
                                final selected = date == c.selectedDate;
                                return Padding(
                                  padding: const EdgeInsets.only(right: 8),
                                  child: ChoiceChip(
                                    key: ValueKey('taskbot-worklog-date-$date'),
                                    label: Text(date),
                                    selected: selected,
                                    onSelected: (_) =>
                                        unawaited(c.load(date: date)),
                                  ),
                                );
                              })
                              .toList(growable: false),
                        ),
                      ),
                    const SizedBox(height: 8),
                    SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(
                        children: _sources
                            .map((pair) {
                              final selected = pair.$1 == c.selectedSource;
                              return Padding(
                                padding: const EdgeInsets.only(right: 8),
                                child: FilterChip(
                                  key: ValueKey(
                                    'taskbot-worklog-source-${pair.$1}',
                                  ),
                                  label: Text(context.tr(pair.$2)),
                                  selected: selected,
                                  onSelected: (_) =>
                                      unawaited(c.load(source: pair.$1)),
                                ),
                              );
                            })
                            .toList(growable: false),
                      ),
                    ),
                    const SizedBox(height: 10),
                    _buildSummaryCard(context, result!),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Text(
                          BotMemoryText.worklogTimelineHeader(result.totalCount),
                          style: Theme.of(context).textTheme.titleSmall
                              ?.copyWith(fontWeight: FontWeight.w700),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    if (result.entries.isEmpty)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 40),
                        child: Text(
                          context.tr('该筛选条件下暂无工作记录'),
                          textAlign: TextAlign.center,
                          style: Theme.of(context).textTheme.bodyMedium
                              ?.copyWith(color: tokens.textMuted),
                        ),
                      )
                    else
                      for (final entry in result.entries)
                        _WorklogEntryTile(
                          entry: entry,
                          timeLabel: _formatTime(entry.createdAt),
                          durationLabel: _formatDuration(entry.durationMs),
                        ),
                  ],
                ),
              ),
      ),
    );
  }

  Widget _buildSummaryCard(
    BuildContext context,
    TaskBotWorklogsQueryResultModel result,
  ) {
    final tokens = context.appThemeTokens;
    final summary = result.summary;

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: tokens.border.withValues(alpha: 0.6)),
      ),
      child: Wrap(
        spacing: 10,
        runSpacing: 4,
        children: [
          Text(
            BotMemoryText.worklogTodayTotal(summary.todayTotal),
            style: Theme.of(
              context,
            ).textTheme.labelLarge?.copyWith(fontWeight: FontWeight.w700),
          ),
          if (summary.todayFailed > 0)
            Text(
              BotMemoryText.worklogTodayFailed(summary.todayFailed),
              style: Theme.of(context).textTheme.labelLarge?.copyWith(
                color: tokens.danger,
                fontWeight: FontWeight.w600,
              ),
            ),
        ],
      ),
    );
  }
}

class _WorklogEntryTile extends StatelessWidget {
  const _WorklogEntryTile({
    required this.entry,
    required this.timeLabel,
    required this.durationLabel,
  });

  final TaskBotWorklogEntryModel entry;
  final String timeLabel;
  final String durationLabel;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final failed = entry.status == 'failed';

    return Container(
      key: ValueKey('taskbot-worklog-entry-${entry.id}'),
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: tokens.surfaceRaised,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: failed
              ? tokens.danger.withValues(alpha: 0.4)
              : tokens.border.withValues(alpha: 0.5),
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                decoration: BoxDecoration(
                  color: tokens.primary.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(6),
                ),
                child: Text(
                  entry.sourceLabel,
                  style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: tokens.primary,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              if (entry.sourceTitle?.trim().isNotEmpty == true)
                Expanded(
                  child: Text(
                    entry.sourceTitle!.trim(),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: tokens.textSecondary,
                    ),
                  ),
                )
              else
                const Spacer(),
              Text(
                [
                  timeLabel,
                  if (durationLabel.isNotEmpty) durationLabel,
                ].where((s) => s.isNotEmpty).join(' · '),
                style: Theme.of(
                  context,
                ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(entry.summary, style: Theme.of(context).textTheme.bodySmall),
          if (failed)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(
                context.tr('执行失败'),
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: tokens.danger,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
        ],
      ),
    );
  }
}
