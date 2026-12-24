import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../utils/app_haptics.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_ambient_background.dart';
import '../state/chat_background_settings_controller.dart';
import '../../../utils/local_photo.dart';

/// 聊天背景缩略小方块：供设置列表右侧与预览卡片共享。
class ChatBackgroundThumbnailPreview extends StatelessWidget {
  const ChatBackgroundThumbnailPreview({
    super.key,
    required this.config,
    this.size = 24,
    this.borderRadius = 6,
  });

  final ChatBackgroundConfig config;
  final double size;
  final double borderRadius;

  @override
  Widget build(BuildContext context) {
    final dynamicGlow = config.resolveDynamicGlowPreset();
    final builtin = config.resolveBuiltinWallpaper();
    final hasCustom = config.hasValidCustomPhoto;

    Widget content;
    if (dynamicGlow != null) {
      content = AppAmbientBackground(
        showDotGrid: false,
        staticPhase: 0.25,
        configOverride: config,
      );
    } else if (builtin != null) {
      content = Image(
        image: ResizeImage(AssetImage(builtin.assetPath), width: 120),
        fit: BoxFit.cover,
        errorBuilder: (_, _, _) =>
            const AppAmbientBackground(configOverride: ChatBackgroundConfig()),
      );
    } else if (hasCustom) {
      content = Image(
        image: ResizeImage(localPhoto(config.customPhotoPath!), width: 120),
        fit: BoxFit.cover,
        errorBuilder: (_, _, _) =>
            const AppAmbientBackground(configOverride: ChatBackgroundConfig()),
      );
    } else {
      content = const AppAmbientBackground(
        showDotGrid: false,
        configOverride: ChatBackgroundConfig(),
      );
    }

    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(borderRadius),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(borderRadius),
        child: content,
      ),
    );
  }
}

Widget buildBackgroundSync(
  ChatBackgroundSettingsController c,
  BuildContext context,
) {
  final pageTokens = context.appThemeTokens;
  return Padding(
    padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
    child: Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(
        color: pageTokens.surfaceSoft,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        children: [
          Icon(Icons.sync_rounded, size: 16, color: pageTokens.textSecondary),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              context.tr('同时应用到浅色与深色'),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.bodySmall?.copyWith(
                fontSize: 13,
                fontWeight: FontWeight.w500,
                color: pageTokens.textPrimary,
              ),
            ),
          ),
          Switch.adaptive(
            key: const ValueKey('chat-bg-sync-both-switch'),
            value: c.syncBothSlots,
            onChanged: (next) {
              AppHaptics.tick();
              c.sync(next);
            },
          ),
        ],
      ),
    ),
  );
}
