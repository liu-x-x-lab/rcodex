part of '../../../screens/agent_provider_edit_screen.dart';

extension _PiEditor on _AgentProviderEditScreenState {
  Future<void> _editPiModel(String id) async {
    final definition = _c.modelDefinitions
        .where((model) => model['id'] == id)
        .firstOrNull;
    final current = _c;
    final edited = await AppRouter.pushPage<Map<String, dynamic>>(
      context,
      (_) => PiModelEditDialog(
        id: id,
        definition: definition ?? const {},
        onLookup: () async {
          if (!mounted || !identical(current, _c)) {
            throw StateError('model_metadata_query_changed');
          }
          final provider = _c.modelProviderController?.text ?? '';
          final baseUrl = _c.baseUrlController?.text ?? '';
          final result = await widget.repository.lookupPiModelMetadata(
            widget.config,
            modelId: id,
            modelProvider: provider,
            baseUrl: baseUrl,
          );
          if (!mounted ||
              !identical(current, _c) ||
              provider != _c.modelProviderController?.text ||
              baseUrl != _c.baseUrlController?.text) {
            throw StateError('model_metadata_query_changed');
          }
          return result;
        },
        onTest: _provider == null
            ? null
            : (model) async {
                if (!mounted || !identical(current, _c)) {
                  throw StateError('model_metadata_query_changed');
                }
                final result = await widget.repository.test(
                  widget.config,
                  _provider!.id,
                  _c.draft(
                    model: id,
                    definitions: [
                      ..._c.modelDefinitions.where((item) => item['id'] != id),
                      model,
                    ],
                  ),
                );
                return AppText.current(
                  result.message ?? (result.ok ? '连接可用。' : '连接测试失败。'),
                );
              },
      ),
    );
    if (!mounted || !identical(current, _c) || edited == null) return;
    _c.change(
      () => _c.modelDefinitions = [
        ..._c.modelDefinitions.where((model) => model['id'] != id),
        if (edited.length > 1) edited,
      ],
    );
  }
}
