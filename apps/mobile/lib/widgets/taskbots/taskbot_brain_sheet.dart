import 'package:flutter/material.dart';

import '../../features/taskbots/state/taskbot_access.dart';
import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/taskbot.dart';
import '../../theme/app_modal_style.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_modal_bottom_sheet.dart';
import '../app_toast.dart';
import 'taskbot_skills_tab.dart';

/// 小助手「身份 / 人设 / 长期记忆」只读查看与一键提炼面板。
Future<void> showTaskBotBrainSheet(
  BuildContext context, {
  required AuthConfig config,
  required TaskBotModel bot,
  required GatewayApi gatewayApi,
  VoidCallback? onUpdated,
}) {
  return showAppModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    maxWidth: AppModalStyle.processSheetMaxWidth,
    maxHeightRatio: AppModalStyle.formManagerSheetMaxHeightRatio,
    builder: (sheetContext) => _TaskBotBrainSheetBody(
      config: config,
      bot: bot,
      gatewayApi: gatewayApi,
      onUpdated: onUpdated,
    ),
  );
}

class _TaskBotBrainSheetBody extends StatefulWidget {
  const _TaskBotBrainSheetBody({
    required this.config,
    required this.bot,
    required this.gatewayApi,
    this.onUpdated,
  });

  final AuthConfig config;
  final TaskBotModel bot;
  final GatewayApi gatewayApi;
  final VoidCallback? onUpdated;

  @override
  State<_TaskBotBrainSheetBody> createState() => _TaskBotBrainSheetBodyState();
}

class _TaskBotBrainSheetBodyState extends State<_TaskBotBrainSheetBody> {
  int _selectedTab = 0;
  bool _loading = true;
  bool _extractingMemory = false;
  bool _extractingPersona = false;
  String? _error;
  TaskBotCoreFiles? _files;
  late List<TaskBotSkillBindingModel> _skills = widget.bot.skills;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final files = await widget.gatewayApi.fetchTaskBotCoreFiles(
        widget.config,
        widget.bot.id,
      );
      if (!mounted) return;
      setState(() {
        _files = files;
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

  Future<void> _extractMemory() async {
    if (_extractingMemory) return;
    setState(() => _extractingMemory = true);
    try {
      final res = await widget.gatewayApi.extractTaskBotMemory(
        widget.config,
        widget.bot.id,
      );
      if (!mounted) return;
      final added = (res['addedMemories'] as num?)?.toInt() ?? 0;
      AppToast.show(
        context,
        added > 0
            ? '${context.tr('已沉淀')} $added ${context.tr('条长期记忆')}'
            : context.tr('近期记录中暂无需要新增的长期记忆'),
      );
      widget.onUpdated?.call();
      await _load();
    } catch (error) {
      if (mounted) AppToast.showError(context, error.toString());
    } finally {
      if (mounted) setState(() => _extractingMemory = false);
    }
  }

  Future<void> _extractPersona() async {
    if (_extractingPersona) return;
    setState(() => _extractingPersona = true);
    try {
      final res = await widget.gatewayApi.extractTaskBotPersona(
        widget.config,
        widget.bot.id,
      );
      if (!mounted) return;
      final completeness =
          ((res['personaState'] as Map<String, dynamic>?)?['completeness']
                  as num?)
              ?.toInt() ??
          0;
      AppToast.show(
        context,
        '${context.tr('已自动提炼人格档案')}（$completeness%）',
      );
      widget.onUpdated?.call();
      await _load();
    } catch (error) {
      if (mounted) AppToast.showError(context, error.toString());
    } finally {
      if (mounted) setState(() => _extractingPersona = false);
    }
  }

  String _activeContent() {
    final files = _files;
    if (files == null) return '';
    return switch (_selectedTab) {
      1 => files.identity,
      2 => files.soul,
      3 => files.memory,
      _ => files.heartbeat,
    };
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final persona = _files?.personaState;
    final mem = _files?.memoryState;

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
            Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${widget.bot.name} · ${context.tr('记忆与人格')}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(fontWeight: FontWeight.w700),
                      ),
                      if (persona != null || mem?.lastExtractedSummary != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 2),
                          child: Text(
                            [
                              if (persona != null)
                                '${context.tr('人格完整度')} ${persona.completeness}%',
                              if (mem?.lastExtractedSummary != null)
                                mem!.lastExtractedSummary!,
                            ].join(' · '),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.labelSmall
                                ?.copyWith(color: tokens.textMuted),
                          ),
                        ),
                    ],
                  ),
                ),
                IconButton(
                  onPressed: _loading ? null : _load,
                  tooltip: context.tr('刷新'),
                  icon: const Icon(Icons.refresh_rounded, size: 20),
                ),
              ],
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                OutlinedButton.icon(
                  onPressed: _extractingMemory ? null : _extractMemory,
                  icon: _extractingMemory
                      ? const SizedBox.square(
                          dimension: 14,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.auto_fix_high_rounded, size: 16),
                  label: Text(context.tr('立即提炼记忆')),
                ),
                OutlinedButton.icon(
                  onPressed: _extractingPersona ? null : _extractPersona,
                  icon: _extractingPersona
                      ? const SizedBox.square(
                          dimension: 14,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.psychology_alt_outlined, size: 16),
                  label: Text(context.tr('自动提炼人格')),
                ),
              ],
            ),
            const SizedBox(height: 12),
            SegmentedButton<int>(
              showSelectedIcon: false,
              segments: [
                ButtonSegment(
                  value: 0,
                  label: Text(
                    _skills.isEmpty
                        ? context.tr('技能')
                        : '${context.tr('技能')}(${_skills.length})',
                  ),
                ),
                ButtonSegment(value: 1, label: Text(context.tr('身份'))),
                ButtonSegment(value: 2, label: Text(context.tr('人设'))),
                ButtonSegment(value: 3, label: Text(context.tr('记忆'))),
                ButtonSegment(value: 4, label: Text(context.tr('巡检'))),
              ],
              selected: {_selectedTab},
              onSelectionChanged: (next) {
                setState(() => _selectedTab = next.first);
              },
            ),
            const SizedBox(height: 12),
            Flexible(
              fit: FlexFit.loose,
              child: _selectedTab == 0
                  ? TaskBotSkillsTab(
                      config: widget.config,
                      botId: widget.bot.id,
                      botName: widget.bot.name,
                      initialSkills: _skills,
                      gatewayApi: widget.gatewayApi,
                      onSkillsChanged: (next) {
                        setState(() => _skills = next);
                        widget.onUpdated?.call();
                      },
                    )
                  : Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: tokens.surfaceSoft,
                        borderRadius: BorderRadius.circular(12),
                      ),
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
                          : SingleChildScrollView(
                              child: SelectableText(
                                _activeContent().trim().isEmpty
                                    ? context.tr('暂无内容')
                                    : _activeContent(),
                                style: Theme.of(context).textTheme.bodySmall
                                    ?.copyWith(height: 1.55),
                              ),
                            ),
                    ),
            ),
          ],
        ),
    );
  }
}
