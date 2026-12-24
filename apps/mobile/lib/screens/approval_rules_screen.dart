import '../features/settings/state/approval_rules_controller.dart';
import '../widgets/target_controller_state.dart';
import 'package:flutter/material.dart';

import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../l10n/app_text.dart';
import '../l10n/domains/session_text.dart';
import '../models/approval_rule.dart';
import '../models/auth_config.dart';
import '../widgets/app_toast.dart';
import '../widgets/approval_rule_console_widgets.dart';
import '../widgets/settings_ui.dart';

class ApprovalRulesScreen extends StatefulWidget {
  const ApprovalRulesScreen({super.key, required this.config});

  final AuthConfig config;

  @override
  State<ApprovalRulesScreen> createState() => _ApprovalRulesScreenState();
}

class _ApprovalRulesScreenState extends State<ApprovalRulesScreen>
    with TargetControllerState<ApprovalRulesScreen, ApprovalRulesController> {
  ApprovalRulesController get c => controller;
  @override
  Object identityOf(ApprovalRulesScreen page) => (page.config,);
  @override
  ApprovalRulesController createController() =>
      ApprovalRulesController(config: widget.config);
  Future<void> _deleteRule(ApprovalRuleModel rule) async {
    final c = this.c;
    final shouldDelete = await showSettingsConfirmDialog(
      context: context,
      title: context.tr('删除自动授权规则'),
      message: SessionText.deleteApprovalRuleMessage(rule.workspacePath),
      confirmLabel: context.tr('删除'),
      destructive: true,
      icon: Icons.delete_outline_rounded,
    );

    if (!shouldDelete || !mounted) {
      return;
    }

    try {
      final removed = await c.remove(rule);
      if (!mounted || !c.active || !removed) return;
      AppToast.showSuccess(context, context.tr('自动授权规则已删除。'));
    } catch (error) {
      if (!mounted || !c.active) {
        return;
      }

      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    }
  }

  String _workspaceLabel(String workspace) {
    if (workspace == ApprovalRulesController.allWorkspaceKey) {
      return AppText.current('全部项目');
    }

    final parts = workspace
        .split('/')
        .where((item) => item.isNotEmpty)
        .toList();
    if (parts.length < 2) {
      return parts.isEmpty ? workspace : parts.first;
    }

    return '${parts[parts.length - 2]}/${parts.last}';
  }

  String _formatTimeLabel(String value) {
    final dateTime = DateTime.tryParse(value);
    if (dateTime == null) {
      return AppText.current('时间未知');
    }

    final local = dateTime.toLocal();
    return '${local.year}-${local.month.toString().padLeft(2, '0')}-'
        '${local.day.toString().padLeft(2, '0')} '
        '${local.hour.toString().padLeft(2, '0')}:'
        '${local.minute.toString().padLeft(2, '0')}';
  }

  Widget _buildRuleCard(ApprovalRuleModel rule) {
    final isExpanded = c.expandedRuleIds.contains(rule.id);
    return ApprovalRuleConsoleCard(
      rule: rule,
      workspaceLabel: _workspaceLabel(rule.workspacePath),
      createdAtLabel: _formatTimeLabel(rule.createdAt),
      expanded: isExpanded,
      deleting: c.deleting,
      onToggleExpanded: () {
        c.change(() {
          if (isExpanded) {
            c.expandedRuleIds.remove(rule.id);
          } else {
            c.expandedRuleIds.add(rule.id);
          }
        });
      },
      onDelete: () => _deleteRule(rule),
    );
  }

  Widget _buildBody() {
    if (c.loading && c.rules.isEmpty && c.errorMessage == null) {
      return SettingsLoadingState(label: context.tr('正在读取授权规则'));
    }
    if (c.errorMessage != null && c.rules.isEmpty) {
      return SettingsErrorState(
        title: context.tr('无法读取自动授权规则'),
        message: c.errorMessage,
        onRetry: c.loadRules,
        icon: Icons.verified_user_outlined,
      );
    }

    final workspaceOptions = <String>{
      ApprovalRulesController.allWorkspaceKey,
      ...c.rules.map((rule) => rule.workspacePath),
    }.toList();
    final filteredRules =
        c.selectedWorkspace == ApprovalRulesController.allWorkspaceKey
        ? c.rules
        : c.rules
              .where((rule) => rule.workspacePath == c.selectedWorkspace)
              .toList();
    final groupedRules = <String, List<ApprovalRuleModel>>{};
    for (final rule in filteredRules) {
      groupedRules
          .putIfAbsent(rule.workspacePath, () => <ApprovalRuleModel>[])
          .add(rule);
    }
    final projectCount = c.rules
        .map((rule) => rule.workspacePath)
        .toSet()
        .length;
    final colorScheme = Theme.of(context).colorScheme;
    final textTheme = Theme.of(context).textTheme;

    return SettingsPageBody(
      onRefresh: c.loadRules,
      children: [
        ApprovalRulesSummaryStrip(
          totalRules: c.rules.length,
          projectCount: projectCount,
        ),
        const SizedBox(height: 10),
        if (c.errorMessage != null) ...[
          SettingsNotice(
            title: context.tr('无法读取自动授权规则'),
            message: c.errorMessage!,
            tone: SettingsNoticeTone.danger,
          ),
        ] else if (c.rules.isEmpty)
          const ApprovalRulesEmptyPanel()
        else ...[
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: workspaceOptions.map((workspace) {
                final isSelected = workspace == c.selectedWorkspace;
                return Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: ChoiceChip(
                    label: Text(_workspaceLabel(workspace)),
                    selected: isSelected,
                    showCheckmark: false,
                    visualDensity: VisualDensity.compact,
                    labelStyle: textTheme.bodySmall?.copyWith(
                      color: isSelected
                          ? colorScheme.primary
                          : colorScheme.onSurfaceVariant,
                      fontWeight: FontWeight.w700,
                    ),
                    selectedColor: colorScheme.primary.withValues(alpha: 0.12),
                    backgroundColor: colorScheme.surfaceContainerHighest
                        .withValues(alpha: 0.28),
                    shape: StadiumBorder(side: BorderSide.none),
                    onSelected: (_) {
                      c.change(() {
                        c.selectedWorkspace = workspace;
                      });
                    },
                  ),
                );
              }).toList(),
            ),
          ),
          const SizedBox(height: 10),
          if (filteredRules.isEmpty)
            const ApprovalRulesEmptyPanel(filtered: true)
          else
            ...groupedRules.entries.map((entry) {
              return Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SettingsSectionLabel(_workspaceLabel(entry.key)),
                    ...entry.value.indexed.map((indexedRule) {
                      final (index, rule) = indexedRule;
                      return Padding(
                        padding: EdgeInsets.only(
                          bottom: index == entry.value.length - 1 ? 0 : 8,
                        ),
                        child: _buildRuleCard(rule),
                      );
                    }),
                  ],
                ),
              );
            }),
        ],
      ],
    );
  }

  @override
  Widget buildPage(BuildContext context, ApprovalRulesController c) {
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('自动授权')),
        actions: [
          IconButton(
            tooltip: context.trCompact('刷新'),
            onPressed: c.loading ? null : c.loadRules,
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: _buildBody(),
    );
  }
}
