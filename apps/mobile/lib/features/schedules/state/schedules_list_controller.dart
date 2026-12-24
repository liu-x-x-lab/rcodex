import '../../../models/scheduled_task.dart';
import '../../../models/scheduled_run.dart';
import 'schedule_access.dart';
import '../../shared/state/target_controller.dart';
import 'package:flutter/widgets.dart';
export 'schedule_access.dart' show ScheduleRepository;

class SchedulesListController extends TargetController {
  SchedulesListController({required this.repository, required this.binding});
  final ScheduleRepository repository;
  int tab = 0;
  int _generation = 0;
  bool loading = false;
  String? error;
  String filter = '';
  String search = '';
  final searchController = TextEditingController();
  List<ScheduledTask> tasks = [];
  List<ScheduledRun> runs = [];
  int total = 0;
  int nextOffset = 0;
  final scroll = ScrollController();
  final Map<int, _ScheduleTabSnapshot> _tabs = {};
  @override
  void onStart() {
    load();
  }

  void reset() {
    if (!active) return;
    _tabs.remove(tab);
    _generation++;
    loading = false;
    tasks = [];
    runs = [];
    total = 0;
    nextOffset = 0;
    if (scroll.hasClients) scroll.jumpTo(0);
    load();
  }

  void switchTab(int tab) {
    if (!active || this.tab == tab) return;
    if (!loading && error == null) {
      _tabs[this.tab] = _ScheduleTabSnapshot(
        tasks,
        runs,
        filter,
        search,
        total,
        nextOffset,
        scroll.hasClients ? scroll.offset : 0,
      );
    }
    final saved = _tabs[tab];
    change(() {
      _generation++;
      loading = false;
      error = null;
      this.tab = tab;
      tasks = saved?.tasks ?? [];
      runs = saved?.runs ?? [];
      filter = saved?.filter ?? '';
      search = saved?.search ?? '';
      searchController.text = search;
      total = saved?.total ?? 0;
      nextOffset = saved?.nextOffset ?? 0;
    });
    final revision = _generation;
    binding.addPostFrameCallback((_) {
      if (active &&
          revision == _generation &&
          this.tab == tab &&
          scroll.hasClients) {
        scroll.jumpTo(
          (saved?.position ?? 0).clamp(0, scroll.position.maxScrollExtent),
        );
      }
    });
    if (saved == null) load();
  }

  Future<void> load({bool more = false}) async {
    if (!active || loading) return;
    final generation = _generation;
    change(() {
      loading = true;
      error = null;
    });
    try {
      final offset = more ? nextOffset : 0;
      if (tab == 0) {
        final page = await repository.tasks(
          offset: offset,
          status: filter,
          search: search,
        );
        if (!active || generation != _generation) return;
        change(() {
          tasks = more
              ? {
                  ...{for (final t in tasks) t.id: t},
                  ...{for (final t in page.items) t.id: t},
                }.values.toList()
              : page.items;
          total = page.total;
          nextOffset = page.offset + page.items.length;
        });
      } else {
        final page = await repository.runs(offset: offset, status: filter);
        if (!active || generation != _generation) return;
        change(() {
          runs = more
              ? {
                  ...{for (final r in runs) r.id: r},
                  ...{for (final r in page.items) r.id: r},
                }.values.toList()
              : page.items;
          total = page.total;
          nextOffset = page.offset + page.items.length;
        });
      }
    } catch (error) {
      if (active && generation == _generation) {
        change(() => this.error = scheduleError(error));
      }
    } finally {
      if (active && generation == _generation) {
        change(() => loading = false);
      }
    }
  }

  final WidgetsBinding binding;
  void invalidateTabs() => _tabs.clear();
  @override
  void dispose() {
    if (!active) return;
    scroll.dispose();
    searchController.dispose();
    super.dispose();
  }
}

class _ScheduleTabSnapshot {
  const _ScheduleTabSnapshot(
    this.tasks,
    this.runs,
    this.filter,
    this.search,
    this.total,
    this.nextOffset,
    this.position,
  );
  final List<ScheduledTask> tasks;
  final List<ScheduledRun> runs;
  final String filter, search;
  final int total, nextOffset;
  final double position;
}
