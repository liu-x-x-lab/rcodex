import 'dart:async';
import '../../../models/remote_document.dart';
import '../../../utils/view_controller.dart';
import '../../../models/auth_config.dart';
import '../../../models/directory_entry.dart';
import '../../../models/session_change.dart';
import '../../../services/gateway_api.dart';
export '../../../services/gateway_api.dart' show GatewayApi, UploadDirectory;

class WorkspaceFileBrowserController extends ViewController {
  WorkspaceFileBrowserController({
    required this.config,
    required this.gatewayApi,
    required this.workspacePath,
    required this.sessionId,
    required this.locate,
  });
  final AuthConfig config;
  final GatewayApi gatewayApi;
  final String workspacePath;
  final String sessionId;
  final List<DirectoryEntryModel> Function(List<DirectoryEntryModel>, String?)
  locate;
  bool loadingDirectory = true;
  bool loadingChanges = true;
  String? directoryErrorMessage;
  String? changesErrorMessage;
  String currentPath = '';
  String? parentPath;
  List<DirectoryEntryModel> entries = const [];
  SessionChangesSummaryModel changes = SessionChangesSummaryModel.empty();
  int _loadVersion = 0;
  String requestedPath = '';
  int _changesVersion = 0;
  Future<RemoteDocumentModel> readFile(String path) => gatewayApi
      .fetchWorkspaceFile(config, workspacePath: workspacePath, path: path);
  Future<void> loadChanges() async {
    final version = ++_changesVersion;
    update(() {
      loadingChanges = true;
      changesErrorMessage = null;
    });

    try {
      final changes = await gatewayApi.fetchSessionChanges(config, sessionId);
      if (!mounted || version != _changesVersion) {
        return;
      }
      update(() {
        this.changes = changes;
      });
    } catch (error) {
      if (!mounted || version != _changesVersion) {
        return;
      }
      update(() {
        changesErrorMessage = error.toString().replaceFirst('Exception: ', '');
      });
    } finally {
      if (mounted && version == _changesVersion) {
        update(() {
          loadingChanges = false;
        });
      }
    }
  }

  Future<void> loadDirectory(String path, {String? highlight}) async {
    final version = ++_loadVersion;
    requestedPath = path;
    update(() {
      loadingDirectory = true;
      directoryErrorMessage = null;
    });

    try {
      final result = await gatewayApi.listWorkspaceDirectory(
        config,
        workspacePath: workspacePath,
        path: path,
      );
      if (!mounted || version != _loadVersion) {
        return;
      }
      update(() {
        currentPath = result.path;
        parentPath = result.parentPath;
        requestedPath = result.path;
        entries = locate(result.entries, highlight);
      });
    } catch (error) {
      if (!mounted || version != _loadVersion) {
        return;
      }
      update(() {
        directoryErrorMessage = error.toString().replaceFirst(
          'Exception: ',
          '',
        );
      });
    } finally {
      if (mounted && version == _loadVersion) {
        update(() {
          loadingDirectory = false;
        });
      }
    }
  }
}
