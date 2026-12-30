import JSZip from "jszip";
import { ChunkedAttachmentUploadStore } from "./attachment-chunked-upload.js";
import { AssistantSessionRuntime } from "./assistant-session-runtime.js";
import { validateAttachmentsForSession } from "./routes/session-attachment-helpers.js";
import assert from "node:assert/strict";
import { WriteStream } from "node:fs";
import { mkdtemp, mkdir, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { readAttachmentMultipart } from "./attachment-upload.js";
import { MAX_INLINE_ATTACHMENT_BYTES } from "./attachment.js";
import type { RemoteSession } from "./session.js";

async function fixture(t: test.TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), "rcodex-multipart-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = path.join(root, ".rcodex/attachments/test");
  await mkdir(directory, { recursive: true });
  const req = Object.assign(new PassThrough(), { headers: { "content-type": "multipart/form-data; boundary=upload" } });
  const result = readAttachmentMultipart(req as never, { id: "test", workspacePath: root } as RemoteSession, directory);
  return { req, result, directory };
}
const header = (name: string) => `--upload\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`;

test("multipart 接受超过旧上限的大二进制，原始字节一致", async (t) => {
  const { req, result } = await fixture(t);
  const content = Buffer.alloc(MAX_INLINE_ATTACHMENT_BYTES + 1024, 0xff);
  req.end(Buffer.concat([Buffer.from(header("固件.bin")), content, Buffer.from("\r\n--upload--\r\n")]));
  const [attachment] = await result;
  assert.equal(attachment?.size, content.length);
  assert.equal(attachment?.originalName, "固件.bin");
  assert.deepEqual(await readFile(attachment!.absolutePath), content);
});

test("分段大图片上传不误拒绝，返回文件引用避免内联解码", async (t) => {
  const { req, result } = await fixture(t);
  req.write(header("large.png"));
  req.write(Buffer.alloc(MAX_INLINE_ATTACHMENT_BYTES + 1));
  await new Promise((resolve) => setImmediate(resolve));
  req.end("\r\n--upload--\r\n");
  const [attachment] = await result;
  assert.equal(attachment?.kind, "file");
  assert.equal(attachment?.size, MAX_INLINE_ATTACHMENT_BYTES + 1);
});

test("multipart 首个附件最后写完时仍按上传顺序返回", async (t) => {
  const { req, result } = await fixture(t);
  const secondClosed = Promise.withResolvers<void>();
  const write = WriteStream.prototype._write;
  // 两个文件各写一个块，等第二个文件关闭后才放行第一个文件的写入。
  t.mock.method(WriteStream.prototype, "_write", function (this: WriteStream, chunk, encoding, callback) {
    if (chunk.toString() === "first") {
      void secondClosed.promise.then(() => write.call(this, chunk, encoding, callback));
    } else {
      this.once("close", secondClosed.resolve);
      write.call(this, chunk, encoding, callback);
    }
  });
  req.end(header("a.bin") + "first\r\n" + header("b.bin") + "second\r\n--upload--\r\n");
  const attachments = await result;
  assert.deepEqual(attachments.map(a => a.originalName), ["a.bin", "b.bin"]);
  assert.deepEqual(await Promise.all(attachments.map(a => readFile(a.absolutePath, "utf8"))), ["first", "second"]);
});

test("multipart 上传图片缺少 Content-Type 时按真实魔数归一化 mimeType，HEIF 伪装 .png 自动降级为普通文件", async (t) => {
  const { req, result } = await fixture(t);
  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const heifBytes = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, // ....ftyp
    0x6d, 0x69, 0x66, 0x31, 0x00, 0x00, 0x00, 0x00, // mif1....
  ]);
  req.end(Buffer.concat([
    Buffer.from(header("photo.jpg")),
    jpegBytes,
    Buffer.from("\r\n"),
    Buffer.from(header("comment.png")),
    heifBytes,
    Buffer.from("\r\n--upload--\r\n"),
  ]));
  const attachments = await result;
  assert.equal(attachments.length, 2);
  assert.equal(attachments[0]?.kind, "image");
  assert.equal(attachments[0]?.mimeType, "image/jpeg");
  assert.equal(attachments[1]?.kind, "file");
  assert.equal(attachments[1]?.mimeType, "image/heif");
});

test("超量和中途断开的 multipart 等写流关闭再清理所有文件", async (t) => {
  for (const mode of ["count", "aborted"]) {
    const { req, result, directory } = await fixture(t);
    const rejected = assert.rejects(result, mode === "count" ? /too_many_attachments/ : /attachment_upload_aborted/);
    if (mode === "count") {
      req.end(Array.from({ length: 21 }, (_, i) => header(`${i}.exe`) + "content\r\n").join("") + "--upload--\r\n");
    } else {
      req.write(header("partial.exe") + "content");
      req.emit("aborted");
    }
    await rejected;
    assert.deepEqual(await readdir(directory), []);
    req.destroy();
  }
});

test("助手通用文件：常规和分片均提取 Word、Excel，伪装 PNG 的 HEIC 降级为文件", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "assistant-upload-"));
  const files = new AssistantSessionRuntime(root);
  const store = new ChunkedAttachmentUploadStore();
  t.after(async () => { await store.dispose(); await rm(root, {recursive:true, force:true}); });
  const session = { id:"assistant-test", sessionType:"assistant", workspacePath:"" } as RemoteSession;
  const directory = await files.ensureAttachmentDirectory(session.id);
  const doc = new JSZip();
  doc.file("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>报价单</w:t></w:r></w:p></w:body></w:document>');
  const sheet = new JSZip();
  sheet.file("xl/workbook.xml", '<workbook><sheets><sheet name="报价" r:id="r1"/></sheets></workbook>');
  sheet.file("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>');
  sheet.file("xl/worksheets/sheet1.xml", '<worksheet><sheetData><row><c><v>12345</v></c></row></sheetData></worksheet>');
  for (const [fileName, chunk, expected] of [
    ["报价 单.docx", await doc.generateAsync({type:"nodebuffer"}), /报价单/],
    ["表格.xlsx", await sheet.generateAsync({type:"nodebuffer"}), /12345/],
    ["photo.png", Buffer.from("00000018667479706865696300000000","hex"), null],
  ] as const) {
    const req = Object.assign(new PassThrough(), { headers: { "content-type": "multipart/form-data; boundary=upload" } });
    const result = readAttachmentMultipart(req as never, session, directory);
    req.end(Buffer.concat([Buffer.from(header(fileName)), chunk, Buffer.from("\r\n--upload--\r\n")]));
    const [regular] = await result;
    const {uploadId} = await store.initUpload({session, directory, fileName, size:chunk.length});
    await store.writeChunk({sessionId:session.id, uploadId, index:0, chunk});
    const split = await store.completeUpload({sessionId:session.id, uploadId});
    for (const item of validateAttachmentsForSession(session, [regular, split], files)) {
      assert.equal(item.kind, "file");
      assert.equal(path.dirname(item.absolutePath), directory);
      if (expected) {
        const text = files.resolveAttachmentPath(session.id, path.basename(item.extractedTextAbsolutePath!));
        assert.match(await readFile(text, "utf8"), expected);
      } else assert.equal(item.mimeType, "image/heic");
    }
  }
});
