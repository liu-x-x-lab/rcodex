import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/bot_memory_text.dart';
import '../../../l10n/domains/session_text.dart';
import '../../../l10n/domains/usage_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/schedule_draft.dart';
import '../../../widgets/session_detail/schedule_configuration_sheet.dart';

import '../../../screens/schedule_task_screen.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../theme/app_settings_style.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';

import '../state/schedule_draft_access.dart';
import '../../../routing/app_router.dart';

export '../state/schedule_draft_access.dart'
    show ScheduleDraftAction, ScheduleDraftResolver, ScheduleRunSessionResolver;
part 'schedule_draft_actions.dart';

class ScheduleDraftCard extends StatefulWidget {
  const ScheduleDraftCard({
    super.key,
    required this.draft,
    this.gatewayConfig,
    this.namespaceId,
    this.onOpenSession,
    this.resolveDraft,
    this.resolveRunSession,
    this.loadConfiguration,
    this.saveConfiguration,
    this.gatewayApi = const ScheduleDraftApi(),
  });

  final ScheduleDraftModel draft;
  final AuthConfig? gatewayConfig;
  final String? namespaceId;
  final ValueChanged<String>? onOpenSession;
  final ScheduleDraftResolver? resolveDraft;
  final ScheduleRunSessionResolver? resolveRunSession;
  final ScheduleDraftApi gatewayApi;
  final ScheduleConfigurationLoader? loadConfiguration;
  final ScheduleConfigurationSaver? saveConfiguration;

  @override
  State<ScheduleDraftCard> createState() => _ScheduleDraftCardState();
}

class _ScheduleDraftCardState extends State<ScheduleDraftCard> {
  late ScheduleDraftModel _draft = widget.draft;
  bool _submitting = false;
  bool _openingSession = false;
  String _error = '';
  bool _editing = false;
  String _notice = '';

