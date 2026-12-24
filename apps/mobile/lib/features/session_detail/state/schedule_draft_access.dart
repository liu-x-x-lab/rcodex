import '../../../models/auth_config.dart';
import '../../../models/schedule_draft.dart';
import '../../../l10n/app_text.dart';
import '../../../services/gateway_api.dart';
import '../../../services/schedule_repository.dart';
export '../../../services/gateway_api.dart'
    show ScheduleConfigurationGatewayApi;

typedef ScheduleDraftApi = GatewayApi;
typedef DraftScheduleRepository = ScheduleRepository;

enum ScheduleDraftAction { confirm, cancel }

typedef ScheduleDraftResolver =
    Future<ScheduleDraftModel> Function(
      ScheduleDraftModel draft,
      ScheduleDraftAction action,
    );

typedef ScheduleRunSessionResolver = Future<String?> Function(String runId);

Future<ScheduleDraftModel> resolveScheduleAction(
  ScheduleDraftModel draft,
  ScheduleDraftAction action, {
  required ScheduleDraftResolver? resolveDraft,
  required AuthConfig? gatewayConfig,
  required GatewayApi gatewayApi,
}) {
  final custom = resolveDraft;
  if (custom != null) {
    return custom(draft, action);
  }
  final config = gatewayConfig;
  if (config == null) {
    throw Exception(AppText.current('任务确认信息暂不可用，请刷新会话后重试。'));
  }
  return gatewayApi.resolveScheduleDraft(
    config,
    draft: draft,
    confirm: action == ScheduleDraftAction.confirm,
  );
}
