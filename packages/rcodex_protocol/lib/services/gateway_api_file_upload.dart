part of 'gateway_api.dart';

/// 文件选择时固定对象、范围和目录。没有聊天附件或内部目录的上传入口。
class UploadDirectory {
  const UploadDirectory._(this.endpoint, this.query, this.path, this.label);
  factory UploadDirectory.workspace(String workspace, String path) =>
      UploadDirectory._(
        '/filesystem/workspace/upload',
        {'workspacePath': workspace},
        path,
        '工作区',
      );
  factory UploadDirectory.group(
    String id,
    BotGroupFileScope scope,
    String path,
  ) {
    if (scope == BotGroupFileScope.attachments) {
      throw ArgumentError.value(scope);
    }
    return UploadDirectory._(
      '/botgroups/${Uri.encodeComponent(id)}/files/upload',
      {'scope': scope.wireValue},
      path,
      scope.label,
    );
  }
  factory UploadDirectory.bot(TaskBotModel bot, String path) {
    if ((bot.workspacePath ?? '').trim().isEmpty) throw ArgumentError('当前目录只读');
    return UploadDirectory._(
      '/taskbots/${Uri.encodeComponent(bot.id)}/workspace-files/upload',
      {'scope': 'workspace'},
      path,
      '工作区',
    );
  }

  final String endpoint;
  final Map<String, String> query;
  final String path;
  final String label;
}

class UploadCancellation {
  bool cancelled = false;
  http.Client? _active;
  void cancel() {
    cancelled = true;
    _active?.close();
  }
}

// 在中继加密之后统计实际交给 HTTP 客户端的字节，避免把本地读取当作上传完成。
class _SendingRequest extends http.BaseRequest {
  _SendingRequest(http.BaseRequest source, this.progress, this.cancellation)
    : body = source.finalize(),
      super(source.method, source.url) {
    contentLength = source.contentLength;
    headers.addAll(source.headers);
    followRedirects = false;
  }
  final http.ByteStream body;
  final void Function(int) progress;
  final UploadCancellation cancellation;

  @override
  http.ByteStream finalize() {
    super.finalize();
    return http.ByteStream(_chunks());
  }

  Stream<List<int>> _chunks() async* {
    var sent = 0;
    final total = contentLength ?? 0;
    await for (final chunk in body) {
      for (var start = 0; start < chunk.length; start += 65536) {
        if (cancellation.cancelled) {
          throw const GatewayApiException(message: '上传已取消');
        }
        final end = (start + 65536).clamp(0, chunk.length);
        yield start == 0 && end == chunk.length
            ? chunk
            : chunk.sublist(start, end);
        sent += end - start;
        if (total > 0) progress((sent * 100 ~/ total).clamp(0, 99));
      }
    }
  }
}

class _UploadClient extends http.BaseClient {
  _UploadClient(this.progress, this.cancellation);
  final void Function(int) progress;
  final UploadCancellation cancellation;
  final http.Client inner = http.Client();
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) => inner.send(
    request is http.MultipartRequest || request.url.path.endsWith('/e2ee/rpc')
        ? _SendingRequest(request, progress, cancellation)
        : request,
  );
  @override
  void close() => inner.close();
}

extension DirectoryUploadApi on GatewayApi {
  Future<String> uploadDirectoryFile(
    AuthConfig config, {
    required UploadDirectory directory,
    required File file,
    required String name,
    required UploadCancellation cancellation,
    required void Function(int) onProgress,
  }) async {
    final size = await file.length();
    if (size > 16 * 1024 * 1024) {
      throw const GatewayApiException(message: '单个文件不能超过 16 MiB');
    }
    final client = environment.wrapUploadClient(
      _UploadClient(onProgress, cancellation),
    );
    cancellation._active = client;
    try {
      return await _withResolvedConfig(
        config,
        (effective) async {
          if (cancellation.cancelled) {
            throw const GatewayApiException(message: '上传已取消');
          }
          final request =
              http.MultipartRequest(
                  'POST',
                  GatewayEndpoint.buildHttpUri(
                    effective,
                    directory.endpoint,
                    queryParameters: {
                      ...directory.query,
                      'path': directory.path,
                    },
                  ),
                )
                ..headers.addAll(_authHeaders(effective))
                ..files.add(
                  http.MultipartFile(
                    'file',
                    file.openRead(),
                    size,
                    filename: name,
                  ),
                );
          final response = await http.Response.fromStream(
            await client.send(request),
          );
          if (response.statusCode == 404 || response.statusCode == 405) {
            throw const GatewayApiException(message: '目录不存在或 Gateway 不支持上传');
          }
          if (response.statusCode != 201) {
            throw _responseException(response, '上传失败');
          }
          final result = _tryDecodeJsonObject(utf8.decode(response.bodyBytes));
          final actual = result?['name'];
          if (result?['ok'] != true ||
              actual is! String ||
              actual.isEmpty ||
              result?['size'] != size ||
              result?['relativePath'] !=
                  [
                    if (directory.path.isNotEmpty) directory.path,
                    actual,
                  ].join('/')) {
            throw const GatewayApiException(
              message: '未确认上传结果，请检查目录或升级 Gateway',
            );
          }
          return actual;
        },
        retryPrimaryOnFailure: false,
        timeout: const Duration(seconds: 120),
      );
    } finally {
      cancellation._active = null;
      client.close();
    }
  }
}
