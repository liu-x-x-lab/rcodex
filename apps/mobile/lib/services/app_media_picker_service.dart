import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:flutter/services.dart';

import '../l10n/app_text.dart';

class PickedFileItem {
  const PickedFileItem({
    required this.fileName,
    required this.sizeBytes,
    this.path,
    this.bytes,
    this.mimeType,
  });
  final String fileName;
  final int sizeBytes;
  final String? path, mimeType;
  final Uint8List? bytes;
  Future<Uint8List> readBytes() async {
    try {
      return bytes ?? await File(path!).readAsBytes();
    } catch (_) {
      throw const AppMediaPickerException('read_failed');
    }
  }
}

class PickedMediaItem extends PickedFileItem {
  const PickedMediaItem({
    required String path,
    required super.fileName,
    required String mimeType,
    required super.sizeBytes,
    this.width,
    this.height,
  }) : super(path: path, mimeType: mimeType);
  @override
  String get path => super.path!;
  @override
  String get mimeType => super.mimeType!;
  final int? width, height;
}

class AppMediaPickerException implements Exception {
  const AppMediaPickerException(this.code);
  final String code;
  @override
  String toString() => AppText.current(switch (code) {
    'camera_permission_denied' => '未开启相机权限',
    'camera_unavailable' => '相机暂不可用',
    'picker_busy' => '请先完成当前选择',
    'picker_unavailable' => '无法打开选择器',
    'empty_file' => '所选文件为空，请重新选择',
    'too_large' => '文件过大，请重新选择',
    _ => '无法读取所选文件',
  });
}

class AppMediaPickerService {
  const AppMediaPickerService({
    this.channel = const MethodChannel('rcodex/media_picker'),
    this.files,
    this.onSkipped,
  });
  final MethodChannel channel;
  final FilePicker? files;
  final void Function(String code)? onSkipped;
  // 文件插件和原生媒体通道共享同一把锁，避免不同页面同时展示系统选择器。
  static bool _active = false;
  Future<T> _run<T>(Future<T> Function() action, T cancel) async {
    if (_active) throw const AppMediaPickerException('picker_busy');
    _active = true;
    try {
      return await action();
    } on AppMediaPickerException {
      rethrow;
    } on MissingPluginException {
      throw const AppMediaPickerException('picker_unavailable');
    } on PlatformException catch (e) {
      if (const {'cancelled', 'canceled', 'user_cancelled'}.contains(e.code)) {
        return cancel;
      }
      throw AppMediaPickerException(e.code);
    } catch (_) {
      throw const AppMediaPickerException('read_failed');
    } finally {
      _active = false;
    }
  }

  PickedMediaItem _media(Object? value, int maxBytes) {
    if (value is! Map) throw const AppMediaPickerException('read_failed');
    if (value['error'] is String) {
      throw AppMediaPickerException(value['error'] as String);
    }
    final path = value['path'] as String?;
    final size = value['sizeBytes'] as int?;
    final name = value['fileName'] as String?;
    final mime = value['mimeType'] as String?;
    if (path == null ||
        path.isEmpty ||
        name == null ||
        name.isEmpty ||
        mime == null ||
        !mime.startsWith('image/') ||
        size == null) {
      throw const AppMediaPickerException('read_failed');
    }
    if (size <= 0) throw const AppMediaPickerException('empty_file');
    if (size > maxBytes) throw const AppMediaPickerException('too_large');
    return PickedMediaItem(
      path: path,
      fileName: name,
      mimeType: mime,
      sizeBytes: size,
      width: value['width'] as int?,
      height: value['height'] as int?,
    );
  }

  Future<List<PickedMediaItem>> pickImages({
    int maxCount = 9,
    int maxSide = 2048,
    int maxBytes = 10 * 1024 * 1024,
    bool preserveGif = true,
  }) => _run<List<PickedMediaItem>>(() async {
    final count = maxCount.clamp(1, 20);
    final list = await channel.invokeListMethod<Object?>('pickImages', {
      'maxCount': count,
      'maxSide': maxSide.clamp(256, 4096),
      'maxBytes': maxBytes,
      'preserveGif': preserveGif,
    });
    final items = <PickedMediaItem>[];
    AppMediaPickerException? skipped;
    for (final row in (list ?? []).take(count)) {
      try {
        items.add(_media(row, maxBytes));
      } on AppMediaPickerException catch (e) {
        skipped = e;
      }
    }
    if (skipped != null) {
      if (items.isEmpty) throw skipped;
      onSkipped?.call(skipped.code);
    }
    return items;
  }, const []);

  Future<PickedMediaItem?> pickSingleImage({
    int maxSide = 1600,
    int maxBytes = 4 * 1024 * 1024,
    bool preserveGif = false,
  }) async => (await pickImages(
    maxCount: 1,
    maxSide: maxSide,
    maxBytes: maxBytes,
    preserveGif: preserveGif,
  )).firstOrNull;

  Future<PickedMediaItem?> capturePhoto({
    int maxSide = 2048,
    int maxBytes = 10 * 1024 * 1024,
  }) => _run<PickedMediaItem?>(() async {
    final item = await channel.invokeMethod<Object?>('capturePhoto', {
      'maxSide': maxSide.clamp(256, 4096),
      'maxBytes': maxBytes,
    });
    return item == null ? null : _media(item, maxBytes);
  }, null);

  Future<List<PickedFileItem>> pickFiles({
    bool allowMultiple = true,
    List<String>? allowedExtensions,
    bool withData = false,
  }) => _run<List<PickedFileItem>>(() async {
    final pick = files?.pickFiles ?? FilePicker.platform.pickFiles;
    final result = await pick(
      allowMultiple: allowMultiple,
      allowedExtensions: allowedExtensions,
      type: allowedExtensions == null ? FileType.any : FileType.custom,
      withData: withData,
    );
    if (result == null || result.files.isEmpty) return [];
    final items = <PickedFileItem>[];
    String? skipped;
    for (final f in result.files) {
      if (f.size <= 0 || f.bytes?.isEmpty == true) {
        skipped = 'empty_file';
        continue;
      }
      if ((f.path == null || f.path!.isEmpty) &&
          (!withData || f.bytes == null)) {
        skipped = 'read_failed';
        continue;
      }
      items.add(
        PickedFileItem(
          fileName: f.name,
          path: f.path,
          sizeBytes: f.size,
          bytes: f.bytes,
        ),
      );
    }
    if (skipped != null) {
      if (items.isEmpty) throw AppMediaPickerException(skipped);
      onSkipped?.call(skipped);
    }
    return items;
  }, const []);
  Future<bool> openAppSettings() async {
    try {
      return await channel.invokeMethod<bool>('openAppSettings') ?? false;
    } catch (_) {
      return false;
    }
  }
}
