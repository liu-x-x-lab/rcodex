import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import {
  appendAttachmentPrompt,
  assertAttachmentUploadAllowed,
  assertSessionAttachmentKindAllowed,
  classifyAttachment,
  MAX_INLINE_ATTACHMENT_BYTES,
  sanitizeAttachmentFileName,
  withExtractedOfficeText,
} from "./attachment.js";
import { buildCodexInput } from "./codex-app-server-client.js";
import type { SessionAttachment } from "./session.js";

const imageAttachment: SessionAttachment = {
  id: "att_image",
  originalName: "截图.png",
  mimeType: "image/png",
  size: 2048,
  kind: "image",
  relativePath: ".rcodex/attachments/session-1/att_image.png",
  absolutePath: "/data/project/.rcodex/attachments/session-1/att_image.png",
};

test("sanitizeAttachmentFileName 会移除路径穿越和控制字符", () => {
  assert.equal(sanitizeAttachmentFileName("../\u0000secret.log"), "secret.log");
  assert.equal(sanitizeAttachmentFileName(""), "attachment");
});

test("日常助手允许图片与文件附件", () => {
  assert.doesNotThrow(() =>
    assertSessionAttachmentKindAllowed("assistant", "image")
  );
  assert.doesNotThrow(
    () => assertSessionAttachmentKindAllowed("assistant", "file"),
  );
  assert.doesNotThrow(() =>
    assertSessionAttachmentKindAllowed("development", "file")
  );
});

test("assertAttachmentUploadAllowed 允许图片、文档和任意类型文件", () => {
  assert.equal(
    assertAttachmentUploadAllowed({
      originalName: "screen.png",
      mimeType: "application/octet-stream",
      size: 1024,
    }),
    "image",
  );

  assert.equal(
    assertAttachmentUploadAllowed({
      originalName: "需求.docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: 1024,
    }),
    "file",
  );

  assert.equal(
    assertAttachmentUploadAllowed({
      originalName: "手机导出的需求.docx",
      mimeType: "application/msword",
      size: 1024,
    }),
    "file",
  );

  assert.equal(
    assertAttachmentUploadAllowed({
      originalName: "旧版需求.doc",
      mimeType: "application/msword",
      size: 1024,
    }),
    "file",
  );

  assert.equal(
    assertAttachmentUploadAllowed({
      originalName: "富文本需求.rtf",
      mimeType: "application/rtf",
      size: 1024,
    }),
    "file",
  );

  assert.equal(
    assertAttachmentUploadAllowed({
      originalName: "排期.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      size: 1024,
    }),
    "file",
  );

  assert.equal(
    assertAttachmentUploadAllowed({
      originalName: "error.log",
      mimeType: "text/plain",
      size: 1024,
    }),
    "file",
  );

  for (const [originalName, mimeType] of [
    ["run.exe", "application/x-msdownload"],
    ["module.dll", "application/octet-stream"],
    ["firmware.bin", "application/octet-stream"],
    ["libexample.so", "application/x-sharedlib"],
    ["archive.zip", "application/zip"],
    ["archive.7z", "application/x-7z-compressed"],
    ["archive.tar.gz", "application/gzip"],
    ["app.apk", "application/vnd.android.package-archive"],
    ["video.mp4", "video/mp4"],
    ["audio.mp3", "audio/mpeg"],
    ["drawing.svg", "image/svg+xml"],
    ["photo.heic", "image/heic"],
    ["README", "application/octet-stream"],
    ["自定义文件.unknown", "application/x-custom-format"],
    ["无类型文件", ""],
  ]) {
    assert.equal(assertAttachmentUploadAllowed({ originalName, mimeType, size: 1024 }), "file", originalName);
    assert.equal(classifyAttachment(originalName, mimeType), "file", originalName);
  }
});

test("普通文件没有上传大小上限，未知图片 MIME 不进入原生图片通道", () => {
  assert.equal(assertAttachmentUploadAllowed({ originalName: "firmware.bin", mimeType: "application/octet-stream", size: MAX_INLINE_ATTACHMENT_BYTES }), "file");
  assert.equal(assertAttachmentUploadAllowed({ originalName: "firmware.bin", mimeType: "application/octet-stream", size: 10 * 1024 ** 3 }), "file");
  assert.equal(assertAttachmentUploadAllowed({ originalName: "screen.png", mimeType: "image/x-private", size: 1 }), "file");
  assert.equal(classifyAttachment("screen.png", "application/octet-stream"), "image");
  assert.equal(assertAttachmentUploadAllowed({ originalName: "SCREEN.PNG", mimeType: " IMAGE/PNG ", size: 1 }), "image");
});

