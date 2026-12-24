import 'dart:async';
import 'package:flutter/material.dart';
import '../../../features/providers/state/preset_quick_result.dart';
import '../../../utils/view_controller.dart';
import '../../../l10n/app_text.dart';
import '../../../models/agent_provider_config.dart';
import '../../../models/auth_config.dart';
import '../../../models/provider_presets.dart';
import '../../../services/agent_provider_repository.dart';
import '../../../services/gateway_api_exception.dart';
export '../../../services/agent_provider_repository.dart'
    show AgentProviderRepository;

part 'provider_preset_submission.dart';

class ProviderPresetQuickController extends ViewController {
  ProviderPresetQuickController({
    required this.preset,
    required this.providers,
    required this.namespaceId,
    required this.config,
    required this.repository,
    required this.complete,
  });
  final ProviderPreset preset;
  final List<AgentProviderConfigModel> providers;
  final String namespaceId;
  final AuthConfig config;
  final AgentProviderRepository repository;
  final ValueChanged<PresetQuickConnectResult> complete;
  final TextEditingController apiKeyController = TextEditingController();
  final TextEditingController displayNameController = TextEditingController();
  final TextEditingController providerNameController = TextEditingController();
  final TextEditingController piProviderController = TextEditingController();
  final Map<PresetRuntimeKind, TextEditingController> urlControllers = {};

  final Set<PresetRuntimeKind> selectedRuntimes = {};
  bool obscureKey = true;
  bool autoFetch = true;
  String piModelApi = 'openai-completions';
  String phase = 'idle'; // idle | creating | fetching
  String? keyError;
  String? errorText;

  List<TextEditingController> get inputs => [
    apiKeyController,
    displayNameController,
    providerNameController,
    piProviderController,
    ...urlControllers.values,
  ];
  late List<Object> initial;
  List<Object> draft() => [
    for (final c in inputs) c.text,
    autoFetch,
    piModelApi,
    for (final rt in PresetRuntimeKind.values) selectedRuntimes.contains(rt),
  ];
  bool get submitting => phase != 'idle';

  void start() {
    final defaultRuntime = preset.supportedRuntimes.isNotEmpty
        ? preset.supportedRuntimes.first
        : PresetRuntimeKind.openAiCompatible;
    selectedRuntimes.add(defaultRuntime);
    for (final rt in preset.supportedRuntimes) {
      urlControllers[rt] = TextEditingController(
        text: preset.endpointFor(rt).baseUrl,
      );
    }
    final piEndpoint = preset.runtimeEndpoints[PresetRuntimeKind.piAgent];
    piProviderController.text = piEndpoint?.modelProvider ?? 'openai';
    piModelApi = piEndpoint?.modelApi ?? 'openai-completions';
    displayNameController.text = nextPresetDisplayName(
      preset,
      providers,
      runtime: defaultRuntime,
    );
    providerNameController.text = preset.id;
    initial = draft();
  }

  @override
  void dispose() {
    apiKeyController.dispose();
    displayNameController.dispose();
    providerNameController.dispose();
    piProviderController.dispose();
    for (final controller in urlControllers.values) {
      controller.dispose();
    }
    super.dispose();
  }

  List<PresetRuntimeKind> get orderedSelectedRuntimes => preset
      .supportedRuntimes
      .where(selectedRuntimes.contains)
      .toList(growable: false);

  void toggleRuntime(PresetRuntimeKind rt) {
    if (submitting) return;
    update(() {
      errorText = null;
      if (selectedRuntimes.contains(rt)) {
        selectedRuntimes.remove(rt);
      } else {
        selectedRuntimes.add(rt);
      }
      if (selectedRuntimes.length == 1) {
        displayNameController.text = nextPresetDisplayName(
          preset,
          providers,
          runtime: selectedRuntimes.first,
        );
      }
    });
  }

  String _friendlyError(Object error, String fallback) {
    if (error is GatewayApiException && error.message.trim().isNotEmpty) {
      return AppText.current(error.message.trim());
    }
    final raw = error
        .toString()
        .replaceFirst(RegExp(r'^Exception:\s*'), '')
        .trim();
    return raw.isEmpty ? AppText.current(fallback) : AppText.current(raw);
  }
}
