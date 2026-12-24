import '../../../models/scheduled_run.dart';
import 'schedule_access.dart';
import '../../shared/state/target_controller.dart';
export 'schedule_access.dart' show ScheduleRepository;

class ScheduleRunDetailController extends TargetController {
  ScheduleRunDetailController({required this.repository, required this.runId});
  final ScheduleRepository repository;
  final String runId;
  ScheduledRunDetails? details;
  bool loading = false;
  String? error;

  final Map<String, Map<String, dynamic>> older = {};
  int? _before;
  bool hasMore = false;
  @override
  void onStart() {
    load();
  }

  Future<void> load({bool more = false}) async {
    if (!active ||
        loading ||
        (more && (_before == null || older.length >= 200))) {
      return;
    }

    change(() {
      loading = true;
      error = null;
    });
    try {
      final page = await repository.details(
        runId,
        previous: more ? null : details,
        before: more ? _before : null,
      );
      if (!active) return;
      change(() {
        if (more) {
          for (final item in page.entries) {
            older[item['id'].toString()] = item;
          }
          _before = page.nextBefore;
          hasMore = page.hasMore;
        } else {
          details = page;
          if (older.isEmpty) {
            _before = page.nextBefore;
            hasMore = page.hasMore;
          }
        }
      });
    } catch (error) {
      if (active) {
        change(() => this.error = scheduleError(error));
      }
    } finally {
      if (active) {
        change(() => loading = false);
      }
    }
  }
}