test("Office 文本提取失败仍返回原附件并保留原始字节", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-office-fallback-"));
  try {
    for (const extension of ["docx", "xlsx"]) {
      const filePath = path.join(tempDir, `invalid.${extension}`);
      const bytes = Buffer.from([0x00, 0xff, 0x4d, 0x5a]);
      await fs.writeFile(filePath, bytes);
      const original: SessionAttachment = {
        ...imageAttachment,
        id: `invalid-${extension}`,
        kind: "file",
        originalName: `invalid.${extension}`,
        mimeType: "application/octet-stream",
        size: bytes.length,
        absolutePath: filePath,
        relativePath: `.rcodex/attachments/session-1/invalid.${extension}`,
      };
      assert.deepEqual(await withExtractedOfficeText(original), original);
      assert.deepEqual(await fs.readFile(filePath), bytes);
      assert.equal(await fs.stat(`${filePath}.extracted.txt`).catch(() => undefined), undefined);
    }
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("大 Office 文件只传路径，不在上传时整文件自动解析", async () => {
  const large = { ...imageAttachment, kind: "file" as const, originalName: "large.xlsx",
    size: 512 * 1024 ** 2, absolutePath: "/not-read/large.xlsx" };
  assert.equal(await withExtractedOfficeText(large), large);
});

test("appendAttachmentPrompt 会追加可读附件路径说明", () => {
  const prompt = appendAttachmentPrompt("请分析问题", [
    {
      ...imageAttachment,
      extractedTextRelativePath: ".rcodex/attachments/session-1/att_image.png.extracted.txt",
      extractedTextAbsolutePath: "/data/project/.rcodex/attachments/session-1/att_image.png.extracted.txt",
    },
  ]);

  assert.match(prompt, /请分析问题/);
  assert.match(prompt, /本轮附带了以下附件/);
  assert.match(prompt, /截图\.png/);
  assert.match(prompt, /\.rcodex\/attachments\/session-1\/att_image\.png/);
  assert.match(prompt, /已抽取可读文本/);
});

test("withExtractedOfficeText 会把 xlsx 抽取为可读文本文件", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-xlsx-"));
  const xlsxPath = path.join(tempDir, "att_table.xlsx");
  const zip = new JSZip();
  zip.file("xl/workbook.xml", [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    "<sheets>",
    '<sheet name="任务" sheetId="1" r:id="rId1"/>',
    "</sheets>",
    "</workbook>",
  ].join(""));
  zip.file("xl/_rels/workbook.xml.rels", [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Relationships>",
    '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>',
    "</Relationships>",
  ].join(""));
  zip.file("xl/sharedStrings.xml", [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<sst>",
    "<si><t>标题</t></si>",
    "<si><t>附件支持</t></si>",
    "</sst>",
  ].join(""));
  zip.file("xl/worksheets/sheet1.xml", [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<worksheet><sheetData>",
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>',
    "</sheetData></worksheet>",
  ].join(""));
  await fs.writeFile(xlsxPath, await zip.generateAsync({ type: "nodebuffer" }));

  const attachment = await withExtractedOfficeText({
    id: "att_xlsx",
    originalName: "排期.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size: 1024,
    kind: "file",
    relativePath: ".rcodex/attachments/session-1/att_table.xlsx",
    absolutePath: xlsxPath,
  });

  assert.equal(attachment.extractedTextRelativePath, ".rcodex/attachments/session-1/att_table.xlsx.extracted.txt");
  const extracted = await fs.readFile(`${xlsxPath}.extracted.txt`, "utf-8");
  assert.match(extracted, /## 任务/);
  assert.match(extracted, /标题\t附件支持/);
});

test("buildCodexInput 会把图片附件转换为 localImage", () => {
  const input = buildCodexInput("请看图", [
    imageAttachment,
    {
      ...imageAttachment,
      id: "att_file",
      originalName: "error.log",
      mimeType: "text/plain",
      kind: "file",
      relativePath: ".rcodex/attachments/session-1/att_file.log",
      absolutePath: "/data/project/.rcodex/attachments/session-1/att_file.log",
    },
  ]);

  assert.deepEqual(input, [
    {
      type: "text",
      text: "请看图",
      text_elements: [],
    },
    {
      type: "localImage",
      path: "/data/project/.rcodex/attachments/session-1/att_image.png",
    },
  ]);
});

test("buildCodexInput 会把 Skill 放在文本和图片之前", () => {
  const input = buildCodexInput("请检查异常", [imageAttachment], {
    name: "systematic-debugging",
    path: "/home/test/.codex/skills/systematic-debugging/SKILL.md",
  });

  assert.deepEqual(input, [
    {
      type: "skill",
      name: "systematic-debugging",
      path: "/home/test/.codex/skills/systematic-debugging/SKILL.md",
    },
    {
      type: "text",
      text: "请检查异常",
      text_elements: [],
    },
    {
      type: "localImage",
      path: "/data/project/.rcodex/attachments/session-1/att_image.png",
    },
  ]);
});
