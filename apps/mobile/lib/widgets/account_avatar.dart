import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../features/settings/state/profile_access.dart';
import '../models/account_profile.dart';
import '../models/auth_config.dart';
import '../models/taskbot.dart';
import '../models/taskbot_worklog.dart';
import '../theme/app_theme_tokens.dart';
import 'taskbots/taskbot_avatar.dart';

/// 当前登录账号原生头像展示组件：
/// - 响应 `AccountProfileStore` 变更通知；
/// - `preset` 模式复用 `TaskBotAvatar`（内置拟人形象与服务端静态图标缓存）；
/// - `custom` 模式走 `BotAvatarCacheService` 鉴权内存+磁盘缓存加载自定义头像；
/// - `default` 或旧版 Gateway 回退展示品牌色圆角徽标。
class AccountUserAvatar extends StatefulWidget {
  const AccountUserAvatar({
    super.key,
    this.size = 36,
    this.authConfig,
    this.profileOverride,
    this.gatewayApi,
    this.cacheService,
    this.store,
  });

  final double size;
  final AuthConfig? authConfig;
  final AccountProfileModel? profileOverride;
  final GatewayApi? gatewayApi;
  final BotAvatarCacheService? cacheService;
  final AccountProfileStore? store;

  @override
  State<AccountUserAvatar> createState() => _AccountUserAvatarState();
}

class _AccountUserAvatarState extends State<AccountUserAvatar> {
  Uint8List? _customBytes;
  String? _loadedPath;
  String? _lastConfigKey;
  int _loadRevision = 0;
  bool _presetLoadingTriggered = false;
  Timer? _retryTimer;

  AccountProfileStore? _boundStore;
  AccountProfileStore get _store => _boundStore!;
  late BotAvatarCacheService _cache;

  void _bind(AppDependencies dependencies) {
    final store = widget.store ?? dependencies.accountProfile;
    final cache = widget.cacheService ?? dependencies.botAvatarCache;
    if (identical(_boundStore, store) && identical(_cache, cache)) return;
    _boundStore?.removeListener(_handleStoreChanged);
    _boundStore = store..addListener(_handleStoreChanged);
    _cache = cache;
    _retryTimer?.cancel();
    _loadRevision++;
    _loadedPath = null;
    _customBytes = null;
    _presetLoadingTriggered = false;
  }

  @override
  void dispose() {
    _retryTimer?.cancel();
    _boundStore?.removeListener(_handleStoreChanged);
    super.dispose();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _bind(AppScope.of(context));
    _syncAvatarMedia();
  }

  @override
  void didUpdateWidget(covariant AccountUserAvatar oldWidget) {
    super.didUpdateWidget(oldWidget);
    _bind(AppScope.read(context));
    _syncAvatarMedia();
  }

  void _handleStoreChanged() {
    if (!mounted) return;
    _syncAvatarMedia();
    setState(() {});
  }

  AuthConfig? _effectiveConfig() {
    return widget.authConfig ?? TaskBotAvatarScope.of(context);
  }

  AccountProfileModel _resolvedProfile(AuthConfig? config) {
    if (widget.profileOverride != null) return widget.profileOverride!;
    if (config != null) return _store.profileFor(config);
    return const AccountProfileModel(username: 'admin', displayName: '管理员');
  }

  void _syncAvatarMedia() {
    final config = _effectiveConfig();
    final profile = _resolvedProfile(config);
    final configKey = config == null ? '' : '${config.baseUrl}|${config.token}';
    if (profile.avatarMode == AccountAvatarMode.preset &&
        config != null &&
        !_presetLoadingTriggered &&
        _matchPreset(config, profile.avatarPresetId) == null) {
      _presetLoadingTriggered = true;
      unawaited(
        _cache
            .getPresetAvatars(
              config,
              loader: () => (widget.gatewayApi ?? const GatewayApi())
                  .fetchTaskBotPresetAvatars(config),
            )
            .then((_) {
              if (mounted) setState(() {});
            })
            .catchError((_) {}),
      );
    }

    if (profile.avatarMode != AccountAvatarMode.custom) {
      _retryTimer?.cancel();
      _retryTimer = null;
      _loadRevision += 1;
      _loadedPath = null;
      _lastConfigKey = configKey;
      _customBytes = null;
      return;
    }

    final normalizedPath = BotAvatarCacheService.normalizeMediaPath(
      profile.resolvedAvatarMediaPath,
    );
    if (normalizedPath == null) {
      _retryTimer?.cancel();
      _retryTimer = null;
      _loadRevision += 1;
      _loadedPath = null;
      _lastConfigKey = configKey;
      _customBytes = null;
      return;
    }

    if (_loadedPath == normalizedPath &&
        _customBytes != null &&
        _lastConfigKey == configKey) {
      return;
    }

    final memoryHit = _cache.peekMediaBytes(normalizedPath);
    if (memoryHit != null) {
      _retryTimer?.cancel();
      _retryTimer = null;
      _loadRevision += 1;
      _loadedPath = normalizedPath;
      _lastConfigKey = configKey;
      _customBytes = memoryHit;
      return;
    }

    _retryTimer?.cancel();
    _retryTimer = null;
    final revision = ++_loadRevision;
    _lastConfigKey = configKey;
    _loadedPath = null;
    unawaited(
      _loadCustomBytes(revision, config, normalizedPath, allowRetry: true),
    );
  }

