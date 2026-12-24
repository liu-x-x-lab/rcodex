import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import { BoardDeviceStore } from "./board-device.js";
import { handleBoardRoutes } from "./routes/board-routes.js";

test("BoardDeviceStore creates a scoped board token and validates it", () => {
  const changes: unknown[] = [];
  const store = new BoardDeviceStore([], (snapshot) => changes.push(snapshot));

  const pairing = store.createPairing({
    boardId: "board:abc",
    name: "桌面小看板",
    boardUrl: "http://192.168.1.71:9876/",
    now: new Date("2026-06-02T00:00:00.000Z"),
  });

  assert.equal(pairing.device.id, "board:abc");
  assert.equal(pairing.device.name, "桌面小看板");
  assert.equal(pairing.device.boardUrl, "http://192.168.1.71:9876");
  assert.match(pairing.token, /^rboard_/);
  assert.equal(store.validateWidgetToken(pairing.token, new Date("2026-06-02T01:00:00.000Z")), true);
  assert.equal(store.validateWidgetToken("remote-vibecoding-token"), false);
  assert.equal(changes.length >= 2, true);
});

test("BoardDeviceStore revokes board tokens", () => {
  const store = new BoardDeviceStore();
  const pairing = store.createPairing({ boardId: "desk-board" });

  assert.equal(store.validateWidgetToken(pairing.token), true);
  assert.equal(store.revokeDevice("desk-board"), true);
  assert.equal(store.validateWidgetToken(pairing.token), false);
});

test("handleBoardRoutes 对 /boards/preferences 保持极简静默兼容响应（200 {}）", async () => {
  const createMockRes = () => {
    let status = 200;
    let body = "";
    return {
      headers: new Map<string, string>(),
      setHeader(name: string, value: string) {
        this.headers.set(name.toLowerCase(), value);
      },
      writeHead(code: number, headers?: Record<string, string>) {
        status = code;
        if (headers) {
          for (const [k, v] of Object.entries(headers)) this.setHeader(k, v);
        }
      },
      end(chunk?: string | Buffer) {
        if (chunk !== undefined) body += chunk.toString();
      },
      get status() {
        return status;
      },
      get json() {
        return JSON.parse(body) as Record<string, unknown>;
      },
    };
  };

  const getRes = createMockRes();
  const handledGet = await handleBoardRoutes(
    {
      req: Readable.from([]) as never,
      res: getRes as never,
      pathname: "/boards/preferences",
      method: "GET",
      authorizedAsUser: false,
    } as never,
    { boardDeviceStore: new BoardDeviceStore() } as never,
  );
  assert.equal(handledGet, true);
  assert.equal(getRes.status, 200);
  assert.deepEqual(getRes.json, {});

  const unauthPutRes = createMockRes();
  await handleBoardRoutes(
    {
      req: Readable.from(['{"weatherCity":"Shanghai"}']) as never,
      res: unauthPutRes as never,
      pathname: "/boards/preferences",
      method: "PUT",
      authorizedAsUser: false,
    } as never,
    { boardDeviceStore: new BoardDeviceStore() } as never,
  );
  assert.equal(unauthPutRes.status, 403);

  const putRes = createMockRes();
  const handledPut = await handleBoardRoutes(
    {
      req: Readable.from(['{"weatherCity":"Shanghai"}']) as never,
      res: putRes as never,
      pathname: "/boards/preferences",
      method: "PUT",
      authorizedAsUser: true,
    } as never,
    { boardDeviceStore: new BoardDeviceStore() } as never,
  );
  assert.equal(handledPut, true);
  assert.equal(putRes.status, 200);
  assert.deepEqual(putRes.json, {});
});
