import '../services/gateway_endpoint.dart';
import 'auth_config.dart';

final _generatedImage = RegExp(
  r'^(?:\./)?\.rcodex/generated-images/([\w-]+)/(?:([a-f0-9]{64})|[\w.][\w.-]{0,79}-[\w.][\w.-]{0,79}-[a-f0-9]{10})\.(png|jpe?g|webp|gif)$',
);

/// 仅接受消息元数据绑定的会话，正文不能选择其他群或会话。
({Uri uri, String path, String? hash, String extension})? groupGeneratedImage(
  AuthConfig config,
  String groupId,
  String? sessionId,
  String source,
) {
  if (groupId.isEmpty || sessionId == null) return null;
  final match = _generatedImage.firstMatch(source);
  if (match == null || match[1] != sessionId) return null;
  final path = source.startsWith('./') ? source.substring(2) : source;
  return (
    uri: GatewayEndpoint.buildHttpUri(
      config,
      '/botgroups/${Uri.encodeComponent(groupId)}/sessions/$sessionId/images',
      queryParameters: {'path': path, 'preview': '1'},
    ),
    path: path,
    hash: match[2],
    extension: match[3]!,
  );
}
