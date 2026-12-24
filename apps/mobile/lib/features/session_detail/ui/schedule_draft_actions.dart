part of 'schedule_draft_card_view.dart';

extension _DraftActions on _ScheduleDraftCardState {
  Future<void> _submit(ScheduleDraftAction action) async {
    if (_submitting || _editing || !_draft.canResolve) {
      return;
    }
    _update(() {
      _submitting = true;
      _error = '';
    });
    try {
      final updated = await resolveScheduleAction(
        _draft,
        action,
        resolveDraft: widget.resolveDraft,
        gatewayConfig: widget.gatewayConfig,
        gatewayApi: widget.gatewayApi,
      );
      if (!mounted) return;
      _update(() {
        _draft = updated;
      });
    } catch (error) {
      if (!mounted) return;
      _update(() {
        _error = _friendlyError(error);
        if (_error.contains('已过期')) {
          _draft = _draft.copyWith(
            status: 'expired',
            clearConfirmationToken: true,
          );
        } else if (_error.contains('已被修改')) {
          _draft = _draft.copyWith(
            status: 'conflict',
            clearConfirmationToken: true,
          );
        }
      });
    } finally {
      if (mounted) {
        _update(() {
          _submitting = false;
        });
      }
    }
  }

  Future<void> _editConfiguration() async {
    if (_editing || _submitting) return;
    final config = widget.gatewayConfig;
    if (config == null &&
        (widget.loadConfiguration == null ||
            widget.saveConfiguration == null)) {
      return;
    }
    _update(() {
      _editing = true;
      _error = '';
      _notice = '';
    });
    try {
      final original = _draft;
      final updated = await showAppModalBottomSheet<ScheduleDraftModel>(
        context: context,
        isScrollControlled: true,
        isDismissible: false,
        enableDrag: false,
        showDragHandle: false,
        builder: (_) => ScheduleConfigurationSheet(
          load:
              widget.loadConfiguration ??
              () => widget.gatewayApi.fetchScheduleConfiguration(
                config!,
                original,
              ),
          save:
              widget.saveConfiguration ??
              (settings, version) =>
                  widget.gatewayApi.saveScheduleConfiguration(
                    config!,
                    draft: original,
                    settings: settings,
                    expectedVersion: version,
                  ),
        ),
      );
      if (!mounted || updated == null) return;
      _update(() {
        if (updated.id == _draft.id &&
            _draft.isPending &&
            updated.configurationRevision >= _draft.configurationRevision) {
          _draft = updated;
        } else if (updated.id != original.id) {
          // 新草稿由会话事件展示，旧确认卡保留历史，避免同一草稿出现两张卡。
          _notice = context.tr('修改草稿已生成，请在会话中确认。');
        }
      });
    } finally {
      if (mounted) {
        _update(() {
          _editing = false;
        });
      }
    }
  }

  Future<void> _openExecutionSession() async {
    final runId = _draft.runId?.trim() ?? '';
    if (_openingSession || runId.isEmpty || widget.onOpenSession == null) {
      return;
    }
    _update(() {
      _openingSession = true;
      _error = '';
    });
    try {
      final custom = widget.resolveRunSession;
      final config = widget.gatewayConfig;
      final sessionId = custom != null
          ? await custom(runId)
          : config == null
          ? null
          : await widget.gatewayApi.fetchScheduleRunSessionId(config, runId);
      if (!mounted) return;
      if (sessionId == null || sessionId.trim().isEmpty) {
        _update(() {
          _error = AppText.current('执行会话正在创建，请稍后再试。');
        });
        return;
      }
      widget.onOpenSession!(sessionId);
    } catch (error) {
      if (!mounted) return;
      _update(() {
        _error = _friendlyError(error);
      });
    } finally {
      if (mounted) {
        _update(() {
          _openingSession = false;
        });
      }
    }
  }

  String _friendlyError(Object error) {
    final message = error.toString().replaceFirst('Exception: ', '').trim();
    if (message.contains('schedule_draft_expired')) {
      return AppText.current('草稿已过期，请让助手重新生成。');
    }
    if (message.contains('schedule_version_conflict')) {
      return AppText.current('任务已被修改，请重新生成操作草稿。');
    }
    if (message.contains('schedule_draft_not_pending')) {
      return AppText.current('草稿状态已变化，请刷新后查看。');
    }
    return message.isEmpty ? AppText.current('操作失败，请稍后重试。') : message;
  }
}

class _DraftField extends StatelessWidget {
  const _DraftField({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return ConstrainedBox(
      constraints: const BoxConstraints(minWidth: 96, maxWidth: 220),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: tokens.textMuted,
              fontSize: 10.5,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 1),
          Text(
            value,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
              color: tokens.textSecondary,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.09),
        border: Border.all(color: color.withValues(alpha: 0.28)),
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: color,
          fontWeight: FontWeight.w800,
        ),
      ),
    );
  }
}

(String, Color) _statusPresentation(
  BuildContext context,
  String status,
  AppThemeTokens tokens,
) {
  return switch (status) {
    'pending' => (context.tr('待确认'), tokens.warning),
    'confirmed' => (context.tr('已确认'), tokens.success),
    'cancelled' => (context.tr('已取消'), tokens.neutral),
    'expired' => (context.tr('已过期'), tokens.danger),
    'conflict' => (context.tr('已失效'), tokens.danger),
    _ => (status, tokens.neutral),
  };
}

String _operationLabel(BuildContext context, String operation) {
  return switch (operation) {
    'create' => context.tr('新建定时任务'),
    'update' => context.tr('修改定时任务'),
    'pause' => context.tr('暂停定时任务'),
    'resume' => context.tr('恢复定时任务'),
    'delete' => context.tr('删除定时任务'),
    'run_once' => context.tr('立即执行任务'),
    _ => context.tr('定时任务变更'),
  };
}

String _modeLabel(BuildContext context, String mode) {
  return switch (mode) {
    'development' => context.tr('研发任务'),
    'heartbeat' => 'Heartbeat',
    _ => context.tr('日常助手'),
  };
}

String _triggerLabel(BuildContext context, ScheduleDraftInputModel input) {
  if (input.triggerType == 'once') {
    final parsed = DateTime.tryParse(input.runAt ?? '')?.toLocal();
    return parsed == null
        ? context.tr('单次执行')
        : '${context.tr('单次')} ${parsed.month.toString().padLeft(2, '0')}/${parsed.day.toString().padLeft(2, '0')} ${parsed.hour.toString().padLeft(2, '0')}:${parsed.minute.toString().padLeft(2, '0')}';
  }
  if (input.triggerType == 'interval') {
    final minutes = ((input.intervalSeconds ?? 0) / 60).round();
    if (minutes <= 0) return context.tr('固定间隔');
    if (minutes % 1440 == 0) {
      return BotMemoryText.scheduleIntervalDays(minutes ~/ 1440);
    }
    if (minutes % 60 == 0) {
      return BotMemoryText.scheduleIntervalHours(minutes ~/ 60);
    }
    return BotMemoryText.scheduleIntervalMinutes(minutes);
  }
  return input.triggerExpression ?? 'Cron';
}

String _compact(String value, {int maxLength = 220}) {
  final normalized = value.replaceAll(RegExp(r'\s+'), ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return '${normalized.substring(0, maxLength - 3)}...';
}
