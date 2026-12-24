import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../di/app_scope.dart';
import '../features/session_detail/state/external_link_access.dart';
import '../models/markdown_external_link.dart';

typedef MarkdownExternalLinkFaviconBuilder =
    Widget Function(BuildContext context, Uri uri);

class MarkdownExternalLinkChip extends StatelessWidget {
  const MarkdownExternalLinkChip({
    super.key,
    required this.link,
    required this.label,
    required this.onTap,
    this.faviconBuilder,
  });

  final MarkdownExternalLinkModel link;
  final String label;
  final VoidCallback onTap;
  final MarkdownExternalLinkFaviconBuilder? faviconBuilder;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    final tone = _toneColor(colorScheme, link.tone);
    final textColor = Color.lerp(colorScheme.onSurface, tone, 0.72)!;
    final maxWidth = math.max(
      112.0,
      math.min(420.0, MediaQuery.sizeOf(context).width - 56),
    );
    final borderRadius = BorderRadius.circular(999);

    return Semantics(
      link: true,
      label: '$label，${link.host}',
      child: Tooltip(
        message: link.host,
        child: ConstrainedBox(
          constraints: BoxConstraints(maxWidth: maxWidth),
          child: Material(
            color: Colors.transparent,
            child: Ink(
              decoration: BoxDecoration(
                color: tone.withValues(
                  alpha: theme.brightness == Brightness.dark ? 0.16 : 0.09,
                ),
                borderRadius: borderRadius,
              ),
              child: InkWell(
                onTap: onTap,
                borderRadius: borderRadius,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(5, 3, 8, 3),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _MarkdownLinkLogo(
                        link: link,
                        color: textColor,
                        faviconBuilder: faviconBuilder,
                      ),
                      const SizedBox(width: 5),
                      Flexible(
                        child: Text(
                          label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: theme.textTheme.bodyMedium?.copyWith(
                            color: textColor,
                            fontSize: 13,
                            height: 1.25,
                            fontWeight: FontWeight.w600,
                            decoration: TextDecoration.none,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _MarkdownLinkLogo extends StatelessWidget {
  const _MarkdownLinkLogo({
    required this.link,
    required this.color,
    required this.faviconBuilder,
  });

  final MarkdownExternalLinkModel link;
  final Color color;
  final MarkdownExternalLinkFaviconBuilder? faviconBuilder;

  @override
  Widget build(BuildContext context) {
    final faviconUri = link.faviconUri;
    return SizedBox.square(
      dimension: 16,
      child: Stack(
        alignment: Alignment.center,
        children: [
          Icon(
            Icons.public_rounded,
            key: ValueKey('markdown-link-fallback-${link.host}'),
            size: 14,
            color: color.withValues(alpha: 0.82),
          ),
          if (faviconUri != null)
            KeyedSubtree(
              key: ValueKey('markdown-link-favicon-${link.host}'),
              child:
                  faviconBuilder?.call(context, faviconUri) ??
                  _CachedExternalFavicon(uri: faviconUri),
            ),
        ],
      ),
    );
  }
}

class _CachedExternalFavicon extends StatefulWidget {
  const _CachedExternalFavicon({required this.uri});

  final Uri uri;

  @override
  State<_CachedExternalFavicon> createState() => _CachedExternalFaviconState();
}

class _CachedExternalFaviconState extends State<_CachedExternalFavicon> {
  Uint8List? _bytes;
  int _revision = 0;
  ExternalFaviconCacheService? _cache;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final cache = AppScope.of(context).externalFaviconCache;
    if (identical(cache, _cache)) return;
    _cache = cache;
    _syncFavicon();
  }

  @override
  void didUpdateWidget(covariant _CachedExternalFavicon oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.uri != widget.uri) {
      _syncFavicon();
    }
  }

  void _syncFavicon() {
    if (DemoModeConfig.isDemoActive) {
      _revision += 1;
      _bytes = null;
      return;
    }
    final cache = _cache!;
    final memoryHit = cache.peekMemoryBytes(widget.uri);
    if (memoryHit != null) {
      _revision += 1;
      _bytes = memoryHit;
      return;
    }
    _bytes = null;
    final revision = ++_revision;
    unawaited(_loadFromCache(revision));
  }

  Future<void> _loadFromCache(int revision) async {
    final bytes = await _cache!.loadFaviconBytes(widget.uri);
    if (!mounted || revision != _revision || bytes == null) return;
    setState(() => _bytes = bytes);
  }

  @override
  Widget build(BuildContext context) {
    final bytes = _bytes;
    if (bytes == null) return const SizedBox.shrink();
    return Image.memory(
      bytes,
      width: 14,
      height: 14,
      fit: BoxFit.contain,
      filterQuality: FilterQuality.low,
      gaplessPlayback: true,
      errorBuilder: (_, _, _) => const SizedBox.shrink(),
    );
  }
}

Color _toneColor(ColorScheme colorScheme, int tone) {
  return switch (tone % markdownLinkToneCount) {
    0 => colorScheme.primary,
    1 => colorScheme.tertiary,
    2 => Color.lerp(colorScheme.primary, Colors.green, 0.68)!,
    3 => Color.lerp(colorScheme.secondary, Colors.cyan, 0.62)!,
    _ => Color.lerp(colorScheme.tertiary, Colors.orange, 0.62)!,
  };
}
