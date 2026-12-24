class RelayE2eePinnedIdentity {
  const RelayE2eePinnedIdentity({
    required this.gatewayId,
    required this.publicKey,
    required this.safetyNumber,
    required this.pinnedAt,
  });

  final String gatewayId;
  final String publicKey;
  final String safetyNumber;
  final String pinnedAt;
}

abstract interface class RelayE2eeTrustStore {
  Future<RelayE2eePinnedIdentity?> getPinned(String gatewayId);

  Future<RelayE2eePinnedIdentity> pin({
    required String gatewayId,
    required String publicKey,
    String? safetyNumber,
  });
}
