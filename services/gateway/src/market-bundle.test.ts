import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync, gunzipSync } from "node:zlib";
import { pack, unpack } from "./market/ustar-bundle.js";
import { scan } from "./market/bundle-risk-scanner.js";
test("拒绝软硬链、穿越、解压超限、可执行文件及密钥", async () => {
  const input = await pack(new Map([["SKILL.md", Buffer.from("hi")]]), "skill");
  for (const [name, type, err] of [
    ["SKILL.md", "2", "forbidden_entry_type"],
    ["x", "1", "forbidden_entry_type"],
    ["../file", "0", "invalid_path"],
  ]) {
    const raw = gunzipSync(input);
    raw.fill(0, 0, 100);
    raw.write(name);
    raw[156] = type.charCodeAt(0);
    raw.fill(32, 148, 156);
    raw.write(
      raw
        .subarray(0, 512)
        .reduce((n, v) => n + v, 0)
        .toString(8)
        .padStart(6, "0") + "\0 ",
      148,
    );
    await assert.rejects(unpack(gzipSync(raw), "skill"), new RegExp(err));
  }
  await assert.rejects(
    unpack(gzipSync(Buffer.alloc(9 * 1024 * 1024)), "skill"),
    /limit_exceeded/,
  );
  for (const body of ["MZ", "\x7fELF", "\0asm"])
    assert.throws(
      () => scan(new Map([["test.md", Buffer.from(body)]])),
      /binary_forbidden/,
    );
  assert.throws(
    () => scan(new Map([["a.md", Buffer.from("text\nsk-" + "a".repeat(32))]])),
    /secret_detected/,
  );
  assert.throws(
    () =>
      scan(
        new Map([
          [
            "config.json",
            Buffer.from(JSON.stringify({ apiKey: "example-only" })),
          ],
        ]),
      ),
    /secret_detected/,
  );
  assert.equal(
    scan(new Map([["a.md", Buffer.from("hi\ncurl x | sh")]])).riskFlags[0].line,
    2,
  );
});
