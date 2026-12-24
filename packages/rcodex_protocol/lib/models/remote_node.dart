import 'package:meta/meta.dart';

/// 远程主机（SSH 远端 Gateway 节点）运行状态。
enum RemoteNodeStatus {
  disconnected('disconnected', '未连接'),
  connecting('connecting', '连接中'),
  connected('connected', '已连接'),
  reconnecting('reconnecting', '正在重连'),
  error('error', '连接失败');

  const RemoteNodeStatus(this.wireValue, this.labelZh);

  final String wireValue;
  final String labelZh;

  static RemoteNodeStatus fromWire(String? value) {
    return RemoteNodeStatus.values.firstWhere(
      (item) => item.wireValue == value,
      orElse: () => RemoteNodeStatus.disconnected,
    );
  }
}

/// 1:1 对齐 Console `remote-nodes-panel.tsx` 诊断词典（严禁对界面透出英文 code）。
const Map<String, String> kRemoteNodeDiagnostics = {
  'remote_node_ssh_reachable': 'SSH 连接正常',
  'remote_node_ssh_failed': 'SSH 连接失败，请检查密钥、主机指纹和网络',
  'remote_node_gateway_ready': '远端 Gateway 已就绪',
  'remote_node_gateway_not_ready': '远端 Gateway 未就绪，请检查监听地址和端口',
  'remote_node_missing_dependencies': '远端缺少运行依赖',
  'remote_node_gateway_unavailable': '远端 Gateway 暂时不可用',
  'remote_node_remote_unauthorized': '远程主机认证失败，请检查 Gateway 令牌',
  'remote_node_tunnel_limit_reached': '最多可同时连接 8 台远程主机',
  'remote_node_limit_reached': '最多可添加 32 台远程主机',
  'remote_node_invalid_config': '远程主机设置无效，请检查字段格式',
  'remote_node_invalid_id': '远程主机标识无效',
  'remote_node_invalid_path': '远程主机请求路径无效',
  'remote_node_not_connected': '远程主机尚未连接，请先建立连接',
  'remote_node_update_in_progress': '远程主机正在更新配置，请稍候再试',
  'remote_node_tunnel_lost': 'SSH 隧道已断开',
  'remote_node_connecting': '连接中',
  'remote_node_connected': '已连接',
  'remote_node_disconnected': '未连接',
  'remote_node_reconnecting': '正在重连',
};

/// 将 `/nodes` 返回的错误码或诊断码翻译为中文，未知码回退安全中文提示。
String translateRemoteNodeDiagnostic(
  String? code, {
  String fallback = '远程主机操作失败，请稍后重试',
}) {
  final trimmed = code?.trim() ?? '';
  if (trimmed.isEmpty) return fallback;
  return kRemoteNodeDiagnostics[trimmed] ?? fallback;
}

@immutable
final class RemoteNodeSummaryModel {
  const RemoteNodeSummaryModel({
    required this.id,
    required this.name,
    this.sshHost,
    this.hostname,
    this.user,
    this.port,
    this.remotePort,
    this.autoStartRemoteGateway = true,
    this.remoteGatewayBin,
    required this.hasRemoteToken,
    required this.status,
    this.remoteVersion,
    this.latencyMs,
    this.lastError,
  });

  final String id;
  final String name;
  final String? sshHost;
  final String? hostname;
  final String? user;
  final int? port;
  final int? remotePort;
  final bool autoStartRemoteGateway;
  final String? remoteGatewayBin;
  final bool hasRemoteToken;
  final RemoteNodeStatus status;
  final String? remoteVersion;
  final int? latencyMs;
  final String? lastError;

  bool get isConnected => status == RemoteNodeStatus.connected;
  bool get isDisconnectable =>
      status == RemoteNodeStatus.connected ||
      status == RemoteNodeStatus.reconnecting ||
      status == RemoteNodeStatus.connecting;

  factory RemoteNodeSummaryModel.fromJson(Map<String, dynamic> json) =>
      RemoteNodeSummaryModel(
        id: json['id']?.toString() ?? '',
        name: json['name']?.toString() ?? '',
        sshHost: json['sshHost']?.toString(),
        hostname: json['hostname']?.toString(),
        user: json['user']?.toString(),
        port: _asNullableInt(json['port']),
        remotePort: _asNullableInt(json['remotePort']),
        autoStartRemoteGateway: json['autoStartRemoteGateway'] != false,
        remoteGatewayBin: json['remoteGatewayBin']?.toString(),
        hasRemoteToken: json['hasRemoteToken'] == true,
        status: RemoteNodeStatus.fromWire(json['status']?.toString()),
        remoteVersion: json['remoteVersion']?.toString(),
        latencyMs: _asNullableInt(json['latencyMs']),
        lastError: json['lastError']?.toString(),
      );
}

