import 'dart:async';

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/botgroup.dart';
import '../../../models/taskbot.dart';
import '../../../screens/botgroup_settings_screen.dart';
import '../../../screens/directory_picker_screen.dart';
import '../../../theme/app_modal_style.dart';
import '../../../theme/app_motion.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../di/app_scope.dart';
import '../../../routing/app_router.dart';
import '../../../widgets/app_modal_bottom_sheet.dart';
import '../../../widgets/taskbots/taskbot_avatar.dart';
import '../../../widgets/botgroups/botgroup_create_manual_view.dart';
import '../state/botgroup_create_drafts.dart';
import '../state/botgroup_editor_controller.dart';

part 'botgroup_editor_member_detail.dart';
part 'botgroup_editor_member_overview.dart';
part 'botgroup_editor_sections.dart';

/// 移动端新建 / 编辑 BOT 群弹窗（对齐 Console 团队管理规则）：
/// - 移除旧版多角色下拉，改由「群负责人（唯一）」+「允许修改工作区文件」+「职能/专长」表达；
/// - 勾选成员时自动保障恰好 1 名负责人，避免漏选导致保存受阻；
/// - 校验与提交失败直接在弹窗顶部内联展示，防止底层 SnackBar 被模态弹窗遮挡。
class BotGroupEditorSheet extends StatefulWidget {
  const BotGroupEditorSheet({
    super.key,
    required this.availableBots,
    this.initialGroup,
    this.config,
    this.gatewayApi = const BotGroupEditorApi(),
    this.onSubmitGroup,
  });

  final List<TaskBotModel> availableBots;
  final BotGroupModel? initialGroup;
  final AuthConfig? config;
  final BotGroupEditorApi gatewayApi;

  /// 若提供该回调，弹窗在本地校验通过后会显示「保存中」并直接执行异步提交；
  /// 失败时保留已填表单并在弹窗顶部直接报错，成功后再关闭弹窗并返回结果。
  final Future<BotGroupModel> Function(Map<String, dynamic> payload)?
  onSubmitGroup;

  @override
  State<BotGroupEditorSheet> createState() => _BotGroupEditorSheetState();
}

class _BotGroupEditorSheetState extends State<BotGroupEditorSheet> {
  bool _confirming = false;
  final _undoKey = GlobalKey();
  double _dragDistance = 0;

