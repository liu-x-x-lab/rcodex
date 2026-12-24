import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_text.dart';
import '../l10n/domains/bot_memory_text.dart';
import '../models/auth_config.dart';
import '../models/memory_center.dart';
import '../theme/app_theme_tokens.dart';
import '../theme/app_motion.dart';
import '../widgets/app_brand_mark.dart';
import '../widgets/app_modal_bottom_sheet.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/app_toast.dart';
import '../widgets/memory/memory_entry_sheets.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_ui.dart';
import '../features/memory/state/memory_center_controller.dart';
import '../features/memory/state/memory_entry_controller.dart';
part '../features/memory/ui/memory_center_views.dart';
part '../features/memory/ui/memory_center_filters.dart';
part '../features/memory/ui/memory_center_cards.dart';

/// 设置页「记忆中心」独立子页：展示 OpenViking 记忆摘要、筛选检索、条目管理（查看/编辑/置顶/删除）与组件连通状态。
class MemoryCenterScreen extends StatefulWidget {
  const MemoryCenterScreen({
    super.key,
    required this.config,
    this.gatewayApi = const MemoryApi(),
  });

  final AuthConfig config;
  final MemoryApi gatewayApi;

  @override
  State<MemoryCenterScreen> createState() => _MemoryCenterScreenState();
}

class _MemoryCenterScreenState extends State<MemoryCenterScreen> {
  static const _scopeOptions = [
    ('all', '全部'),
    ('project', '项目'),
    ('group', '协作群'),
    ('bot_project', '智能体'),
    ('bot_global', '全局智能体'),
    ('user', '个人'),
  ];

  static const _statusOptions = [
    ('active', '有效'),
    ('stale', '已过期'),
    ('all', '全部'),
  ];

  late MemoryCenterController _c;
  bool _expanded = false;
  bool _pinnedOnly = false;
  void _toggleEngine() => setState(() => _expanded = !_expanded);
  void _togglePinned() => setState(() => _pinnedOnly = !_pinnedOnly);
  void _bind() {
    _expanded = false;
    _pinnedOnly = false;
    _c = MemoryCenterController(widget.config, widget.gatewayApi);
    unawaited(_c.refreshAll());
  }

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void didUpdateWidget(MemoryCenterScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.config != widget.config ||
        oldWidget.gatewayApi != widget.gatewayApi) {
      _c.dispose();
      _bind();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  void _success(String message) =>
      AppToast.showSuccess(context, context.tr(message));
  void _failure(Object e) =>
      AppToast.showError(context, e.toString().replaceFirst('Exception: ', ''));
  Future<void> _deleteEntry(MemoryEntrySummaryModel entry) async {
    final controller = _c;
    final confirmed = await showSettingsConfirmDialog(
      context: context,
      title: context.tr('删除记忆条目'),
      message: BotMemoryText.memoryDeleteConfirmMessage(entry.title),
      confirmLabel: context.tr('删除'),
      destructive: true,
      icon: Icons.delete_outline_rounded,
    );
    if (!confirmed || !mounted || controller != _c) return;
    await controller.deleteEntry(entry, _success, _failure);
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _c,
    builder: (context, _) => _content(context),
  );
  Future<void> _openCreate() async {
    final created = await showCreateMemoryEntrySheet(
      context,
      config: widget.config,
      gatewayApi: widget.gatewayApi,
      projects: _c.status?.facetsProjects ?? const [],
    );
    if (created && mounted) {
      await _c.refreshAll();
    }
  }

  Widget _content(BuildContext context) {
    return SettingsScaffold(
      scrollBodyBehindAppBar: true,
      appBar: AppFloatingAppBar(
        title: Text(context.tr('记忆中心')),
        actions: [
          IconButton(
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            key: const ValueKey('memory-distill-button'),
            tooltip: context.tr('手动提炼'),
            onPressed: _c.distilling
                ? null
                : () => unawaited(_c.distill(_success, _failure)),
            icon: _c.distilling
                ? const SizedBox.square(
                    dimension: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.auto_fix_high_outlined),
          ),
          IconButton(
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            key: const ValueKey('memory-create-button'),
            tooltip: context.tr('新增记忆'),
            onPressed: () => unawaited(_openCreate()),
            icon: const Icon(Icons.add_rounded),
          ),
        ],
      ),
      body: _buildBody(context),
    );
  }
}
