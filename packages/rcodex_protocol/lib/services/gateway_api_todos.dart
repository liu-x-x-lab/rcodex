part of 'gateway_api.dart';

extension TodoApi on GatewayApi {
  String _todos(String group) =>
      '/botgroups/${Uri.encodeComponent(group)}/todos';
  Future<TodoSnapshot> listTodos(AuthConfig c, String g) async =>
      TodoSnapshot(await _botGroupRequest(c, _todos(g)));
  Future<void> createTodo(AuthConfig c, String g, TodoJson body) =>
      _botGroupRequest(c, _todos(g), method: 'POST', body: body);
  Future<void> editTodo(AuthConfig c, String g, String id, TodoJson body) =>
      _botGroupRequest(
        c,
        '${_todos(g)}/${Uri.encodeComponent(id)}',
        method: 'PATCH',
        body: body,
      );
  Future<void> deleteTodo(AuthConfig c, String g, String id) =>
      _botGroupRequest(
        c,
        '${_todos(g)}/${Uri.encodeComponent(id)}',
        method: 'DELETE',
      );
  Future<void> clearDone(AuthConfig c, String g) =>
      _botGroupRequest(c, '${_todos(g)}/clear-done', method: 'POST');
  Future<void> configureTodos(AuthConfig c, String g, TodoJson body) =>
      _botGroupRequest(
        c,
        '${_todos(g)}/auto-config',
        method: 'PATCH',
        body: body,
      );
  Future<void> dispatchTodo(
    AuthConfig c,
    String g,
    String id, {
    bool queue = false,
  }) => _botGroupRequest(
    c,
    '${_todos(g)}/${Uri.encodeComponent(id)}/dispatch',
    method: 'POST',
    body: {'confirmQueueWhenBusy': queue},
  );

  // 群流每个事件只有一行 JSON。加密中继不支持流式 RPC，不能降级明文。
  Stream<TodoChange> todoEvents(
    AuthConfig c,
    String group,
    Future<void> abort,
    void Function() connected,
  ) async* {
    final effective = await resolver.resolve(c);
    final uri = GatewayEndpoint.buildHttpUri(
      effective,
      '/botgroups/${Uri.encodeComponent(group)}/stream',
    );
    if (parseRelayE2eeTarget(uri) != null || uri.scheme == 'demo') return;
    final req = http.AbortableRequest('GET', uri, abortTrigger: abort)
      ..headers.addAll(_headers(effective));
    final res = await _gatewayHttpClient.send(req);
    if (res.statusCode != 200) {
      await res.stream.drain<void>();
      return;
    }
    connected();
    await for (final line
        in res.stream.transform(utf8.decoder).transform(const LineSplitter())) {
      if (!line.startsWith('data: ')) continue;
      final event = jsonDecode(line.substring(6));
      if (event['type'] == 'todos_changed' && event['groupId'] == group) {
        yield TodoChange(event['payload']);
      }
    }
  }
}
