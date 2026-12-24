part of 'gateway_api.dart';

mixin _GatewayApiSessionAttachments on _GatewayApiBase {
  // 单步上传超时与群附件/目录上传及 Relay 120s 限制对齐，避免大附件被普通接口 12s 总超时提前掐断。
  static const Duration _defaultUploadStepTimeout = Duration(minutes: 2);

  static String _guessAttachmentMimeType(String fileName) {
    final lower = fileName.toLowerCase();
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.gif')) return 'image/gif';
    return 'application/octet-stream';
  }

  Future<http.Response> _sendAttachmentRequestWithTimeout(
    http.BaseRequest request,
    Duration timeout,
  ) {
    return _withRequestTimeout(
      _gatewayHttpClient.send(request).then(http.Response.fromStream),
      timeout: timeout,
    );
  }

  Future<SessionAttachmentModel> _uploadSingleAttachmentInChunks(
    AuthConfig effectiveConfig, {
    required String sessionId,
    required PendingSessionAttachmentModel file,
    required int chunkBytes,
    required Duration stepTimeout,
  }) async {
    final diskFile = File(file.path);
    final actualSize = await diskFile.length();
    final basePath = '/sessions/$sessionId/attachments/uploads';
    final initUri = GatewayEndpoint.buildHttpUri(effectiveConfig, basePath);
    final initResponse = await _withRequestTimeout(
      _gatewayHttpClient.post(
        initUri,
        headers: _headers(effectiveConfig),
        body: jsonEncode({
          'fileName': file.name,
          'mimeType': _guessAttachmentMimeType(file.name),
          'size': actualSize,
          'chunkSize': chunkBytes,
        }),
      ),
      timeout: stepTimeout,
    );
    if (initResponse.statusCode == 404 || initResponse.statusCode == 405) {
      throw const _ChunkedAttachmentUnsupportedException();
    }
    if (initResponse.statusCode != 201) {
      throw _responseException(initResponse, '附件上传失败');
    }
    final initJson = _tryDecodeJsonObject(initResponse.body);
    final uploadId = initJson?['uploadId']?.toString() ?? '';
    if (uploadId.isEmpty) {
      throw Exception(ProtocolText.current('网关返回了无法识别的分片上传会话。'));
    }
    final negotiatedChunk = initJson?['chunkSize'];
    final effectiveChunk = negotiatedChunk is int && negotiatedChunk > 0
        ? (negotiatedChunk < chunkBytes ? negotiatedChunk : chunkBytes)
        : chunkBytes;

    RandomAccessFile? raf;
    try {
      raf = await diskFile.open(mode: FileMode.read);
      var offset = 0;
      var index = 0;
      while (offset < actualSize) {
        final remaining = actualSize - offset;
        final toRead = remaining < effectiveChunk ? remaining : effectiveChunk;
        final bytes = await raf.read(toRead);
        if (bytes.isEmpty) {
          throw Exception(ProtocolText.current('读取本地附件失败，请重试。'));
        }
        final chunkUri = GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '$basePath/$uploadId/chunks/$index',
        );
        final chunkRequest = http.Request('PUT', chunkUri)
          ..headers.addAll({
            ..._authHeaders(effectiveConfig),
            'Content-Type': 'application/octet-stream',
          })
          ..bodyBytes = bytes;
        final chunkResponse = await _sendAttachmentRequestWithTimeout(
          chunkRequest,
          stepTimeout,
        );
        if (chunkResponse.statusCode != 200) {
          throw _responseException(chunkResponse, '附件分片上传失败');
        }
        offset += bytes.length;
        index += 1;
      }

      final completeUri = GatewayEndpoint.buildHttpUri(
        effectiveConfig,
        '$basePath/$uploadId/complete',
      );
      final completeResponse = await _withRequestTimeout(
        _gatewayHttpClient.post(
          completeUri,
          headers: _authHeaders(effectiveConfig),
        ),
        timeout: stepTimeout,
      );
      if (completeResponse.statusCode != 201) {
        throw _responseException(completeResponse, '附件合并失败');
      }
      final completeJson = _tryDecodeJsonObject(completeResponse.body);
      final attachmentJson = completeJson?['attachment'];
      if (attachmentJson is! Map) {
        throw Exception(ProtocolText.current('网关返回了无法识别的附件上传结果。'));
      }
      return SessionAttachmentModel.fromJson(
        attachmentJson.cast<String, dynamic>(),
      );
    } catch (_) {
      try {
        final abortUri = GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '$basePath/$uploadId',
        );
        await _withRequestTimeout(
          _gatewayHttpClient.delete(
            abortUri,
            headers: _authHeaders(effectiveConfig),
          ),
          timeout: requestTimeout,
        );
      } catch (_) {}
      rethrow;
    } finally {
      await raf?.close();
    }
  }

  Future<List<SessionAttachmentModel>> uploadSessionAttachments(
    AuthConfig config, {
    required String sessionId,
    required List<PendingSessionAttachmentModel> files,
    int chunkBytes = GatewayApi.sessionAttachmentChunkBytes,
    Duration? uploadTimeout,
  }) async {
    if (files.isEmpty) {
      return const [];
    }

    final stepTimeout = uploadTimeout ?? _defaultUploadStepTimeout;
    final AuthConfig effectiveConfig;
    try {
      effectiveConfig = await resolver.resolve(config);
    } catch (_) {
      _quality?.recordTransportFailure(config);
      rethrow;
    }

    // 与 _downloadGatewayBinary 一致：按单步请求控制超时，不在外层套普通接口的 12s 总超时，
    // 防止多文件/多分片上传中途被外层 Future.timeout 掐断后后台循环仍继续落盘产生孤儿附件。
    try {
      var totalBytes = 0;
      for (final file in files) {
        totalBytes += file.size > 0
            ? file.size
            : await File(file.path).length();
      }
      // 超过单块上限的大附件自动改走 2 MiB 分片上传，保持手机端恒定内存并规避 Relay/E2EE 缓冲限制；
      // 若连接旧版 Gateway（返回 404/405），自动平滑回退到传统 multipart 上传。
      if (totalBytes > chunkBytes) {
        final uploaded = <SessionAttachmentModel>[];
        try {
          for (final file in files) {
            final item = await _uploadSingleAttachmentInChunks(
              effectiveConfig,
              sessionId: sessionId,
              file: file,
              chunkBytes: chunkBytes,
              stepTimeout: stepTimeout,
            );
            uploaded.add(item);
          }
          _pathTracker?.reportSuccess(
            original: config,
            effective: effectiveConfig,
            isP2pDirect: resolver.isP2pDirectConfig(config, effectiveConfig),
          );
          return uploaded;
        } on _ChunkedAttachmentUnsupportedException {
          if (uploaded.isNotEmpty) rethrow;
        }
      }

      final request = http.MultipartRequest(
        'POST',
        GatewayEndpoint.buildHttpUri(
          effectiveConfig,
          '/sessions/$sessionId/attachments',
        ),
      );
      request.headers.addAll(_authHeaders(effectiveConfig));

      for (final file in files) {
        request.files.add(
          await http.MultipartFile.fromPath(
            'files',
            file.path,
            filename: file.name,
          ),
        );
      }

      final response = await _sendAttachmentRequestWithTimeout(
        request,
        stepTimeout,
      );
      if (response.statusCode != 201) {
        throw _responseException(response, '附件上传失败');
      }

      final json = _tryDecodeJsonObject(response.body);
      if (json == null) {
        throw Exception(ProtocolText.current('网关返回了无法识别的附件上传结果。'));
      }

      final attachments = ((json['attachments'] as List?) ?? const [])
          .map(
            (item) => SessionAttachmentModel.fromJson(
              (item as Map).cast<String, dynamic>(),
            ),
          )
          .toList();
      _pathTracker?.reportSuccess(
        original: config,
        effective: effectiveConfig,
        isP2pDirect: resolver.isP2pDirectConfig(config, effectiveConfig),
      );
      return attachments;
    } catch (_) {
      _quality?.recordTransportFailure(config);
      resolver.reportSelectedTransportFailure(config, effectiveConfig);
      rethrow;
    }
  }
}
