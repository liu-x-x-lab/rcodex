import 'package:flutter/material.dart';

import '../../features/taskbots/state/taskbot_access.dart';
import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/taskbot.dart';
import '../../theme/app_modal_style.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_modal_bottom_sheet.dart';
import '../app_toast.dart';

/// 移动端小助手「技能卡片」面板：展示已装备的技能卡片，支持搜索添加本机技能与移除。
class TaskBotSkillsTab extends StatefulWidget {
  const TaskBotSkillsTab({
    super.key,
    required this.config,
    required this.botId,
    required this.botName,
    required this.initialSkills,
    required this.gatewayApi,
    this.onSkillsChanged,
  });

  final AuthConfig config;
  final String botId;
  final String botName;
  final List<TaskBotSkillBindingModel> initialSkills;
  final GatewayApi gatewayApi;
  final ValueChanged<List<TaskBotSkillBindingModel>>? onSkillsChanged;

  @override
  State<TaskBotSkillsTab> createState() => _TaskBotSkillsTabState();
}

class _TaskBotSkillsTabState extends State<TaskBotSkillsTab> {
  late List<TaskBotSkillBindingModel> _skills = widget.initialSkills;
  bool _saving = false;

  @override
  void didUpdateWidget(covariant TaskBotSkillsTab oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.initialSkills != widget.initialSkills) {
      _skills = widget.initialSkills;
    }
  }

  Future<void> _saveSkills(
    List<TaskBotSkillBindingModel> nextSkills,
    String successMessage,
  ) async {
    if (_saving) return;
    setState(() => _saving = true);
    try {
      final updated = await widget.gatewayApi.updateTaskBotSkills(
        widget.config,
        widget.botId,
        nextSkills,
      );
      if (!mounted) return;
      setState(() => _skills = updated.skills);
      widget.onSkillsChanged?.call(updated.skills);
      AppToast.showSuccess(context, successMessage);
    } catch (error) {
      if (mounted) AppToast.showError(context, error.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _openAddSkillSheet() async {
    final equippedIds = _skills.map((s) => s.id.toLowerCase()).toSet();
    final picked = await showAppModalBottomSheet<List<TaskBotSkillBindingModel>>(
      context: context,
      isScrollControlled: true,
      maxWidth: AppModalStyle.processSheetMaxWidth,
      maxHeightRatio: AppModalStyle.lightMenuSheetMaxHeightRatio,
      builder: (sheetCtx) => _SkillCatalogPickerSheet(
        config: widget.config,
        botName: widget.botName,
        gatewayApi: widget.gatewayApi,
        equippedIds: equippedIds,
      ),
    );
    if (picked == null || picked.isEmpty || !mounted) return;
    await _saveSkills(
      [..._skills, ...picked],
      '${context.tr('已装备')} ${picked.length} ${context.tr('项技能')}',
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                '${context.tr('已装备技能')}（${_skills.length}）',
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  fontWeight: FontWeight.w700,
                  color: tokens.textPrimary,
                ),
              ),
            ),
            OutlinedButton.icon(
              key: const ValueKey('taskbot-add-skill-btn'),
              onPressed: _saving ? null : _openAddSkillSheet,
              icon: _saving
                  ? const SizedBox.square(
                      dimension: 14,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.add_rounded, size: 16),
              label: Text(context.tr('添加技能')),
            ),
          ],
        ),
        const SizedBox(height: 10),
        Flexible(
          fit: FlexFit.loose,
          child: _skills.isEmpty
              ? Padding(
                  padding: const EdgeInsets.symmetric(vertical: 20),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.auto_awesome_outlined,
                        size: 28,
                        color: tokens.textMuted,
                      ),
                      const SizedBox(height: 8),
                      Text(
                        context.tr('暂未装备专属技能'),
                        style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                          color: tokens.textSecondary,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        context.tr('添加技能卡片后，单聊与群聊都将自动注入对应技能规范'),
                        textAlign: TextAlign.center,
                        style: Theme.of(context).textTheme.bodySmall?.copyWith(
                          color: tokens.textMuted,
                        ),
                      ),
                    ],
                  ),
                )
              : ListView.separated(
                  shrinkWrap: true,
                  itemCount: _skills.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 8),
                  itemBuilder: (context, index) {
                    final skill = _skills[index];
                    return Container(
                      key: ValueKey('taskbot-skill-card-${skill.id}'),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: tokens.surfaceSoft,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Container(
                                width: 26,
                                height: 26,
                                decoration: BoxDecoration(
                                  color: tokens.primary.withValues(alpha: 0.12),
                                  borderRadius: BorderRadius.circular(8),
                                ),
                                child: Icon(
                                  Icons.auto_awesome_rounded,
                                  size: 14,
                                  color: tokens.primary,
                                ),
                              ),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  skill.name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: Theme.of(context)
                                      .textTheme
                                      .titleSmall
                                      ?.copyWith(fontWeight: FontWeight.w700),
                                ),
                              ),
                              IconButton(
                                visualDensity: VisualDensity.compact,
                                tooltip: context.tr('移除技能'),
                                onPressed: _saving
                                    ? null
                                    : () => _saveSkills(
                                        _skills
                                            .where((s) => s.id != skill.id)
                                            .toList(growable: false),
                                        context.tr('已移除技能'),
                                      ),
                                icon: Icon(
                                  Icons.close_rounded,
                                  size: 16,
                                  color: tokens.textMuted,
                                ),
                              ),
                            ],
                          ),
                          if (skill.description.isNotEmpty) ...[
                            const SizedBox(height: 6),
                            Text(
                              skill.description,
                              maxLines: 3,
                              overflow: TextOverflow.ellipsis,
                              style: Theme.of(context).textTheme.bodySmall
                                  ?.copyWith(
                                    color: tokens.textSecondary,
                                    height: 1.4,
                                  ),
                            ),
                          ],
                          if (skill.note.isNotEmpty) ...[
                            const SizedBox(height: 6),
                            Container(
                              width: double.infinity,
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 5,
                              ),
                              decoration: BoxDecoration(
                                color: tokens.surfaceSoft,
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: Text(
                                skill.note,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(context).textTheme.labelSmall
                                    ?.copyWith(color: tokens.textMuted),
                              ),
                            ),
                          ],
                        ],
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }
}

