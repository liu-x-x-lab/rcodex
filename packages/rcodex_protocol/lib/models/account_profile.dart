import 'dart:typed_data';

import '../l10n/protocol_text.dart';

const int kMaxAccountDisplayNameLength = 24;
const int kMaxAccountAvatarBytes = 2 * 1024 * 1024;

enum AccountAvatarMode {
  defaultMode('default'),
  preset('preset'),
  custom('custom');

  const AccountAvatarMode(this.apiValue);

  final String apiValue;

  static AccountAvatarMode fromApiValue(String? value) {
    switch (value?.trim().toLowerCase()) {
      case 'preset':
        return AccountAvatarMode.preset;
      case 'custom':
        return AccountAvatarMode.custom;
      default:
        return AccountAvatarMode.defaultMode;
    }
  }
}

/// 当前登录账号个人资料（昵称与绑定头像配置）。
class AccountProfileModel {
  const AccountProfileModel({
    required this.username,
    required this.displayName,
    this.avatarMode = AccountAvatarMode.defaultMode,
    this.avatarPresetId,
    this.avatarUrl,
    this.avatarVersion = 0,
    this.updatedAt,
  });

  final String username;
  final String displayName;
  final AccountAvatarMode avatarMode;
  final String? avatarPresetId;
  final String? avatarUrl;
  final int avatarVersion;
  final String? updatedAt;

  String get effectiveDisplayName {
    final trimmed = displayName.trim();
    return trimmed.isNotEmpty ? trimmed : ProtocolText.current('管理员');
  }

  /// 生成带版本号的鉴权相对路径，避免更换自定义头像后命中旧缓存。
  String? get resolvedAvatarMediaPath {
    final raw = avatarUrl?.trim();
    if (raw == null || raw.isEmpty) return null;
    if (raw.startsWith('/account/avatar/') &&
        !RegExp(r'[?&]v=').hasMatch(raw)) {
      final sep = raw.contains('?') ? '&' : '?';
      return '$raw${sep}v=$avatarVersion';
    }
    return raw;
  }

  AccountProfileModel copyWith({
    String? username,
    String? displayName,
    AccountAvatarMode? avatarMode,
    Object? avatarPresetId = _sentinel,
    Object? avatarUrl = _sentinel,
    int? avatarVersion,
    Object? updatedAt = _sentinel,
  }) {
    return AccountProfileModel(
      username: username ?? this.username,
      displayName: displayName ?? this.displayName,
      avatarMode: avatarMode ?? this.avatarMode,
      avatarPresetId: identical(avatarPresetId, _sentinel)
          ? this.avatarPresetId
          : avatarPresetId as String?,
      avatarUrl: identical(avatarUrl, _sentinel)
          ? this.avatarUrl
          : avatarUrl as String?,
      avatarVersion: avatarVersion ?? this.avatarVersion,
      updatedAt: identical(updatedAt, _sentinel)
          ? this.updatedAt
          : updatedAt as String?,
    );
  }

  factory AccountProfileModel.fallback({
    required String username,
    String? displayName,
  }) {
    final cleanUsername = username.trim().isNotEmpty
        ? username.trim()
        : 'admin';
    final cleanDisplay = (displayName ?? '')
        .replaceAll(RegExp(r'[\r\n]+'), ' ')
        .trim();
    return AccountProfileModel(
      username: cleanUsername,
      displayName: cleanDisplay.isNotEmpty
          ? cleanDisplay
          : ProtocolText.current('管理员'),
    );
  }

  static AccountProfileModel? tryFromJson(Object? raw) {
    if (raw is! Map) return null;
    final json = raw.cast<String, dynamic>();
    final username = json['username']?.toString().trim() ?? '';
    if (username.isEmpty) return null;
    final rawName = (json['displayName']?.toString() ?? '')
        .replaceAll(RegExp(r'[\r\n]+'), ' ')
        .trim();
    final avatarMode = AccountAvatarMode.fromApiValue(
      json['avatarMode']?.toString(),
    );
    final rawPreset = json['avatarPresetId']?.toString().trim();
    final rawUrl = json['avatarUrl']?.toString().trim();
    final versionRaw = json['avatarVersion'];
    final avatarVersion = versionRaw is num
        ? versionRaw.toInt().clamp(0, 1 << 30)
        : (int.tryParse(versionRaw?.toString() ?? '') ?? 0);
    final updatedAt = json['updatedAt']?.toString().trim();

    return AccountProfileModel(
      username: username,
      displayName: rawName.isNotEmpty ? rawName : ProtocolText.current('管理员'),
      avatarMode: avatarMode,
      avatarPresetId: rawPreset != null && rawPreset.isNotEmpty
          ? rawPreset
          : null,
      avatarUrl: rawUrl != null && rawUrl.isNotEmpty ? rawUrl : null,
      avatarVersion: avatarVersion,
      updatedAt: updatedAt != null && updatedAt.isNotEmpty ? updatedAt : null,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'username': username,
      'displayName': displayName,
      'avatarMode': avatarMode.apiValue,
      if (avatarPresetId != null) 'avatarPresetId': avatarPresetId,
      if (avatarUrl != null) 'avatarUrl': avatarUrl,
      'avatarVersion': avatarVersion,
      if (updatedAt != null) 'updatedAt': updatedAt,
    };
  }

  @override
  bool operator ==(Object other) {
    return other is AccountProfileModel &&
        other.username == username &&
        other.displayName == displayName &&
        other.avatarMode == avatarMode &&
        other.avatarPresetId == avatarPresetId &&
        other.avatarUrl == avatarUrl &&
        other.avatarVersion == avatarVersion &&
        other.updatedAt == updatedAt;
  }

  @override
  int get hashCode => Object.hash(
    username,
    displayName,
    avatarMode,
    avatarPresetId,
    avatarUrl,
    avatarVersion,
    updatedAt,
  );
}

const Object _sentinel = Object();

/// 校验昵称（单行 1~24 字符）；合法返回 null，不合法返回已映射提示键。
String? validateAccountDisplayName(String input) {
  if (input.contains('\n') || input.contains('\r')) {
    return ProtocolText.current('昵称仅支持单行文本');
  }
  final trimmed = input.trim();
  if (trimmed.isEmpty) {
    return ProtocolText.current('昵称不能为空');
  }
  if (trimmed.runes.length > kMaxAccountDisplayNameLength) {
    return ProtocolText.current('昵称最多 24 个字符');
  }
  return null;
}

/// 校验自定义头像字节与扩展名（PNG/JPG/WebP，≤2 MB）；合法返回 null。
String? validateAccountAvatarUploadBytes(Uint8List bytes, {String? fileName}) {
  if (bytes.isEmpty) {
    return ProtocolText.current('请选择有效的图片文件');
  }
  if (bytes.length > kMaxAccountAvatarBytes) {
    return ProtocolText.current('头像图片大小不能超过 2 MB');
  }
  final cleanName = fileName?.trim().toLowerCase() ?? '';
  final isSupportedExt =
      cleanName.endsWith('.png') ||
      cleanName.endsWith('.jpg') ||
      cleanName.endsWith('.jpeg') ||
      cleanName.endsWith('.webp');
  if (cleanName.isNotEmpty && !isSupportedExt) {
    return ProtocolText.current('仅支持 PNG、JPG 或 WebP 图片');
  }
  return null;
}
