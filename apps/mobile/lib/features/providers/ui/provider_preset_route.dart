part of 'provider_preset_quick_sheet_view.dart';

Future<PresetQuickConnectResult?> showProviderPresetQuickSheet(
  BuildContext context, {
  required ProviderPreset preset,
  required List<AgentProviderConfigModel> providers,
  required String namespaceId,
  required AuthConfig config,
  required AgentProviderRepository repository,
}) {
  return AppRouter.pushPage<PresetQuickConnectResult>(
    context,
    (ctx) => SettingsScaffold(
      appBar: AppFloatingAppBar(title: Text(preset.name)),
      body: ProviderPresetQuickSheet(
        preset: preset,
        providers: providers,
        namespaceId: namespaceId,
        config: config,
        repository: repository,
      ),
    ),
  );
}
