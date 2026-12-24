import 'package:rcodex_protocol/services/relay_e2ee_session.dart';
import 'package:rcodex_protocol/services/relay_e2ee_websocket.dart';
import 'package:test/test.dart';

void main() {
  test('没有信任存储时不允许 Relay 走明文直接连接', () {
    expect(
      () => connectRelayE2eeWebSocket(
        Uri.parse('wss://relay.example/gw-1234567890abcdef/ws'),
        headers: {'Authorization': 'Bearer test-token'},
      ),
      throwsA(isA<RelayE2eeException>()),
    );
  });
}
