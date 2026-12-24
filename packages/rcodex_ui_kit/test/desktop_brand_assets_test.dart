import 'package:flutter_svg/flutter_svg.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  test('Console 13 个品牌 SVG 均可离线读取并解码', () async {
    for (final brand in const [
      'anthropic',
      'openai',
      'google',
      'deepseek',
      'meta',
      'mistral',
      'xai',
      'qwen',
      'zhipu',
      'volcengine',
      'moonshot',
      'siliconflow',
      'openrouter',
    ]) {
      final bytes = await SvgAssetLoader(
        'assets/model_brands/$brand.svg',
        packageName: 'rcodex_ui_kit',
      ).loadBytes(null);
      expect(bytes.lengthInBytes, greaterThan(0), reason: brand);
    }
  });
}
