import '../features/schedules/state/schedule_editor_controller.dart';
import '../widgets/target_controller_state.dart';
import '../l10n/app_text.dart';
import 'package:flutter/material.dart';
import '../models/scheduled_task.dart';
import '../widgets/app_floating_app_bar.dart';
import '../widgets/settings_scaffold.dart';
import '../widgets/settings_ui.dart';
import '../widgets/app_floating_bottom_bar.dart';
import '../widgets/schedules/schedule_layout.dart';
import '../widgets/schedules/schedule_picker_sheet.dart';
import '../widgets/schedules/schedule_runtime_editor.dart';
import '../widgets/schedules/schedule_trigger_editor.dart';
import '../widgets/schedules/schedule_ui.dart';
import '../widgets/schedules/schedule_session_picker.dart';

class ScheduleEditorScreen extends StatefulWidget {
  const ScheduleEditorScreen({super.key, required this.repository, this.task});
  final ScheduleRepository repository;
  final ScheduledTask? task;
  @override
  State<ScheduleEditorScreen> createState() => _ScheduleEditorScreenState();
}

class _ScheduleEditorScreenState extends State<ScheduleEditorScreen>
    with TargetControllerState<ScheduleEditorScreen, ScheduleEditorController> {
  @override
  Object identityOf(ScheduleEditorScreen page) =>
      (page.repository, page.task?.id);
  @override
  ScheduleEditorController createController() => ScheduleEditorController(
    repository: widget.repository,
    task: widget.task,
  );
  var _form = GlobalKey<FormState>();
  @override
  void didUpdateWidget(ScheduleEditorScreen oldWidget) {
    if (identityOf(oldWidget) != identityOf(widget)) {
      _form = GlobalKey<FormState>();
    }
    super.didUpdateWidget(oldWidget);
  }

  bool _askingDiscard = false;
  void _save() {
    if (_form.currentState?.validate() == true) {
      controller.save((task) => Navigator.pop(context, task));
    }
  }

  Future<void> _discard() async {
    final controller = this.controller;
    if (controller.saving || _askingDiscard) return;
    _askingDiscard = true;
    final discard = await confirmSchedule(
      context,
      AppText.current('放弃未保存的修改？'),
      AppText.current('返回后本次输入不会保存。'),
    );
    _askingDiscard = false;
    if (!mounted || !controller.active || !discard) return;
    controller.change(() => controller.allowPop = true);
    Navigator.pop(context);
  }

  Widget _field(
    String key,
    String label, {
    int lines = 1,
    int? maxLength,
    bool required = false,
    bool number = false,
    int? min,
    int? max,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(label, style: ScheduleType.secondary(context)),
        const SizedBox(height: 6),
        Semantics(
          label: label,
          child: TextFormField(
            style: ScheduleType.body(context),
            scrollPadding: const EdgeInsets.only(bottom: 72),
            key: ValueKey(
              'schedule-field-$key-${controller.input['executionMode']}',
            ),
            initialValue: controller.input[key]?.toString() ?? '',
            decoration: const InputDecoration(),
            buildCounter:
                (_, {required currentLength, required isFocused, maxLength}) =>
                    isFocused && maxLength != null
                    ? Text(
                        '$currentLength/$maxLength',
                        style: ScheduleType.meta(context),
                      )
                    : null,
            minLines: lines,
            maxLines: lines == 1 ? 1 : lines + 3,
            maxLength: maxLength,
            keyboardType: number
                ? TextInputType.number
                : lines > 1
                ? TextInputType.multiline
                : TextInputType.text,
            validator: (value) {
              if (required && (value?.trim().isEmpty ?? true)) {
                return scheduleLocalized('请填写$label', 'Please enter $label.');
              }
              if (number) {
                final n = int.tryParse(value ?? '');
                if (n == null || n < min! || n > max!) {
                  return scheduleLocalized(
                    '请输入 $min–$max 的整数',
                    'Enter a whole number from $min to $max.',
                  );
                }
              }
              return null;
            },
            onChanged: (value) => controller.change(() {
              if (number) {
                controller.input[key] = int.tryParse(value);
              } else if (value.isEmpty && !required) {
                controller.input.remove(key);
              } else {
                controller.input[key] = value;
              }
            }),
          ),
        ),
      ],
    ),
  );
  @override
  Widget buildPage(BuildContext context, ScheduleEditorController controller) {
    final options = controller.options;
    final mode = controller.input['executionMode'];
    final channels = List<String>.from(
      controller.input['notificationChannelIds'] as List? ?? [],
    );
    final modes = {
      'assistant': AppText.current('助手任务'),
      'development': AppText.current('开发任务'),
      'heartbeat': AppText.current('会话巡检'),
    };
    final canSave =
        !controller.saving && !controller.loading && options != null;
    return PopScope(
      canPop: controller.allowPop || (!controller.dirty && !controller.saving),
      onPopInvokedWithResult: (popped, result) {
        if (!popped) _discard();
      },
      child: SettingsScaffold(
        appBar: AppFloatingAppBar(
          title: Text(
            widget.task == null
                ? AppText.current('新建定时任务')
                : AppText.current('编辑任务'),
          ),
        ),
        bottomNavigationBar: AppFloatingBottomBar(
          child: Tooltip(
            message: AppText.current('保存任务'),
            child: FilledButton(
              onPressed: canSave ? _save : null,
              child: Text(
                controller.saving
                    ? AppText.current('保存中…')
                    : AppText.current('保存任务'),
              ),
            ),
          ),
        ),
        body: AbsorbPointer(
          absorbing: controller.saving,
          child: Form(
            key: _form,
            child: SettingsPageBody(
              children: [
                if (controller.loading)
                  const LinearProgressIndicator(minHeight: 2),
                if (controller.error != null)
                  ScheduleHint(
                    controller.error!,
                    error: true,
                    onRetry: options == null ? controller.loadOptions : null,
                  ),
                ScheduleSection(
                  title: AppText.current('做什么'),
                  children: [
                    _field(
                      'name',
                      AppText.current('任务名称'),
                      required: true,
                      maxLength: 120,
                    ),
                    _field(
                      'prompt',
                      AppText.current('任务内容'),
                      required: true,
                      lines: 4,
                      maxLength: 20000,
                    ),
                  ],
                ),
                ScheduleSection(
                  title: AppText.current('什么时候'),
                  children: [
                    ScheduleTriggerEditor(
                      value: scheduleMap(controller.input['trigger']),
                      onChanged: (value) => controller.change(
                        () => controller.input['trigger'] = value,
                      ),
                    ),
                  ],
                ),
                ScheduleSection(
                  title: AppText.current('如何执行'),
                  children: [
                    ScheduleSelectRow(
                      label: AppText.current('执行方式'),
                      value: modes[mode] ?? AppText.current('助手任务'),
                      onTap: widget.task != null
                          ? null
                          : () async {
                              final selected = await chooseScheduleValue(
                                context,
                                title: AppText.current('执行方式'),
                                choices: modes,
                                selected: mode.toString(),
                              );
                              if (mounted &&
                                  controller.active &&
                                  selected != null &&
                                  selected != mode) {
                                controller.changeMode(selected);
                              }
                            },
                    ),
                    const SizedBox(height: 12),
                    if (mode == 'development') ...[
                      _field(
                        'workspacePath',
                        AppText.current('Gateway 工作目录'),
                        required: true,
                        maxLength: 4096,
                      ),
                      _field(
                        'skillName',
                        AppText.current('Skill 名称（可选）'),
                        maxLength: 200,
                      ),
                      ScheduleHint(AppText.current('在独立执行会话中运行，权限为自动审批。')),
                    ],
                    if (mode == 'heartbeat')
                      ScheduleSessionPicker(
                        repository: widget.repository,
                        sessionId:
                            controller.input['targetSessionId'] as String?,
                        onSelected: (session) => controller.change(() {
                          controller.input['targetSessionId'] = session.id;
                          controller.input['providerConfigId'] =
                              session.providerConfigId;
                          controller.input['model'] = session.modelLabel;
                        }),
                      ),
                    if (options != null)
                      ScheduleRuntimeEditor(
                        input: controller.input,
                        options: options,
                        onChanged: (input) =>
                            controller.change(() => controller.input = input),
                      ),
                  ],
                ),
                ScheduleSection(
                  title: AppText.current('通知'),
                  children: [
                    ScheduleSelectRow(
                      icon: Icons.notifications_outlined,
                      label: AppText.current('通知渠道'),
                      value: channels.isEmpty
                          ? AppText.current('仅保留执行记录')
                          : channels
                                .map(
                                  (id) =>
                                      options?.channels
                                          .where((c) => c.id == id)
                                          .firstOrNull
                                          ?.name ??
                                      AppText.current('不可用渠道'),
                                )
                                .join('、'),
                      onTap: options == null
                          ? null
                          : () async {
                              final selected = await selectScheduleChannels(
                                context,
                                options,
                                channels.toSet(),
                              );
                              if (!mounted || selected == null) return;
                              controller.change(() {
                                controller.input['notificationChannelIds'] =
                                    selected.toList();
                                controller.input['notificationMode'] =
                                    selected.isEmpty ? 'none' : 'channels';
                              });
                            },
                    ),
                    if (channels.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(
                          AppText.current('失败时通知'),
                          style: ScheduleType.body(context),
                        ),
                        value: controller.input['notifyOnFailure'] != false,
                        onChanged: (value) => controller.change(
                          () => controller.input['notifyOnFailure'] = value,
                        ),
                      ),
                    ],
                  ],
                ),
                ScheduleDisclosure(
                  title: AppText.current('高级设置'),
                  children: [
                    _field(
                      'description',
                      AppText.current('备注'),
                      maxLength: 500,
                    ),
                    _field(
                      'maxRuntimeSeconds',
                      AppText.current('最长执行时间（秒）'),
                      number: true,
                      min: 60,
                      max: 3600,
                    ),
                    _field(
                      'maxConsecutiveFailures',
                      AppText.current('连续失败停用次数'),
                      number: true,
                      min: 1,
                      max: 10,
                    ),
                    if (mode == 'heartbeat')
                      _field(
                        'maxHeartbeatWaitSeconds',
                        AppText.current('等待会话空闲（秒）'),
                        number: true,
                        min: 30,
                        max: 3600,
                      ),
                    _field(
                      'notificationSummaryMaxChars',
                      AppText.current('通知摘要字数'),
                      number: true,
                      min: 100,
                      max: 2000,
                    ),
                    _field(
                      'expiresAt',
                      AppText.current('截止时间（可选，含时区的 ISO 时间）'),
                    ),
                    if (widget.task == null)
                      SwitchListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(
                          AppText.current('创建后先暂停'),
                          style: ScheduleType.body(context),
                        ),
                        value: controller.paused,
                        onChanged: (value) =>
                            controller.change(() => controller.paused = value),
                      ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
