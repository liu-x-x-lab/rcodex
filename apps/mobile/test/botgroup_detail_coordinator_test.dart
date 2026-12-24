import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/botgroups/state/botgroup_detail_coordinator.dart';

void main() {
  test('未初始化可重复释放，滚动监听随之释放，迟到的回调不再写入', () {
    final c = BotGroupDetailCoordinator();
    c.dispose();
    c.dispose();
    expect(c.mounted, isFalse);
    expect(() => c.scrollController.addListener(() {}), throwsFlutterError);
    c.mutate(() => fail('已释放不能写入'));
  });
  test('滚动锚点合并重复通知，恢复跟随后收起跳转按钮', () {
    final c = BotGroupDetailCoordinator();
    addTearDown(c.dispose);
    var changes = 0;
    c.scrollAnchorNotifier.addListener(() => changes++);
    for (var i = 0; i < 120; i++) {
      c.updateScrollAnchor(autoFollow: false, unread: 3);
    }
    expect(changes, 1);
    expect(c.scrollAnchorNotifier.value.showJump, isTrue);
    c.updateScrollAnchor(autoFollow: true, unread: 0);
    expect(c.scrollAnchorNotifier.value.showJump, isFalse);
    expect(changes, 2);
  });
}
