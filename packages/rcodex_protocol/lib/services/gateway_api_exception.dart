import '../models/remote_session.dart';

/// Provider 目录已经收到响应，但响应内容无法按当前协议解析。
///
/// 单独保留这个异常类型，避免详情页把网关返回格式错误误报成配置缺失。
class GatewayProviderCatalogException implements Exception {
  const GatewayProviderCatalogException({required this.message, this.cause});

  final String message;
  final Object? cause;

  @override
  String toString() => message;
}

class GatewayApiException implements Exception {
  const GatewayApiException({
    required this.message,
    this.statusCode,
    this.code,
    this.retryAfterSec,
    this.sessionId,
    this.busyReason,
    this.lastTurnId,
    this.session,
  });

  final String message;
  final int? statusCode;
  final String? code;
  final int? retryAfterSec;
  final String? sessionId;
  final String? busyReason;
  final String? lastTurnId;
  final RemoteSessionModel? session;

  @override
  String toString() => message;
}
