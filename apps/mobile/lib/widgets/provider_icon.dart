import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

/// Provider 与模型品牌图标注册表 —— 与 Console `console-provider-icon.js` 保持一致。
class ProviderIcon extends StatelessWidget {
  const ProviderIcon({super.key, required this.providerKey, this.size = 30});

  final String providerKey;
  final double size;

  static const _assetRegistry = <String, _ProviderAssetBrand>{
    'anthropic': _ProviderAssetBrand(
      'assets/icons/providers/anthropic.svg',
      Color(0xFFD97757),
    ),
    'openai': _ProviderAssetBrand(
      'assets/icons/providers/openai.svg',
      Color(0xFF000000),
      invertInDark: true,
    ),
    'google': _ProviderAssetBrand(
      'assets/icons/providers/google.svg',
      Color(0xFF4285F4),
    ),
    'deepseek': _ProviderAssetBrand(
      'assets/icons/providers/deepseek.svg',
      Color(0xFF4D6BFE),
    ),
    'meta': _ProviderAssetBrand(
      'assets/icons/providers/meta.svg',
      Color(0xFF0668E1),
      invertInDark: true,
    ),
    'mistral': _ProviderAssetBrand(
      'assets/icons/providers/mistral.svg',
      Color(0xFFFF7000),
    ),
  };

  static const _inlineSvgRegistry = <String, _ProviderInlineBrand>{
    'xai': _ProviderInlineBrand(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none'>"
      "<path d='M4 19L15.2 5H20L8.8 19H4Z' fill='#111827'/>"
      "<path d='M14.5 13.5L20 19H15.6L12.3 15.6L14.5 13.5Z' fill='#111827'/>"
      "<path d='M4 5H8.4L11.7 8.4L9.5 10.5L4 5Z' fill='#111827'/>"
      '</svg>',
      Color(0xFF111827),
      invertInDark: true,
    ),
    'qwen': _ProviderInlineBrand(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none'>"
      "<path d='M12 2.5L20.2 7.25V16.75L12 21.5L3.8 16.75V7.25L12 2.5Z' fill='#6366F1'/>"
      "<path d='M12 6.8L16.5 9.4V14.6L12 17.2L7.5 14.6V9.4L12 6.8Z' fill='white'/>"
      '</svg>',
      Color(0xFF6366F1),
    ),
    'zhipu': _ProviderInlineBrand(
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none'>"
      "<rect x='2' y='2' width='20' height='20' rx='6' fill='#2563EB'/>"
      "<path d='M7 8H17L7 16H17' stroke='white' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'/>"
      '</svg>',
      Color(0xFF2563EB),
    ),
  };

  static const _fallbackColors = [
    Color(0xFF6366F1),
    Color(0xFFEC4899),
    Color(0xFFF59E0B),
    Color(0xFF10B981),
    Color(0xFF8B5CF6),
    Color(0xFFEF4444),
  ];

  /// 仅按模型 ID / 名称推断具体模型家族品牌（如 Antigravity 下混排 Gemini / Claude / GPT）。
  static String resolveModelBrandKey(String? modelIdOrLabel) {
    final label = (modelIdOrLabel ?? '').trim().toLowerCase();
    if (label.isEmpty) return '';
    if (RegExp(r'claude|anthropic|sonnet|opus|haiku').hasMatch(label)) {
      return 'anthropic';
    }
    if (RegExp(r'gpt|openai|o[134](?:-|\b)|chatgpt|dall-e|codex')
        .hasMatch(label)) {
      return 'openai';
    }
    if (RegExp(r'gemini|gemma|palm|google|bard|orchestrator').hasMatch(label)) {
      return 'google';
    }
    if (RegExp(r'deepseek|deep-seek').hasMatch(label)) {
      return 'deepseek';
    }
    if (RegExp(r'grok|xai').hasMatch(label)) {
      return 'xai';
    }
    if (RegExp(r'qwen|qwq|tongyi').hasMatch(label)) {
      return 'qwen';
    }
    if (RegExp(r'glm|chatglm|zhipu').hasMatch(label)) {
      return 'zhipu';
    }
    if (RegExp(r'llama|meta-llama|codellama').hasMatch(label)) {
      return 'meta';
    }
    if (RegExp(r'mistral|mixtral|pixtral|codestral').hasMatch(label)) {
      return 'mistral';
    }
    return '';
  }

