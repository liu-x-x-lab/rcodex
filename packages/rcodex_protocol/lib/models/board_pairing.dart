import 'dart:convert';

import '../l10n/protocol_text.dart';

class BoardPairingPayload {
  const BoardPairingPayload({
    required this.boardId,
    required this.boardUrl,
    this.name,
  });

  final String boardId;
  final String boardUrl;
  final String? name;

  static BoardPairingPayload parse(String rawValue) {
    final text = rawValue.trim();
    if (text.isEmpty) {
      throw FormatException(ProtocolText.current('二维码内容为空。'));
    }

    final jsonPayload = _tryParseJson(text);
    if (jsonPayload != null) {
      return BoardPairingPayload(
        boardId: _requiredString(jsonPayload, 'boardId'),
        boardUrl: _requiredString(jsonPayload, 'boardUrl'),
        name: jsonPayload['name']?.toString().trim(),
      ).normalized();
    }

    final uri = Uri.tryParse(text);
    if (uri == null || uri.scheme != 'rcodex-board' || uri.host != 'pair') {
      throw FormatException(ProtocolText.current('这不是 rCodex 桌面看板配对二维码。'));
    }

    return BoardPairingPayload(
      boardId: _requiredQuery(uri, 'boardId'),
      boardUrl: _requiredQuery(uri, 'boardUrl'),
      name: uri.queryParameters['name']?.trim(),
    ).normalized();
  }

  factory BoardPairingPayload.fromPairingInfo(Map<String, dynamic> json) {
    final pairingUri = json['pairingUri']?.toString().trim();
    if (pairingUri != null && pairingUri.isNotEmpty) {
      try {
        return BoardPairingPayload.parse(pairingUri);
      } catch (_) {
        // 新固件会同时返回 pairingUri 与 boardUrl。若 pairingUri 暂不完整，
        // 继续使用结构化字段，避免自动发现被单个字段拖垮。
      }
    }

    return BoardPairingPayload(
      boardId: _requiredString(json, 'boardId'),
      boardUrl: _requiredString(json, 'boardUrl'),
      name: json['name']?.toString().trim(),
    ).normalized();
  }

  BoardPairingPayload normalized() {
    final id = boardId.trim();
    final url = boardUrl.trim().replaceAll(RegExp(r'/+$'), '');
    if (id.isEmpty) {
      throw FormatException(ProtocolText.current('看板设备 ID 为空。'));
    }
    final parsedUrl = Uri.tryParse(url);
    if (parsedUrl == null ||
        parsedUrl.scheme.isEmpty ||
        parsedUrl.host.isEmpty) {
      throw FormatException(ProtocolText.current('看板地址格式不正确。'));
    }
    return BoardPairingPayload(
      boardId: id,
      boardUrl: url,
      name: name?.trim().isEmpty == true ? null : name?.trim(),
    );
  }

  static Map<String, dynamic>? _tryParseJson(String text) {
    if (!text.startsWith('{')) {
      return null;
    }
    final decoded = jsonDecode(text);
    return decoded is Map ? decoded.cast<String, dynamic>() : null;
  }

  static String _requiredString(Map<String, dynamic> json, String key) {
    final value = json[key]?.toString().trim();
    if (value == null || value.isEmpty) {
      throw FormatException(ProtocolText.missingField(key));
    }
    return value;
  }

  static String _requiredQuery(Uri uri, String key) {
    final value = uri.queryParameters[key]?.trim();
    if (value == null || value.isEmpty) {
      throw FormatException(ProtocolText.missingField(key));
    }
    return value;
  }
}

class BoardPairingResult {
  const BoardPairingResult({
    required this.boardId,
    required this.name,
    this.boardUrl,
    required this.token,
    required this.tokenPreview,
  });

  final String boardId;
  final String name;
  final String? boardUrl;
  final String token;
  final String tokenPreview;

  factory BoardPairingResult.fromJson(Map<String, dynamic> json) {
    final device = (json['device'] as Map?)?.cast<String, dynamic>() ?? {};
    return BoardPairingResult(
      boardId: device['id']?.toString() ?? '',
      name: device['name']?.toString() ?? 'rCodex Board',
      boardUrl: device['boardUrl']?.toString(),
      token: json['token']?.toString() ?? '',
      tokenPreview: device['tokenPreview']?.toString() ?? '',
    );
  }
}
