import '../../../l10n/app_text.dart';
export '../../../services/schedule_repository.dart' show ScheduleRepository;

String scheduleError(Object error, {bool writing = false}) {
  final text = error.toString().replaceFirst('Exception: ', '');
  if (text.contains('SocketException') ||
      text.contains('TimeoutException') ||
      text.contains('连接超时') ||
      text.contains('请求超时')) {
    return writing
        ? AppText.current('尚未收到操作结果。请先刷新任务或查看执行记录，确认后再操作。')
        : AppText.current('暂时无法连接 Gateway，请检查连接后重试。');
  }
  return text;
}
