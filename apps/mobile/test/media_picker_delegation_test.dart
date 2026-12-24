import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  // 兼容入口可能仅有 export，必须同时核验实际选图实现，注释和导出名不能代替服务调用。
  for (final path in [
    'settings/state/account_image_picker',
    'settings/state/chat_background_settings_controller',
    'auth/state/platform_qr_scanner_tools',
  ]) {
    test('$path 通过统一媒体服务选图', () {
      final code = File(
        'lib/features/$path.dart',
      ).readAsStringSync().replaceAll(RegExp(r'//[^\n]*|/\*[\s\S]*?\*/'), '');
      expect(code, contains(RegExp(r'\bAppMediaPickerService\s*\(')));
      expect(code, isNot(contains('FilePicker.platform')));
    });
  }
}
