import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/settings/state/chat_background_settings_controller.dart';
import 'package:remote_vibecoding_mobile/services/chat_background_settings_service.dart';

class _Background extends ChatBackgroundSettingsService {
  final gate = Completer<void>();
  int writes = 0;
  bool reject = false;
  final removed = <String>[];
  ChatBackgroundConfig? lightSaved, darkSaved;
  @override
  Future<void> applyDualConfig({
    required ChatBackgroundConfig light,
    required ChatBackgroundConfig dark,
  }) async {
    writes++;
    if (reject) throw Exception('失败');
    await gate.future;
    lightSaved = light;
    darkSaved = dark;
  }

  @override
  Future<String> saveCustomWallpaperBytes(
    Uint8List bytes, {
    required String fileName,
    Brightness? slot,
  }) async => 'new.jpg';
  @override
  Future<void> deleteCustomFileIfManaged(
    String? filePath, {
    Set<String> protectedPaths = const {},
  }) async {
    if (filePath != null) removed.add(filePath);
  }
}

void main() {
  test('相册回执写入发起槽，独立草稿取消后清理', () async {
    final service = _Background();
    final pick = Completer<({Uint8List bytes, String fileName})?>();
    final c = ChatBackgroundSettingsController(
      service,
      Brightness.light,
      pickImage: () => pick.future,
      onError: fail,
    );
    final pending = c.pickFromAlbum();
    c.edit(Brightness.dark);
    pick.complete((bytes: Uint8List(1), fileName: 'x.jpg'));
    await pending;
    expect(c.hasDarkDraft, isFalse);
    expect(c.hasLightDraft, isTrue);
    c.edit(Brightness.light);
    expect(c.currentDraft.customPhotoPath, 'new.jpg');
    c.dispose();
    expect(service.removed, ['new.jpg']);
  });
  test('双槽同步保存防重，退出时不抢删保存中的文件', () async {
    final service = _Background();
    final c = ChatBackgroundSettingsController(
      service,
      Brightness.light,
      pickImage: () async => (bytes: Uint8List(1), fileName: 'x.jpg'),
      onError: fail,
    );
    await c.pickFromAlbum();
    c.sync(true);
    final save = c.apply();
    expect(await c.apply(), isFalse);
    c.dispose();
    expect(service.removed, isEmpty);
    service.gate.complete();
    expect(await save, isTrue);
    expect(service.lightSaved, service.darkSaved);
    expect(service.darkSaved?.customPhotoPath, 'new.jpg');
    expect(service.writes, 1);
    expect(service.removed, isEmpty);
  });
  test('应用失败保留草稿，可重新保存', () async {
    final service = _Background()..reject = true;
    final errors = <String>[];
    final c = ChatBackgroundSettingsController(
      service,
      Brightness.dark,
      onError: errors.add,
    );
    addTearDown(c.dispose);
    c.select(
      const ChatBackgroundConfig(
        kind: ChatBackgroundKind.builtinPreset,
        presetId: 'obsidian_silk',
      ),
    );
    expect(await c.apply(), isFalse);
    expect(errors, hasLength(1));
    expect(c.hasDarkDraft, isTrue);
    expect(c.saving, isFalse);
    service.reject = false;
    service.gate.complete();
    expect(await c.apply(), isTrue);
  });
}
