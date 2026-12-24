import 'package:rcodex_protocol/services/session_file_download_service.dart'
    as protocol;

import 'relay_e2ee_http_client.dart';

export 'package:rcodex_protocol/services/session_file_download_service.dart'
    hide SessionFileDownloadService;

class SessionFileDownloadService extends protocol.SessionFileDownloadService {
  const SessionFileDownloadService({
    super.idleTimeout,
    super.temporaryDirectory,
  }) : super(createClient: createRelayE2eeClient);

  static const chunkBytes = protocol.SessionFileDownloadService.chunkBytes;
  static const relayChunkBytes =
      protocol.SessionFileDownloadService.relayChunkBytes;
  static int chunkBytesForUri(Uri uri) =>
      protocol.SessionFileDownloadService.chunkBytesForUri(uri);
}
