import 'package:flutter/foundation.dart' show setEquals;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../features/taskbots/state/taskbot_access.dart';
import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../app_dialog.dart';
import '../app_modal_bottom_sheet.dart';

const _events = <String, String>{
  'task.plan_ready': '方案待确认',
  'task.waiting_approval': '等待审批',
  'task.completed': '任务完成',
  'task.failed': '任务失败',
  'task.cancelled': '任务取消',
  'taskbot.test': '测试回调',
};

Future<void> showTaskBotWebhookSheet(
  BuildContext context, {
  required AuthConfig config,
  required String botId,
  required GatewayApi api,
}) => showAppModalBottomSheet<void>(
  context: context,
  isScrollControlled: true,
  isDismissible: false,
  enableDrag: false,
  showDragHandle: false,
  builder: (_) => _WebhookSheet(config, botId, api),
);

class _WebhookSheet extends StatefulWidget {
  const _WebhookSheet(this.config, this.botId, this.api);

  final AuthConfig config;
  final String botId;
  final GatewayApi api;

  @override
  State<_WebhookSheet> createState() => _WebhookSheetState();
}

class _WebhookSheetState extends State<_WebhookSheet> {
  final _url = TextEditingController();
  final _secret = TextEditingController();
  final _selected = <String>{};
  List<Map<String, dynamic>>? _tasks;
  String? _token;
  bool _enabled = false;
  bool _hasSecret = false;
  bool _removeSecret = false;
  bool _ready = false;
  bool _busy = false;
  String? _notice;
  bool _failed = false;
  late Map<String, dynamic> _original;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _token = null;
    _url.dispose();
    _secret.dispose();
    super.dispose();
  }

  void _message(String key, {bool failed = false}) {
    if (!mounted) return;
    setState(() {
      _notice = context.tr(key);
      _failed = failed;
    });
  }

  Future<void> _run(Future<void> Function() action, String failure) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _notice = null;
    });
    try {
      await action();
    } catch (_) {
      _message(failure, failed: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _load() => _run(() async {
    final bot = await widget.api.fetchTaskBotWebhookSettings(
      widget.config,
      widget.botId,
    );
    if (!mounted) return;
    final webhook = bot['webhook'];
    _original = webhook is Map<String, dynamic> ? webhook : {};
    _enabled = _original['enabled'] == true;
    _url.text = _original['url'] as String? ?? '';
    final events = _original['events'];
    _selected.addAll(
      events is List
          ? events.whereType<String>()
          : _events.keys.where((item) => item != 'taskbot.test'),
    );
    _original = {..._original, 'events': _selected.toList()};
    _hasSecret = bot['hasWebhookSecret'] == true;
    _ready = true;
  }, '无法读取 Webhook 设置，请重试。');

  Future<void> _rotate() => _run(() async {
    final confirmed = await showAppConfirmDialog(
      context,
      title: context.tr('轮换 Hook 令牌'),
      content: Text(context.tr('轮换后，旧令牌将立即失效。')),
      confirmLabel: context.tr('轮换'),
      cancelLabel: context.tr('取消'),
      destructive: true,
    );
    if (!confirmed || !mounted) return;
    _token = null;
    final token = await widget.api.rotateTaskBotHookToken(
      widget.config,
      widget.botId,
    );
    if (mounted) _token = token;
  }, '轮换令牌失败，请重试。');

  Future<void> _save() => _run(() async {
    final url = _url.text.trim();
    if ((url.isNotEmpty || _enabled) && !_isValidCallbackUrl(url)) {
      _message('请输入有效的 HTTP 或 HTTPS 回调地址。', failed: true);
      return;
    }
    final webhook = {
      if ((_enabled && url.isNotEmpty) != (_original['enabled'] == true))
        'enabled': _enabled && url.isNotEmpty,
      if (url != (_original['url'] ?? '')) 'url': url,
      if (!setEquals(
        _selected,
        (_original['events'] as List?)?.whereType<String>().toSet(),
      ))
        'events': _selected.toList(),
    };
    final secret = _secret.text.trim();
    if (webhook.isEmpty && secret.isEmpty && !_removeSecret) return;
    await widget.api.updateTaskBotSettings(widget.config, widget.botId, {
      if (webhook.isNotEmpty) 'webhook': webhook,
      if (secret.isNotEmpty || _removeSecret) 'webhookSecret': secret,
    });
    if (!mounted) return;
    _original = {..._original, ...webhook};
    _enabled = _original['enabled'] == true;
    if (secret.isNotEmpty || _removeSecret) _hasSecret = secret.isNotEmpty;
    _removeSecret = false;
    _secret.clear();
    _message('已保存');
  }, '保存 Webhook 失败，请重试。');

  Future<void> _loadTasks() => _run(() async {
    _tasks = await widget.api.fetchRecentTaskBotWebhookTasks(
      widget.config,
      widget.botId,
    );
  }, '无法读取最近任务，请重试。');

  Future<void> _send({String? taskId}) => _run(() async {
    final url = taskId == null ? _url.text.trim() : null;
    if (url != null && !_isValidCallbackUrl(url)) {
      _message('请输入有效的 HTTP 或 HTTPS 回调地址。', failed: true);
      return;
    }
    if (taskId != null) {
      final task = await widget.api.fetchTaskBotWebhookTask(
        widget.config,
        widget.botId,
        taskId,
      );
      if (!mounted) return;
      if ((task['callbackUrl'] as String? ?? '').trim().isEmpty &&
          (_original['url'] as String? ?? '').isEmpty) {
        _message('该任务没有回调地址。', failed: true);
        return;
      }
      final confirmed = await showAppConfirmDialog(
        context,
        title: context.tr('重放回调'),
        content: Text(context.tr('确认重新发送这条任务回调？')),
        confirmLabel: context.tr('重放'),
        cancelLabel: context.tr('取消'),
      );
      if (!confirmed || !mounted) return;
    }
    final success = await widget.api.sendTaskBotWebhook(
      widget.config,
      widget.botId,
      taskId: taskId,
      url: url,
    );
    _message(success ? '回调发送成功' : '回调发送失败', failed: !success);
  }, '回调发送失败');

  @override
  Widget build(BuildContext context) {
    final endpoint = GatewayEndpoint.buildHttpUri(
      widget.config,
      '/hooks/taskbots/${Uri.encodeComponent(widget.botId)}/tasks',
    );
    return PopScope(
      canPop: !_busy,
      child: SafeArea(
        top: false,
        child: ListView(
          shrinkWrap: true,
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
          children: [
            Text(
              context.tr('Hook 与 Webhook'),
              style: Theme.of(context).textTheme.titleLarge,
            ),
            if (_busy) const LinearProgressIndicator(),
            if (_ready) ...[
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(context.tr('入站 Hook')),
                subtitle: SelectableText(endpoint.toString()),
                trailing: IconButton(
                  tooltip: context.tr('复制地址'),
                  onPressed: () => Clipboard.setData(
                    ClipboardData(text: endpoint.toString()),
                  ),
                  icon: const Icon(Icons.copy_outlined),
                ),
              ),
              OutlinedButton(
                onPressed: _busy ? null : _rotate,
                child: Text(context.tr('轮换 Hook 令牌')),
              ),
              if (_token != null)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(context.tr('新令牌（仅此次显示）')),
                  subtitle: SelectableText(_token!),
                  trailing: IconButton(
                    tooltip: context.tr('隐藏令牌'),
                    icon: const Icon(Icons.visibility_off_outlined),
                    onPressed: () => setState(() => _token = null),
                  ),
                ),
              const Divider(),
              SwitchListTile.adaptive(
                contentPadding: EdgeInsets.zero,
                title: Text(context.tr('启用出站 Webhook')),
                value: _enabled,
                onChanged: _busy
                    ? null
                    : (value) => setState(() => _enabled = value),
              ),
              TextField(
                controller: _url,
                enabled: !_busy,
                maxLength: 2048,
                keyboardType: TextInputType.url,
                decoration: InputDecoration(
                  labelText: context.tr('回调地址'),
                  counterText: '',
                ),
              ),
              TextField(
                controller: _secret,
                enabled: !_busy && !_removeSecret,
                obscureText: true,
                enableSuggestions: false,
                autocorrect: false,
                maxLength: 256,
                decoration: InputDecoration(
                  labelText: context.tr(_hasSecret ? '替换签名密钥' : '签名密钥'),
                  counterText: '',
                ),
              ),
              if (_hasSecret)
                CheckboxListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(context.tr('移除签名密钥')),
                  value: _removeSecret,
                  onChanged: _busy
                      ? null
                      : (value) => setState(() {
                          _removeSecret = value ?? false;
                          if (_removeSecret) _secret.clear();
                        }),
                ),
              const SizedBox(height: 12),
              Text(context.tr('订阅事件')),
              Wrap(
                spacing: 8,
                children: [
                  for (final event in _events.entries)
                    FilterChip(
                      label: Text(context.tr(event.value)),
                      selected: _selected.contains(event.key),
                      onSelected: _busy
                          ? null
                          : (value) => setState(() {
                              if (value) {
                                _selected.add(event.key);
                              } else {
                                _selected.remove(event.key);
                              }
                            }),
                    ),
                ],
              ),
              Wrap(
                spacing: 8,
                children: [
                  FilledButton(
                    onPressed: _busy ? null : _save,
                    child: Text(context.tr('保存')),
                  ),
                  ValueListenableBuilder<TextEditingValue>(
                    valueListenable: _url,
                    builder: (context, value, child) => OutlinedButton(
                      onPressed: _busy || value.text.trim().isEmpty
                          ? null
                          : () => _send(),
                      child: child,
                    ),
                    child: Text(context.tr('测试回调')),
                  ),
                ],
              ),
              const Divider(),
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(context.tr('最近任务')),
                trailing: IconButton(
                  tooltip: context.tr(_tasks == null ? '加载最近任务' : '刷新'),
                  icon: const Icon(Icons.refresh_rounded),
                  onPressed: _busy ? null : _loadTasks,
                ),
              ),
              if (_tasks?.isEmpty == true) Text(context.tr('暂无任务')),
              for (final task in _tasks ?? const <Map<String, dynamic>>[])
                if (task['id'] is String)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(
                      task['title'] as String? ?? '',
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                    trailing: IconButton(
                      tooltip: context.tr('重放回调'),
                      icon: const Icon(Icons.replay),
                      onPressed: _busy
                          ? null
                          : () => _send(taskId: task['id'] as String),
                    ),
                  ),
            ],
            if (_notice != null)
              Semantics(
                liveRegion: true,
                child: Text(
                  _notice!,
                  style: _failed
                      ? TextStyle(color: Theme.of(context).colorScheme.error)
                      : null,
                ),
              ),
            if (!_ready && !_busy)
              TextButton(onPressed: _load, child: Text(context.tr('重试'))),
            TextButton(
              onPressed: _busy ? null : () => Navigator.of(context).pop(),
              child: Text(context.tr('关闭')),
            ),
          ],
        ),
      ),
    );
  }
}

bool _isValidCallbackUrl(String url) {
  final parsed = Uri.tryParse(url);
  return parsed != null &&
      (parsed.scheme == 'http' || parsed.scheme == 'https') &&
      parsed.host.isNotEmpty &&
      parsed.userInfo.isEmpty;
}
