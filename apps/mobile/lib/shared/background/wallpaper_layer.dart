import 'dart:io';
import 'package:flutter/material.dart';
import '../../theme/app_theme_tokens.dart';

Widget buildWallpaperLayer(
  BuildContext context, {
  required String? assetPath,
  required String? photoPath,
  required double scrimAlpha,
  required bool preview,
  required Widget Function() fallback,
}) {
  assert(assetPath != null || photoPath != null);
  final tokens = context.appThemeTokens;
  final isDark = Theme.of(context).brightness == Brightness.dark;
  final dpr = MediaQuery.devicePixelRatioOf(context);
  final minDecode = preview ? 360 : 720;
  return LayoutBuilder(
    builder: (context, constraints) {
      final logicalWidth =
          constraints.maxWidth.isFinite && constraints.maxWidth > 0
          ? constraints.maxWidth
          : MediaQuery.sizeOf(context).width;
      final decodeWidth = (logicalWidth * dpr).round().clamp(minDecode, 1440);
      final ImageProvider provider = assetPath != null
          ? ResizeImage(AssetImage(assetPath), width: decodeWidth)
          : ResizeImage(FileImage(File(photoPath!)), width: decodeWidth);
      final edgeAlpha = isDark ? 0.84 : 0.78;
      return Stack(
        fit: StackFit.expand,
        children: [
          // Layer 0 兜底主题背景色
          ColoredBox(color: tokens.pageBackground),
          // Layer 1 壁纸层（限宽解码 + 无闪烁切换，解码失败静默回退默认光晕）
          Image(
            image: provider,
            fit: BoxFit.cover,
            filterQuality: FilterQuality.medium,
            gaplessPlayback: true,
            errorBuilder: (_, _, _) => fallback(),
          ),
          // Layer 2 均匀 Scrim 可读性保护蒙层（零实时模糊）
          ColoredBox(
            color: tokens.pageBackground.withValues(alpha: scrimAlpha),
          ),
          // Layer 3 顶/底 88dp 渐变保护带，保障悬浮顶/底栏对比度
          Positioned(
            top: 0,
            left: 0,
            right: 0,
            height: 88,
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: [
                    tokens.pageBackground.withValues(alpha: edgeAlpha),
                    tokens.pageBackground.withValues(alpha: 0),
                  ],
                ),
              ),
            ),
          ),
          Positioned(
            bottom: 0,
            left: 0,
            right: 0,
            height: 88,
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.bottomCenter,
                  end: Alignment.topCenter,
                  colors: [
                    tokens.pageBackground.withValues(alpha: edgeAlpha),
                    tokens.pageBackground.withValues(alpha: 0),
                  ],
                ),
              ),
            ),
          ),
        ],
      );
    },
  );
}
