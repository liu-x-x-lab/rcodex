part of '../p2p_tunnel_service.dart';

extension _P2pTunnelCooldown on P2pTunnelService {
  Future<void> _ensureCooldownsLoaded() {
    if (_cooldownsLoaded) return Future<void>.value();
    return _cooldownLoadFuture ??= _cooldownStore
        .load()
        .then((loaded) {
          if (_disposed) return;
          final nowMs = _clock().toUtc().millisecondsSinceEpoch;
          loaded.forEach((key, record) {
            if (record.untilMs > nowMs && !_cooldownRecords.containsKey(key)) {
              _cooldownRecords[key] = record;
            }
          });
          _pruneCooldownRecords(nowMs);
          _cooldownsLoaded = true;
        })
        .catchError((_) {
          _cooldownsLoaded = true;
        });
  }

  void _pruneCooldownRecords(int nowMs) {
    _cooldownRecords.removeWhere((_, record) => record.untilMs <= nowMs);
    while (_cooldownRecords.length > kP2pCooldownMaxEntries) {
      _cooldownRecords.remove(_cooldownRecords.keys.first);
    }
  }

  Future<String> _readNetworkKey() async {
    try {
      final interfaces = await _interfaceLister();
      final addrs = <String>[
        for (final iface in interfaces)
          for (final addr in iface.addresses) addr.address,
      ]..sort();
      return addrs.join('|');
    } catch (_) {
      return '';
    }
  }

  void _recordExhaustedCooldown(String identity, DateTime until, String netKey) {
    final nowMs = _clock().toUtc().millisecondsSinceEpoch;
    _cooldownRecords.remove(identity);
    _cooldownRecords[identity] = P2pCooldownRecord(
      untilMs: until.toUtc().millisecondsSinceEpoch,
      networkKey: netKey,
    );
    _pruneCooldownRecords(nowMs);
    unawaited(
      _cooldownStore.save(Map<String, P2pCooldownRecord>.of(_cooldownRecords)),
    );
  }

  void _clearCooldown(String identity) {
    final removed = _cooldownRecords.remove(identity);
    if (removed != null) {
      unawaited(
        _cooldownStore.save(Map<String, P2pCooldownRecord>.of(_cooldownRecords)),
      );
    }
  }

  /// 判断目标配置当前是否处于未过期的 24h 熔断冷却期；网络变化或过期会自动清除并返回 false。
  Future<P2pCooldownRecord?> _activeCooldownFor(String identity) async {
    await _ensureCooldownsLoaded();
    if (_disposed) return null;
    final record = _cooldownRecords[identity];
    if (record == null) return null;
    final now = _clock().toUtc();
    if (!now.isBefore(record.until)) {
      _clearCooldown(identity);
      return null;
    }
    if (record.networkKey.isNotEmpty) {
      final currentNet = await _readNetworkKey();
      if (_disposed) return null;
      if (currentNet.isNotEmpty && currentNet != record.networkKey) {
        _clearCooldown(identity);
        return null;
      }
    }
    return record;
  }
}
