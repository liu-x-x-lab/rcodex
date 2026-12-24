import 'runtime_model_catalog.dart';
import 'schedule_draft.dart';

class ScheduleNotificationChannelModel {
  const ScheduleNotificationChannelModel({
    required this.id,
    required this.name,
    required this.ready,
  });

  final String id;
  final String name;
  final bool ready;
}

class ScheduleConfigurationOptionsModel {
  const ScheduleConfigurationOptionsModel({
    required this.catalog,
    required this.channels,
  });

  final RuntimeModelCatalogModel catalog;
  final List<ScheduleNotificationChannelModel> channels;

  factory ScheduleConfigurationOptionsModel.fromJson(
    Map<String, dynamic> json,
  ) {
    return ScheduleConfigurationOptionsModel(
      catalog: RuntimeModelCatalogModel.fromJson(json),
      channels: ((json['channels'] as List?) ?? const [])
          .whereType<Map>()
          .take(50)
          .map(
            (item) => ScheduleNotificationChannelModel(
              id: item['id']?.toString() ?? '',
              name: item['name']?.toString() ?? '',
              ready:
                  item['enabled'] == true &&
                  item['status'] == 'connected' &&
                  item['recipientConfigured'] == true,
            ),
          )
          .where((item) => item.id.isNotEmpty)
          .toList(growable: false),
    );
  }
}

class ScheduleConfigurationData {
  const ScheduleConfigurationData({
    required this.options,
    required this.input,
    this.expectedVersion,
  });

  final ScheduleConfigurationOptionsModel options;
  final ScheduleDraftInputModel input;
  final int? expectedVersion;
}
