import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../../../widgets/taskbots/taskbot_create_mode_views.dart';
import '../../../widgets/botgroups/botgroup_create_draft_helpers.dart';
part 'botgroup_ai_preview.dart';
part 'botgroup_ai_member.dart';

/// 1) AI 创建协作群视图：输入态 -> 生成中（可取消）-> 方案预览与成员微调 -> 幂等提交/重试。
class BotGroupAiCreateView extends StatefulWidget {
  const BotGroupAiCreateView({
    super.key,
    required this.promptController,
    required this.promptText,
    required this.groupNameController,
    required this.phase,
    required this.hasEnabledModel,
    required this.loadingModelCatalog,
    required this.modelSummary,
    required this.workspacePath,
    required this.worktreeMode,
    required this.preferReuseExisting,
    required this.pickingDirectory,
    required this.warnings,
    required this.members,
    required this.onPickModel,
    required this.onPickWorkspace,
    required this.onClearWorkspace,
    required this.onPreferReuseChanged,
    required this.onWorktreeModeChanged,
    required this.onGenerate,
    required this.onCancelGenerating,
    required this.onBackToEditPrompt,
    required this.onToggleMemberSelected,
    required this.onPromoteLead,
    required this.onToggleMemberWritable,
    required this.onCommit,
  });

  final TextEditingController promptController;
  final String promptText;
  final TextEditingController groupNameController;
  final BotGroupAiPhase phase;
  final bool hasEnabledModel;
  final bool loadingModelCatalog;
  final String? modelSummary;
  final String workspacePath;
  final String worktreeMode;
  final bool preferReuseExisting;
  final bool pickingDirectory;
  final List<String> warnings;
  final List<BotGroupAiMemberDraftItem> members;
  final VoidCallback onPickModel;
  final VoidCallback onPickWorkspace;
  final VoidCallback onClearWorkspace;
  final ValueChanged<bool> onPreferReuseChanged;
  final ValueChanged<String> onWorktreeModeChanged;
  final VoidCallback onGenerate;
  final VoidCallback onCancelGenerating;
  final VoidCallback onBackToEditPrompt;
  final void Function(BotGroupAiMemberDraftItem item, bool selected)
  onToggleMemberSelected;
  final ValueChanged<BotGroupAiMemberDraftItem> onPromoteLead;
  final void Function(BotGroupAiMemberDraftItem item, bool allowWrite)
  onToggleMemberWritable;
  final VoidCallback onCommit;

  @override
  State<BotGroupAiCreateView> createState() => _BotGroupAiCreateViewState();
}

class _BotGroupAiCreateViewState extends State<BotGroupAiCreateView> {
  void _update(VoidCallback change) => setState(change);
  String? _expandedMemberKey;

  bool get _hasWorkspace => widget.workspacePath.trim().isNotEmpty;

  Widget _buildInputForm(BuildContext context) {
    final tokens = context.appThemeTokens;
    final generating = widget.phase == BotGroupAiPhase.generating;

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (!widget.loadingModelCatalog && !widget.hasEnabledModel) ...[
          const BotGroupNoModelBanner(
            key: ValueKey('botgroup-ai-no-model-banner'),
          ),
          const SizedBox(height: 12),
        ],
        TextField(
          key: const ValueKey('botgroup-ai-prompt-input'),
          controller: widget.promptController,
          enabled: !generating,
          minLines: 4,
          maxLines: 6,
          maxLength: 2000,
          buildCounter:
              (
                context, {
                required currentLength,
                required isFocused,
                required maxLength,
              }) {
                if (currentLength <= 1800) return null;
                return Text(
                  '$currentLength/$maxLength',
                  style: Theme.of(
                    context,
                  ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
                );
              },
          textInputAction: TextInputAction.newline,
          decoration: InputDecoration(
            labelText: context.tr('想要组建什么样的团队？'),
            hintText: context.tr('例如：负责 Flutter 客户端与后端迭代的产品研发群'),
            alignLabelWithHint: true,
            filled: true,
            fillColor: tokens.surfaceSoft,
            border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: BorderSide(
                color: tokens.border.withValues(alpha: 0.72),
                width: 0.8,
              ),
            ),
            enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: BorderSide(
                color: tokens.border.withValues(alpha: 0.72),
                width: 0.8,
              ),
            ),
          ),
        ),
        const SizedBox(height: 12),
        TaskBotCreateSelectorTile(
          key: const ValueKey('botgroup-ai-model-picker'),
          icon: Icons.auto_awesome_outlined,
          label: context.tr('默认模型'),
          value: widget.loadingModelCatalog
              ? context.tr('正在加载模型目录…')
              : widget.modelSummary,
          placeholder: context.tr('未选择模型'),
          busy: generating || widget.loadingModelCatalog,
          onTap: widget.hasEnabledModel ? widget.onPickModel : null,
        ),
        const SizedBox(height: 8),
        TaskBotCreateSelectorTile(
          key: const ValueKey('botgroup-ai-workspace-picker'),
          icon: Icons.folder_outlined,
          label: context.tr('项目目录（可选）'),
          value: formatShortWorkspacePath(widget.workspacePath),
          placeholder: context.tr('未绑定'),
          busy: generating || widget.pickingDirectory,
          onTap: widget.onPickWorkspace,
          onClear: _hasWorkspace ? widget.onClearWorkspace : null,
        ),
        const SizedBox(height: 8),
        BotGroupCompactSwitchRow(
          icon: Icons.group_add_outlined,
          label: context.tr('优先复用已有智能体'),
          value: widget.preferReuseExisting,
          switchKey: const ValueKey('botgroup-ai-reuse-switch'),
          disabled: generating,
          onChanged: widget.onPreferReuseChanged,
        ),
        const SizedBox(height: 16),
        if (generating)
          Row(
            children: [
              Expanded(
                child: Container(
                  height: 44,
                  padding: const EdgeInsets.symmetric(horizontal: 14),
                  decoration: BoxDecoration(
                    color: tokens.primarySoft,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      SizedBox.square(
                        dimension: 15,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: tokens.primary,
                        ),
                      ),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          context.tr('正在生成方案…'),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.labelLarge
                              ?.copyWith(
                                color: tokens.primary,
                                fontWeight: FontWeight.w600,
                              ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(width: 10),
              OutlinedButton(
                key: const ValueKey('botgroup-ai-cancel-btn'),
                onPressed: widget.onCancelGenerating,
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size(76, 44),
                  shape: const StadiumBorder(),
                ),
                child: Text(context.tr('取消')),
              ),
            ],
          )
        else
          FilledButton.icon(
            key: const ValueKey('botgroup-ai-submit-btn'),
            onPressed:
                widget.hasEnabledModel &&
                    !widget.loadingModelCatalog &&
                    widget.promptText.trim().isNotEmpty
                ? widget.onGenerate
                : null,
            style: FilledButton.styleFrom(
              minimumSize: const Size(double.infinity, 44),
              shape: const StadiumBorder(),
            ),
            icon: const Icon(Icons.auto_awesome_rounded, size: 18),
            label: Text(
              context.tr('AI 生成团队方案'),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final showPreview =
        widget.phase == BotGroupAiPhase.preview ||
        widget.phase == BotGroupAiPhase.creating ||
        widget.phase == BotGroupAiPhase.commitFailed;
    return showPreview ? _buildPreview(context) : _buildInputForm(context);
  }
}
