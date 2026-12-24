import 'dart:convert';
import '../../routing/app_router.dart';
import '../../features/taskbots/state/taskbot_access.dart';
import '../../models/botgroup.dart';
import '../dispatch/dispatch_policy.dart';
import 'package:flutter/material.dart';

import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/taskbot.dart';
import '../../screens/directory_picker_screen.dart';
import '../app_modal_bottom_sheet.dart';

const _permissionLabels = <String, String>{
  'ask': '每次询问',
  'auto': '自动托管',
  'full': '完全放行',
};

/// 展示单个智能体的基础设置编辑面板（名称、职责、项目目录、启停与操作审批策略）。
Future<TaskBotModel?> showTaskBotSettingsSheet(
  BuildContext context, {
  required AuthConfig config,
  required GatewayApi gatewayApi,
  required TaskBotModel bot,
}) => showAppModalBottomSheet<TaskBotModel>(
  context: context,
  isScrollControlled: true,
  isDismissible: false,
  enableDrag: false,
  showDragHandle: false,
  builder: (_) => TaskBotSettingsForm(
    bot: bot,
    loadGroups: () => gatewayApi.fetchBotGroups(config),
    onLoad: () => gatewayApi.fetchTaskBot(config, bot.id),
    onSave: (changes) =>
        gatewayApi.updateTaskBotSettings(config, bot.id, changes),
    onPickWorkspace: (context, path) async {
      final roots = await gatewayApi.fetchWorkspaceRoots(config);
      if (!context.mounted) return null;
      return AppRouter.pushPage<String>(
        context,
        (_) => DirectoryPickerScreen(
          config: config,
          gatewayApi: gatewayApi,
          initialPath: path != null && roots.coversPath(path)
              ? path
              : roots.defaultRoot,
          allowedRoots: roots.roots,
          defaultRoot: roots.defaultRoot,
          allowAddingRoots: false,
        ),
      );
    },
  ),
);

class TaskBotSettingsForm extends StatefulWidget {
  const TaskBotSettingsForm({
    super.key,
    required this.bot,
    this.loadGroups,
    this.onLoad,
    required this.onSave,
    required this.onPickWorkspace,
  });

  final Future<List<BotGroupModel>> Function()? loadGroups;
  final TaskBotModel bot;
  final Future<TaskBotModel> Function()? onLoad;
  final Future<TaskBotModel> Function(Map<String, dynamic>) onSave;
  final Future<String?> Function(BuildContext, String?) onPickWorkspace;

  @override
  State<TaskBotSettingsForm> createState() => _TaskBotSettingsFormState();
}

class _TaskBotSettingsFormState extends State<TaskBotSettingsForm> {
  late TaskBotModel _baseline = widget.bot;
  late final _name = TextEditingController(text: _baseline.name);
  late final _description = TextEditingController(text: _baseline.description);
  late String? _workspace = _baseline.workspacePath;
  late String? _permission = _baseline.permissionMode;
  late TaskBotGroupDispatchPolicy _policy =
      _baseline.groupDispatchPolicy ?? const TaskBotGroupDispatchPolicy();
  late bool _enabled = _baseline.enabled;
  bool _saving = false;
  bool _picking = false;
  bool _loading = false;
  bool _loadFailed = false;
  String? _error;

  bool get _busy => _saving || _picking || _loading;

  Map<String, dynamic> get _changes => {
    if (_name.text.trim() != _baseline.name.trim()) 'name': _name.text.trim(),
    if (_description.text.trim() != _baseline.description.trim())
      'description': _description.text.trim(),
    if (_workspace != _baseline.workspacePath) 'workspacePath': _workspace,
    if (jsonEncode(_policy.toJson()) !=
        jsonEncode(
          (_baseline.groupDispatchPolicy ?? const TaskBotGroupDispatchPolicy())
              .toJson(),
        ))
      'groupDispatchPolicy': _policy.toJson(),
    if (_enabled != _baseline.enabled) 'enabled': _enabled,
    if (_permissionLabels.containsKey(_permission) &&
        _permission != _baseline.permissionMode)
      'permissionMode': _permission,
  };

