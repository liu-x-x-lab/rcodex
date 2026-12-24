import 'package:meta/meta.dart';

/// TokenZ 体验码/中转站入口链接。
@immutable
final class VoucherPortalModel {
  const VoucherPortalModel({
    this.topupUrl,
    this.tokenUrl,
  });

  final String? topupUrl;
  final String? tokenUrl;

  factory VoucherPortalModel.fromJson(Map<String, dynamic> json) =>
      VoucherPortalModel(
        topupUrl: json['topupUrl']?.toString(),
        tokenUrl: json['tokenUrl']?.toString(),
      );
}

/// TokenZ 体验码试用期信息。
@immutable
final class VoucherTrialInfoModel {
  const VoucherTrialInfoModel({
    this.label,
    this.expiresAt,
    this.expired = false,
  });

  final String? label;
  final String? expiresAt;
  final bool expired;

  factory VoucherTrialInfoModel.fromJson(Map<String, dynamic> json) =>
      VoucherTrialInfoModel(
        label: json['label']?.toString(),
        expiresAt: json['expiresAt']?.toString(),
        expired: json['expired'] == true,
      );
}

/// TokenZ 体验码状态（对应 `GET /providers/voucher/status`）。
@immutable
final class VoucherStatusModel {
  const VoucherStatusModel({
    required this.configured,
    this.mode = 'unactivated',
    this.trial,
    this.providerId,
    this.baseUrl,
    this.modelCount,
    this.defaultModel,
    this.portal,
  });

  final bool configured;
  final String mode;
  final VoucherTrialInfoModel? trial;
  final String? providerId;
  final String? baseUrl;
  final int? modelCount;
  final String? defaultModel;
  final VoucherPortalModel? portal;

  bool get isTrial => mode == 'trial_encrypted';
  bool get isPersonalKey => mode == 'personal_key';

  factory VoucherStatusModel.fromJson(Map<String, dynamic> json) =>
      VoucherStatusModel(
        configured: json['configured'] == true,
        mode: json['mode']?.toString() ?? 'unactivated',
        trial: json['trial'] is Map
            ? VoucherTrialInfoModel.fromJson(
                (json['trial'] as Map).cast<String, dynamic>(),
              )
            : null,
        providerId: json['providerId']?.toString(),
        baseUrl: json['baseUrl']?.toString(),
        modelCount: json['modelCount'] is num
            ? (json['modelCount'] as num).round()
            : int.tryParse(json['modelCount']?.toString() ?? ''),
        defaultModel: json['defaultModel']?.toString(),
        portal: json['portal'] is Map
            ? VoucherPortalModel.fromJson(
                (json['portal'] as Map).cast<String, dynamic>(),
              )
            : null,
      );
}

/// 兑换体验码或升级个人 Key 结果（对应 `POST /providers/voucher/upgrade-key`）。
@immutable
final class VoucherUpgradeResultModel {
  const VoucherUpgradeResultModel({
    required this.ok,
    required this.status,
  });

  final bool ok;
  final VoucherStatusModel status;

  factory VoucherUpgradeResultModel.fromJson(Map<String, dynamic> json) =>
      VoucherUpgradeResultModel(
        ok: json['ok'] != false,
        status: VoucherStatusModel.fromJson(json),
      );
}