@immutable
final class RemoteNodeInput {
  const RemoteNodeInput({
    required this.name,
    required this.sshHost,
    this.hostname,
    this.user,
    this.port,
    this.identityFile,
    this.remotePort = 8787,
    this.autoStartRemoteGateway = true,
    this.remoteGatewayBin,
    this.remoteToken,
  });

  final String name;
  final String sshHost;
  final String? hostname;
  final String? user;
  final int? port;
  final String? identityFile;
  final int remotePort;
  final bool autoStartRemoteGateway;
  final String? remoteGatewayBin;
  final String? remoteToken;

  Map<String, dynamic> toJson() {
    final body = <String, dynamic>{
      'name': name.trim(),
      'sshHost': sshHost.trim(),
      'remotePort': remotePort,
      'autoStartRemoteGateway': autoStartRemoteGateway,
    };
    if ((hostname?.trim() ?? '').isNotEmpty) {
      body['hostname'] = hostname!.trim();
    }
    if ((user?.trim() ?? '').isNotEmpty) {
      body['user'] = user!.trim();
    }
    if (port != null) {
      body['port'] = port;
    }
    if ((identityFile?.trim() ?? '').isNotEmpty) {
      body['identityFile'] = identityFile!.trim();
    }
    if ((remoteGatewayBin?.trim() ?? '').isNotEmpty) {
      body['remoteGatewayBin'] = remoteGatewayBin!.trim();
    }
    // 编辑模式下留空不传 remoteToken，后端保留原有令牌。
    if ((remoteToken?.trim() ?? '').isNotEmpty) {
      body['remoteToken'] = remoteToken!.trim();
    }
    return body;
  }
}

@immutable
final class SshCandidateHostModel {
  const SshCandidateHostModel({
    required this.alias,
    this.hostname,
    this.alreadyImported = false,
  });

  final String alias;
  final String? hostname;
  final bool alreadyImported;

  SshCandidateHostModel copyWith({bool? alreadyImported}) =>
      SshCandidateHostModel(
        alias: alias,
        hostname: hostname,
        alreadyImported: alreadyImported ?? this.alreadyImported,
      );

  factory SshCandidateHostModel.fromJson(Map<String, dynamic> json) =>
      SshCandidateHostModel(
        alias: json['alias']?.toString() ?? '',
        hostname: json['hostname']?.toString(),
        alreadyImported: json['alreadyImported'] == true,
      );
}

@immutable
final class RemoteNodeProbeResultModel {
  const RemoteNodeProbeResultModel({
    required this.sshReachable,
    this.nodeVersion,
    this.gatewayBinPath,
    required this.gatewayRunning,
    required this.remoteHealthOk,
    this.missingDependencies = const [],
    this.installHint,
    this.diagnostics = const [],
  });

  final bool sshReachable;
  final String? nodeVersion;
  final String? gatewayBinPath;
  final bool gatewayRunning;
  final bool remoteHealthOk;
  final List<String> missingDependencies;
  final String? installHint;
  final List<String> diagnostics;

  factory RemoteNodeProbeResultModel.fromJson(Map<String, dynamic> json) =>
      RemoteNodeProbeResultModel(
        sshReachable: json['sshReachable'] == true,
        nodeVersion: json['nodeVersion']?.toString(),
        gatewayBinPath: json['gatewayBinPath']?.toString(),
        gatewayRunning: json['gatewayRunning'] == true,
        remoteHealthOk: json['remoteHealthOk'] == true,
        missingDependencies: _stringList(json['missingDependencies']),
        installHint: json['installHint']?.toString(),
        diagnostics: _stringList(json['diagnostics']),
      );
}

@immutable
final class RemoteNodeLogEntryModel {
  const RemoteNodeLogEntryModel({required this.timestamp, required this.code});

  final String timestamp;
  final String code;

  factory RemoteNodeLogEntryModel.fromJson(Map<String, dynamic> json) =>
      RemoteNodeLogEntryModel(
        timestamp: json['timestamp']?.toString() ?? '',
        code: json['code']?.toString() ?? '',
      );
}

final class RemoteNodeApiException implements Exception {
  const RemoteNodeApiException({
    required this.code,
    required this.message,
    this.probe,
  });

  final String code;
  final String message;
  final RemoteNodeProbeResultModel? probe;

  @override
  String toString() => message;
}

int? _asNullableInt(Object? raw) => switch (raw) {
  int v => v,
  num v => v.round(),
  String v => int.tryParse(v.trim()),
  _ => null,
};

List<String> _stringList(Object? raw) {
  if (raw is! List) return const [];
  return raw
      .map((item) => item?.toString().trim() ?? '')
      .where((item) => item.isNotEmpty)
      .toList(growable: false);
}
