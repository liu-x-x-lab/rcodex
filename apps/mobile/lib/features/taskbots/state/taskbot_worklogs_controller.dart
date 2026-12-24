import 'dart:async';
import '../../../models/auth_config.dart';
import '../../../models/taskbot_worklog.dart';
import '../../../services/gateway_api.dart';
import '../../shared/state/target_controller.dart';
export '../../../services/gateway_api.dart' show GatewayApi;

class TaskBotWorklogsController extends TargetController {
  TaskBotWorklogsController({
    required this.config,
    required this.gatewayApi,
    required this.botId,
  });
  final AuthConfig config;
  final GatewayApi gatewayApi;
  bool loading = true;
  String? error;
  String? selectedDate;
  String selectedSource = 'all';
  TaskBotWorklogsQueryResultModel? result;
  int _revision = 0;
  @override
  void onStart() {
    load();
  }

  Future<void> load({String? date, String? source}) async {
    if (!active) return;
    final revision = ++_revision;
    final targetDate = date ?? selectedDate;
    final targetSource = source ?? selectedSource;
    change(() {
      loading = true;
      error = null;
      selectedDate = targetDate;
      selectedSource = targetSource;
    });
    try {
      final result = await gatewayApi.fetchTaskBotWorklogs(
        config,
        botId,
        date: targetDate,
        source: targetSource,
      );
      if (!active || revision != _revision) return;
      change(() {
        this.result = result;
        selectedDate = result.date;
        loading = false;
      });
    } catch (error) {
      if (!active || revision != _revision) return;
      change(() {
        this.error = error.toString().replaceFirst('Exception: ', '');
        loading = false;
      });
    }
  }

  final String botId;
}
