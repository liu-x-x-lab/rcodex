import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/widgets/live_sheet_notifier.dart';

void main() {
  test('退场帧保留结束快照，最后一个监听解绑后释放', () {
    final notifier = LiveSheetNotifier<int>(1);
    var seen = 1;
    void read() => seen = notifier.value;
    void exit() {}
    notifier.addListener(read);
    notifier.retire(0);
    expect(seen, 0);
    notifier.addListener(exit);
    notifier.removeListener(read);
    expect(notifier.value, 0);
    notifier.removeListener(exit);
    expect(() => notifier.addListener(exit), throwsFlutterError);
  });
}