  Future<void> _loadCustomBytes(
    int revision,
    AuthConfig? config,
    String normalizedPath, {
    required bool allowRetry,
  }) async {
    final bytes = await _cache.loadMediaBytes(
      config,
      normalizedPath,
      gatewayApi: widget.gatewayApi,
    );
    if (!mounted || revision != _loadRevision) return;
    if (bytes != null) {
      setState(() {
        _customBytes = bytes;
        _loadedPath = normalizedPath;
      });
      return;
    }
    if (allowRetry && config != null) {
      _retryTimer?.cancel();
      _retryTimer = Timer(const Duration(seconds: 3), () {
        if (!mounted || revision != _loadRevision) return;
        unawaited(
          _loadCustomBytes(revision, config, normalizedPath, allowRetry: false),
        );
      });
    }
  }

  TaskBotPresetAvatarModel? _matchPreset(AuthConfig? config, String? presetId) {
    if (config == null || presetId == null || presetId.isEmpty) return null;
    final presets = _cache.peekPresetAvatars(config);
    if (presets == null) return null;
    for (final preset in presets) {
      if (preset.id == presetId) return preset;
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    final config = _effectiveConfig();
    final profile = _resolvedProfile(config);
    final radius = (widget.size * 0.28).clamp(8.0, 18.0);

    if (profile.avatarMode == AccountAvatarMode.preset) {
      final matched = _matchPreset(config, profile.avatarPresetId);
      final mediaPath = profile.resolvedAvatarMediaPath ?? matched?.mediaUrl;
      final avatarConfig = matched != null
          ? TaskBotAvatarConfig(
              mascot: matched.mascot,
              accessory: matched.accessory,
              palette: matched.palette,
              mediaUrl: mediaPath,
              mediaKind: 'image',
            )
          : TaskBotAvatarConfig(
              mascot: 'bot',
              accessory: 'none',
              palette: 'ocean',
              mediaUrl: mediaPath,
              mediaKind: 'image',
            );
      return TaskBotAvatar(
        avatar: avatarConfig,
        size: widget.size,
        authConfig: config,
        gatewayApi: widget.gatewayApi,
        cacheService: _cache,
      );
    }

    if (profile.avatarMode == AccountAvatarMode.custom &&
        _customBytes != null) {
      return ClipRRect(
        borderRadius: BorderRadius.circular(radius),
        child: SizedBox.square(
          dimension: widget.size,
          child: Image.memory(
            _customBytes!,
            width: widget.size,
            height: widget.size,
            fit: BoxFit.cover,
            gaplessPlayback: true,
            errorBuilder: (_, _, _) => _DefaultBrandMonogram(
              size: widget.size,
              radius: radius,
              displayName: profile.effectiveDisplayName,
            ),
          ),
        ),
      );
    }

    return _DefaultBrandMonogram(
      size: widget.size,
      radius: radius,
      displayName: profile.effectiveDisplayName,
    );
  }
}

class _DefaultBrandMonogram extends StatelessWidget {
  const _DefaultBrandMonogram({
    required this.size,
    required this.radius,
    required this.displayName,
  });

  final double size;
  final double radius;
  final String displayName;

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final clean = displayName.trim();
    final initial = clean.isEmpty
        ? 'A'
        : String.fromCharCode(clean.runes.first);

    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: tokens.primary,
        borderRadius: BorderRadius.circular(radius),
      ),
      child: Text(
        initial.toUpperCase(),
        textScaler: TextScaler.noScaling,
        style: Theme.of(context).textTheme.labelMedium?.copyWith(
          color: tokens.onDarkAction,

          fontSize: (size * 0.42).clamp(11.0, 22.0),
          fontWeight: FontWeight.w700,
          height: 1,
        ),
      ),
    );
  }
}
