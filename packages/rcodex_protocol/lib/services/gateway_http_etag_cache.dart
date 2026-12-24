import 'dart:collection';
import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';

import '../contracts/key_value_store.dart';

class GatewayHttpEtagEntry {
  const GatewayHttpEtagEntry({
    required this.etag,
    required this.bodyBytes,
    required this.headers,
  });

  final String etag;
  final Uint8List bodyBytes;
  final Map<String, String> headers;
}

/// Gateway 只读 JSON 接口的 ETag / 304 轻量本地缓存（内存 LRU + 首屏关键接口可选持久化）。
class GatewayHttpEtagCache {
  GatewayHttpEtagCache({
    this.maxMemoryEntries = 64,
    this.maxMemoryBytes = 4 * 1024 * 1024,
    this.maxSingleEntryBytes = 512 * 1024,
    this.maxPersistBytes = 128 * 1024,
    this.store,
  });

  static final GatewayHttpEtagCache instance = GatewayHttpEtagCache();
  static const String _diskPrefix = 'gateway_http_etag_v1:';

  final int maxMemoryEntries;
  final int maxMemoryBytes;
  final int maxSingleEntryBytes;
  final int maxPersistBytes;
  final KeyValueStore? store;

  final LinkedHashMap<String, GatewayHttpEtagEntry> _memory =
      LinkedHashMap<String, GatewayHttpEtagEntry>();
  int _memoryBytes = 0;

  static String buildKey({
    required String baseUrl,
    required String path,
    String query = '',
    String? providerId,
  }) {
    final normalizedBase = baseUrl.trim().replaceAll(RegExp(r'/+$'), '');
    final suffix = query.isEmpty ? '' : '?$query';
    final providerScope = providerId?.trim().isNotEmpty == true
        ? '${providerId!.trim()}|'
        : '';
    return '$providerScope$normalizedBase$path$suffix';
  }

  String _diskKey(String cacheKey) =>
      '$_diskPrefix${sha256.convert(utf8.encode(cacheKey))}';

  Future<GatewayHttpEtagEntry?> get(
    String cacheKey, {
    bool checkDisk = false,
  }) async {
    final memHit = _memory.remove(cacheKey);
    if (memHit != null) {
      _memory[cacheKey] = memHit;
      return memHit;
    }
    if (!checkDisk) return null;
    try {
      final raw = await store?.read(_diskKey(cacheKey));
      if (raw == null || raw.isEmpty) return null;
      final decoded = jsonDecode(raw);
      if (decoded is! Map) return null;
      final etag = decoded['etag']?.toString().trim() ?? '';
      final bodyBase64 = decoded['bodyBase64']?.toString() ?? '';
      if (etag.isEmpty || bodyBase64.isEmpty) return null;
      final bytes = Uint8List.fromList(base64Decode(bodyBase64));
      final headers = <String, String>{};
      final rawHeaders = decoded['headers'];
      if (rawHeaders is Map) {
        rawHeaders.forEach((k, v) {
          if (v != null) headers[k.toString().toLowerCase()] = v.toString();
        });
      }
      final entry = GatewayHttpEtagEntry(
        etag: etag,
        bodyBytes: bytes,
        headers: Map<String, String>.unmodifiable(headers),
      );
      _putMemory(cacheKey, entry);
      return entry;
    } catch (_) {
      return null;
    }
  }

  Future<void> put(
    String cacheKey,
    GatewayHttpEtagEntry entry, {
    bool persist = false,
  }) async {
    if (entry.etag.trim().isEmpty ||
        entry.bodyBytes.length > maxSingleEntryBytes) {
      return;
    }
    _putMemory(cacheKey, entry);
    if (!persist || entry.bodyBytes.length > maxPersistBytes) {
      return;
    }
    try {
      await store?.write(
        _diskKey(cacheKey),
        jsonEncode({
          'etag': entry.etag,
          'bodyBase64': base64Encode(entry.bodyBytes),
          'headers': entry.headers,
        }),
      );
    } catch (_) {
      // 磁盘缓存写入失败不影响接口返回。
    }
  }

  void _putMemory(String cacheKey, GatewayHttpEtagEntry entry) {
    final existing = _memory.remove(cacheKey);
    if (existing != null) {
      _memoryBytes -= existing.bodyBytes.length;
    }
    if (entry.bodyBytes.length > maxMemoryBytes) return;
    _memory[cacheKey] = entry;
    _memoryBytes += entry.bodyBytes.length;
    while (_memory.length > maxMemoryEntries || _memoryBytes > maxMemoryBytes) {
      final oldestKey = _memory.keys.first;
      final removed = _memory.remove(oldestKey);
      if (removed != null) {
        _memoryBytes -= removed.bodyBytes.length;
      }
    }
  }

  void clearForTesting() {
    _memory.clear();
    _memoryBytes = 0;
  }
}
