import '../../../l10n/app_text.dart';
import 'dart:convert';
import '../../../models/schedule_configuration.dart';
import '../../../models/scheduled_task.dart';
import 'schedule_access.dart';
import '../../shared/state/target_controller.dart';
import 'package:flutter/widgets.dart';
export 'schedule_access.dart' show ScheduleRepository;

class ScheduleEditorController extends TargetController {
  ScheduleEditorController({required this.repository, required this.task});
  final ScheduleRepository repository;
  final ScheduledTask? task;
  late Map<String, dynamic> input;
  late final String _original;
  ScheduleConfigurationOptionsModel? options;
  bool saving = false;
  bool loading = true;
  bool allowPop = false;
  bool paused = false;
  String? error;
  @override
  void onStart() {
    input =
        task?.editableInput() ??
        {
          'name': '',
          'description': '',
          'prompt': '',
          'executionMode': 'assistant',
          'deliveryMode': 'isolated',
          'trigger': {
            'type': 'once',
            'runAt': DateTime.now()
                .add(const Duration(hours: 1))
                .toUtc()
                .toIso8601String(),
            'timezone': 'Asia/Shanghai',
          },
          'notificationMode': 'none',
          'notificationChannelIds': <String>[],
          'notifyOnFailure': true,
          'maxRuntimeSeconds': 900,
          'maxHeartbeatWaitSeconds': 600,
          'maxConsecutiveFailures': 3,
          'notificationSummaryMaxChars': 800,
        };
    _original = jsonEncode(input);
    loadOptions();
  }

  bool get dirty => jsonEncode(input) != _original || paused;
  Future<void> loadOptions() async {
    if (!active || _fetching) return;
    _fetching = true;
    change(() {
      loading = true;
      error = null;
    });
    try {
      final options = await repository.options();
      if (active) change(() => this.options = options);
    } catch (error) {
      if (active) change(() => this.error = scheduleError(error));
    } finally {
      _fetching = false;
      if (active) change(() => loading = false);
    }
  }

  void changeMode(String mode) {
    change(() {
      input['executionMode'] = mode;
      for (final key in [
        'workspacePath',
        'targetSessionId',
        'skillName',
        'permissionMode',
        'deliveryMode',
      ]) {
        input.remove(key);
      }
      if (mode == 'development') input['permissionMode'] = 'auto';
      if (mode == 'assistant') input['deliveryMode'] = 'isolated';
      if (mode == 'heartbeat') {
        for (final key in [
          'providerConfigId',
          'model',
          'reasoningEffort',
          'serviceTier',
        ]) {
          input.remove(key);
        }
      }
    });
  }

  bool _fetching = false;
  Future<void> save(ValueChanged<ScheduledTask> saved) async {
    if (!active || saving || loading || options == null) return;
    final mode = input['executionMode'];
    if (mode != 'heartbeat' &&
        ((input['providerConfigId'] as String? ?? '').isEmpty ||
            (input['model'] as String? ?? '').isEmpty)) {
      change(() => error = AppText.current('请选择 Provider 和模型。'));
      return;
    }
    final channels = List<String>.from(
      input['notificationChannelIds'] as List? ?? [],
    );
    if (channels.any(
      (id) => !options!.channels.any((c) => c.id == id && c.ready),
    )) {
      change(() => error = AppText.current('部分通知渠道暂不可用，请重新选择。'));
      return;
    }
    change(() {
      saving = true;
      error = null;
    });
    try {
      final result = await repository.save(
        input,
        existing: task,
        paused: paused,
      );
      if (!active) return;
      change(() {
        allowPop = true;
        saving = false;
      });
      saved(result);
    } catch (error) {
      if (active) {
        change(() {
          this.error = scheduleError(error, writing: true);
          saving = false;
        });
      }
    }
  }
}
