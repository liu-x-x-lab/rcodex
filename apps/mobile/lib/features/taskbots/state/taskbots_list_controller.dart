import 'dart:async';

import 'package:flutter/material.dart';
import '../../../models/auth_config.dart';
import '../../../models/taskbot.dart';
import '../../../services/agent_provider_repository.dart';
import '../../../services/gateway_api.dart';
import '../../../services/gateway_socket.dart';

typedef TaskListApi = GatewayApi;
typedef TaskListRepository = AgentProviderRepository;

class TaskBotsListController extends ChangeNotifier {
  TaskBotsListController({
    required this.config,
    required this.gatewayApi,
    required this.fetchBots,
    required this.bots,
    required this.pinRevision,
    required this.syncPins,
    required this.applyPin,
  }) {
    loading = bots.isEmpty;
    _bindPins();
  }
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final Future<List<TaskBotModel>> Function()? fetchBots;
  final int Function() pinRevision;
  final void Function(List<TaskBotModel>, int) syncPins;
  final TaskBotModel Function(TaskBotModel) applyPin;
  List<TaskBotModel> bots;
  void selectGroups(bool value) => _update(() => showGroups = value);
  void search(String value) => _update(() => keyword = value);
  @override
  void dispose() {
    _disposed = true;
    unawaited(_socket?.dispose());
    super.dispose();
  }

  bool _disposed = false;
  void _update(VoidCallback change) {
    if (_disposed) return;
    change();
    notifyListeners();
  }

  bool loading = true;
  String? error;
  String keyword = '';
  bool showGroups = false;
  GatewaySocket? _socket;
  int _request = 0;
  // 只重放本次拉取期间的变动，保留响应里其他智能体的最新数据。
  Map<String, List<TaskBotInteractionSnapshot>>? _inFlight;
  void _bindPins() {
    if (fetchBots != null) return;
    final socket = _socket = GatewaySocket();
    socket.connect(config, summaryOnly: true).listen((event) {
      if (!_disposed &&
          socket == _socket &&
          event.type == 'taskbot-update' &&
          event.payload?['reason'] == 'pin') {
        unawaited(refresh());
      }
    });
  }

  Future<void> refresh() async {
    if (_disposed) return;
    final request = ++_request;
    final changes = _inFlight = <String, List<TaskBotInteractionSnapshot>>{};
    final revision = pinRevision();
    _update(() {
      if (bots.isEmpty) loading = true;
      error = null;
    });
    try {
      final list = await (fetchBots != null
          ? fetchBots!()
          : gatewayApi.fetchTaskBots(config));
      if (_disposed || request != _request) return;
      syncPins(list, revision);
      _update(() {
        bots = [
          for (final bot in list)
            changes[bot.id]?.fold<TaskBotModel>(
                  bot,
                  (item, s) => s.applyTo(item),
                ) ??
                bot,
        ];
        loading = false;
      });
    } catch (exception) {
      if (_disposed || request != _request) return;
      _update(() {
        error = exception.toString();
        loading = false;
      });
    } finally {
      if (request == _request) _inFlight = null;
    }
  }

  List<TaskBotModel> filteredBots() {
    final sorted = sortTaskBotsLikeConsole(bots.map(applyPin).toList());
    final q = keyword.trim().toLowerCase();
    if (q.isEmpty) return sorted;
    return sorted
        .where((bot) {
          return bot.name.toLowerCase().contains(q) ||
              bot.id.toLowerCase().contains(q) ||
              bot.description.toLowerCase().contains(q) ||
              (bot.lastMessagePreview?.toLowerCase().contains(q) ?? false) ||
              (bot.activeSummary?.toLowerCase().contains(q) ?? false) ||
              (bot.model?.toLowerCase().contains(q) ?? false) ||
              (bot.workspacePath?.toLowerCase().contains(q) ?? false);
        })
        .toList(growable: false);
  }

  void applyBotSnapshot(String botId, TaskBotInteractionSnapshot snapshot) {
    if (_disposed) return;
    final changes = _inFlight;
    if (changes != null) (changes[botId] ??= []).add(snapshot);
    _update(() {
      bots = sortTaskBotsLikeConsole([
        for (final bot in bots) bot.id == botId ? snapshot.applyTo(bot) : bot,
      ]);
    });
  }
}
