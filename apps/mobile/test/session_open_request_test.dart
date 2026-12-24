import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/models/session_open_request.dart';

void main() {
  group('SessionOpenRequest.tryParse', () {
    test('defaults targetKind to session when omitted or unknown', () {
      final omitted = SessionOpenRequest.tryParse({
        'namespaceId': 'ns-1',
        'sessionId': 'sess-1',
      });
      expect(omitted, isNotNull);
      expect(omitted!.targetKind, 'session');

      final unknown = SessionOpenRequest.tryParse({
        'namespaceId': 'ns-1',
        'sessionId': 'sess-1',
        'targetKind': 'unexpected',
      });
      expect(unknown, isNotNull);
      expect(unknown!.targetKind, 'session');
    });

    test('preserves botgroup and taskbot deep-link targets', () {
      final groupReq = SessionOpenRequest.tryParse({
        'requestId': 'req-1',
        'namespaceId': 'ns-1',
        'sessionId': 'group-42',
        'targetKind': 'botgroup',
      });
      expect(groupReq, isNotNull);
      expect(groupReq!.requestId, 'req-1');
      expect(groupReq.targetKind, 'botgroup');
      expect(groupReq.sessionId, 'group-42');

      final botReq = SessionOpenRequest.tryParse({
        'namespaceId': 'ns-1',
        'sessionId': 'bot-9',
        'targetKind': 'taskbot',
        'resultMarker': 'done',
      });
      expect(botReq, isNotNull);
      expect(botReq!.targetKind, 'taskbot');
      expect(botReq.sessionId, 'bot-9');
      expect(botReq.resultMarker, 'done');
    });

    test('returns null when namespaceId or sessionId is blank', () {
      expect(
        SessionOpenRequest.tryParse({
          'namespaceId': '',
          'sessionId': 'group-1',
          'targetKind': 'botgroup',
        }),
        isNull,
      );
      expect(
        SessionOpenRequest.tryParse({
          'namespaceId': 'ns-1',
          'sessionId': '   ',
          'targetKind': 'taskbot',
        }),
        isNull,
      );
    });
  });
}
