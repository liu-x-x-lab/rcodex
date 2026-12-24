import 'package:rcodex_protocol/models/taskbot.dart';
import 'package:rcodex_protocol/models/taskbot_worklog.dart';
import 'package:test/test.dart';

void main() {
  group('AV-01 TaskBotAvatarConfig 可空化契约', () {
    test('默认构造与缺省 JSON 解析保留 null，不强填 coral/hardhat', () {
      const empty = TaskBotAvatarConfig();
      expect(empty.mascot, isNull);
      expect(empty.accessory, isNull);
      expect(empty.palette, isNull);
      expect(empty.toJson(), isEmpty);

      final fromEmptyJson = TaskBotAvatarConfig.fromJson({
        'mascot': '  ',
        'accessory': '',
        'palette': null,
        'mediaUrl': '/taskbots/avatars/preset-ux.webp',
      });
      expect(fromEmptyJson.mascot, isNull);
      expect(fromEmptyJson.accessory, isNull);
      expect(fromEmptyJson.palette, isNull);
      expect(fromEmptyJson.mediaUrl, '/taskbots/avatars/preset-ux.webp');
      expect(fromEmptyJson.toJson(), {
        'mediaUrl': '/taskbots/avatars/preset-ux.webp',
      });
    });

    test('显式下发合法字段时保留并在 toJson 输出', () {
      final explicit = TaskBotAvatarConfig.fromJson({
        'mascot': 'orca',
        'accessory': 'visor',
        'palette': 'ocean',
      });
      expect(explicit.mascot, 'orca');
      expect(explicit.accessory, 'visor');
      expect(explicit.palette, 'ocean');
      expect(explicit.toJson(), {
        'mascot': 'orca',
        'accessory': 'visor',
        'palette': 'ocean',
      });

      final preset = TaskBotPresetAvatarModel.fromJson({
        'id': 'preset-1',
        'name': '架构师',
        'role': 'lead',
        'mediaUrl': '/taskbots/avatars/preset-1.webp',
      });
      expect(preset.mascot, isNull);
      expect(preset.toAvatarConfig().mascot, isNull);
    });
  });
}
