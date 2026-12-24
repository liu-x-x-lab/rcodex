import 'dart:async';

import 'package:flutter/material.dart';

import '../../../l10n/app_text.dart';
import '../../../l10n/domains/bot_memory_text.dart';
import '../../../models/auth_config.dart';
import '../../../models/memory_center.dart';
import '../state/memory_entry_controller.dart';
import '../../../widgets/app_floating_app_bar.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/settings_scaffold.dart';
import '../../../widgets/app_toast.dart';
import '../../../widgets/settings_ui.dart';
import '../../../routing/app_router.dart';
part 'memory_connection_status.dart';
part 'memory_entry_create.dart';

/// 查看与编辑单条记忆全文的详情页。
Future<bool> showMemoryEntryDetailSheet(
  BuildContext context, {
  required AuthConfig config,
  required MemoryApi gatewayApi,
  required MemoryEntrySummaryModel entry,
}) async {
  final changed = await AppRouter.pushPage<bool>(
    context,
    (_) => _MemoryEntryDetailSheetBody(
      config: config,
      gatewayApi: gatewayApi,
      entry: entry,
    ),
  );
  return changed == true;
}

class _MemoryEntryDetailSheetBody extends StatefulWidget {
  const _MemoryEntryDetailSheetBody({
    required this.config,
    required this.gatewayApi,
    required this.entry,
  });

  final AuthConfig config;
  final MemoryApi gatewayApi;
  final MemoryEntrySummaryModel entry;

  @override
  State<_MemoryEntryDetailSheetBody> createState() =>
      _MemoryEntryDetailSheetBodyState();
}

class _MemoryEntryDetailSheetBodyState
    extends State<_MemoryEntryDetailSheetBody> {
  late MemoryEntrySummaryModel _entry = widget.entry;
  bool _loadingContent = true;
  bool _editing = false;
  bool get _dirty =>
      _editing &&
      (_titleController.text != _entry.title ||
          _contentController.text != _fullContent);
  bool _saving = false;
  String? _contentError;
  String _fullContent = '';
  late final TextEditingController _titleController = TextEditingController(
    text: widget.entry.title,
  );
  late final TextEditingController _contentController = TextEditingController();

  @override
  void initState() {
    super.initState();
    unawaited(_loadFullContent());
  }

  @override
  void dispose() {
    _titleController.dispose();
    _contentController.dispose();
    super.dispose();
  }

  Future<void> _loadFullContent() async {
    setState(() {
      _loadingContent = true;
      _contentError = null;
    });
    try {
      final res = await MemoryEntryController(
        widget.gatewayApi,
        widget.config,
      ).load(_entry.id);
      if (!mounted) return;
      setState(() {
        _fullContent = res.content;
        _contentController.text = res.content;
        _loadingContent = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _contentError = error.toString().replaceFirst('Exception: ', '');
        _fullContent = _entry.abstractText;
        _contentController.text = _entry.abstractText;
        _loadingContent = false;
      });
    }
  }

  Future<void> _saveEdit() async {
    if (_saving) return;
    final title = _titleController.text.trim();
    final content = _contentController.text.trim();
    if (title.isEmpty || content.isEmpty) {
      AppToast.showError(context, context.tr('标题与正文不能为空'));
      return;
    }
    setState(() => _saving = true);
    try {
      final updated = await MemoryEntryController(
        widget.gatewayApi,
        widget.config,
      ).save(_entry, title, content);
      if (!mounted) return;
      setState(() {
        _entry = updated;
        _fullContent = content;
        _editing = false;
        _saving = false;
      });
      AppToast.showSuccess(context, context.tr('已保存修改'));
      Navigator.of(context).pop(true);
    } catch (error) {
      if (!mounted) return;
      setState(() => _saving = false);
      AppToast.showError(
        context,
        error.toString().replaceFirst('Exception: ', ''),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;

    return SettingsDraftGuard(
      busy: _saving,
      changes: Listenable.merge([_titleController, _contentController]),
      dirty: () => _dirty,
      child: SettingsScaffold(
        appBar: AppFloatingAppBar(title: Text(context.tr('记忆条目'))),
        body: SingleChildScrollView(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        _editing ? context.tr('编辑记忆条目') : _entry.title,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context).textTheme.titleMedium
                            ?.copyWith(fontWeight: FontWeight.w700),
                      ),
                    ),
                    if (!_editing)
                      IconButton(
                        key: const ValueKey('memory-detail-edit-button'),
                        tooltip: context.tr('编辑'),
                        onPressed: _loadingContent
                            ? null
                            : () => setState(() => _editing = true),
                        icon: const Icon(Icons.edit_outlined),
                      ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  '${context.tr(_entry.scopeLabel)} · ${BotMemoryText.memoryKind(_entry.kind)} · v${_entry.version}',
                  style: Theme.of(
                    context,
                  ).textTheme.labelSmall?.copyWith(color: tokens.textMuted),
                ),
                const SizedBox(height: 12),
                if (_loadingContent)
                  const Padding(
                    padding: EdgeInsets.all(24),
                    child: Center(child: CircularProgressIndicator()),
                  )
                else if (_editing) ...[
                  TextField(
                    key: const ValueKey('memory-edit-title-input'),
                    controller: _titleController,
                    decoration: InputDecoration(labelText: context.tr('标题')),
                  ),
                  const SizedBox(height: 10),
                  Padding(
                    padding: EdgeInsets.zero,
                    child: TextField(
                      key: const ValueKey('memory-edit-content-input'),
                      controller: _contentController,
                      maxLines: 8,
                      minLines: 4,
                      decoration: InputDecoration(
                        labelText: context.tr('正文内容'),
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.end,
                    children: [
                      TextButton(
                        onPressed: _saving
                            ? null
                            : () async {
                                if (!_dirty ||
                                    await confirmDiscardSettings(context)) {
                                  if (mounted) {
                                    setState(() {
                                      _editing = false;
                                      _titleController.text = _entry.title;
                                      _contentController.text = _fullContent;
                                    });
                                  }
                                }
                              },
                        child: Text(context.tr('取消')),
                      ),
                      const SizedBox(width: 8),
                      FilledButton(
                        key: const ValueKey('memory-edit-save-button'),
                        onPressed: _saving
                            ? null
                            : () => unawaited(_saveEdit()),
                        child: Text(context.tr('保存')),
                      ),
                    ],
                  ),
                ] else ...[
                  if (_contentError != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Text(
                        BotMemoryText.memoryLoadFullFailed(_contentError!),
                        style: Theme.of(
                          context,
                        ).textTheme.labelSmall?.copyWith(color: tokens.warning),
                      ),
                    ),
                  Padding(
                    padding: EdgeInsets.zero,
                    child: SingleChildScrollView(
                      child: SelectableText(
                        _fullContent.isEmpty
                            ? _entry.abstractText
                            : _fullContent,
                        style: Theme.of(
                          context,
                        ).textTheme.bodyMedium?.copyWith(height: 1.5),
                      ),
                    ),
                  ),
                  if (_entry.relatedPaths.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 6,
                      runSpacing: 4,
                      children: _entry.relatedPaths
                          .map(
                            (path) => Chip(
                              visualDensity: VisualDensity.compact,
                              label: Text(
                                path,
                                style: Theme.of(context).textTheme.labelSmall,
                              ),
                            ),
                          )
                          .toList(growable: false),
                    ),
                  ],
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
