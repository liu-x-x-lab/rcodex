import 'package:flutter/widgets.dart';
import 'package:rcodex_protocol/services/rcodex_crypto_engine.dart';

import 'app.dart';
import 'di/app_scope.dart';
import 'l10n/app_text.dart';
import 'theme/app_system_ui.dart';

void runMobileApp(RcodexCryptoEngine engine) {
  WidgetsFlutterBinding.ensureInitialized();
  setRcodexCryptoEngine(engine);
  AppText.initialize();
  AppSystemUi.enableEdgeToEdge();
  runApp(RemoteVibeCodingApp(dependencies: AppDependencies.live()));
}
