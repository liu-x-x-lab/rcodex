part of 'apns_push_service.dart';

const _liveChannel = MethodChannel('rcodex/live_activity');
const _liveKey = 'live_activity_enabled';
const _phases = {
  'running': '任务进行中',
  'waiting_approval': '等待审批',
  'waiting_decision': '等待拍板',
  'completed': '已完成',
  'failed': '执行中断',
};

// 锁屏只允许短摘要。遇链接、路径或疑似凭据时整段回落，避免截断后泄露。
final _sensitive = RegExp(
  r'(?:[a-z]+://|www\.|(?:^|[\s:：=(（])(?:/|\.\.?[/\\]|~[/\\]|[a-z]:[/\\])|sk-|gh[pousr]_|eyJ[\w-]+\.|bearer\s|[a-z0-9_-]{24,}|password|token\s*[:=]|密钥|密码)',
  caseSensitive: false,
);
String? _safeSummary(Object? raw, {int limit = 48}) {
  if (raw is! String ||
      raw.length > 1024 ||
      raw.contains('@') ||
      _sensitive.hasMatch(raw)) {
    return null;
  }
  final text = raw
      .replaceAll(RegExp(r'\s+'), ' ')
      .replaceAll(
        RegExp(r'[^\p{L}\p{N} ，。！？、：；·…（）()\[\]/,:+.#_%~—–-]', unicode: true),
        '',
      )
      .trim();
  if (text.isEmpty || _sensitive.hasMatch(text)) return null;
  return text.runes.length <= limit
      ? text
      : '${String.fromCharCodes(text.runes.take(limit - 1))}…';
}

typedef _LiveSnapshot = ({
  String status,
  int? progress,
  DateTime sent,
  int? start,
  String? title,
  String phase,
  String? step,
  String? spaceName,
  int? workers,
  String? actor,
  int? pending,
  int? current,
  int? total,
});

class _LiveState {
  bool active = false;
  String? backend;
  String? vendor;
  bool canPromote = false;
  String? start;
  final tokens = <String, Map<Object?, Object?>>{};
  final sent = <String, (String, String)>{};
  final approvals = <String, Set<String>>{};
  final events = <String, _LiveSnapshot>{};
}

extension _LiveActivityTokens on ApnsPushService {
  Future<void> _onLive(MethodCall call) async {
    if (!_live.active) return;
    final value = call.arguments;
    if (call.method == 'onPushToStartToken') {
      if (value is String && _validToken(value) && value != _live.start) {
        _live.start = value;
        unawaited(refresh());
      }
      return;
    }
    if (value is! Map ||
        !const {
          'session',
          'botgroup',
          'taskbot',
        }.contains(value['targetType'])) {
      return;
    }
    final id = value['targetId'];
    if (id is! String || !_validId(id)) return;
    final key = '${value["gatewayId"]}:${value["targetType"]}:$id';
    if (call.method == 'onActivityEnded') {
      if (_live.tokens[key]?['activityId'] != value['activityId']) return;
      _live.tokens.remove(key);
      _live.sent.remove(key);
    } else if (call.method == 'onActivityPushToken') {
      final token = value['activityPushToken'];
      if (token is! String || !_validToken(token)) return;
      _live.tokens[key] = Map<Object?, Object?>.from(value);
    } else {
      return;
    }
    await _run(_flushLive);
  }

  bool _validToken(String token) =>
      RegExp(r'^(?:[a-fA-F0-9]{2}){32,128}$').hasMatch(token);
  bool _validId(String id) =>
      id != '.' &&
      id != '..' &&
      RegExp(r'^[a-zA-Z0-9._:-]{1,128}$').hasMatch(id);
}
