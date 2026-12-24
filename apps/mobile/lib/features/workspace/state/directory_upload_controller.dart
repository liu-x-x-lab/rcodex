import 'dart:io';
import 'package:flutter/foundation.dart';
import '../../../l10n/app_text.dart';
import '../../../models/auth_config.dart';
import '../../../services/gateway_api.dart';
import '../../../services/gateway_api_exception.dart';
import 'media_access.dart';

export '../../../services/gateway_api.dart' show UploadDirectory;

String get _localReadError => AppText.current('无法读取本地文件');

String uploadCopyName(String name, int index) {
  if (index == 0) return name;
  final dot = name.lastIndexOf('.');
  final split = dot > 0 ? dot : name.length;
  return '${name.substring(0, split)} ($index)${name.substring(split)}';
}

class DirectoryUploadItem {
  DirectoryUploadItem(this.file) : name = file.fileName;
  final PickedFileItem file;
  final cancel = UploadCancellation();
  String name;
  int progress = 0;
  String? error;
  bool get done => progress == 100;
  bool get pending => !done && error == null && !cancel.cancelled;
}

typedef UploadComplete =
    void Function(UploadDirectory directory, String? name, bool view);

class DirectoryUploadQueue extends ChangeNotifier {
  DirectoryUploadQueue(this.api, this.config, this.complete);
  final GatewayApi api;
  final AuthConfig config;
  final UploadComplete complete;
  List<DirectoryUploadItem> _items = const [];
  UploadDirectory? _directory;
  bool _busy = false;
  bool _disposed = false;
  bool get failed => _items.any((item) => item.error != null);

  bool get disposed => _disposed;
  bool get busy => _busy;
  UploadDirectory? get directory => _directory;
  List<DirectoryUploadItem> get items => _items;

  void closePanel() {
    if (_disposed || _busy) return;
    _items = const [];
    updatePanel();
  }

  void cancelItem(DirectoryUploadItem item) {
    if (_disposed || !item.pending) return;
    item.cancel.cancel();
    updatePanel();
  }

  @override
  void dispose() {
    if (_disposed) return;
    _disposed = true;
    cancelPending();
    super.dispose();
  }

  @protected
  void updatePanel() {
    if (!_disposed) notifyListeners();
  }

  void cancelPending() {
    for (final item in _items.where((i) => i.pending)) {
      item.cancel.cancel();
    }
    updatePanel();
  }

  Future<void> selectAndSend(
    UploadDirectory directory,
    Future<List<PickedFileItem>> Function() pick,
  ) async {
    if (_disposed || _busy || failed) return;
    _busy = true;
    updatePanel();
    try {
      final picked = await pick();
      if (_disposed || picked.isEmpty) return;
      _directory = directory;
      _items = List.unmodifiable(picked.map(DirectoryUploadItem.new));
      await _send();
    } finally {
      _busy = false;
      updatePanel();
    }
  }

  Future<void> retryFailed() async {
    if (_disposed || _busy || !failed) return;
    _busy = true;
    try {
      for (final item in _items.where((i) => i.error != null)) {
        item.error = null;
        item.progress = 0;
      }
      await _send();
    } finally {
      _busy = false;
      updatePanel();
    }
  }

  Future<void> _send() async {
    final directory = _directory!;
    String? last;
    for (final item in _items) {
      if (!item.pending) continue;
      // 串行上传，只有明确的同名冲突才自动改名，断线后不自动重发。
      for (var n = 0; item.pending; n++) {
        item.name = uploadCopyName(item.file.fileName, n);
        item.progress = 0;
        updatePanel();
        try {
          final path = item.file.path;
          if (path == null || path.isEmpty) {
            throw GatewayApiException(message: _localReadError);
          }
          final savedName = await api.uploadDirectoryFile(
            config,
            directory: directory,
            file: File(path),
            name: item.name,
            cancellation: item.cancel,
            onProgress: (p) {
              if (!_disposed && item.pending && item.progress != p) {
                item.progress = p;
                updatePanel();
              }
            },
          );
          if (_disposed || item.cancel.cancelled) break;
          item.name = savedName;
          item.progress = 100;
          last = item.name;
        } on GatewayApiException catch (e) {
          if (item.cancel.cancelled) break;
          if (e.statusCode == 409 && e.code == 'file_exists' && n < 20) {
            continue;
          }
          item.error = e.message;
        } on FileSystemException {
          if (!item.cancel.cancelled) item.error = _localReadError;
        } catch (_) {
          if (!item.cancel.cancelled) item.error = '连接中断，请先查看目录再重试';
        }
        break;
      }
      updatePanel();
    }
    if (!_disposed) complete(directory, last, false);
  }
}
