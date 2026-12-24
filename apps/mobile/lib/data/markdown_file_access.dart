import 'dart:io';
import '../services/gateway_api.dart';
import '../services/session_file_save_service.dart';
export '../services/session_file_download_service.dart'
    show DownloadedSessionFile, SessionFileDownloadCancellation;

typedef MarkdownGatewayApi = GatewayApi;
typedef MarkdownSessionFileSaver =
    Future<bool> Function(String fileName, File file);

Future<bool> saveMarkdownFile(String fileName, File file) =>
    SessionFileSaveService().save(fileName, file);
