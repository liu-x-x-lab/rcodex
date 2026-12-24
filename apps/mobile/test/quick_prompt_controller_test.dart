import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/sessions/state/quick_prompt_controller.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  late QuickPromptController c;
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    c = QuickPromptController(PromptStorage(), custom: ['甲', '乙', '丙']);
    addTearDown(c.dispose);
  });
  test('编辑中删除前项仍定位原指令，重复输入不覆盖', () {
    c.editPrompt(2);
    c.deletePrompt(0);
    c.input.text = '乙';
    c.saveDraft();
    expect(c.error, isNotNull);
    c.input.text = '丁';
    c.saveDraft();
    expect(c.custom, ['乙', '丁']);
    c.movePrompt(1, -1);
    expect(c.custom, ['丁', '乙']);
  });
  test('连续保存后重新加载保留最新顺序和隐藏设置', () async {
    final preset = c.defaults.first;
    await Future.wait([
      c.save(['旧'], []),
      c.save(['乙', '甲'], [preset]),
    ]);
    final restored = QuickPromptController(PromptStorage());
    addTearDown(restored.dispose);
    await restored.load();
    expect(restored.custom, ['乙', '甲']);
    expect(restored.defaults, isNot(contains(preset)));
  });
}