  @override
  void initState() {
    super.initState();
    if (widget.onLoad != null) _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _loadFailed = false;
      _error = null;
    });
    try {
      final bot = await widget.onLoad!();
      if (!mounted) return;
      setState(() {
        _baseline = bot;
        _policy = bot.groupDispatchPolicy ?? const TaskBotGroupDispatchPolicy();
        _name.text = bot.name;
        _description.text = bot.description;
        _workspace = bot.workspacePath;
        _permission = bot.permissionMode;
        _enabled = bot.enabled;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _loadFailed = true;
        _error = context.tr('无法读取智能体设置，请重试。');
      });
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _pickWorkspace() async {
    if (_busy) return;
    setState(() {
      _picking = true;
      _error = null;
    });
    try {
      final picked = await widget.onPickWorkspace(context, _workspace);
      if (mounted && picked != null) setState(() => _workspace = picked);
    } catch (_) {
      if (mounted) setState(() => _error = context.tr('无法读取授权项目目录，请重试。'));
    } finally {
      if (mounted) setState(() => _picking = false);
    }
  }

  Future<void> _save() async {
    if (_busy || _loadFailed || _name.text.trim().isEmpty) return;
    final changes = _changes;
    if (changes.isEmpty) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final updated = await widget.onSave(changes);
      if (mounted) Navigator.of(context).pop(updated);
    } catch (_) {
      if (mounted) setState(() => _error = context.tr('保存失败，请重试。'));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  void dispose() {
    _name.dispose();
    _description.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final editable = !_busy && !_loadFailed;
    return PopScope(
      canPop: !_saving,
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                context.tr('智能体设置'),
                style: Theme.of(context).textTheme.titleLarge,
              ),
              if (_loading || _picking) const LinearProgressIndicator(),
              const SizedBox(height: 16),
              TextField(
                controller: _name,
                enabled: editable,
                maxLength: 80,
                decoration: InputDecoration(
                  labelText: context.tr('名称'),
                  counterText: '',
                ),
                onChanged: (_) => setState(() => _error = null),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _description,
                enabled: editable,
                minLines: 2,
                maxLines: 4,
                maxLength: 400,
                decoration: InputDecoration(
                  labelText: context.tr('职责说明'),
                  counterText: '',
                ),
                onChanged: (_) => setState(() => _error = null),
              ),
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(context.tr('绑定项目目录')),
                subtitle: Text(
                  _workspace ?? context.tr('未绑定'),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
                trailing: _workspace == null
                    ? const Icon(Icons.chevron_right)
                    : IconButton(
                        tooltip: context.tr('解除绑定'),
                        onPressed: editable
                            ? () => setState(() => _workspace = null)
                            : null,
                        icon: const Icon(Icons.link_off),
                      ),
                onTap: editable ? _pickWorkspace : null,
              ),
              SwitchListTile.adaptive(
                contentPadding: EdgeInsets.zero,
                title: Text(context.tr('启用智能体')),
                value: _enabled,
                onChanged: editable
                    ? (value) => setState(() => _enabled = value)
                    : null,
              ),
              if (widget.loadGroups != null)
                IgnorePointer(
                  ignoring: !editable,
                  child: DispatchPolicyPanel(
                    policy: _policy,
                    load: widget.loadGroups!,
                    changed: (value) => setState(() => _policy = value),
                  ),
                ),
              InputDecorator(
                decoration: InputDecoration(labelText: context.tr('操作审批策略')),
                child: DropdownButtonHideUnderline(
                  child: DropdownButton<String>(
                    isExpanded: true,
                    value: _permissionLabels.containsKey(_permission)
                        ? _permission
                        : null,
                    hint: Text(context.tr('保留现有策略')),
                    items: [
                      for (final option in _permissionLabels.entries)
                        DropdownMenuItem(
                          value: option.key,
                          child: Text(context.tr(option.value)),
                        ),
                    ],
                    onChanged: editable
                        ? (value) => setState(() => _permission = value)
                        : null,
                  ),
                ),
              ),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: Semantics(
                    liveRegion: true,
                    child: Text(
                      _error!,
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                  ),
                ),
              const SizedBox(height: 16),
              Row(
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  TextButton(
                    onPressed: _saving
                        ? null
                        : () => Navigator.of(context).pop(),
                    child: Text(context.tr('取消')),
                  ),
                  const SizedBox(width: 8),
                  if (_loadFailed)
                    FilledButton(
                      onPressed: _busy ? null : _load,
                      child: Text(context.tr('重试')),
                    )
                  else
                    FilledButton(
                      key: const ValueKey('taskbot-settings-save'),
                      onPressed:
                          editable &&
                              _changes.isNotEmpty &&
                              _name.text.trim().isNotEmpty
                          ? _save
                          : null,
                      child: Text(context.tr(_saving ? '保存中…' : '保存')),
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
