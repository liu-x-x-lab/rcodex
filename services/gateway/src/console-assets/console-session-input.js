export const MAX_PENDING_SESSION_FILES = 5;
export const MAX_PENDING_WORKSPACE_REFERENCES = 5;
export const MAX_WORKSPACE_REFERENCE_FILE_BYTES = 1_048_576;
export const MAX_WORKSPACE_REFERENCE_TOTAL_BYTES = 2 * 1_048_576;
export const SESSION_ATTACHMENT_CHUNK_BYTES = 2 * 1024 * 1024;

function fileIdentity(file) {
  return [file?.name || "", Number(file?.size || 0), Number(file?.lastModified || 0)].join(":");
}

export function addPendingSessionFiles(currentFiles, incomingFiles) {
  // 这里只检查浏览器提供的元数据，不读取或解码文件，避免选择大附件时占用额外内存。
  const files = Array.isArray(currentFiles)
    ? currentFiles.slice(0, MAX_PENDING_SESSION_FILES)
    : [];
  const seen = new Set(files.map(fileIdentity));
  let rejectedCount = 0;

  for (const file of Array.from(incomingFiles || [])) {
    if (!file || typeof file.name !== "string") {
      continue;
    }
    const identity = fileIdentity(file);
    if (seen.has(identity)) {
      continue;
    }
    if (files.length >= MAX_PENDING_SESSION_FILES) {
      rejectedCount += 1;
      continue;
    }
    seen.add(identity);
    files.push(file);
  }

  return { files, rejectedCount };
}

export function clipboardImageFiles(clipboardData) {
  const directFiles = Array.from(clipboardData?.files || []);
  const itemFiles = Array.from(clipboardData?.items || [])
    .filter((item) => item?.kind === "file")
    .map((item) => item.getAsFile?.())
    .filter(Boolean);
  const files = directFiles.length > 0 ? directFiles : itemFiles;
  return files.filter((file) => String(file.type || "").toLowerCase().startsWith("image/"));
}

export function addPendingWorkspaceFileReference(currentReferences, reference) {
  const references = Array.isArray(currentReferences)
    ? currentReferences.slice(0, MAX_PENDING_WORKSPACE_REFERENCES)
    : [];
  if (!reference?.path || !reference?.name) {
    return { references, error: "invalid_reference" };
  }
  if (references.some((item) => item.path === reference.path)) {
    return { references, error: "" };
  }
  if (Number(reference.size || 0) > MAX_WORKSPACE_REFERENCE_FILE_BYTES) {
    return { references, error: "reference_too_large" };
  }
  if (references.length >= MAX_PENDING_WORKSPACE_REFERENCES) {
    return { references, error: "too_many_references" };
  }
  const totalBytes = references.reduce((total, item) => total + Number(item.size || 0), 0)
    + Number(reference.size || 0);
  if (totalBytes > MAX_WORKSPACE_REFERENCE_TOTAL_BYTES) {
    return { references, error: "references_too_large" };
  }
  return {
    references: [...references, {
      name: String(reference.name),
      path: String(reference.path),
      size: Number(reference.size || 0),
      modifiedAt: String(reference.modifiedAt || ""),
    }],
    error: "",
  };
}

