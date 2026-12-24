import 'dart:convert';

import 'package:rcodex_protocol/services/relay_e2ee_trust_store.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'relay_e2ee_crypto.dart';

export 'package:rcodex_protocol/services/relay_e2ee_trust_store.dart'
    show RelayE2eePinnedIdentity;

class RelayE2eeKeyStore implements RelayE2eeTrustStore {
  RelayE2eeKeyStore();

  static const String _storagePrefix = 'rcodex_relay_e2ee_pin_';

  final Map<String, RelayE2eePinnedIdentity> _memoryCache = {};

  @override
  Future<RelayE2eePinnedIdentity?> getPinned(String gatewayId) async {
    final cached = _memoryCache[gatewayId];
    if (cached != null) {
      return cached;
    }
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString('$_storagePrefix$gatewayId');
      if (raw == null || raw.isEmpty) {
        return null;
      }
      final decoded = jsonDecode(raw);
      if (decoded is! Map) {
        return null;
      }
      final publicKey = decoded['publicKey']?.toString() ?? '';
      if (publicKey.isEmpty) {
        return null;
      }
      final safetyNumber = decoded['safetyNumber']?.toString() ?? '';
      final pinned = RelayE2eePinnedIdentity(
        gatewayId: gatewayId,
        publicKey: publicKey,
        safetyNumber: safetyNumber.isNotEmpty
            ? safetyNumber
            : await computeE2eeSafetyNumber(gatewayId, publicKey),
        pinnedAt: decoded['pinnedAt']?.toString() ?? '',
      );
      _memoryCache[gatewayId] = pinned;
      return pinned;
    } catch (_) {
      return null;
    }
  }

  @override
  Future<RelayE2eePinnedIdentity> pin({
    required String gatewayId,
    required String publicKey,
    String? safetyNumber,
  }) async {
    final resolvedSafetyNumber =
        (safetyNumber != null && safetyNumber.isNotEmpty)
        ? safetyNumber
        : await computeE2eeSafetyNumber(gatewayId, publicKey);
    final identity = RelayE2eePinnedIdentity(
      gatewayId: gatewayId,
      publicKey: publicKey,
      safetyNumber: resolvedSafetyNumber,
      pinnedAt: DateTime.now().toUtc().toIso8601String(),
    );
    _memoryCache[gatewayId] = identity;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(
        '$_storagePrefix$gatewayId',
        jsonEncode({
          'publicKey': identity.publicKey,
          'safetyNumber': identity.safetyNumber,
          'pinnedAt': identity.pinnedAt,
        }),
      );
    } catch (_) {
      // 测试环境或存储受限时仍保留内存绑定。
    }
    return identity;
  }

  Future<void> clearPin(String gatewayId) async {
    _memoryCache.remove(gatewayId);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove('$_storagePrefix$gatewayId');
    } catch (_) {}
  }

  void clearMemoryCacheForTesting() {
    _memoryCache.clear();
  }

  /// 扫码配对时从带外二维码参数中预先绑定公钥，防止首次经 Relay 握手遭受中间人攻击。
  Future<void> pinFromQrPayload({
    required String baseUrl,
    required String? e2eePublicKey,
  }) async {
    final trimmedKey = e2eePublicKey?.trim() ?? '';
    if (trimmedKey.isEmpty) {
      return;
    }
    final gatewayId = extractRelayGatewayIdFromBaseUrl(baseUrl);
    if (gatewayId == null) {
      return;
    }
    await pin(gatewayId: gatewayId, publicKey: trimmedKey);
  }

  /// 局域网直连探活 `/healthz` 返回 `relayE2ee` 时自动绑定公钥；
  /// 若已存在不同公钥则不静默覆盖，留给后续安全码核对流程拦截。
  Future<void> tryAutoPinFromHealthPayload(
    Uri requestUri,
    Map<String, dynamic> healthJson,
  ) async {
    // 仅信任非 Relay 直连（局域网/本机）的 /healthz 自动绑定。
    if (parseRelayE2eeTarget(requestUri) != null) {
      return;
    }
    final relayE2ee = healthJson['relayE2ee'];
    if (relayE2ee is! Map) {
      return;
    }
    final gatewayId = relayE2ee['gatewayId']?.toString().trim() ?? '';
    final publicKey = relayE2ee['publicKey']?.toString().trim() ?? '';
    final safetyNumber = relayE2ee['safetyNumber']?.toString().trim() ?? '';
    if (!RegExp(r'^gw-[a-f0-9]{16}$').hasMatch(gatewayId) ||
        publicKey.isEmpty) {
      return;
    }
    final existing = await getPinned(gatewayId);
    if (existing != null && existing.publicKey != publicKey) {
      return;
    }
    await pin(
      gatewayId: gatewayId,
      publicKey: publicKey,
      safetyNumber: safetyNumber.isEmpty ? null : safetyNumber,
    );
  }
}
