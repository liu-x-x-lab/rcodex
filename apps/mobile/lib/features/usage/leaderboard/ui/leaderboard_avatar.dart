import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/leaderboard_board.dart';
import 'package:rcodex_protocol/models/leaderboard_honors.dart';

import '../../../../theme/app_theme_tokens.dart';
import '../data/leaderboard_avatar_service.dart';

/// 排行榜人物正圆形头像（Top 1~3 配 1.5dp 哑光金属细环，custom 仅走严格代理校验缓存）。
class LeaderboardDeveloperAvatar extends StatefulWidget {
  const LeaderboardDeveloperAvatar({
    super.key,
    required this.identity,
    required this.config,
    required this.avatarService,
    this.size = 34,
    this.rank,
  });

  final LeaderboardIdentityModel identity;
  final AuthConfig config;
  final LeaderboardAvatarService avatarService;
  final double size;
  final int? rank;

  @override
  State<LeaderboardDeveloperAvatar> createState() =>
      _LeaderboardDeveloperAvatarState();
}

class _LeaderboardDeveloperAvatarState
    extends State<LeaderboardDeveloperAvatar> {
  Uint8List? _bytes;
  String? _loadedHash;

  @override
  void initState() {
    super.initState();
    _resolveAvatar();
  }

  @override
  void didUpdateWidget(covariant LeaderboardDeveloperAvatar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.identity.avatarHash != widget.identity.avatarHash ||
        oldWidget.identity.avatarUrl != widget.identity.avatarUrl ||
        oldWidget.identity.avatarMode != widget.identity.avatarMode ||
        oldWidget.config.baseUrl != widget.config.baseUrl ||
        oldWidget.config.activeRemoteNodeId !=
            widget.config.activeRemoteNodeId) {
      _resolveAvatar();
    }
  }

  void _resolveAvatar() {
    if (widget.identity.avatarMode != LeaderboardAvatarMode.custom ||
        widget.identity.validatedAvatarProxyPath == null) {
      if (_bytes != null || _loadedHash != null) {
        setState(() {
          _bytes = null;
          _loadedHash = null;
        });
      }
      return;
    }

    final hash = widget.identity.avatarHash!.trim();
    if (_loadedHash == hash && _bytes != null) return;

    final memHit = widget.avatarService.peekMemory(
      avatarHash: hash,
      avatarUrl: widget.identity.avatarUrl,
    );
    if (memHit != null) {
      setState(() {
        _bytes = memHit;
        _loadedHash = hash;
      });
      return;
    }

    widget.avatarService
        .loadAvatar(
          widget.config,
          avatarHash: hash,
          avatarUrl: widget.identity.avatarUrl,
        )
        .then((bytes) {
          if (!mounted) return;
          if (widget.identity.avatarHash?.trim() != hash) return;
          if (bytes != null && bytes.isNotEmpty) {
            setState(() {
              _bytes = bytes;
              _loadedHash = hash;
            });
          }
        })
        .catchError((_) {});
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.appThemeTokens;
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final ringColor = _rankRingColor(widget.rank, isDark);
    final initial = _initialLetter(widget.identity.displayName);

    Widget inner;
    final bytes = _bytes;
    if (bytes != null) {
      inner = ClipOval(
        child: Image.memory(
          bytes,
          width: widget.size,
          height: widget.size,
          fit: BoxFit.cover,
          gaplessPlayback: true,
          errorBuilder: (_, _, _) => _initialCircle(tokens, initial),
        ),
      );
    } else {
      inner = _initialCircle(tokens, initial);
    }

    if (ringColor == null) {
      return SizedBox.square(dimension: widget.size, child: inner);
    }
    return Container(
      width: widget.size,
      height: widget.size,
      padding: const EdgeInsets.all(1.5),
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        border: Border.all(color: ringColor, width: 1.5),
      ),
      child: inner,
    );
  }

  Widget _initialCircle(AppThemeTokens tokens, String letter) {
    return Container(
      width: widget.size,
      height: widget.size,
      decoration: BoxDecoration(
        color: tokens.surfaceSoft,
        shape: BoxShape.circle,
      ),
      alignment: Alignment.center,
      child: Text(
        letter,
        style: TextStyle(
          fontSize: (widget.size * 0.42).clamp(11, 22),
          fontWeight: FontWeight.w700,
          color: tokens.textSecondary,
        ),
      ),
    );
  }
}

Color? _rankRingColor(int? rank, bool isDark) {
  return switch (rank) {
    1 => isDark ? const Color(0xFFE6BF63) : const Color(0xFF9A6F12),
    2 => isDark ? const Color(0xFFCBD5E1) : const Color(0xFF5A6270),
    3 => isDark ? const Color(0xFFDCA07A) : const Color(0xFF934B27),
    _ => null,
  };
}

String _initialLetter(String name) {
  final trimmed = name.trim();
  if (trimmed.isEmpty) return '?';
  final first = String.fromCharCode(trimmed.runes.first);
  return first.toUpperCase();
}
