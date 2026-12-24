import 'dart:async';
import 'package:flutter/material.dart';
import '../../../l10n/app_text.dart';
import '../../../utils/app_haptics.dart';
import '../../../theme/app_theme_tokens.dart';
import '../../../widgets/app_ambient_background.dart';
import '../state/chat_background_settings_controller.dart';
import '../../../utils/local_photo.dart';

Widget buildBackgroundGallery(
  ChatBackgroundSettingsController c,
  ThemeData previewTheme,
) {
  final currentDraft = c.currentDraft;
  final orderedDynamicGlows = dynamicGlowPresetsForSlot(c.editingBrightness);
  final orderedPresets = builtinWallpapersForSlot(c.editingBrightness);

  return LayoutBuilder(
    builder: (context, constraints) => GridView.count(
      key: const ValueKey('chat-bg-gallery'),
      primary: false,
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      crossAxisCount: constraints.maxWidth >= 500 ? 4 : 3,
      crossAxisSpacing: 10,
      mainAxisSpacing: 10,
      childAspectRatio: .78,
      children: [
        _BackgroundGridTile(
          key: const ValueKey('chat-bg-tile-default'),
          label: context.tr('默认光晕'),
          selected: currentDraft.kind == ChatBackgroundKind.defaultAmbient,
          onTap: () {
            AppHaptics.tick();
            c.select(
              currentDraft.copyWith(
                kind: ChatBackgroundKind.defaultAmbient,
                clearPresetId: true,
              ),
            );
          },
          preview: Theme(
            data: previewTheme,
            child: const AppAmbientBackground(
              configOverride: ChatBackgroundConfig(),
            ),
          ),
        ),
        _CustomPhotoGridTile(
          selected: currentDraft.kind == ChatBackgroundKind.customPhoto,
          customPhotoPath: currentDraft.customPhotoPath,
          picking: c.pickingImage,
          onTap: () => unawaited(c.pickFromAlbum()),
          onRemove: c.removeCustomPhotoForCurrentSlot,
        ),
        for (final glow in orderedDynamicGlows)
          _BackgroundGridTile(
            key: ValueKey('chat-bg-tile-${glow.id}'),
            label: glow.displayName,
            selected:
                currentDraft.kind == ChatBackgroundKind.dynamicGlow &&
                currentDraft.presetId == glow.id,
            badge: const _DynamicGlowCornerBadge(),
            onTap: () {
              AppHaptics.tick();
              c.select(
                currentDraft.copyWith(
                  kind: ChatBackgroundKind.dynamicGlow,
                  presetId: glow.id,
                ),
              );
            },
            preview: Theme(
              data: previewTheme,
              child: AppAmbientBackground(
                showDotGrid: false,
                staticPhase: 0.25,
                configOverride: ChatBackgroundConfig(
                  kind: ChatBackgroundKind.dynamicGlow,
                  presetId: glow.id,
                  scrimLevel: currentDraft.scrimLevel,
                ),
              ),
            ),
          ),
        for (final preset in orderedPresets)
          _BackgroundGridTile(
            key: ValueKey('chat-bg-tile-${preset.id}'),
            label: preset.displayName,
            selected:
                currentDraft.kind == ChatBackgroundKind.builtinPreset &&
                currentDraft.presetId == preset.id,
            onTap: () {
              AppHaptics.tick();
              c.select(
                currentDraft.copyWith(
                  kind: ChatBackgroundKind.builtinPreset,
                  presetId: preset.id,
                ),
              );
            },
            preview: Image(
              image: ResizeImage(AssetImage(preset.assetPath), width: 300),
              fit: BoxFit.cover,
            ),
          ),
      ],
    ),
  );
}

