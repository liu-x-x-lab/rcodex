import 'package:rcodex_protocol/contracts/key_value_store.dart';
import 'package:rcodex_protocol/services/gateway_http_etag_cache.dart'
    as protocol;
import 'package:shared_preferences/shared_preferences.dart';

export 'package:rcodex_protocol/services/gateway_http_etag_cache.dart'
    show GatewayHttpEtagEntry;

class GatewayHttpEtagCache extends protocol.GatewayHttpEtagCache {
  GatewayHttpEtagCache({
    super.maxMemoryEntries,
    super.maxMemoryBytes,
    super.maxSingleEntryBytes,
    super.maxPersistBytes,
    Future<SharedPreferences> Function()? preferencesProvider,
  }) : super(
         store: _SharedPreferencesStore(
           preferencesProvider ?? SharedPreferences.getInstance,
         ),
       );

  static String buildKey({
    required String baseUrl,
    required String path,
    String query = '',
    String? providerId,
  }) => protocol.GatewayHttpEtagCache.buildKey(
    baseUrl: baseUrl,
    path: path,
    query: query,
    providerId: providerId,
  );
}

final class _SharedPreferencesStore implements KeyValueStore {
  const _SharedPreferencesStore(this.preferencesProvider);

  final Future<SharedPreferences> Function() preferencesProvider;

  @override
  Future<String?> read(String key) async =>
      (await preferencesProvider()).getString(key);

  @override
  Future<void> write(String key, String value) async {
    await (await preferencesProvider()).setString(key, value);
  }
}
