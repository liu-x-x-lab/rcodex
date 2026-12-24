import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../../di/app_scope.dart';
import '../../features/taskbots/state/taskbot_access.dart';
import '../../models/auth_config.dart';
import '../../models/taskbot.dart';
import '../../theme/app_motion.dart';

/// 向下透传当前 Gateway 连接配置，供所有 TaskBotAvatar 无需修改调用签名即可加载自定义图片 / GIF 头像。
class TaskBotAvatarScope extends InheritedWidget {
  const TaskBotAvatarScope({
    super.key,
    required this.config,
    required super.child,
  });

  final AuthConfig? config;

  static AuthConfig? of(BuildContext context) {
    return context
        .dependOnInheritedWidgetOfExactType<TaskBotAvatarScope>()
        ?.config;
  }

  /// 合并成员、消息和本地缓存，缺省时按 Bot 标识生成头像。
  static TaskBotAvatarConfig? resolveAvatar(
    BuildContext context, {
    TaskBotAvatarConfig? direct,
    TaskBotAvatarConfig? member,
    String? botId,
    BotAvatarCacheService? cacheService,
  }) {
    final id = botId?.trim() ?? '';
    final config = of(context);
    final cached = config == null || id.isEmpty
        ? null
        : (cacheService ?? AppScope.read(context).botAvatarCache).getBotAvatar(
            config,
            id,
          );
    return chooseAvatar(id, member: member, direct: direct, cached: cached);
  }

  // 成员的当前图片优先于历史快照，空配置不能遮住缓存图片。
  static TaskBotAvatarConfig? chooseAvatar(
    String id, {
    TaskBotAvatarConfig? member,
    TaskBotAvatarConfig? direct,
    TaskBotAvatarConfig? cached,
  }) {
    final candidates = [
      member,
      direct,
      cached,
    ].whereType<TaskBotAvatarConfig>();
    for (final a in candidates) {
      if (a.displayImagePath != null || a.states.isNotEmpty) return a;
    }
    for (final a in candidates) {
      if ((a.mascot ?? '').isNotEmpty || (a.palette ?? '').isNotEmpty) return a;
    }
    if (id.isEmpty) return null;
    // 固定算法确保重启后及不同入口形象一致。
    final hash = id.codeUnits.fold<int>(0, (h, c) => (h * 31 + c) & 0x7fffffff);
    return TaskBotAvatarConfig(
      mascot: const [
        'fox',
        'owl',
        'octo',
        'cat',
        'sprout',
        'coral',
        'orca',
      ][hash % 7],
      palette: const [
        'iris',
        'moss',
        'amber',
        'rose',
        'cyan',
        'slate',
        'ocean',
        'coral',
      ][hash % 8],
    );
  }

  @override
  bool updateShouldNotify(TaskBotAvatarScope oldWidget) {
    return oldWidget.config?.baseUrl != config?.baseUrl ||
        oldWidget.config?.token != config?.token;
  }
}

/// 与 Web 端 Orca 配色方案一致的小助手原生圆角头像（支持自定义图片、GIF 动图与小视频封面，内置内存+磁盘两级缓存）。
class TaskBotAvatar extends StatefulWidget {
  const TaskBotAvatar({
    super.key,
    required this.avatar,
    this.size = 40,
    this.authConfig,
    this.stateKey,
    this.gatewayApi,
    this.cacheService,
    this.circular = false,
    this.showAccessory = true,
    this.clipByParent = false,
  });

  final TaskBotAvatarConfig avatar;
  final double size;
  final AuthConfig? authConfig;
  final String? stateKey;
  final GatewayApi? gatewayApi;
  final BotAvatarCacheService? cacheService;
  final bool circular;
  final bool showAccessory;
  final bool clipByParent;

  @override
  State<TaskBotAvatar> createState() => _TaskBotAvatarState();
}

class _TaskBotAvatarState extends State<TaskBotAvatar> {
  Uint8List? _bytes;
  String? _loadedPath;
  String? _lastConfigKey;
  int _loadRevision = 0;

