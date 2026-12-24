import '../di/service_registry.dart';
import 'package:rcodex_protocol/services/relay_e2ee_session.dart' as protocol;

import 'relay_e2ee_key_store.dart';

export 'package:rcodex_protocol/services/relay_e2ee_session.dart'
    show
        RelayE2eeException,
        RelayE2eeKeyMismatchCallback,
        RelayE2eeSession,
        RelayE2eeVerifyCallback;

class RelayE2eeSessionManager extends protocol.RelayE2eeSessionManager {
  RelayE2eeSessionManager({
    RelayE2eeKeyStore? keyStore,
    super.onVerifySafetyNumber,
    super.onKeyMismatch,
  }) : super(keyStore: keyStore ?? ServiceRegistry.relayE2eeKeyStore);
}
