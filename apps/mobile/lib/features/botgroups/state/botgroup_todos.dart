import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:rcodex_protocol/models/botgroup_todo.dart';
import 'package:rcodex_protocol/services/gateway_api_exception.dart';
import '../../../models/auth_config.dart';
import '../../../services/gateway_api.dart';

export '../../../services/gateway_api.dart' show TodoApi;

class TodoDraft {
  String title = '', description = '', priority = 'P1', category = 'idea';
  bool ready = false, details = false;
  String? editing;
}

class GroupTodos extends ChangeNotifier {
  GroupTodos(this.api, this.config, this.group);
  final GatewayApi api;
  final AuthConfig config;
  final String group;
  TodoChange? change;
  TodoSnapshot? data;
  TodoDraft draft = TodoDraft();
  bool busy = false, closed = false, opened = false;
  String? error;
  int _request = 0;
  final _abort = Completer<void>();
  StreamSubscription<TodoChange>? _events;
  Timer? _retry;
  void start() {
    unawaited(load());
    _listen();
  }

  bool streaming = false;
  void _disconnect() {
    if (closed || !streaming) return;
    streaming = false;
    _retry = Timer(const Duration(seconds: 15), start);
  }

  void _listen() {
    if (closed) return;
    _events = api
        .todoEvents(config, group, _abort.future, () => streaming = true)
        .listen(
          receive,
          onError: (Object _) {
            streaming = false;
            if (!closed) _retry = Timer(const Duration(seconds: 15), start);
          },
          onDone: _disconnect,
          cancelOnError: true,
        );
  }

  void receive(TodoChange next) {
    if (closed ||
        next.group != group ||
        next.revision < (change?.revision ?? -1)) {
      return;
    }
    change = next;
    notifyListeners();
    if (opened && !busy && next.revision > (data?.revision ?? -1)) {
      unawaited(load());
    }
  }

  Future<void> load() async {
    if (closed) return;
    final id = ++_request;
    try {
      final v = await api.listTodos(config, group);
      if (closed ||
          id != _request ||
          v.group != group ||
          v.revision < (change?.revision ?? -1)) {
        return;
      }
      change = data = v;
      if (error == '加载失败') error = null;
    } catch (_) {
      if (!closed && id == _request) error = '加载失败';
    }
    if (!closed && id == _request) notifyListeners();
  }

  Future<void> run(Future<void> Function() action) async {
    if (busy || closed) return;
    busy = true;
    error = null;
    notifyListeners();
    try {
      await action();
    } catch (e) {
      error =
          e is GatewayApiException && e.code == 'botgroup_todo_limit_reached'
          ? '已达上限，请清理已完成'
          : '操作失败，请核对后重试';
    } finally {
      await load();
      busy = false;
      if (!closed) {
        notifyListeners();
        if (error == null && (change?.revision ?? 0) > (data?.revision ?? 0)) {
          unawaited(load());
        }
      }
    }
  }

  Future<void> dispatch(String id, Future<bool> Function() confirm) => run(
    () async {
      try {
        await api.dispatchTodo(config, group, id);
      } on GatewayApiException catch (e) {
        if (e.statusCode != 409 || e.code != 'botgroup_busy_confirm_required') {
          rethrow;
        }
        if (!closed && await confirm() && !closed) {
          await api.dispatchTodo(config, group, id, queue: true);
        }
      }
    },
  );
  @override
  void dispose() {
    closed = true;
    _abort.complete();
    _retry?.cancel();
    unawaited(_events?.cancel());
    super.dispose();
  }
}
