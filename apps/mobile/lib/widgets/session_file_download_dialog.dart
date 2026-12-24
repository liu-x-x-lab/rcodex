import 'dart:async';

import 'package:flutter/material.dart';

import '../features/session_detail/state/conversation_access.dart';
import '../l10n/app_text.dart';
import 'app_dialog.dart';

class SessionFileDownloadResult {
  const SessionFileDownloadResult({this.download, this.error});
  final DownloadedSessionFile? download;
  final Object? error;
}

class SessionFileDownloadDialog extends StatefulWidget {
  const SessionFileDownloadDialog({
    super.key,
    required this.fileName,
    required this.download,
  });

  final String fileName;
  final Future<DownloadedSessionFile> Function(
    SessionFileDownloadCancellation cancellation,
    void Function(int, int?) onProgress,
  )
  download;

  @override
  State<SessionFileDownloadDialog> createState() =>
      _SessionFileDownloadDialogState();
}

class _SessionFileDownloadDialogState extends State<SessionFileDownloadDialog> {
  final _cancellation = SessionFileDownloadCancellation();
  final _progressWatch = Stopwatch()..start();
  double? _progress;
  bool _finished = false;

  @override
  void initState() {
    super.initState();
    unawaited(_run());
  }

  Future<void> _run() async {
    try {
      final file = await widget.download(_cancellation, (received, total) {
        if (!mounted || _finished) return;
        // 网络块可能很密集，进度 UI 每秒至多更新 4 次，结束时立即更新。
        if (_progressWatch.elapsedMilliseconds < 250 && received != total) {
          return;
        }
        _progressWatch.reset();
        setState(() {
          _progress = total != null && total > 0
              ? (received / total).clamp(0.0, 1.0)
              : null;
        });
      });
      if (!mounted || _finished) {
        await file.dispose();
        return;
      }
      _finish(SessionFileDownloadResult(download: file));
    } on SessionFileDownloadCancelled {
      _finish(null);
    } catch (error) {
      _finish(SessionFileDownloadResult(error: error));
    }
  }

  void _finish(SessionFileDownloadResult? result) {
    if (!mounted || _finished) return;
    _finished = true;
    Navigator.of(context).pop(result);
  }

  void _cancel() {
    _cancellation.cancel();
    _finish(null);
  }

  @override
  void dispose() {
    _cancellation.cancel();
    _progressWatch.stop();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: false,
    onPopInvokedWithResult: (didPop, _) {
      if (!didPop) _cancel();
    },
    child: AppDialog(
      icon: Icons.file_download_outlined,
      title: Text(context.tr('正在下载')),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(widget.fileName, maxLines: 2, overflow: TextOverflow.ellipsis),
          const SizedBox(height: 16),
          LinearProgressIndicator(value: _progress),
        ],
      ),
      actions: [TextButton(onPressed: _cancel, child: Text(context.tr('取消')))],
    ),
  );
}
