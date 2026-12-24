final RegExp _safeAvatarFileRe = RegExp(
  r'^[a-zA-Z0-9][a-zA-Z0-9._-]{1,100}\.(png|jpg|jpeg|webp|gif)$',
  caseSensitive: false,
);
final RegExp _controlCharsRe = RegExp(r'[\r\n\x00-\x1f\x7f]');

String? normalizeGatewayAvatarMediaPath(String? rawPath) {
  final trimmed = rawPath?.trim();
  if (trimmed == null || trimmed.isEmpty) {
    return null;
  }
  if (trimmed.startsWith('/taskbots/avatars/')) {
    final fileName = trimmed.substring('/taskbots/avatars/'.length);
    if (fileName.isEmpty ||
        fileName.contains('/') ||
        fileName.contains('\\') ||
        fileName.contains('..') ||
        !_safeAvatarFileRe.hasMatch(fileName)) {
      return null;
    }
    return '/taskbots/avatars/$fileName';
  }
  if (trimmed.startsWith('/account/avatar/')) {
    if (trimmed.contains('\\') || trimmed.contains('..')) {
      return null;
    }
    final uri = Uri.tryParse(trimmed);
    if (uri == null ||
        uri.pathSegments.length != 3 ||
        uri.pathSegments[0] != 'account' ||
        uri.pathSegments[1] != 'avatar') {
      return null;
    }
    final userSlug = uri.pathSegments[2].trim();
    if (userSlug.isEmpty ||
        userSlug.length > 64 ||
        userSlug.contains('/') ||
        userSlug.contains('\\') ||
        userSlug.contains('..') ||
        _controlCharsRe.hasMatch(userSlug)) {
      return null;
    }
    final canonicalUser = Uri.encodeComponent(userSlug);
    final version = uri.queryParameters['v']?.trim();
    if (version != null && RegExp(r'^\d+$').hasMatch(version)) {
      return '/account/avatar/$canonicalUser?v=$version';
    }
    return '/account/avatar/$canonicalUser';
  }
  return null;
}
