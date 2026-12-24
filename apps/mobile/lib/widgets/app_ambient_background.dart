import 'package:flutter/material.dart';
import '../di/app_scope.dart';
import '../features/settings/state/chat_background_settings_controller.dart'
    show ChatBackgroundConfig;
import '../shared/background/ambient_background_painter.dart';
import '../shared/background/dynamic_glow_effects_painter.dart';
import '../shared/background/wallpaper_layer.dart';
import '../theme/app_theme_tokens.dart';
import 'running_mascot_indicator.dart';

export '../shared/background/dynamic_glow_effects_painter.dart' show MathHelper;

/// 环境氛围背景：铺在 Scaffold 底层全屏绘制，不随键盘缩尺寸。
/// 仅当激活高饱和动态特效（`ChatBackgroundKind.dynamicGlow` 且未传 `staticPhase`）时按预设周期驱动动画，
/// 默认光晕与静态/相册壁纸均保持零 Ticker 开销，并通过 RepaintBoundary 隔离重绘。
class AppAmbientBackground extends StatefulWidget {
  const AppAmbientBackground({
    super.key,
    this.mascotState,
    this.showDotGrid = true,
    this.configOverride,
    this.staticPhase,
  });

  final SessionMascotState? mascotState;
  final bool showDotGrid;
  final ChatBackgroundConfig? configOverride;

  /// 非空时直接按给定相位（0.0 ~ 1.0）定格静态帧，用于设置页网格缩略图（零 Ticker 开销）。
  final double? staticPhase;

  @override
  State<AppAmbientBackground> createState() => _AppAmbientBackgroundState();
}

class _AppAmbientBackgroundState extends State<AppAmbientBackground>
    with SingleTickerProviderStateMixin, WidgetsBindingObserver {
  late final AnimationController _glowController;
  bool _appResumed = true;
  late final WidgetsBinding _binding;
  Listenable? _settings;
  late AppDependencies _dependencies;

  @override
  void initState() {
    super.initState();
    _binding = AppScope.read(context).binding..addObserver(this);
    _glowController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 8500),
    );
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _dependencies = AppScope.of(context);
    _updateServiceSubscription();
    _syncGlowAnimation();
  }

  @override
  void didUpdateWidget(covariant AppAmbientBackground oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.configOverride != widget.configOverride) {
      _updateServiceSubscription();
    }
    _syncGlowAnimation();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final resumed = state == AppLifecycleState.resumed;
    if (_appResumed == resumed) {
      return;
    }
    _appResumed = resumed;
    _syncGlowAnimation();
  }

  void _updateServiceSubscription() {
    // 弹层预览不订阅全局配置；依赖替换时用上次捕获的对象解除监听。
    final next = widget.configOverride == null
        ? _dependencies.chatBackgroundSettings
        : null;
    if (identical(_settings, next)) return;
    _settings?.removeListener(_handleServiceChange);
    _settings = next;
    next?.addListener(_handleServiceChange);
  }

  void _handleServiceChange() {
    if (!mounted) {
      return;
    }
    setState(() {});
    _syncGlowAnimation();
  }

  ChatBackgroundConfig _resolveActiveConfig(BuildContext context) {
    if (widget.configOverride != null) {
      return widget.configOverride!;
    }
    return _dependencies.chatBackgroundSettings.configFor(
      Theme.of(context).brightness,
    );
  }

  bool _shouldAnimateGlow(BuildContext context, ChatBackgroundConfig bgConfig) {
    if (widget.staticPhase != null) {
      return false;
    }
    if (bgConfig.resolveDynamicGlowPreset() == null) {
      return false;
    }
    if (!_appResumed) {
      return false;
    }
    if (!TickerMode.valuesOf(context).enabled) {
      return false;
    }
    if (MediaQuery.maybeDisableAnimationsOf(context) ?? false) {
      return false;
    }
    return true;
  }

  void _syncGlowAnimation() {
    if (!mounted) {
      return;
    }
    final bgConfig = _resolveActiveConfig(context);
    final preset = bgConfig.resolveDynamicGlowPreset();
    final shouldAnimate = _shouldAnimateGlow(context, bgConfig);
    if (shouldAnimate && preset != null) {
      final isWorking = widget.mascotState == SessionMascotState.working;
      final speedScale = isWorking ? 1.35 : 1.0;
      final effectiveMs = ((preset.cycleSeconds * 1000) / speedScale)
          .round()
          .clamp(1000, 30000);
      final targetDuration = Duration(milliseconds: effectiveMs);
      final durationChanged = _glowController.duration != targetDuration;
      if (durationChanged) {
        _glowController.duration = targetDuration;
      }
      if (!_glowController.isAnimating || durationChanged) {
        _glowController.repeat();
      }
    } else if (_glowController.isAnimating) {
      _glowController.stop();
    }
  }

  @override
  void dispose() {
    _settings?.removeListener(_handleServiceChange);
    _binding.removeObserver(this);
    _glowController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final bgConfig = _resolveActiveConfig(context);
    final tokens = context.appThemeTokens;
    final brightness = Theme.of(context).brightness;
    final dynamicGlow = bgConfig.resolveDynamicGlowPreset();
    final builtin = bgConfig.resolveBuiltinWallpaper();
    final hasCustom = bgConfig.hasValidCustomPhoto;

    Widget buildDefaultAmbientLayer() {
      return CustomPaint(
        isComplex: false,
        willChange: false,
        painter: AmbientBackgroundPainter(
          tokens: tokens,
          brightness: brightness,
          mascotState: widget.mascotState,
          showDotGrid: widget.showDotGrid,
        ),
      );
    }

    Widget content;
    if (dynamicGlow != null) {
      final isAnimating = _shouldAnimateGlow(context, bgConfig);
      final fixedPhase = widget.staticPhase ?? (isAnimating ? null : 0.25);
      content = CustomPaint(
        isComplex: false,
        willChange: isAnimating,
        painter: DynamicGlowPainter(
          preset: dynamicGlow,
          brightness: brightness,
          intensityMultiplier: bgConfig.dynamicGlowIntensityMultiplier(),
          mascotState: widget.mascotState,
          animation: isAnimating ? _glowController : null,
          staticPhase: fixedPhase,
        ),
      );
    } else if (builtin != null || hasCustom) {
      content = buildWallpaperLayer(
        context,
        assetPath: builtin?.assetPath,
        photoPath: bgConfig.customPhotoPath,
        scrimAlpha: bgConfig.scrimAlphaFor(
          isDark: brightness == Brightness.dark,
        ),
        preview: widget.configOverride != null,
        fallback: buildDefaultAmbientLayer,
      );
    } else {
      content = buildDefaultAmbientLayer();
    }

    return IgnorePointer(
      child: RepaintBoundary(child: SizedBox.expand(child: content)),
    );
  }
}