class _BackgroundGridTile extends StatelessWidget {
  const _BackgroundGridTile({
    super.key,
    required this.label,
    required this.selected,
    required this.onTap,
    required this.preview,
    this.badge,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;
  final Widget preview;
  final Widget? badge;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final colorScheme = Theme.of(context).colorScheme;

    return GestureDetector(
      onTap: onTap,
      child: Column(
        children: [
          Expanded(
            child: AspectRatio(
              aspectRatio: 0.78,
              child: Container(
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(14),
                  border: selected
                      ? Border.fromBorderSide(
                          BorderSide(color: tokens.primary, width: 2),
                        )
                      : null,
                ),
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: preview,
                    ),
                    if (badge != null)
                      Positioned(top: 6, left: 6, child: badge!),
                    if (selected)
                      Positioned(
                        bottom: 6,
                        right: 6,
                        child: Container(
                          width: 20,
                          height: 20,
                          decoration: BoxDecoration(
                            border: Border.all(color: tokens.surface, width: 2),
                            color: tokens.primary,
                            shape: BoxShape.circle,
                          ),
                          alignment: Alignment.center,
                          child: Icon(
                            Icons.check_rounded,
                            size: 13,
                            color: colorScheme.onPrimary,
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 6),
          Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              fontSize: 12,
              fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
              color: selected ? tokens.textPrimary : tokens.textSecondary,
            ),
          ),
        ],
      ),
    );
  }
}

class _DynamicGlowCornerBadge extends StatelessWidget {
  const _DynamicGlowCornerBadge();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2.5),
      decoration: BoxDecoration(
        color: context.appThemeTokens.surface,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 5,
            height: 5,
            decoration: BoxDecoration(
              color: context.appThemeTokens.accent,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: 4),
          Text(
            context.tr('动态'),
            style: TextStyle(
              fontSize: 9.5,
              height: 1.15,
              fontWeight: FontWeight.w600,
              color: context.appThemeTokens.textPrimary,
            ),
          ),
        ],
      ),
    );
  }
}

class _CustomPhotoGridTile extends StatelessWidget {
  const _CustomPhotoGridTile({
    required this.selected,
    required this.customPhotoPath,
    required this.picking,
    required this.onTap,
    required this.onRemove,
  });

  final bool selected;
  final String? customPhotoPath;
  final bool picking;
  final VoidCallback onTap;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final colorScheme = Theme.of(context).colorScheme;
    final hasFile =
        customPhotoPath != null &&
        customPhotoPath!.trim().isNotEmpty &&
        localPhotoExists(customPhotoPath!);

    return GestureDetector(
      key: const ValueKey('chat-bg-tile-custom'),
      onTap: onTap,
      child: Column(
        children: [
          Expanded(
            child: AspectRatio(
              aspectRatio: 0.78,
              child: Container(
                decoration: BoxDecoration(
                  color: tokens.surfaceSoft,
                  borderRadius: BorderRadius.circular(14),
                  border: selected
                      ? Border.fromBorderSide(
                          BorderSide(color: tokens.primary, width: 2),
                        )
                      : null,
                ),
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    if (hasFile)
                      ClipRRect(
                        borderRadius: BorderRadius.circular(12),
                        child: Image(
                          image: ResizeImage(
                            localPhoto(customPhotoPath!),
                            width: 300,
                          ),
                          fit: BoxFit.cover,
                        ),
                      )
                    else
                      Center(
                        child: picking
                            ? SizedBox.square(
                                dimension: 20,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: tokens.textSecondary,
                                ),
                              )
                            : Icon(
                                Icons.add_photo_alternate_outlined,
                                size: 24,
                                color: tokens.textSecondary,
                              ),
                      ),
                    if (hasFile)
                      Positioned(
                        top: 0,
                        left: 0,
                        child: GestureDetector(
                          key: const ValueKey('chat-bg-remove-custom'),
                          behavior: HitTestBehavior.opaque,
                          onTap: onRemove,
                          child: SizedBox.square(
                            dimension: 44,
                            child: Center(
                              child: CircleAvatar(
                                radius: 11,
                                backgroundColor: tokens.surface,
                                child: Icon(
                                  Icons.close_rounded,
                                  size: 14,
                                  color: tokens.textPrimary,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    if (selected)
                      Positioned(
                        bottom: 6,
                        right: 6,
                        child: Container(
                          width: 20,
                          height: 20,
                          decoration: BoxDecoration(
                            border: Border.all(color: tokens.surface, width: 2),
                            color: tokens.primary,
                            shape: BoxShape.circle,
                          ),
                          alignment: Alignment.center,
                          child: Icon(
                            Icons.check_rounded,
                            size: 13,
                            color: colorScheme.onPrimary,
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 6),
          Text(
            context.tr('从相册上传'),
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
              fontSize: 12,
              fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
              color: selected ? tokens.textPrimary : tokens.textSecondary,
            ),
          ),
        ],
      ),
    );
  }
}
