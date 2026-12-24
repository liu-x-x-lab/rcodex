import 'dart:math';
import 'package:flutter/material.dart';
import '../../features/sessions/state/branch_access.dart';
import '../../l10n/app_text.dart';
import '../../models/turn_file_undo.dart';
import '../../theme/app_theme_tokens.dart';
import '../app_dialog.dart';

Future<TurnFileUndoPreview?> showSessionTurnUndoDialog(
  BuildContext context, {
  required Future<TurnFileUndoPreview> Function() load,
  required Future<TurnFileUndoPreview> Function(TurnFileUndoRequest) execute,
}) => showDialog<TurnFileUndoPreview>(
  context: context,
  barrierDismissible: false,
  builder: (_) => SessionTurnUndoDialog(load: load, execute: execute),
);

class SessionTurnUndoDialog extends StatefulWidget {
  const SessionTurnUndoDialog({
    super.key,
    required this.load,
    required this.execute,
  });
  final Future<TurnFileUndoPreview> Function() load;
  final Future<TurnFileUndoPreview> Function(TurnFileUndoRequest) execute;
  @override
  State<SessionTurnUndoDialog> createState() => _SessionTurnUndoDialogState();
}

class _SessionTurnUndoDialogState extends State<SessionTurnUndoDialog> {
  TurnFileUndoPreview? _preview;
  TurnFileUndoRequest? _pending;
  bool _busy = false;
  bool _expanded = false;
  String? _feedback;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _busy = true;
      if (_pending == null) _feedback = null;
    });
    try {
      final result = await widget.load();
      if (mounted) {
        setState(() {
          _accept(result);
        });
      }
    } catch (error) {
      if (mounted) setState(() => _feedback = _message(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _accept(TurnFileUndoPreview result) {
    _preview = result;
    final request = _pending;
    if (request != null &&
        result.completedRequestIds.contains(request.requestId)) {
      _feedback = _success(request.action);
      _pending = null;
    } else if (result.state == 'applying') {
      _pending = null;
      _feedback = null;
    }
  }

  String _success(String action) => switch (action) {
    'undo' => context.tr('已撤销本轮文件修改。'),
    'redo' => context.tr('已恢复本轮文件修改。'),
    _ => context.tr('已恢复到上次操作前的文件状态。'),
  };

  String _message(Object error) => error is GatewayApiException
      ? AppText.current(error.message)
      : context.tr('无法确认操作结果，请检查连接后重新查询。');

  Future<void> _execute() async {
    if (_busy || (_pending == null && !(_preview?.canExecute ?? false))) return;
    // 网络结果不明时保留同一标识和凭证；重试不会再次撤销同一轮。
    final random = Random.secure();
    final request =
        _pending ??
        TurnFileUndoRequest(
          action: _preview!.action!,
          token: _preview!.token!,
          requestId: List.generate(
            24,
            (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
          ).join(),
        );
    setState(() {
      _busy = true;
      _pending = request;
      _feedback = null;
    });
    try {
      final result = await widget.execute(request);
      if (mounted) {
        setState(() {
          _preview = result;
          _pending = null;
          _feedback = _success(request.action);
        });
      }
    } catch (error) {
      if (!mounted) return;
      if (error is GatewayApiException && (error.statusCode ?? 500) < 500) {
        _pending = null;
      }
      _feedback = _message(error);
      try {
        final result = await widget.load();
        if (mounted) setState(() => _accept(result));
      } catch (_) {
        /* 保留不确定请求，用户可查询或以原标识重试。 */
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final preview = _preview;
    final action = _pending?.action ?? preview?.action;
    final label = switch (action) {
      'redo' => context.tr('恢复修改'),
      'recover' => context.tr('恢复操作前状态'),
      _ => context.tr('撤销本轮修改'),
    };
    final description = switch (action) {
      'redo' => context.tr('将重新应用本轮的文件修改，聊天记录保留。'),
      'recover' => context.tr('上次操作未完成，将恢复到该操作开始前的文件状态。'),
      _ => context.tr('将撤销以下文件在本轮的修改，聊天记录保留。'),
    };
    final files = preview?.files ?? const <TurnFileUndoFile>[];
    final tokens = context.appThemeTokens;
    return PopScope(
      canPop: !_busy,
      child: AppDialog(
        title: Text(context.tr('本轮文件修改')),
        icon: Icons.undo_rounded,
        content: SizedBox(
          width: 360,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (_busy) ...[
                const LinearProgressIndicator(),
                const SizedBox(height: 12),
                Text(context.tr('正在检查文件状态…')),
              ],
              if (!_busy && _feedback != null) ...[
                SelectableText(_feedback!),
                const SizedBox(height: 10),
              ],
              if (preview?.message != null) ...[
                Text(AppText.current(preview!.message!)),
                const SizedBox(height: 10),
              ],
              if (files.isNotEmpty) ...[
                Text(description),
                const SizedBox(height: 10),
                for (final file in (_expanded ? files : files.take(6)))
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Icon(
                          file.conflict
                              ? Icons.warning_amber_rounded
                              : Icons.insert_drive_file_outlined,
                          size: 18,
                          color: file.conflict
                              ? tokens.danger
                              : tokens.textMuted,
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: SelectableText(
                            file.previousPath == null
                                ? file.path
                                : '${file.previousPath} → ${file.path}',
                            style: Theme.of(context).textTheme.bodySmall,
                          ),
                        ),
                      ],
                    ),
                  ),
                if (files.length > 6)
                  TextButton(
                    onPressed: () => setState(() => _expanded = !_expanded),
                    child: Text(
                      _expanded ? context.tr('收起文件清单') : context.tr('查看全部文件'),
                    ),
                  ),
              ],
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: _busy ? null : () => Navigator.of(context).pop(_preview),
            child: Text(context.tr('关闭')),
          ),
          if (!_busy && (_pending != null || preview?.canExecute != true))
            TextButton(onPressed: _load, child: Text(context.tr('重新检查'))),
          if (_pending != null || preview?.canExecute == true)
            FilledButton(
              onPressed: _busy ? null : _execute,
              child: Text(_pending != null ? context.tr('重试操作') : label),
            ),
        ],
      ),
    );
  }
}
