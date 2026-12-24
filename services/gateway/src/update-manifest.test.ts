import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildUpdateSnapshot,
  compareVersions,
  fetchUpdateSnapshot,
  parseUpdateManifest,
  UpdateManifestService,
} from "./update-manifest.js";

test("compareVersions 支持三段式版本比较", () => {
  assert.equal(compareVersions("1.0.1", "1.0.0"), 1);
  assert.equal(compareVersions("1.0.0", "1.0.0"), 0);
  assert.equal(compareVersions("1.0.0", "1.0.1"), -1);
  assert.equal(compareVersions("v1.2.0", "1.1.9"), 1);
});

test("parseUpdateManifest 只提取首版需要字段", () => {
  const longHighlight = "长".repeat(180);
  const manifest = parseUpdateManifest({
    channel: "stable",
    gateway: {
      latestVersion: "1.0.1",
      image: "rcodexlab/rcodex-gateway:1.0.1",
      releaseHighlights: [
        " 第一条更新 ",
        null,
        "第二条更新",
        longHighlight,
        "第四条更新",
        "第五条更新",
        "第六条更新",
      ],
    },
    app: {
      latestVersion: "1.0.2",
      apkUrl: "https://example.com/rCodex-1.0.2.apk",
      ipaUrl: "https://example.com/rCodex-1.0.2.ipa",
    },
    compatibility: {
      minAppVersion: "1.0.0",
      minGatewayVersion: "1.0.0",
    },
  });

  assert.deepEqual(manifest, {
    channel: "stable",
    publishedAt: undefined,
    gateway: {
      latestVersion: "1.0.1",
      image: "rcodexlab/rcodex-gateway:1.0.1",
      upgradeDocUrl: undefined,
      releaseHighlights: [
        "第一条更新",
        "第二条更新",
        longHighlight.slice(0, 160),
        "第四条更新",
        "第五条更新",
      ],
    },
    app: {
      latestVersion: "1.0.2",
      apkUrl: "https://example.com/rCodex-1.0.2.apk",
      ipaUrl: "https://example.com/rCodex-1.0.2.ipa",
      releaseNotesUrl: undefined,
    },
    compatibility: {
      minAppVersion: "1.0.0",
      minGatewayVersion: "1.0.0",
    },
  });
});

test("buildUpdateSnapshot 能判断 gateway 是否需要升级以及是否低于最低兼容版本", () => {
  const snapshot = buildUpdateSnapshot(
    {
      gateway: {
        latestVersion: "1.0.2",
        image: "rcodexlab/rcodex-gateway:1.0.2",
        upgradeDocUrl: "https://example.com/deploy",
        releaseHighlights: ["增加更新摘要", "修复缓存问题"],
      },
      app: {
        latestVersion: "1.0.3",
      },
      compatibility: {
        minAppVersion: "1.0.1",
        minGatewayVersion: "1.0.1",
      },
    },
    "1.0.0",
    "https://example.com/version.json",
    "2026-05-20T00:00:00.000Z",
  );

  assert.equal(snapshot.gatewayUpdate?.hasUpdate, true);
  assert.equal(snapshot.gatewayUpdate?.latestVersion, "1.0.2");
  assert.deepEqual(snapshot.gatewayUpdate?.releaseHighlights, [
    "增加更新摘要",
    "修复缓存问题",
  ]);
  assert.equal(snapshot.appCompatibility?.latestVersion, "1.0.3");
  assert.equal(snapshot.appCompatibility?.minSupportedVersion, "1.0.1");
  assert.equal(snapshot.appCompatibility?.forceUpgrade, true);
});

