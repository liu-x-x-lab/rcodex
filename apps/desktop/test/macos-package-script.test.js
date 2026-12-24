import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("macOS 包验证脚本覆盖 DMG、更新 ZIP、ARM64、ASAR 和 Developer ID 签名", async () => {
  const script = await readFile(
    new URL("../scripts/verify-macos-package.sh", import.meta.url),
    "utf8",
  );

  assert.match(script, /rCodex-\$\{version\}-macos-arm64\.dmg/);
  assert.match(script, /rCodex-\$\{version\}-macos-arm64\.zip/);
  assert.match(script, /latest-mac\.yml/);
  assert.match(script, /mac-arm64[\/]rCodex\.app/);
  assert.match(script, /hdiutil verify/);
  assert.match(script, /executable_path=.*Contents[\/]MacOS[\/]rCodex/);
  assert.match(script, /file "\$executable_path"/);
  assert.match(script, /@electron[\/]asar[\/]bin[\/]asar\.m?js[\s\S]*list/);
  assert.match(script, /codesign --verify --deep --strict/);
  assert.match(script, /Developer ID Application/);
  assert.match(script, /TeamIdentifier/);
  assert.match(script, /spctl --assess/);
  assert.match(script, /verify-update-metadata\.js" --platform macos/);
  assert.match(script, /sha256/);
});