  @override
  void didUpdateWidget(covariant ScheduleDraftCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.draft.status != widget.draft.status ||
        oldWidget.draft.scheduleId != widget.draft.scheduleId ||
        oldWidget.draft.runId != widget.draft.runId ||
        oldWidget.draft.confirmationToken != widget.draft.confirmationToken) {
      _draft = widget.draft;
      _error = '';
    }
  }

  void _update(VoidCallback fn) => setState(fn);
  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final input = _draft.input;
    final status = _statusPresentation(context, _draft.status, tokens);
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: tokens.surface,
        borderRadius: AppSettingsStyle.panelRadius,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(
                Icons.calendar_month_outlined,
                size: 19,
                color: tokens.primary,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      _operationLabel(context, _draft.operation),
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: tokens.textMuted,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      input?.name.isNotEmpty == true
                          ? input!.name
                          : _draft.scheduleId ?? context.tr('定时任务'),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.titleSmall?.copyWith(
                        color: tokens.textPrimary,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              _StatusChip(label: status.$1, color: status.$2),
            ],
          ),
          if (input?.description.isNotEmpty == true) ...[
            const SizedBox(height: 8),
            Text(
              input!.description,
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: tokens.textSecondary),
            ),
          ],
          const SizedBox(height: 10),
          if (input != null)
            Wrap(
              spacing: 16,
              runSpacing: 8,
              children: [
                _DraftField(
                  label: context.tr('模式'),
                  value: _modeLabel(context, input.executionMode),
                ),
                _DraftField(
                  label: context.tr('计划'),
                  value: _triggerLabel(context, input),
                ),
                _DraftField(label: context.tr('时区'), value: input.timezone),
                _DraftField(
                  label: context.tr('Provider'),
                  value: input.providerDisplayName ?? context.tr('待选择'),
                ),
                _DraftField(
                  label: context.tr('模型'),
                  value: input.model ?? context.tr('待选择'),
                ),
                if ((input.workspacePath ?? '').isNotEmpty)
                  _DraftField(
                    label: context.tr('工作区'),
                    value: input.workspacePath!,
                  ),
                if ((input.targetSessionId ?? '').isNotEmpty)
                  _DraftField(
                    label: context.tr('目标会话'),
                    value: input.targetSessionId!,
                  ),
                if ((input.skillName ?? '').isNotEmpty)
                  _DraftField(label: 'Skill', value: input.skillName!),
                if ((input.permissionMode ?? '').isNotEmpty)
                  _DraftField(
                    label: context.tr('权限'),
                    value: input.permissionMode == 'auto'
                        ? context.tr('自动审查')
                        : input.permissionMode!,
                  ),
                _DraftField(
                  label: context.tr('通知'),
                  value: input.notificationChannelIds.isEmpty
                      ? context.tr('仅在会话中显示')
                      : input.notificationChannelNames.isEmpty
                      ? UsageText.notificationChannelCount(
                          input.notificationChannelIds.length,
                        )
                      : input.notificationChannelIds
                            .map(
                              (id) =>
                                  input.notificationChannelNames[id] ??
                                  context.tr('待确认渠道'),
                            )
                            .join('、'),
                ),
              ],
            ),
          if (input?.prompt.isNotEmpty == true) ...[
            const SizedBox(height: 10),
            const SizedBox(height: 8),
            const SizedBox(height: 9),
            Text(
              context.tr('任务内容'),
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                color: tokens.textMuted,
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 3),
            Text(
              _compact(input!.prompt),
              maxLines: 4,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.textSecondary,
                height: 1.45,
              ),
            ),
          ],
          if (_draft.isPending && !_draft.canResolve) ...[
            const SizedBox(height: 8),
            Text(
              context.tr('请刷新会话后再操作。'),
              style: Theme.of(
                context,
              ).textTheme.bodySmall?.copyWith(color: tokens.warning),
            ),
          ],
          if (_error.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text(
              _error,
              key: const ValueKey('schedule-draft-error'),
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                color: tokens.danger,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
          if (_notice.isNotEmpty) ...[const SizedBox(height: 8), Text(_notice)],
          if (_draft.status == 'confirmed' &&
              _draft.scheduleId != null &&
              _draft.operation != 'delete' &&
              widget.gatewayConfig != null &&
              widget.namespaceId != null)
            Align(
              alignment: Alignment.centerRight,
              child: TextButton.icon(
                onPressed: () => AppRouter.openScheduleTask(
                  context,
                  (_) => ScheduleTaskScreen(
                    repository: DraftScheduleRepository(
                      config: widget.gatewayConfig!,
                      namespaceId: widget.namespaceId!,
                      api: widget.gatewayApi,
                    ),
                    taskId: _draft.scheduleId!,
                  ),
                ),
                icon: const Icon(Icons.schedule_rounded, size: 18),
                label: Text(context.tr('查看任务')),
              ),
            ),
          if (((_draft.canResolve &&
                      const ['create', 'update'].contains(_draft.operation)) ||
                  (_draft.status == 'confirmed' &&
                      _draft.scheduleId != null &&
                      _draft.operation != 'delete')) &&
              (widget.gatewayConfig != null ||
                  (widget.loadConfiguration != null &&
                      widget.saveConfiguration != null))) ...[
            const SizedBox(height: 8),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton.icon(
                onPressed: _editing || _submitting ? null : _editConfiguration,
                icon: const Icon(Icons.tune_rounded, size: 18),
                label: Text(SessionText.editActionLabel),
              ),
            ),
          ],
          if (_draft.canResolve) ...[
            const SizedBox(height: 10),
            Wrap(
              alignment: WrapAlignment.end,
              spacing: 8,
              runSpacing: 8,
              children: [
                OutlinedButton(
                  onPressed: _submitting || _editing
                      ? null
                      : () => _submit(ScheduleDraftAction.cancel),
                  child: Text(context.tr('取消')),
                ),
                const SizedBox(width: 8),
                FilledButton(
                  onPressed: _submitting || _editing
                      ? null
                      : () => _submit(ScheduleDraftAction.confirm),
                  child: _submitting
                      ? const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : Text(context.tr('确认')),
                ),
              ],
            ),
          ] else if ((_draft.runId ?? '').isNotEmpty &&
              widget.onOpenSession != null) ...[
            const SizedBox(height: 10),
            Align(
              alignment: Alignment.centerRight,
              child: FilledButton.icon(
                onPressed: _openingSession ? null : _openExecutionSession,
                icon: _openingSession
                    ? const SizedBox(
                        width: 15,
                        height: 15,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.open_in_new_rounded, size: 17),
                label: Text(context.tr('查看会话')),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
