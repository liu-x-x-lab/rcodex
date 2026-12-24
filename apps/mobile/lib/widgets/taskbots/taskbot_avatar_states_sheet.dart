import 'package:flutter/material.dart';

import '../../features/taskbots/state/taskbot_access.dart';
import '../media_picker_actions.dart';
import '../../l10n/app_text.dart';
import '../../models/auth_config.dart';
import '../../models/taskbot.dart';
import '../app_modal_bottom_sheet.dart';

const _stateLabels = <String, String>{
  'idle': '待机',
  'warming': '预热',
  'thinking': '思考',
  'working': '工作中',
  'patrolling': '巡检',
  'waiting': '待确认',
  'celebrating': '庆祝',
  'resting': '休息',
  'error': '异常',
};

Future<void> showTaskBotAvatarStatesSheet(
  BuildContext context, {
  required AuthConfig config,
  required TaskBotModel bot,
  required GatewayApi api,
  required ValueChanged<TaskBotModel> onUpdated,
}) => showAppModalBottomSheet<void>(
  context: context,
  isScrollControlled: true,
  isDismissible: false,
  enableDrag: false,
  showDragHandle: false,
  builder: (_) => _AvatarStatesSheet(config, bot, api, onUpdated),
);

class _AvatarStatesSheet extends StatefulWidget {
  const _AvatarStatesSheet(this.config, this.bot, this.api, this.onUpdated);

  final AuthConfig config;
  final TaskBotModel bot;
  final GatewayApi api;
  final ValueChanged<TaskBotModel> onUpdated;

  @override
  State<_AvatarStatesSheet> createState() => _AvatarStatesSheetState();
}

class _AvatarStatesSheetState extends State<_AvatarStatesSheet> {
  late TaskBotModel _bot = widget.bot;
  bool _busy = false;
  bool _loaded = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() => _run(() async {
    _bot = await widget.api.fetchTaskBot(widget.config, _bot.id);
    _loaded = true;
  }, '无法读取状态头像，请重试。');

  Future<void> _run(Future<void> Function() action, String failure) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (_) {
      if (mounted) _error = context.tr(failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _update(String state, {required BuildContext? uploadAnchor}) =>
      _run(() async {
        TaskBotAvatarStateMedia? media;
        if (uploadAnchor != null) {
          const byteLimit = 8 * 1024 * 1024;
          final file = await pickAvatarMedia(uploadAnchor, state: true);
          if (file == null || !mounted) return;
          if (file.sizeBytes > byteLimit) {
            _error = context.tr('头像文件大小不能超过 8 MB');
            return;
          }
          final bytes = await file.readBytes();
          if (!mounted) return;
          if (bytes.isEmpty || bytes.length > byteLimit) {
            _error = context.tr('无法读取所选文件');
            return;
          }
          final uploaded = await widget.api.uploadTaskBotAvatarMedia(
            widget.config,
            bytes: bytes,
          );
          if (!mounted) return;
          media = TaskBotAvatarStateMedia(
            mediaUrl: uploaded.mediaUrl,
            mediaKind: uploaded.mediaKind,
            posterUrl: uploaded.posterUrl,
          );
        }
        _bot = await widget.api.updateTaskBotAvatarState(
          widget.config,
          _bot.id,
          state,
          media,
        );
        if (mounted) widget.onUpdated(_bot);
      }, '保存状态头像失败，请重试。');

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !_busy,
    child: SafeArea(
      top: false,
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
        children: [
          Text(
            context.tr('状态头像'),
            style: Theme.of(context).textTheme.titleLarge,
          ),
          if (_busy) const LinearProgressIndicator(),
          if (_loaded)
            for (final state in _stateLabels.entries)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(context.tr(state.value)),
                subtitle: Text(
                  context.tr(
                    _bot.avatar.states.containsKey(state.key)
                        ? '已设置'
                        : '使用默认头像',
                  ),
                ),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Builder(
                      builder: (anchor) => IconButton(
                        tooltip: context.tr('上传状态头像'),
                        icon: const Icon(Icons.upload_rounded),
                        onPressed: _busy
                            ? null
                            : () => _update(state.key, uploadAnchor: anchor),
                      ),
                    ),
                    if (_bot.avatar.states.containsKey(state.key))
                      IconButton(
                        tooltip: context.tr('清除状态头像'),
                        icon: const Icon(Icons.delete_outline),
                        onPressed: _busy
                            ? null
                            : () => _update(state.key, uploadAnchor: null),
                      ),
                  ],
                ),
              ),
          if (_error != null)
            Text(
              _error!,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          if (!_loaded && !_busy)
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
