/// Gateway 系统级 CLI 并发上限设置快照。
class SystemRuntimeSettingsModel {
  const SystemRuntimeSettingsModel({
    required this.acpMaxProcesses,
    this.defaultAcpMaxProcesses = 16,
    this.minAcpMaxProcesses = 4,
    this.maxAcpMaxProcesses = 64,
    this.source = 'default',
  });

  final int acpMaxProcesses;
  final int defaultAcpMaxProcesses;
  final int minAcpMaxProcesses;
  final int maxAcpMaxProcesses;
  final String source;

  factory SystemRuntimeSettingsModel.fromJson(Map<String, dynamic> json) {
    int readInt(String key, int fallback) {
      final raw = json[key];
      if (raw is int) return raw;
      if (raw is num) return raw.toInt();
      if (raw is String) return int.tryParse(raw.trim()) ?? fallback;
      return fallback;
    }

    return SystemRuntimeSettingsModel(
      acpMaxProcesses: readInt('acpMaxProcesses', 16),
      defaultAcpMaxProcesses: readInt('defaultAcpMaxProcesses', 16),
      minAcpMaxProcesses: readInt('minAcpMaxProcesses', 4),
      maxAcpMaxProcesses: readInt('maxAcpMaxProcesses', 64),
      source: (json['source'] as String? ?? 'default').trim().isEmpty
          ? 'default'
          : (json['source'] as String).trim(),
    );
  }

  Map<String, dynamic> toJson() => {
    'acpMaxProcesses': acpMaxProcesses,
    'defaultAcpMaxProcesses': defaultAcpMaxProcesses,
    'minAcpMaxProcesses': minAcpMaxProcesses,
    'maxAcpMaxProcesses': maxAcpMaxProcesses,
    'source': source,
  };
}

/// 受管 CLI 运行时（codex / claude-code / pi-agent / antigravity / deveco-code）状态。
class ManagedRuntimeStatusModel {
  const ManagedRuntimeStatusModel({
    required this.id,
    required this.label,
    required this.installed,
    required this.source,
    this.version,
    this.latestVersion,
    required this.displayCommand,
    this.runtimeDir,
    this.recommendedVersion,
    this.installing = false,
    this.canInstall = false,
    this.canUpdate = false,
    this.canRemove = false,
    this.note,
  });

  final String id;
  final String label;
  final bool installed;
  final String source;
  final String? version;
  final String? latestVersion;
  final String displayCommand;
  final String? runtimeDir;
  final String? recommendedVersion;
  final bool installing;
  final bool canInstall;
  final bool canUpdate;
  final bool canRemove;
  final String? note;

  /// 是否已检测到可升级的新版本。
  bool get hasAvailableUpdate {
    final current = version?.trim() ?? '';
    final latest = latestVersion?.trim() ?? '';
    return installed && latest.isNotEmpty && latest != current;
  }

  /// 该 CLI 更新时是否会影响正在运行的 Codex 原生进程。
  bool get requiresCodexRestartConfirm => id.trim() == 'codex' && installed;

  factory ManagedRuntimeStatusModel.fromJson(Map<String, dynamic> json) {
    String? optStr(String key) {
      final value = json[key];
      if (value is! String) return null;
      final trimmed = value.trim();
      return trimmed.isEmpty ? null : trimmed;
    }

    return ManagedRuntimeStatusModel(
      id: (json['id'] as String? ?? '').trim(),
      label: (json['label'] as String? ?? '').trim(),
      installed: json['installed'] == true,
      source: (json['source'] as String? ?? '').trim(),
      version: optStr('version'),
      latestVersion: optStr('latestVersion'),
      displayCommand: (json['displayCommand'] as String? ?? '').trim(),
      runtimeDir: optStr('runtimeDir'),
      recommendedVersion: optStr('recommendedVersion'),
      installing: json['installing'] == true,
      canInstall: json['canInstall'] == true,
      canUpdate: json['canUpdate'] == true,
      canRemove: json['canRemove'] == true,
      note: optStr('note'),
    );
  }
}
