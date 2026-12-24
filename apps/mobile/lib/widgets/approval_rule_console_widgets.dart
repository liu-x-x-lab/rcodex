import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../l10n/domains/session_text.dart';
import '../models/approval_rule.dart';
import '../theme/app_theme_tokens.dart';
import 'settings_surface.dart';

class ApprovalRulesSummaryStrip extends StatelessWidget {
  const ApprovalRulesSummaryStrip({
    super.key,
    required this.totalRules,
    required this.projectCount,
  });

  final int totalRules;
  final int projectCount;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return SettingsSurface(
      padding: const EdgeInsets.fromLTRB(14, 11, 14, 11),
      child: Row(
        children: [
          Icon(
            Icons.admin_panel_settings_outlined,
            size: 18,
            color: colorScheme.primary,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              SessionText.rulesSummary(totalRules, projectCount),
              style: textTheme.bodySmall?.copyWith(
                color: colorScheme.onSurfaceVariant,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
          const SizedBox(width: 16),
          Flexible(
            child: Text(
              context.tr('下拉刷新'),
              textAlign: TextAlign.end,
              style: textTheme.bodySmall?.copyWith(
                color: colorScheme.onSurfaceVariant,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class ApprovalRuleConsoleCard extends StatelessWidget {
  const ApprovalRuleConsoleCard({
    super.key,
    required this.rule,
    required this.workspaceLabel,
    required this.createdAtLabel,
    required this.expanded,
    required this.deleting,
    required this.onToggleExpanded,
    required this.onDelete,
  });

  final ApprovalRuleModel rule;
  final String workspaceLabel;
  final String createdAtLabel;
  final bool expanded;
  final bool deleting;
  final VoidCallback onToggleExpanded;
  final VoidCallback onDelete;

  Color _accentColor(BuildContext context) {
    final tokens = context.appThemeTokens;
    switch (rule.requestMethod.trim()) {
      case 'item/fileChange/requestApproval':
        return tokens.warning;
      case 'item/commandExecution/requestApproval':
        return tokens.success;
      default:
        return Theme.of(context).colorScheme.primary;
    }
  }

  IconData get _icon {
    switch (rule.requestMethod.trim()) {
      case 'item/fileChange/requestApproval':
        return Icons.edit_document;
      case 'item/commandExecution/requestApproval':
        return Icons.terminal;
      default:
        return Icons.verified_user_outlined;
    }
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;
    final accent = _accentColor(context);

    return SettingsSurface(
      padding: EdgeInsets.zero,
      child: InkWell(
        onTap: onToggleExpanded,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(_icon, size: 17, color: accent),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      rule.requestMethodLabel,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: textTheme.titleSmall?.copyWith(
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      createdAtLabel,
                      textAlign: TextAlign.end,
                      style: textTheme.bodySmall?.copyWith(
                        color: colorScheme.onSurfaceVariant,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Icon(
                    expanded
                        ? Icons.expand_less_rounded
                        : Icons.expand_more_rounded,
                    size: 20,
                    color: colorScheme.onSurfaceVariant,
                  ),
                ],
              ),
              const SizedBox(height: 8),
              _CommandPreview(text: rule.sourceCommand),
              const SizedBox(height: 8),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  _RuleChip(icon: Icons.folder_outlined, label: workspaceLabel),
                  _RuleChip(
                    icon: Icons.rule_rounded,
                    label: rule.matchSummary
                        .replaceFirst(context.tr('命中条件：'), '')
                        .replaceFirst('Match condition:', '')
                        .trim(),
                  ),
                ],
              ),
              if (expanded) ...[
                const SizedBox(height: 12),
                _RuleDetailBlock(
                  title: context.tr('完整项目'),
                  body: rule.workspacePath,
                ),
                const SizedBox(height: 8),
                _RuleDetailBlock(
                  title: context.tr('来源命令'),
                  body: rule.sourceCommand,
                  monospace: true,
                ),
                const SizedBox(height: 8),
                _RuleDetailBlock(
                  title: context.tr('匹配范围'),
                  body: rule.matchingRuleDescription,
                ),
                const SizedBox(height: 10),
                Align(
                  alignment: Alignment.centerRight,
                  child: OutlinedButton.icon(
                    onPressed: deleting ? null : onDelete,
                    icon: const Icon(Icons.delete_outline, size: 18),
                    label: Text(context.tr('删除规则')),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: colorScheme.error,
                      backgroundColor: context.appThemeTokens.dangerSoft,
                      side: BorderSide.none,
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class ApprovalRulesEmptyPanel extends StatelessWidget {
  const ApprovalRulesEmptyPanel({super.key, this.filtered = false});

  final bool filtered;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return SettingsSurface(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            filtered
                ? Icons.filter_alt_off_outlined
                : Icons.rule_folder_outlined,
            size: 20,
            color: colorScheme.primary,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  filtered ? context.tr('当前项目没有规则') : context.tr('还没有自动授权规则'),
                  style: textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w800,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  filtered
                      ? context.tr('切换到其他项目，或在会话里为这个项目重新选择“总是允许”。')
                      : context.tr('以后在授权弹层里选择“总是允许”，规则会出现在这里，方便随时清理。'),
                  style: textTheme.bodySmall?.copyWith(
                    color: colorScheme.onSurfaceVariant,
                    height: 1.35,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _CommandPreview extends StatelessWidget {
  const _CommandPreview({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: colorScheme.surfaceContainerHighest.withValues(alpha: 0.34),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Text(
        text,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontFamily: 'JetBrainsMono',
          fontFamilyFallback: const ['monospace'],
          fontSize: 12,
          color: colorScheme.onSurface,
        ),
      ),
    );
  }
}

class _RuleChip extends StatelessWidget {
  const _RuleChip({required this.icon, required this.label});

  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
      decoration: BoxDecoration(
        color: colorScheme.surfaceContainerHighest.withValues(alpha: 0.28),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: colorScheme.onSurfaceVariant),
          const SizedBox(width: 4),
          Flexible(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: textTheme.bodySmall?.copyWith(
                color: colorScheme.onSurfaceVariant,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _RuleDetailBlock extends StatelessWidget {
  const _RuleDetailBlock({
    required this.title,
    required this.body,
    this.monospace = false,
  });

  final String title;
  final String body;
  final bool monospace;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          title,
          style: textTheme.bodySmall?.copyWith(
            color: colorScheme.onSurfaceVariant,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 5),
        Container(
          width: double.infinity,
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: colorScheme.surfaceContainerHighest.withValues(alpha: 0.28),
            borderRadius: BorderRadius.circular(16),
          ),
          child: SelectableText(
            body,
            style: TextStyle(
              fontFamily: monospace ? 'JetBrainsMono' : null,
              fontFamilyFallback: monospace ? const ['monospace'] : null,
              fontSize: monospace ? 12 : null,
              height: 1.35,
            ),
          ),
        ),
      ],
    );
  }
}