  BotAvatarCacheService? _boundCache;
  BotAvatarCacheService get _cache => _boundCache!;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncAvatarMedia();
  }

  @override
  void didUpdateWidget(covariant TaskBotAvatar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.avatar.displayImagePathForState(oldWidget.stateKey) !=
            widget.avatar.displayImagePathForState(widget.stateKey) ||
        oldWidget.authConfig?.baseUrl != widget.authConfig?.baseUrl ||
        oldWidget.authConfig?.token != widget.authConfig?.token ||
        oldWidget.cacheService != widget.cacheService) {
      _syncAvatarMedia();
    }
  }

  void _syncAvatarMedia() {
    final cache = widget.cacheService ?? AppScope.of(context).botAvatarCache;
    if (!identical(cache, _boundCache)) {
      _boundCache = cache;
      _loadRevision++;
      _loadedPath = null;
      _bytes = null;
    }
    final effectiveConfig = widget.authConfig ?? TaskBotAvatarScope.of(context);
    final configKey = effectiveConfig == null
        ? ''
        : '${effectiveConfig.baseUrl}|${effectiveConfig.token}';
    final normalizedPath = BotAvatarCacheService.normalizeMediaPath(
      widget.avatar.displayImagePathForState(widget.stateKey),
    );

    if (normalizedPath == null) {
      _loadRevision += 1;
      _loadedPath = null;
      _lastConfigKey = configKey;
      if (_bytes != null) {
        setState(() => _bytes = null);
      }
      return;
    }

    if (_loadedPath == normalizedPath &&
        _bytes != null &&
        _lastConfigKey == configKey) {
      return;
    }

    // 内存命中时同步绑定字节，列表滚动或切页首帧即刻展示，无闪烁。
    final memoryHit = _cache.peekMediaBytes(normalizedPath);
    if (memoryHit != null) {
      _loadRevision += 1;
      _loadedPath = normalizedPath;
      _lastConfigKey = configKey;
      if (!identical(_bytes, memoryHit)) {
        _bytes = memoryHit;
      }
      return;
    }

    if (_loadedPath == normalizedPath && _lastConfigKey == configKey) {
      return;
    }

    final revision = ++_loadRevision;
    _lastConfigKey = configKey;
    if (_loadedPath != normalizedPath) {
      _loadedPath = null;
      _bytes = null;
    }
    unawaited(
      _loadFromCacheOrNetwork(revision, effectiveConfig, normalizedPath),
    );
  }

  Future<void> _loadFromCacheOrNetwork(
    int revision,
    AuthConfig? config,
    String normalizedPath,
  ) async {
    final bytes = await _cache.loadMediaBytes(
      config,
      normalizedPath,
      gatewayApi: widget.gatewayApi,
    );
    if (!mounted || revision != _loadRevision) return;
    if (bytes != null) {
      setState(() {
        _bytes = bytes;
        _loadedPath = normalizedPath;
      });
    }
  }

  Color _paletteColor(String palette) {
    return switch (palette) {
      'ocean' => const Color(0xFF2563EB),
      'iris' => const Color(0xFF7C3AED),
      'moss' => const Color(0xFF16A34A),
      'amber' => const Color(0xFFD97706),
      'rose' => const Color(0xFFE11D48),
      'cyan' => const Color(0xFF0891B2),
      'slate' => const Color(0xFF475569),
      _ => const Color(0xFFF06543),
    };
  }

  IconData _mascotIcon(String mascot) {
    return switch (mascot) {
      'orca' => Icons.waves_rounded,
      'fox' => Icons.auto_awesome_rounded,
      'owl' => Icons.visibility_rounded,
      'octo' => Icons.hub_rounded,
      'cat' => Icons.pets_rounded,
      'sprout' => Icons.eco_rounded,
      'coral' => Icons.smart_toy_rounded,
      _ => Icons.smart_toy_outlined,
    };
  }

  IconData? _accessoryIcon(String accessory) {
    return switch (accessory) {
      'hardhat' => Icons.engineering_rounded,
      'headset' => Icons.headset_mic_rounded,
      'visor' => Icons.bolt_rounded,
      'spark' => Icons.star_rounded,
      'antenna' => Icons.sensors_rounded,
      _ => null,
    };
  }

  @override
  Widget build(BuildContext context) {
    final bg = _paletteColor(widget.avatar.palette ?? 'coral');
    final radius = widget.clipByParent
        ? 0.0
        : (widget.circular ? widget.size / 2 : widget.size * 0.28);
    final badgeIcon = _accessoryIcon(widget.avatar.accessory ?? 'hardhat');
    final hasCustomMedia =
        BotAvatarCacheService.normalizeMediaPath(
          widget.avatar.displayImagePathForState(widget.stateKey),
        ) !=
        null;
    final fadeDuration = AppMotion.resolveCrossFade(
      context,
      normal: const Duration(milliseconds: 180),
    );

    return SizedBox.square(
      dimension: widget.size,
      child: Stack(
        clipBehavior: widget.clipByParent ? Clip.hardEdge : Clip.none,
        children: [
          Container(
            width: widget.size,
            height: widget.size,
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: [bg, Color.lerp(bg, Colors.black, 0.16) ?? bg],
              ),
              borderRadius: radius > 0 ? BorderRadius.circular(radius) : null,
            ),
            alignment: Alignment.center,
            child: Icon(
              _mascotIcon(widget.avatar.mascot ?? 'coral'),
              size: widget.size * 0.56,
              color: Colors.white,
            ),
          ),
          Positioned.fill(
            child: AnimatedSwitcher(
              duration: fadeDuration,
              switchInCurve: Curves.easeOut,
              switchOutCurve: Curves.easeIn,
              child: _bytes == null
                  ? const SizedBox.shrink(key: ValueKey('empty-media'))
                  : ClipRRect(
                      key: ValueKey(_loadedPath ?? 'avatar-media'),
                      borderRadius: radius > 0
                          ? BorderRadius.circular(radius)
                          : BorderRadius.zero,
                      child: Image.memory(
                        _bytes!,
                        fit: BoxFit.cover,
                        gaplessPlayback: true,
                        errorBuilder: (_, _, _) => const SizedBox.shrink(),
                      ),
                    ),
            ),
          ),
          if (widget.showAccessory &&
              !hasCustomMedia &&
              badgeIcon != null &&
              widget.size >= 32)
            Positioned(
              right: -2,
              bottom: -2,
              child: Container(
                width: widget.size * 0.4,
                height: widget.size * 0.4,
                decoration: BoxDecoration(
                  color: Theme.of(context).colorScheme.surface,
                  shape: BoxShape.circle,
                  border: Border.all(
                    color: bg.withValues(alpha: 0.35),
                    width: 1,
                  ),
                ),
                alignment: Alignment.center,
                child: Icon(badgeIcon, size: widget.size * 0.24, color: bg),
              ),
            ),
        ],
      ),
    );
  }
}
