import assert from "node:assert/strict"
import test from "node:test"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import react from "@vitejs/plugin-react"
import { createServer } from "vite"
import { act, createElement } from "react"
import { fileURLToPath } from "node:url"
import type {
  StorageCleanupRequest,
  StoragePolicy,
} from "../src/lib/gateway-api.ts"

const GiB = 1024 ** 3
test("存储管理组件", async (ctx) => {
  const server = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    configFile: false,
    plugins: [react()],
    resolve: {
      alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
    },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  GlobalRegistrator.register()
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const { createRoot } = await import("react-dom/client")
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  ctx.after(async () => {
    await act(() => root.unmount())
    await server.close()
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT")
    await GlobalRegistrator.unregister()
  })
  const { StorageManagementCard } = await server.ssrLoadModule(
    "/src/components/storage-management-card.tsx"
  )
  const { StorageHealthRow } = await server.ssrLoadModule(
    "/src/components/health-quota-popover.tsx"
  )
  const { gatewayApi: api, GatewayApiError } = await server.ssrLoadModule(
    "/src/lib/gateway-api.ts"
  )
  const scans: boolean[] = []
  const requests: StorageCleanupRequest[] = []
  let conflict = false
  let reclaimable = GiB
  let policy = { keepPluginVersions: 2, compressColdArchives: false }
  const ids = [
    "plugins",
    "profile_cache",
    "history_backups",
    "botgroup_worktrees",
    "botgroup_archives",
    "sessions_and_logs",
  ]
  api.getStorageSummary = async (refresh: boolean) => {
    scans.push(refresh)
    return {
      ok: true,
      policy,
      rcodexTotalBytes: 6 * GiB,
      reclaimableBytes: reclaimable,
      scannedAt: "2026-12-16T00:00:00Z",
      scanning: false,
      stale: false,
      categories: ids.map((id, i) => ({
        id,
        label: id,
        bytes: GiB,
        fileCount: 12,
        autoCleanable: true,
        riskLevel: i === 2 ? "caution" : "safe",
        reclaimableBytes: GiB,
        topItems: [1, 2, 3, 4].map((bytes) => ({
          id: String(bytes),
          label: id + bytes,
          path: "/tmp/" + id + bytes,
          bytes,
        })),
      })),
      externalHints: [
        { id: "codex", label: "Codex", path: "~/.codex", bytes: GiB },
      ],
    }
  }
  api.updateStoragePolicy = async (patch: Partial<StoragePolicy>) => {
    policy = { ...policy, ...patch }
    return { ok: true, policy }
  }
  api.runStorageCleanup = async (body: StorageCleanupRequest) => {
    requests.push(body)
    if (conflict) throw new GatewayApiError("busy", 409)
    return {
      ok: true,
      mode: body.mode,
      estimatedBytes: GiB,
      reclaimedBytes: GiB,
      deletedCount: 1,
      totalPlannedCount: 1,
      plannedItems: [
        {
          categoryId: "plugins",
          label: "old",
          path: "/plugins/old",
          bytes: GiB,
        },
      ],
      errors: [],
      skipped: [],
    }
  }
  const button = (name: string) =>
    Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === name
    )!
  const click = (el: HTMLElement) =>
    act(async () => {
      el.click()
    })
  const check = () => container.querySelector<HTMLElement>("[role=checkbox]")!
  await ctx.test(
    "六类摘要与最大三项，外部只读且仅允许白名单内安全类别",
    async () => {
      await act(async () => {
        root.render(createElement(StorageManagementCard))
      })
      assert.deepEqual(scans, [false])
      assert.match(container.textContent!, /6 GB/)
      for (const id of ids) assert.ok(container.textContent!.includes(id))
      assert.equal(container.querySelectorAll("[role=checkbox]").length, 2)
      assert.equal(
        container.querySelectorAll("details")[0].querySelectorAll("li").length,
        3
      )
      const external = Array.from(container.querySelectorAll("details")).find(
        (node) => node.textContent!.includes("~/.codex")
      )!
      assert.equal(
        external.querySelector("button,input,select,a,[role=checkbox]"),
        null
      )
      assert.ok(button("预览清理").disabled)
    }
  )
  await ctx.test("预览锁定分类，确认防连点，执行后重新扫描", async () => {
    await click(check())
    await click(button("预览清理"))
    assert.deepEqual(
      requests.map((r) => r.mode),
      ["dry_run"]
    )
    assert.match(container.textContent!, /\/plugins\/old/)
    assert.ok(container.querySelector("select")!.disabled)
    const confirm = button("确认清理")
    await act(async () => {
      confirm.click()
      confirm.click()
    })
    assert.deepEqual(
      requests.map((r) => r.mode),
      ["dry_run", "execute"]
    )
    assert.deepEqual(requests[1].targets, [{ categoryId: "plugins" }])
    assert.deepEqual(requests[1].targets, requests[0].targets)
    assert.deepEqual(scans, [false, true])
    assert.match(container.textContent!, /已释放 1 GB/)
  })
  await ctx.test("409 不重试，保留勾选且重新预览", async () => {
    await click(check())
    await click(button("预览清理"))
    conflict = true
    await click(button("确认清理"))
    assert.match(
      container.querySelector("[role=alert]")!.textContent!,
      /已有清理任务/
    )
    assert.equal(requests.length, 4)
    assert.ok(!button("预览清理").disabled)
    assert.equal(button("确认清理"), undefined)
  })
  await ctx.test("保留版本数与归档开关按回执更新", async () => {
    const select = container.querySelector("select")!
    assert.deepEqual(
      Array.from(select.options, (o) => o.value),
      ["1", "2", "3", "4", "5"]
    )
    await act(async () => {
      select.value = "5"
      select.dispatchEvent(new Event("change", { bubbles: true }))
    })
    await click(container.querySelector<HTMLElement>("[role=switch]")!)
    assert.deepEqual(policy, {
      keepPluginVersions: 5,
      compressColdArchives: true,
    })
  })
  await ctx.test(
    "浮窗仅激活状态页加载，1 GiB 与 85% 边界独立提示",
    async () => {
      scans.length = 0
      const render = (active: boolean, diskPercent: number) =>
        act(async () => {
          root.render(
            createElement(StorageHealthRow, {
              active,
              diskPercent,
              onManage: () => {},
            })
          )
        })
      const warn = () =>
        Boolean(container.querySelector(".text-warning-foreground"))
      await render(false, 85)
      assert.equal(scans.length, 0)
      await render(true, 84)
      assert.ok(warn())
      assert.equal(
        container.querySelector("a")?.getAttribute("href"),
        "#system/storage"
      )
      await render(true, 83)
      await render(false, 83)
      assert.deepEqual(scans, [false])
      reclaimable = GiB - 1
      await render(true, 84.99)
      assert.ok(!warn())
      await render(true, 85)
      assert.ok(warn())
      assert.deepEqual(scans, [false, false])
    }
  )
})
