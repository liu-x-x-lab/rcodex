import assert from "node:assert/strict";
import test from "node:test";
import {
  consumeBootHashToken,
  extractAccessToken,
  parseBootHashToken,
} from "../src/lib/token-input.ts";

test("extractAccessToken handles plain tokens and whitespace/quotes", () => {
  assert.deepEqual(extractAccessToken("  tok_live_abc123  "), {
    token: "tok_live_abc123",
    extracted: false,
  });
  assert.deepEqual(extractAccessToken('  "tok_live_quoted"  '), {
    token: "tok_live_quoted",
    extracted: true,
  });
});

test("extractAccessToken parses #token= links including Relay prefix", () => {
  assert.deepEqual(
    extractAccessToken(
      "https://relay.rcodex.org/gw-99aabbccdd/console/#token=tok_relay_456&next=foo",
    ),
    {
      token: "tok_relay_456",
      extracted: true,
    },
  );
  assert.deepEqual(extractAccessToken("http://127.0.0.1:8787/#token=tok%2Bencoded%3D1"), {
    token: "tok+encoded=1",
    extracted: true,
  });
});

test("extractAccessToken parses CLI output and Bearer headers", () => {
  assert.deepEqual(
    extractAccessToken(
      "# Run in shell\nexport GATEWAY_AUTH_TOKEN='tok_cli_789'\n# done",
    ),
    {
      token: "tok_cli_789",
      extracted: true,
    },
  );
  assert.deepEqual(
    extractAccessToken("Authorization: bearer tok_bearer_001"),
    {
      token: "tok_bearer_001",
      extracted: true,
    },
  );
  assert.deepEqual(extractAccessToken("GATEWAY_AUTH_TOKEN=tok_kv_002"), {
    token: "tok_kv_002",
    extracted: true,
  });
});

test("parseBootHashToken and consumeBootHashToken extract and scrub hash token", () => {
  assert.equal(parseBootHashToken("#token=tok_boot_123&tab=sessions"), "tok_boot_123");
  assert.equal(parseBootHashToken("#/sessions/abc"), "");

  const originalWindow = globalThis.window;
  const replaceCalls: string[] = [];
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      location: {
        pathname: "/gw-123456/console/",
        search: "?lang=en",
        hash: "#token=tok_boot_secret&next=1",
      },
      history: {
        state: { keep: true },
        replaceState: (_state: unknown, _title: string, nextUrl: string) => {
          replaceCalls.push(nextUrl);
        },
      },
    },
  });

  try {
    const consumed = consumeBootHashToken();
    assert.equal(consumed, "tok_boot_secret");
    assert.deepEqual(replaceCalls, ["/gw-123456/console/?lang=en"]);
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: originalWindow,
      });
    }
  }
});
