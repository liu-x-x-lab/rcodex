import '../../../models/approval_rule.dart';
import '../../../models/auth_config.dart';
import '../../../services/gateway_api.dart';
import '../../shared/state/target_controller.dart';

class ApprovalRulesController extends TargetController {
  ApprovalRulesController({
    required this.config,
    this.api = const GatewayApi(),
  });
  final AuthConfig config;
  static const String allWorkspaceKey = '__all_workspaces__';

  bool loading = false;
  bool deleting = false;
  String? errorMessage;
  List<ApprovalRuleModel> rules = const [];
  final Set<String> expandedRuleIds = <String>{};
  String selectedWorkspace = allWorkspaceKey;
  final GatewayApi api;
  @override
  void onStart() {
    loadRules();
  }

  Future<void> loadRules() async {
    if (!active || loading || deleting) return;
    change(() {
      loading = true;
      errorMessage = null;
    });

    try {
      final rules = await api.fetchApprovalRules(config);
      if (!active) {
        return;
      }
      change(() {
        this.rules = rules;
      });
    } catch (error) {
      if (!active) {
        return;
      }
      change(() {
        errorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (active) {
        change(() {
          loading = false;
        });
      }
    }
  }

  Future<bool> remove(ApprovalRuleModel rule) async {
    if (!active || deleting || loading) return false;
    change(() {
      deleting = true;
    });

    try {
      await api.deleteApprovalRule(config, rule.id);
      if (!active) {
        return false;
      }

      change(() {
        rules = rules.where((item) => item.id != rule.id).toList();
        expandedRuleIds.remove(rule.id);
      });

      return true;
    } finally {
      if (active) {
        change(() {
          deleting = false;
        });
      }
    }
  }
}
