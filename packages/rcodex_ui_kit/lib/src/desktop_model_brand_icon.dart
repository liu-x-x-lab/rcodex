import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_svg/flutter_svg.dart';

import 'desktop_icon.dart';
import 'desktop_tokens.dart';

final List<({RegExp pattern, String key})> _modelBrandPatterns = [
  (
    pattern: RegExp(r'volc|ark|doubao|火山|方舟|豆包', caseSensitive: false),
    key: 'volcengine',
  ),
  (
    pattern: RegExp(
      r'qwen|qwq|tongyi|aliyun|bailian|dashscope|千问|通义|阿里|百炼',
      caseSensitive: false,
    ),
    key: 'qwen',
  ),
  (
    pattern: RegExp(r'kimi|moonshot|月之暗面', caseSensitive: false),
    key: 'moonshot',
  ),
  (
    pattern: RegExp(r'siliconflow|硅基', caseSensitive: false),
    key: 'siliconflow',
  ),
  (pattern: RegExp(r'openrouter', caseSensitive: false), key: 'openrouter'),
  (
    pattern: RegExp(
      r'claude|anthropic|sonnet|opus|haiku',
      caseSensitive: false,
    ),
    key: 'anthropic',
  ),
  (
    pattern: RegExp(
      r'gpt|openai|o[134](?:-|\b)|chatgpt|dall-e|codex',
      caseSensitive: false,
    ),
    key: 'openai',
  ),
  (
    pattern: RegExp(
      r'gemini|gemma|palm|google|bard|orchestrator|antigravity|agy',
      caseSensitive: false,
    ),
    key: 'google',
  ),
  (
    pattern: RegExp(r'deepseek|deep-seek', caseSensitive: false),
    key: 'deepseek',
  ),
  (pattern: RegExp(r'grok|xai', caseSensitive: false), key: 'xai'),
  (
    pattern: RegExp(r'glm|chatglm|zhipu|智谱', caseSensitive: false),
    key: 'zhipu',
  ),
  (
    pattern: RegExp(r'llama|meta-llama|codellama', caseSensitive: false),
    key: 'meta',
  ),
  (
    pattern: RegExp(r'mistral|mixtral|pixtral|codestral', caseSensitive: false),
    key: 'mistral',
  ),
];

const _brandFallbackColors = <Color>[
  Color(0xFF6366F1),
  Color(0xFFEC4899),
  Color(0xFFF59E0B),
  Color(0xFF10B981),
  Color(0xFF8B5CF6),
  Color(0xFFEF4444),
];

String _matchPattern(String? input) {
  final normalized = (input ?? '').trim();
  if (normalized.isEmpty) return '';
  for (final item in _modelBrandPatterns) {
    if (item.pattern.hasMatch(normalized)) return item.key;
  }
  return '';
}

Color _fallbackBrandColor(String text) {
  var hash = 0;
  for (final code in text.codeUnits) {
    hash = ((hash * 31) + code) & 0x7fffffff;
  }
  return _brandFallbackColors[hash % _brandFallbackColors.length];
}

/// 1:1 复刻 Console `resolveModelBrandKey`：
/// 优先按具体模型名匹配，再按 provider 类型与显示名兜底。
String resolveDesktopModelBrandKey({
  String? modelId,
  String? provider,
  String? providerLabel,
}) {
  final byModel = _matchPattern(modelId);
  if (byModel.isNotEmpty) return byModel;

  final p = (provider ?? '').trim().toLowerCase();
  if (p == 'claude-code' || p == 'anthropic') return 'anthropic';
  if (p == 'codex' || p == 'openai') return 'openai';
  if (p == 'deepseek-harness' || p == 'deepseek') return 'deepseek';
  if (p == 'antigravity' || p == 'gemini-cli' || p == 'google') {
    return 'google';
  }

  final byLabel = _matchPattern(providerLabel);
  if (byLabel.isNotEmpty) return byLabel;
  return _matchPattern(provider);
}

/// 模型与服务商官方品牌图标组件（13 品牌矢量 + 暗色反色适配 + 确定性字母兜底）。
final class DesktopModelBrandIcon extends StatelessWidget {
  const DesktopModelBrandIcon({
    super.key,
    this.modelId,
    this.provider,
    this.providerLabel,
    this.size = 15,
  });

  final String? modelId;
  final String? provider;
  final String? providerLabel;
  final double size;

  @override
  Widget build(BuildContext context) {
    final tokens = RcodexDesktopTokens.of(context);
    final brandKey = resolveDesktopModelBrandKey(
      modelId: modelId,
      provider: provider,
      providerLabel: providerLabel,
    );
    if (brandKey.isNotEmpty) {
      return SizedBox.square(
        dimension: size,
        child: ClipRRect(
          borderRadius: BorderRadius.circular(4),
          child: SvgPicture.asset(
            'assets/model_brands/$brandKey.svg',
            package: 'rcodex_ui_kit',
            width: size,
            height: size,
            colorFilter: tokens.dark
                ? switch (brandKey) {
                    'openai' ||
                    'xai' ||
                    'moonshot' ||
                    'openrouter' => const ColorFilter.matrix([
                      -1,
                      0,
                      0,
                      0,
                      255,
                      0,
                      -1,
                      0,
                      0,
                      255,
                      0,
                      0,
                      -1,
                      0,
                      255,
                      0,
                      0,
                      0,
                      1,
                      0,
                    ]),
                    'meta' => const ColorFilter.matrix([
                      .574,
                      -1.43,
                      -.144,
                      0,
                      255,
                      -.426,
                      -.43,
                      -.144,
                      0,
                      255,
                      -.426,
                      -1.43,
                      .856,
                      0,
                      255,
                      0,
                      0,
                      0,
                      1,
                      0,
                    ]),
                    _ => null,
                  }
                : null,
          ),
        ),
      );
    }

    final label = (modelId ?? providerLabel ?? provider ?? '').trim();
    if (label.isEmpty) {
      return DesktopIcon(DesktopGlyph.cpu, size: size, color: tokens.textMuted);
    }

    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: _fallbackBrandColor(label),
        shape: BoxShape.circle,
      ),
      child: Text(
        label.substring(0, 1).toUpperCase(),
        style: TextStyle(
          fontSize: math.max(9.0, size * 0.56),
          fontWeight: FontWeight.w700,
          color: Colors.white,
          height: 1,
        ),
      ),
    );
  }
}
