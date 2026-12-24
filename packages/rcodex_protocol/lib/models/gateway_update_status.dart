/// 安装进度与正在运行的版本分别记录，安装完成不代表更新已经生效。
class GatewayUpdateStatus {
  const GatewayUpdateStatus({
    required this.phase,
    required this.currentVersion,
    this.stage = '',
    this.targetVersion = '',
    this.installedVersion = '',
    this.supported = true,
    this.errorCode = '',
  });

  final String phase;
  final String stage;
  final String currentVersion;
  final String targetVersion;
  final String installedVersion;
  final bool supported;
  final String errorCode;

  bool get installing => phase == 'installing';
  bool get canRestart =>
      supported &&
      (phase == 'ready' || phase == 'failed') &&
      targetVersion.isNotEmpty &&
      installedVersion == targetVersion;
  String get effectiveStage => stage.isEmpty ? phase : stage;

  factory GatewayUpdateStatus.fromJson(Map<String, dynamic> json) {
    final phase = json['phase'];
    final currentVersion = json['currentVersion'];
    if (!const [
          'idle',
          'installing',
          'ready',
          'restarting',
          'failed',
        ].contains(phase) ||
        currentVersion is! String ||
        currentVersion.isEmpty) {
      throw const FormatException('Invalid Gateway update status');
    }
    String value(String key) => json[key] is String ? json[key] as String : '';
    return GatewayUpdateStatus(
      phase: phase as String,
      currentVersion: currentVersion,
      stage: value('stage'),
      targetVersion: value('targetVersion'),
      installedVersion: value('installedVersion'),
      supported: json['supported'] != false,
      errorCode: value('errorCode'),
    );
  }

  String get failureMessage => switch (errorCode) {
    'check_failed' => '无法获取可用更新，请稍后重新检查。',
    'permission_denied' => '没有 npm 安装权限，请在部署设备上检查安装目录权限。',
    'verification_failed' => '更新校验失败，请重新安装。',
    'install_timeout' => '安装超时，请检查网络后重试。',
    'restart_failed' => '无法重启 Gateway，请重试或在部署设备上重启服务。',
    _ =>
      canRestart ? '无法重启 Gateway，请重试或在部署设备上重启服务。' : '安装失败，请检查网络和 npm 安装权限后重试。',
  };
}
