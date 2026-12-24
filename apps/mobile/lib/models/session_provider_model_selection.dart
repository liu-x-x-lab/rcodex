import 'runtime_model_catalog.dart';

class SessionProviderModelSelection {
  const SessionProviderModelSelection({
    required this.provider,
    required this.model,
    this.reasoningEffort,
  });

  final RuntimeModelProviderModel provider;
  final RuntimeModelOptionModel model;
  final String? reasoningEffort;
}
