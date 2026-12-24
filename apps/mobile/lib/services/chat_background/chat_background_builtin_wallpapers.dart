import 'package:flutter/material.dart';
import '../../l10n/app_text.dart';

class BuiltinChatWallpaper {
  const BuiltinChatWallpaper({
    required this.id,
    required this.zhTitle,
    required this.enTitle,
    required this.assetPath,
    required this.preferredBrightness,
  });

  final String id;
  final String zhTitle;
  final String enTitle;
  final String assetPath;
  final Brightness preferredBrightness;

  String get displayName => AppText.isCurrentEnglish ? enTitle : zhTitle;
}

const List<BuiltinChatWallpaper> kBuiltinChatWallpapers = [
  BuiltinChatWallpaper(
    id: 'warm_paper',
    zhTitle: '宣纸暖曦',
    enTitle: 'Warm Paper',
    assetPath: 'assets/wallpapers/wallpaper_warm_paper.webp',
    preferredBrightness: Brightness.light,
  ),
  BuiltinChatWallpaper(
    id: 'sage_mist',
    zhTitle: '青岚晨雾',
    enTitle: 'Sage Mist',
    assetPath: 'assets/wallpapers/wallpaper_sage_mist.webp',
    preferredBrightness: Brightness.light,
  ),
  BuiltinChatWallpaper(
    id: 'obsidian_silk',
    zhTitle: '曜石流光',
    enTitle: 'Obsidian Silk',
    assetPath: 'assets/wallpapers/wallpaper_obsidian_silk.webp',
    preferredBrightness: Brightness.dark,
  ),
  BuiltinChatWallpaper(
    id: 'dusk_ridge',
    zhTitle: '远山暮岚',
    enTitle: 'Dusk Ridge',
    assetPath: 'assets/wallpapers/wallpaper_dusk_ridge.webp',
    preferredBrightness: Brightness.dark,
  ),
];

/// 按当前编辑槽明暗将同明暗静态壁纸置前，仍保留全部 4 套供用户自由选择。
List<BuiltinChatWallpaper> builtinWallpapersForSlot(Brightness slot) {
  final preferred = <BuiltinChatWallpaper>[];
  final others = <BuiltinChatWallpaper>[];
  for (final item in kBuiltinChatWallpapers) {
    if (item.preferredBrightness == slot) {
      preferred.add(item);
    } else {
      others.add(item);
    }
  }
  return List<BuiltinChatWallpaper>.unmodifiable([...preferred, ...others]);
}
