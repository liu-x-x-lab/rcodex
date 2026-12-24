import '../l10n/protocol_text.dart';

const sessionPermissionModes = <String>['ask', 'auto', 'full'];

String normalizeSessionPermissionMode(String? value) {
  final normalized = value?.trim().toLowerCase();
  return sessionPermissionModes.contains(normalized) ? normalized! : 'ask';
}

String sessionPermissionModeLabel(String? value) {
  return switch (normalizeSessionPermissionMode(value)) {
    'auto' => ProtocolText.current('帮我批准'),
    'full' => ProtocolText.current('完全访问'),
    _ => ProtocolText.current('请求批准'),
  };
}

String sessionPermissionModeDescription(String? value) {
  return switch (normalizeSessionPermissionMode(value)) {
    'auto' => ProtocolText.current('风险操作由当前 AI 助手自动审查。'),
    'full' => ProtocolText.current('可访问网络和服务器上的文件。'),
    _ => ProtocolText.current('编辑外部文件和使用网络时询问。'),
  };
}
