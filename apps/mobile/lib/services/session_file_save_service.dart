import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter/foundation.dart';
import 'package:path/path.dart' as path;

typedef SessionFileNativeInvoker =
    Future<Object?> Function(String method, Map<String, Object?> arguments);

class SessionFileSaveService {
  SessionFileSaveService({SessionFileNativeInvoker? nativeInvoker})
    : _invoke = nativeInvoker ?? _invokeNative;

  static const _channel = MethodChannel('rcodex/session_file');
  final SessionFileNativeInvoker _invoke;

  static Future<Object?> _invokeNative(
    String method,
    Map<String, Object?> arguments,
  ) => _channel.invokeMethod<Object?>(method, arguments);

  // iOS 的系统导出框从 URL 取名，不能把缓存内部的哈希文件名交给用户。
  Future<bool> saveAttachment(String fileName, File source) async {
    if (defaultTargetPlatform != TargetPlatform.iOS ||
        path.basename(source.path) == fileName) {
      return save(fileName, source);
    }
    var name = path
        .basename(fileName.replaceAll('\\', '/'))
        .replaceAll(RegExp(r'[\\/:*?"<>|\u0000-\u001F]'), '_');
    if (name.isEmpty || name == '.' || name == '..') name = 'download';
    final dir = await Directory.systemTemp.createTemp('rcodex-export-');
    try {
      final copy = await source.copy(path.join(dir.path, name));
      return await save(name, copy);
    } finally {
      if (await dir.exists()) await dir.delete(recursive: true);
    }
  }

  Future<bool> save(String fileName, File file) async {
    if (!await file.exists()) {
      throw const FileSystemException('下载文件不存在');
    }
    // 只把路径交给原生导出，避免整份大文件通过 MethodChannel 复制进内存。
    final result = await _invoke('saveFile', {
      'path': file.path,
      'fileName': fileName,
    });
    return result == true;
  }
}
