import 'dart:async';
import 'package:flutter/foundation.dart';
import '../../../services/app_media_picker_service.dart';
import '../../../services/chat_background_settings_service.dart';

export '../../../services/chat_background_settings_service.dart'
    show
        ChatBackgroundConfig,
        ChatBackgroundKind,
        ChatBackgroundScrimLevel,
        builtinWallpapersForSlot,
        dynamicGlowPresetsForSlot;

typedef ChatBackgroundImagePicker =
    Future<({Uint8List bytes, String fileName})?> Function();

Future<({Uint8List bytes, String fileName})?>
defaultPickChatBackgroundImage() async {
  final image = await const AppMediaPickerService().pickSingleImage(
    maxSide: 2560,
    maxBytes: 8 * 1024 * 1024,
  );
  if (image == null) return null;
  return (bytes: await image.readBytes(), fileName: image.fileName);
}

class ChatBackgroundSettingsController extends ChangeNotifier {
  ChatBackgroundSettingsController(
    this._service,
    this.editingBrightness, {
    this.pickImage,
    required this.onError,
  }) {
    _initialLight = _service.lightConfig;
    _initialDark = _service.darkConfig;
    _draftLight = _initialLight;
    _draftDark = _initialDark;
  }

  final ChatBackgroundSettingsService _service;
  final ValueChanged<String> onError;
  final ChatBackgroundImagePicker? pickImage;
  bool _disposed = false;
  bool get mounted => !_disposed;
  void _change(VoidCallback action) {
    if (!mounted) return;
    action();
    notifyListeners();
  }

  late ChatBackgroundConfig _initialLight;
  late ChatBackgroundConfig _initialDark;
  late ChatBackgroundConfig _draftLight;
  late ChatBackgroundConfig _draftDark;
  Brightness editingBrightness;
  bool syncBothSlots = false;
  final Set<String> _stagedCustomPaths = <String>{};
  bool pickingImage = false;
  bool saving = false;
  bool applied = false;

  // 保存尚未回执时退出，交由保存的成功或失败分支清理，不能抢先删除目标文件。
  @override
  void dispose() {
    _disposed = true;
    if (!saving && !applied) _cleanup(_initialLight, _initialDark);
    super.dispose();
  }

  void _cleanup(ChatBackgroundConfig light, ChatBackgroundConfig dark) {
    final protected = {
      for (final config in [
        light,
        dark,
        _service.lightConfig,
        _service.darkConfig,
      ])
        if (config.customPhotoPath != null) config.customPhotoPath!,
    };
    for (final path in _stagedCustomPaths) {
      if (!protected.contains(path)) {
        unawaited(
          _service.deleteCustomFileIfManaged(path, protectedPaths: protected),
        );
      }
    }
    _stagedCustomPaths.clear();
  }

  void edit(Brightness slot) {
    if (!saving) _change(() => editingBrightness = slot);
  }

  void sync(bool enabled) {
    if (!saving) _change(() => syncBothSlots = enabled);
  }

  void select(ChatBackgroundConfig value) {
    if (!saving) _change(() => _updateCurrentDraft(value));
  }

  bool get hasLightDraft => _draftLight != _initialLight;
  bool get hasDarkDraft => _draftDark != _initialDark;
  bool get hasLightChanges => hasLightDraft || _nextLight != _initialLight;
  bool get hasDarkChanges => hasDarkDraft || _nextDark != _initialDark;
  ChatBackgroundConfig get _nextLight =>
      syncBothSlots ? currentDraft : _draftLight;
  ChatBackgroundConfig get _nextDark =>
      syncBothSlots ? currentDraft : _draftDark;
  bool get hasChanges =>
      _nextLight != _initialLight || _nextDark != _initialDark;

  ChatBackgroundConfig get currentDraft =>
      editingBrightness == Brightness.dark ? _draftDark : _draftLight;

  void _updateCurrentDraft(ChatBackgroundConfig next) {
    if (editingBrightness == Brightness.dark) {
      _draftDark = next;
    } else {
      _draftLight = next;
    }
  }

  Future<void> pickFromAlbum() async {
    if (!mounted || pickingImage || saving) return;
    final targetSlot = editingBrightness;
    final original = currentDraft;
    _change(() => pickingImage = true);
    try {
      final picker = pickImage ?? defaultPickChatBackgroundImage;
      final picked = await picker();
      if (!mounted || picked == null) return;

      final savedPath = await _service.saveCustomWallpaperBytes(
        picked.bytes,
        fileName: picked.fileName,
        slot: targetSlot,
      );
      if (!mounted ||
          !identical(
            original,
            targetSlot == Brightness.dark ? _draftDark : _draftLight,
          )) {
        unawaited(_service.deleteCustomFileIfManaged(savedPath));
        return;
      }
      _stagedCustomPaths.add(savedPath);
      _change(() {
        final base = targetSlot == Brightness.dark ? _draftDark : _draftLight;
        final updated = base.copyWith(
          kind: ChatBackgroundKind.customPhoto,
          clearPresetId: true,
          customPhotoPath: savedPath,
        );
        if (targetSlot == Brightness.dark) {
          _draftDark = updated;
        } else {
          _draftLight = updated;
        }
      });
    } catch (error) {
      if (mounted) {
        onError(error.toString().replaceFirst('Exception: ', ''));
      }
    } finally {
      if (mounted) _change(() => pickingImage = false);
    }
  }

  void removeCustomPhotoForCurrentSlot() {
    if (saving) return;
    _change(() {
      final base = currentDraft;
      final updated = base.kind == ChatBackgroundKind.customPhoto
          ? base.copyWith(
              kind: ChatBackgroundKind.defaultAmbient,
              clearPresetId: true,
              clearCustomPhotoPath: true,
            )
          : base.copyWith(clearCustomPhotoPath: true);
      _updateCurrentDraft(updated);
    });
  }

  Future<bool> apply() async {
    if (!mounted || !hasChanges || saving || pickingImage || applied) {
      return false;
    }
    _change(() => saving = true);
    try {
      final nextLight = _nextLight.kind == ChatBackgroundKind.customPhoto
          ? _nextLight
          : _nextLight.copyWith(clearCustomPhotoPath: true);
      final nextDark = _nextDark.kind == ChatBackgroundKind.customPhoto
          ? _nextDark
          : _nextDark.copyWith(clearCustomPhotoPath: true);

      await _service.applyDualConfig(light: nextLight, dark: nextDark);

      _cleanup(nextLight, nextDark);
      applied = true;
      return true;
    } catch (error) {
      if (mounted) {
        _change(() => saving = false);
        onError(error.toString());
      } else {
        _cleanup(_initialLight, _initialDark);
      }
      return false;
    }
  }
}
