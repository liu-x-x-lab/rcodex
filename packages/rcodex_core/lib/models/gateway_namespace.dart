import 'package:rcodex_protocol/models/auth_config.dart';
import 'package:rcodex_protocol/models/demo_identity.dart';
import 'package:rcodex_protocol/services/gateway_endpoint.dart';

class GatewayNamespace {
  const GatewayNamespace({
    required this.id,
    required this.name,
    required this.config,
  });

  final String id;
  final String name;
  final AuthConfig config;

  bool get isDemo => config.isDemo || DemoIdentity.isDemoNamespaceId(id);

  GatewayNamespace copyWith({String? name, AuthConfig? config}) {
    return GatewayNamespace(
      id: id,
      name: name ?? this.name,
      config: config ?? this.config,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'name': name,
      'baseUrl': config.baseUrl,
      'lanBaseUrl': config.lanBaseUrl,
      'connectionMode': config.connectionMode.storageValue,
      'username': config.username,
      'token': config.token,
    };
  }

  factory GatewayNamespace.fromJson(Map<String, dynamic> json) {
    final id = json['id']?.toString().trim() ?? '';
    final name = json['name']?.toString().trim() ?? '';
    final username = json['username']?.toString() ?? '';
    final token = json['token']?.toString() ?? '';
    if (id.isEmpty ||
        name.isEmpty ||
        username.trim().isEmpty ||
        token.trim().isEmpty) {
      throw const FormatException('Gateway namespace is incomplete.');
    }

    final baseUrl = GatewayEndpoint.normalizeBaseUrl(
      json['baseUrl']?.toString() ?? '',
    );
    final rawLanBaseUrl = json['lanBaseUrl']?.toString().trim();
    final lanBaseUrl = rawLanBaseUrl == null || rawLanBaseUrl.isEmpty
        ? null
        : GatewayEndpoint.normalizeBaseUrl(rawLanBaseUrl);

    return GatewayNamespace(
      id: id,
      name: name,
      config: AuthConfig(
        baseUrl: baseUrl,
        lanBaseUrl: lanBaseUrl,
        connectionMode: GatewayConnectionMode.fromStorageValue(
          json['connectionMode']?.toString(),
        ),
        username: username,
        token: token,
      ),
    );
  }
}

class GatewayNamespaceState {
  const GatewayNamespaceState({
    required this.namespaces,
    required this.activeId,
  });

  final List<GatewayNamespace> namespaces;
  final String? activeId;

  GatewayNamespace? get active {
    final selectedId = activeId;
    if (selectedId == null) {
      return null;
    }
    for (final namespace in namespaces) {
      if (namespace.id == selectedId) {
        return namespace;
      }
    }
    return null;
  }
}