async function uploadSingleAttachmentInChunks({
  token,
  sessionId,
  file,
  fetchImpl,
  onUnauthorized,
  resolvePath,
  chunkBytes = SESSION_ATTACHMENT_CHUNK_BYTES,
}) {
  const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
  const sessionPrefix = `/sessions/${encodeURIComponent(sessionId)}/attachments/uploads`;
  const fileSize = Number(file?.size || 0);
  const initResponse = await fetchImpl(resolvePath(sessionPrefix), {
    method: "POST",
    headers: {
      ...authHeaders,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      fileName: file?.name || "attachment",
      mimeType: file?.type || "application/octet-stream",
      size: fileSize,
      chunkSize: chunkBytes,
    }),
  });
  if (initResponse.status === 401) {
    onUnauthorized();
    throw new Error("unauthorized");
  }
  // 旧版 Gateway 不支持分片上传接口时，交由上层平滑回退到传统 multipart 上传。
  if (initResponse.status === 404 || initResponse.status === 405) {
    const err = new Error("chunked_upload_unsupported");
    err.code = "chunked_upload_unsupported";
    throw err;
  }
  const initPayload = await initResponse.json().catch(() => ({}));
  if (!initResponse.ok || !initPayload.uploadId) {
    throw new Error(initPayload.message || `附件上传初始化失败：HTTP ${initResponse.status}`);
  }

  const uploadId = String(initPayload.uploadId);
  const effectiveChunk = Number.isSafeInteger(initPayload.chunkSize) && initPayload.chunkSize > 0
    ? Math.min(initPayload.chunkSize, chunkBytes)
    : chunkBytes;

  try {
    let index = 0;
    for (let offset = 0; offset < fileSize; offset += effectiveChunk) {
      const slice = file.slice(offset, Math.min(fileSize, offset + effectiveChunk));
      const chunkBytesBuffer = new Uint8Array(await slice.arrayBuffer());
      const chunkResponse = await fetchImpl(
        resolvePath(`${sessionPrefix}/${encodeURIComponent(uploadId)}/chunks/${index}`),
        {
          method: "PUT",
          headers: {
            ...authHeaders,
            "Content-Type": "application/octet-stream",
          },
          body: chunkBytesBuffer,
        },
      );
      if (chunkResponse.status === 401) {
        onUnauthorized();
        throw new Error("unauthorized");
      }
      if (!chunkResponse.ok) {
        const errPayload = await chunkResponse.json().catch(() => ({}));
        throw new Error(errPayload.message || `附件分片上传失败：HTTP ${chunkResponse.status}`);
      }
      index += 1;
    }

    const completeResponse = await fetchImpl(
      resolvePath(`${sessionPrefix}/${encodeURIComponent(uploadId)}/complete`),
      {
        method: "POST",
        headers: authHeaders,
      },
    );
    if (completeResponse.status === 401) {
      onUnauthorized();
      throw new Error("unauthorized");
    }
    const completePayload = await completeResponse.json().catch(() => ({}));
    if (!completeResponse.ok || !completePayload.attachment) {
      throw new Error(completePayload.message || `附件合并失败：HTTP ${completeResponse.status}`);
    }
    return completePayload.attachment;
  } catch (error) {
    await fetchImpl(resolvePath(`${sessionPrefix}/${encodeURIComponent(uploadId)}`), {
      method: "DELETE",
      headers: authHeaders,
    }).catch(() => {});
    throw error;
  }
}

export async function uploadConsoleSessionAttachments({
  token,
  sessionId,
  files,
  fetchImpl = globalThis.fetch,
  onUnauthorized = () => {},
  resolvePath = (path) => path,
  chunkBytes = SESSION_ATTACHMENT_CHUNK_BYTES,
}) {
  if (!Array.isArray(files) || files.length === 0) {
    return [];
  }
  const totalBytes = files.reduce((sum, file) => sum + Number(file?.size || 0), 0);
  // 超过 2 MiB 的大附件（或总和超限）改走 2 MiB 分片上传，避免 E2EE + Relay 触发整包内存或缓冲上限；
  // 小附件保持单次 multipart 请求以节省往返延迟。
  if (totalBytes > chunkBytes) {
    const uploaded = [];
    try {
      for (const file of files) {
        const attachment = await uploadSingleAttachmentInChunks({
          token,
          sessionId,
          file,
          fetchImpl,
          onUnauthorized,
          resolvePath,
          chunkBytes,
        });
        uploaded.push(attachment);
      }
      return uploaded;
    } catch (error) {
      if (error?.code !== "chunked_upload_unsupported" || uploaded.length > 0) {
        throw error;
      }
    }
  }
  const body = new FormData();
  for (const file of files) {
    body.append("files", file, file.name);
  }
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetchImpl(
    resolvePath(`/sessions/${encodeURIComponent(sessionId)}/attachments`),
    { method: "POST", headers, body },
  );
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) {
    onUnauthorized();
    throw new Error("unauthorized");
  }
  if (!response.ok) {
    throw new Error(payload.message || `附件上传失败：HTTP ${response.status}`);
  }
  return Array.isArray(payload.attachments) ? payload.attachments : [];
}