  late final _c = BotGroupEditorController(
    availableBots: widget.availableBots,
    initialGroup: widget.initialGroup,
    config: widget.config,
    gatewayApi: widget.gatewayApi,
  );

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    final result = await _c.submit(widget.onSubmitGroup);
    if (mounted && result != null) Navigator.of(context).pop(result);
  }

  Future<void> _close() async {
    if (_c.submitting || _confirming) return;
    if (_c.hasChanges) {
      _confirming = true;
      final discard = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(
              AppModalStyle.dialogOuterRadius,
            ),
          ),
          title: Text(ctx.tr('放弃未保存的修改？')),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: Text(ctx.tr('继续编辑')),
            ),
            TextButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: Text(
                ctx.tr('放弃修改'),
                style: TextStyle(color: ctx.appThemeTokens.danger),
              ),
            ),
          ],
        ),
      );
      _confirming = false;
      if (!mounted || discard != true) return;
    }
    Navigator.pop(context);
  }

  Future<void> _pickAutoRouteModel() async {
    if (_c.loadingAutoRouteMeta || _c.submitting) return;
    final picked = await showBotGroupModelPickerSheet(
      context: context,
      catalogProviders: _c.catalogProviders,
      selectedProviderConfigId: _c.autoRouteProviderConfigId,
      selectedModel: _c.autoRouteModel,
    );
    if (picked == null || !mounted) return;

    _c.setRouteModel(
      picked.provider.providerConfigId ?? picked.provider.provider,
      picked.model.id,
    );
  }

  Future<void> _pickWorkspaceDirectory() => _c.pickWorkspace((
    config,
    allowedRoots,
    defaultRoot,
  ) async {
    if (!mounted || _confirming || ModalRoute.of(context)?.isCurrent == false) {
      return null;
    }
    final initialPath = _c.workspaceController.text.trim().isNotEmpty
        ? _c.workspaceController.text
        : defaultRoot;

    return AppRouter.openDirectoryPicker(
      context,
      (_) => DirectoryPickerScreen(
        config: config,
        gatewayApi: widget.gatewayApi,
        initialPath: initialPath,
        allowedRoots: allowedRoots,
        defaultRoot: defaultRoot,
      ),
    );
  });

  Future<void> _manageMembers() async {
    FocusScope.of(context).unfocus();
    final ids = await showBotGroupMemberPickerSheet(
      context,
      editing: true,
      config: widget.config,
      members: [
        ..._c.members.where((m) => m.selected && m.isLead),
        ..._c.members.where((m) => m.selected && !m.isLead),
        ..._c.members.where((m) => !m.selected),
      ],
    );
    if (mounted && ids != null) _c.applySelection(ids);
  }

  Future<void> _editMember(BotGroupManualMemberDraftItem item) async {
    FocusScope.of(context).unfocus();
    final selected = _c.members.where((m) => m.selected).toList();
    final original = selected.where((m) => m.isLead).firstOrNull;
    final remove = await showAppModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      maxWidth: AppModalStyle.processSheetMaxWidth,
      maxHeightRatio: 0.78,
      builder: (ctx) {
        final detail = _MemberDetail(
          item: item,
          workspace: _c.hasWorkspace,
          last: selected.length == 1,
          previousLead: original == item ? null : original?.bot.name,
          onPromote: () => _c.promoteMemberToLead(item),
          onWrite: (v) => _c.toggleMemberWritable(item, v),
          onEdit: _c.handleFieldEdited,
        );
        return widget.config == null
            ? detail
            : TaskBotAvatarScope(config: widget.config!, child: detail);
      },
    );
    if (!mounted) return;
    if (remove == true && selected.length > 1) {
      _c.applySelection({
        for (final m in selected)
          if (m != item) m.bot.id,
      }, removed: item);
      AppScope.read(context).binding.addPostFrameCallback((_) {
        final ctx = _undoKey.currentContext;
        if (ctx != null) {
          Scrollable.ensureVisible(
            ctx,
            alignmentPolicy: ScrollPositionAlignmentPolicy.keepVisibleAtStart,
          );
        }
      });
    } else {
      setState(() {});
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _c,
    builder: (context, _) => _buildSheet(context),
  );

  Widget _buildSheet(BuildContext context) {
    final tokens = context.appThemeTokens;
    final selected = _c.members.where((m) => m.selected).toList();

    final content = PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, result) {
        if (!didPop) _close();
      },
      child: AbsorbPointer(
        absorbing: _c.submitting,
        child: Theme(
          data: _softTheme(context),
          child: ConstrainedBox(
            constraints: BoxConstraints(
              maxHeight: MediaQuery.sizeOf(context).height * 0.85,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                GestureDetector(
                  behavior: HitTestBehavior.opaque,
                  onVerticalDragStart: (_) => _dragDistance = 0,
                  onVerticalDragUpdate: (d) => _dragDistance += d.delta.dy,
                  onVerticalDragEnd: (d) {
                    if (_dragDistance > 48 || (d.primaryVelocity ?? 0) > 500) {
                      _close();
                    }
                  },
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(16, 4, 12, 6),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            widget.initialGroup == null
                                ? context.tr('新建协作群')
                                : context.tr('编辑协作群'),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.titleMedium
                                ?.copyWith(fontWeight: FontWeight.w700),
                          ),
                        ),
                        TextButton(
                          onPressed: _c.submitting ? null : _close,
                          child: Text(context.tr('取消')),
                        ),
                        FilledButton(
                          key: const ValueKey('botgroup-editor-save-btn'),
                          onPressed:
                              _c.submitting || _c.loadingBots || _c.pickingDir
                              ? null
                              : () => unawaited(_submit()),
                          child: _c.submitting
                              ? Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    SizedBox(
                                      width: 14,
                                      height: 14,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                        color: Theme.of(
                                          context,
                                        ).colorScheme.onPrimary,
                                      ),
                                    ),
                                    const SizedBox(width: 6),
                                    Text(context.tr('保存中...')),
                                  ],
                                )
                              : Text(context.tr('保存')),
                        ),
                      ],
                    ),
                  ),
                ),
                if (_c.validationError != null)
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 2, 16, 8),
                    child: Semantics(
                      liveRegion: true,
                      child: Container(
                        key: const ValueKey('botgroup-editor-error-banner'),
                        width: double.infinity,
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 10,
                        ),
                        decoration: BoxDecoration(
                          color: Color.alphaBlend(
                            tokens.dangerSoft,
                            tokens.surface,
                          ),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Icon(
                              Icons.error_outline_rounded,
                              size: 18,
                              color: tokens.danger,
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                _c.validationError!,
                                maxLines: 3,
                                overflow: TextOverflow.ellipsis,
                                style: Theme.of(context).textTheme.bodySmall
                                    ?.copyWith(
                                      color: tokens.danger,
                                      fontWeight: FontWeight.w600,
                                    ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                Flexible(
                  fit: FlexFit.loose,
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        ..._basicFields(),
                        const SizedBox(height: 16),
                        _memberList(selected),
                        const SizedBox(height: 12),
                        _advancedSettings(),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );

    if (widget.config != null) {
      return TaskBotAvatarScope(config: widget.config!, child: content);
    }
    return content;
  }
}
