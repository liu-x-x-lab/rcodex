part of 'approval_bottom_sheet_view.dart';

class _ApprovalChip extends StatelessWidget {
  const _ApprovalChip({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
      decoration: BoxDecoration(
        color: tokens.warningSoft,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: tokens.warning,
          fontWeight: FontWeight.w800,
        ),
      ),
    );
  }
}

class _InfoBanner extends StatelessWidget {
  const _InfoBanner({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: tokens.successSoft,
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Text(
        text,
        style: Theme.of(context).textTheme.bodySmall?.copyWith(
          color: tokens.success,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }
}

class _ErrorBanner extends StatelessWidget {
  const _ErrorBanner({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: tokens.dangerSoft,
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.error_outline_rounded, size: 18, color: tokens.danger),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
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

class _CommandPreview extends StatefulWidget {
  const _CommandPreview({required this.command});

  final String command;
  @override
  State<_CommandPreview> createState() => _CommandPreviewState();
}

class _CommandPreviewState extends State<_CommandPreview> {
  bool expanded = false;
  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: colorScheme.inverseSurface,
        borderRadius: AppSettingsStyle.controlRadius,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SelectableText(
            widget.command,
            maxLines: expanded ? null : 4,
            style: TextStyle(
              color: colorScheme.onInverseSurface,
              fontFamily: 'JetBrainsMono',
              fontFamilyFallback: const ['monospace'],
              fontSize: 12,
              height: 1.45,
            ),
          ),
          if (widget.command.length > 20 || widget.command.contains('\n'))
            TextButton(
              onPressed: () => setState(() => expanded = !expanded),
              child: Text(
                context.tr(expanded ? '收起' : '展开'),
                style: TextStyle(color: colorScheme.onInverseSurface),
              ),
            ),
        ],
      ),
    );
  }
}

class _MetaPill extends StatelessWidget {
  const _MetaPill({required this.icon, required this.label});

  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
      decoration: BoxDecoration(
        color: tokens.neutralSoft,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: tokens.textSecondary),
          const SizedBox(width: 5),
          Flexible(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 220),
              child: Text(
                label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  color: tokens.textSecondary,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _TechnicalDetails extends StatelessWidget {
  const _TechnicalDetails({
    required this.approval,
    required this.rawEvent,
    required this.sourceEventType,
  });

  final ApprovalRequestModel approval;
  final String rawEvent;
  final String sourceEventType;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final debugText =
        'threadId: ${approval.threadId ?? ''}\n'
        'turnId: ${approval.turnId ?? ''}\n'
        'itemId: ${approval.itemId ?? ''}\n'
        'backendRequestId: ${approval.backendRequestId ?? ''}';

    return Theme(
      data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
      child: ExpansionTile(
        tilePadding: EdgeInsets.zero,
        childrenPadding: EdgeInsets.zero,
        shape: const Border(),
        collapsedShape: const Border(),
        dense: true,
        title: Text(
          context.tr('查看技术细节'),
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
            color: tokens.textMuted,
            fontWeight: FontWeight.w700,
          ),
        ),
        children: [
          if (sourceEventType.isNotEmpty)
            _TechnicalBlock(title: context.tr('来源事件'), body: sourceEventType),
          if ((approval.threadId ?? '').isNotEmpty ||
              (approval.turnId ?? '').isNotEmpty ||
              (approval.itemId ?? '').isNotEmpty ||
              (approval.backendRequestId ?? '').isNotEmpty)
            _TechnicalBlock(title: context.tr('调试字段'), body: debugText),
          if (rawEvent.isNotEmpty)
            _TechnicalBlock(title: context.tr('原始事件'), body: rawEvent),
        ],
      ),
    );
  }
}

class _TechnicalBlock extends StatelessWidget {
  const _TechnicalBlock({required this.title, required this.body});

  final String title;
  final String body;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              color: tokens.textSecondary,
              fontWeight: FontWeight.w800,
            ),
          ),
          const SizedBox(height: 6),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: tokens.neutralSoft,
              borderRadius: AppSettingsStyle.controlRadius,
            ),
            child: SelectableText(
              body,
              style: TextStyle(
                fontFamily: 'JetBrainsMono',
                fontFamilyFallback: const ['monospace'],
                fontSize: 11,
                height: 1.4,
                color: tokens.textSecondary,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _ApprovalActions extends StatelessWidget {
  const _ApprovalActions({
    required this.approval,
    required this.submitting,
    required this.hasError,
    required this.onResolve,
  });

  final ApprovalRequestModel approval;
  final bool submitting;
  final bool hasError;
  final Future<void> Function(ApprovalRequestModel approval, String decision)
  onResolve;

  @override
  Widget build(BuildContext context) {
    if (!approval.isPending) return const SizedBox.shrink();
    final tokens = context.appThemeTokens;
    final allowed = approval.allowedDecisions;
    final highRisk = isHighRiskApproval(approval);
    return Wrap(
      spacing: 10,
      runSpacing: 10,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        if (allowed.contains('approved'))
          highRisk
              ? HoldToConfirmButton(
                  key: ValueKey('approval-hold-confirm-${approval.id}'),
                  label: context.tr('长按批准执行'),
                  icon: Icons.shield_outlined,
                  submitting: submitting,
                  hasError: hasError,
                  accentColor: tokens.warning,
                  onConfirmed: () => onResolve(approval, 'approved'),
                )
              : FilledButton.icon(
                  onPressed: submitting
                      ? null
                      : () {
                          AppHaptics.action();
                          onResolve(approval, 'approved');
                        },
                  icon: const Icon(Icons.check_rounded),
                  label: Text(context.trCompact('批准一次')),
                ),
        if (allowed.contains('always'))
          FilledButton.tonalIcon(
            onPressed: submitting
                ? null
                : () {
                    AppHaptics.action();
                    onResolve(approval, 'always');
                  },
            icon: const Icon(Icons.verified_user_outlined),
            label: Text(context.trCompact('总是允许')),
          ),
        if (allowed.contains('rejected'))
          FilledButton.tonalIcon(
            onPressed: submitting
                ? null
                : () {
                    AppHaptics.action();
                    onResolve(approval, 'rejected');
                  },
            icon: const Icon(Icons.close_rounded),
            label: Text(context.tr('拒绝')),
            style: FilledButton.styleFrom(
              foregroundColor: tokens.danger,
              backgroundColor: tokens.dangerSoft,
            ),
          ),
      ],
    );
  }
}