test("fetchUpdateSnapshot 会拉取远端版本清单并解析", async () => {
  const snapshot = await fetchUpdateSnapshot({
    manifestUrl: "https://example.com/version.json",
    currentGatewayVersion: "1.0.0",
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          gateway: {
            latestVersion: "1.0.1",
          },
          app: {
            latestVersion: "1.0.1",
          },
          compatibility: {
            minAppVersion: "1.0.0",
            minGatewayVersion: "1.0.0",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
  });

  assert.equal(snapshot.gatewayUpdate?.hasUpdate, true);
  assert.equal(snapshot.updateSourceUrl, "https://example.com/version.json");
  assert.deepEqual(snapshot.gatewayUpdate?.releaseHighlights, []);
});

test("UpdateManifestService 在版本清单失败时返回降级结果", async () => {
  const service = new UpdateManifestService({
    manifestUrl: "https://example.com/version.json",
    currentGatewayVersion: "1.0.0",
    fetchFn: async () => new Response("bad gateway", { status: 502 }),
    cacheTtlMs: 10,
  });

  const snapshot = await service.getSnapshot();
  assert.equal(snapshot.gatewayUpdate?.hasUpdate, false);
  assert.equal(snapshot.gatewayUpdate?.errorMessage, "版本清单请求失败: HTTP 502");
  assert.equal(snapshot.appCompatibility, null);
});

test("UpdateManifestService 在远端地址缺失时会回退到本地版本清单文件", async () => {
  const localManifest = JSON.parse(readFileSync("../../deploy/version/version.json", "utf8"));
  const service = new UpdateManifestService({
    manifestUrl: "",
    currentGatewayVersion: "1.0.0",
    manifestFilePath: "../../deploy/version/version.json",
    cacheTtlMs: 10,
  });

  const snapshot = await service.getSnapshot();
  assert.equal(snapshot.gatewayUpdate?.latestVersion, localManifest.gateway.latestVersion);
  assert.equal(
    snapshot.appCompatibility?.minSupportedVersion,
    localManifest.compatibility.minAppVersion,
  );
});

test("更新检查展开嵌套原因、隐藏代理凭据和 URL 参数", async () => {
  for(const [code, expected] of Object.entries({
    ENOTFOUND:"update_dns", ETIMEDOUT:"update_timeout", ECONNREFUSED:"update_refused",
    CERT_HAS_EXPIRED:"update_tls", ProxyError:"update_proxy", ECONNRESET:"update_network",
  })) {
    const service = new UpdateManifestService({
      manifestUrl:"https://example.org/version?key=private", currentGatewayVersion:"1.0.0",
      fetchFn:async (_,options)=>{
        assert.ok(options?.signal && "dispatcher" in options);
        throw new TypeError("fetch failed",{cause:new AggregateError([{cause:{code,message:"private"}}])});
      },
    });
    const result=await service.getSnapshot();
    assert.equal(result.gatewayUpdate?.errorCode,expected);
    assert.equal(result.gatewayUpdate?.sourceUrl,"https://example.org/version");
    assert.ok(result.gatewayUpdate?.hint);
    assert.doesNotMatch(JSON.stringify(result),/fetch failed|private/);
  }
});

test("PATROL-31-续：无代理直连遇 IPv6 ECONNRESET 自动降级 IPv4 重试成功；证书与代理错误不降级重试", async () => {
  const dispatchers: unknown[] = [];
  let calls = 0;
  const service = new UpdateManifestService({
    manifestUrl: "https://dl.rcodex.org/rcodex/version.json",
    currentGatewayVersion: "1.0.0",
    fetchFn: async (_url, options) => {
      calls += 1;
      dispatchers.push((options as { dispatcher?: unknown } | undefined)?.dispatcher);
      if (calls === 1) {
        throw new TypeError("fetch failed", { cause: Object.assign(new Error("reset"), { code: "ECONNRESET" }) });
      }
      return new Response(
        JSON.stringify({
          gateway: { latestVersion: "1.0.2" },
          app: { latestVersion: "1.0.2" },
          compatibility: { minAppVersion: "1.0.0", minGatewayVersion: "1.0.0" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });
  const ok = await service.getSnapshot();
  assert.equal(calls, 2);
  assert.notEqual(dispatchers[0], dispatchers[1]);
  assert.equal(ok.gatewayUpdate?.hasUpdate, true);
  assert.equal(ok.gatewayUpdate?.latestVersion, "1.0.2");

  // 证书校验错误严禁触发降级重试。
  let tlsCalls = 0;
  const tlsService = new UpdateManifestService({
    manifestUrl: "https://dl.rcodex.org/rcodex/version.json",
    currentGatewayVersion: "1.0.0",
    fetchFn: async () => {
      tlsCalls += 1;
      throw new TypeError("fetch failed", { cause: Object.assign(new Error("cert"), { code: "CERT_HAS_EXPIRED" }) });
    },
  });
  const tlsRes = await tlsService.getSnapshot();
  assert.equal(tlsCalls, 1);
  assert.equal(tlsRes.gatewayUpdate?.errorCode, "update_tls");
});