  /// 从 session 或目录数据推断品牌 key（模型关键词优先于通用容器协议，确保多模型渠道图标准确）。
  static String resolveProviderKey({
    required String provider,
    String? modelLabel,
    String? modelProvider,
    String? providerLabel,
  }) {
    final byModel = resolveModelBrandKey(modelLabel);
    if (byModel.isNotEmpty) {
      return byModel;
    }
    final p = provider.toLowerCase();
    if (p == 'claude-code') {
      return 'anthropic';
    }
    if (p == 'deepseek-harness') {
      return 'deepseek';
    }
    if (p == 'antigravity') {
      return 'google';
    }
    if (p == 'codex') {
      return 'openai';
    }
    if (p == 'pi-agent') {
      final mp = (modelProvider ?? '').toLowerCase();
      if (mp == 'anthropic') return 'anthropic';
      if (mp == 'openai') return 'openai';
      if (mp == 'google') return 'google';
      final byMp = resolveModelBrandKey(mp);
      if (byMp.isNotEmpty) return byMp;
    }
    // 通用协议容器（如 openai-compatible）优先由显示名识别品牌（如 TokenZ），未命中再回落协议关键词。
    final byProviderLabel = resolveModelBrandKey(providerLabel);
    if (byProviderLabel.isNotEmpty) {
      return byProviderLabel;
    }
    final byProvider = resolveModelBrandKey(provider);
    if (byProvider.isNotEmpty) {
      return byProvider;
    }
    return '';
  }

  static bool hasKnownBrand(String key) =>
      _assetRegistry.containsKey(key) || _inlineSvgRegistry.containsKey(key);

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final assetBrand = _assetRegistry[providerKey];
    if (assetBrand != null) {
      final colorFilter = assetBrand.invertInDark && isDark
          ? const ColorFilter.mode(Colors.white, BlendMode.srcIn)
          : null;
      return SizedBox(
        width: size,
        height: size,
        child: SvgPicture.asset(
          assetBrand.assetPath,
          width: size,
          height: size,
          colorFilter: colorFilter,
        ),
      );
    }

    final inlineBrand = _inlineSvgRegistry[providerKey];
    if (inlineBrand != null) {
      final colorFilter = inlineBrand.invertInDark && isDark
          ? const ColorFilter.mode(Colors.white, BlendMode.srcIn)
          : null;
      return SizedBox(
        width: size,
        height: size,
        child: SvgPicture.string(
          inlineBrand.svg,
          width: size,
          height: size,
          colorFilter: colorFilter,
        ),
      );
    }

    // Fallback: 彩色首字母圆形
    final color = _fallbackColor(providerKey);
    final letter = providerKey.isNotEmpty ? providerKey[0].toUpperCase() : '?';
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(color: color, shape: BoxShape.circle),
      alignment: Alignment.center,
      child: Text(
        letter,
        style: TextStyle(
          color: Colors.white,
          fontSize: size * 0.46,
          fontWeight: FontWeight.w700,
          height: 1,
        ),
      ),
    );
  }

  Color _fallbackColor(String text) {
    var hash = 0;
    for (final ch in text.codeUnits) {
      hash = (hash * 31 + ch) & 0x7FFFFFFF;
    }
    return _fallbackColors[hash % _fallbackColors.length];
  }
}

/// 用于模型选择器列表与输入栏锚点的紧凑品牌小图标（未命中已知品牌时退回精致星芒图标）。
class ProviderBrandMark extends StatelessWidget {
  const ProviderBrandMark({
    super.key,
    required this.brandKey,
    this.size = 16,
    this.selected = true,
  });

  final String brandKey;
  final double size;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    if (ProviderIcon.hasKnownBrand(brandKey)) {
      return Opacity(
        opacity: selected ? 1.0 : 0.72,
        child: ProviderIcon(providerKey: brandKey, size: size),
      );
    }
    final color = selected
        ? (isDark ? const Color(0xFF8B9DFF) : const Color(0xFF4F46E5))
        : Theme.of(context).colorScheme.onSurface.withValues(alpha: 0.48);
    return Icon(Icons.auto_awesome_rounded, size: size, color: color);
  }
}

class _ProviderAssetBrand {
  const _ProviderAssetBrand(
    this.assetPath,
    this.color, {
    this.invertInDark = false,
  });
  final String assetPath;
  final Color color;
  final bool invertInDark;
}

class _ProviderInlineBrand {
  const _ProviderInlineBrand(
    this.svg,
    this.color, {
    this.invertInDark = false,
  });
  final String svg;
  final Color color;
  final bool invertInDark;
}