class _SkillCatalogPickerSheet extends StatefulWidget {
  const _SkillCatalogPickerSheet({
    required this.config,
    required this.botName,
    required this.gatewayApi,
    required this.equippedIds,
  });

  final AuthConfig config;
  final String botName;
  final GatewayApi gatewayApi;
  final Set<String> equippedIds;

  @override
  State<_SkillCatalogPickerSheet> createState() =>
      _SkillCatalogPickerSheetState();
}

class _SkillCatalogPickerSheetState extends State<_SkillCatalogPickerSheet> {
  final _search = TextEditingController();
  List<TaskBotAvailableSkillModel> _catalog = const [];
  final Set<String> _selectedIds = <String>{};
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _load({bool refresh = false}) async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final list = await widget.gatewayApi.fetchAvailableTaskBotSkills(
        widget.config,
        forceRefresh: refresh,
      );
      if (!mounted) return;
      setState(() {
        _catalog = list;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _error = error.toString();
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final q = _search.text.trim().toLowerCase();
    final filtered = _catalog
        .where(
          (item) =>
              q.isEmpty ||
              item.id.toLowerCase().contains(q) ||
              item.name.toLowerCase().contains(q) ||
              item.description.toLowerCase().contains(q),
        )
        .toList(growable: false);

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    '${context.tr('添加技能')} · ${widget.botName}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ),
                FilledButton(
                  onPressed: _selectedIds.isEmpty
                      ? null
                      : () {
                          final picked = _catalog
                              .where(
                                (item) =>
                                    _selectedIds.contains(item.id.toLowerCase()),
                              )
                              .map(
                                (item) => TaskBotSkillBindingModel(
                                  id: item.id,
                                  name: item.name,
                                  path: item.path,
                                  description: item.description,
                                ),
                              )
                              .toList(growable: false);
                          Navigator.of(context).pop(picked);
                        },
                  child: Text(
                    _selectedIds.isEmpty
                        ? context.tr('确定')
                        : '${context.tr('装备')} (${_selectedIds.length})',
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
            TextField(
              controller: _search,
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                prefixIcon: const Icon(Icons.search_rounded, size: 18),
                hintText: context.tr('搜索技能名称或简介，例如 shadcn…'),
                isDense: true,
                border: const OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 10),
            Flexible(
              fit: FlexFit.loose,
              child: _loading
                  ? const Padding(
                      padding: EdgeInsets.all(24),
                      child: Center(child: CircularProgressIndicator()),
                    )
                  : _error != null
                  ? Padding(
                      padding: const EdgeInsets.all(16),
                      child: Center(
                        child: Text(
                          _error!,
                          style: TextStyle(color: tokens.danger),
                        ),
                      ),
                    )
                  : filtered.isEmpty
                  ? Padding(
                      padding: const EdgeInsets.all(20),
                      child: Center(
                        child: Text(
                          context.tr('未找到匹配的技能'),
                          style: TextStyle(color: tokens.textMuted),
                        ),
                      ),
                    )
                  : ListView.separated(
                      shrinkWrap: true,
                      itemCount: filtered.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 6),
                      itemBuilder: (context, index) {
                        final item = filtered[index];
                        final key = item.id.toLowerCase();
                        final equipped = widget.equippedIds.contains(key);
                        final checked = _selectedIds.contains(key);
                        return CheckboxListTile(
                          value: equipped || checked,
                          onChanged: equipped
                              ? null
                              : (v) {
                                  setState(() {
                                    if (v == true) {
                                      _selectedIds.add(key);
                                    } else {
                                      _selectedIds.remove(key);
                                    }
                                  });
                                },
                          dense: true,
                          contentPadding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 2,
                          ),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(10),
                            side: BorderSide(color: tokens.border),
                          ),
                          title: Row(
                            children: [
                              Expanded(
                                child: Text(
                                  item.name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                              if (equipped)
                                Text(
                                  context.tr('已装备'),
                                  style: Theme.of(context).textTheme.labelSmall
                                      ?.copyWith(color: tokens.textMuted),
                                ),
                            ],
                          ),
                          subtitle: item.description.isNotEmpty
                              ? Text(
                                  item.description,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                )
                              : null,
                        );
                      },
                    ),
            ),
          ],
        ),
    );
  }
}
