import { useEffect, useState } from "react"
import { EyeIcon, EyeOffIcon, XIcon } from "lucide-react"
import { gatewayApi } from "@/lib/gateway-api"
import {
  proxyDraft,
  proxyPayload,
  validAddress,
  type ProxySnapshot,
} from "@/lib/network-proxy"
import { extractRelayBasePrefix } from "@/lib/relay-e2ee"
import { useI18n } from "@/lib/i18n"
import { Card } from "./ui/card"
import { Button } from "./ui/button"
import { Input } from "./ui/input"
import { Textarea } from "./ui/textarea"
import { Switch } from "./ui/switch"
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./ui/dialog"

export function NetworkProxyPanel() {
  const { t } = useI18n()
  const [snapshot, setSnapshot] = useState<ProxySnapshot>()
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    gatewayApi
      .getProxy(controller.signal)
      .then((s) => {
        if (!controller.signal.aborted) setSnapshot(s)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [attempt])
  if (!snapshot)
    return failed ? (
      <Button
        onClick={() => {
          setFailed(false)
          retry(attempt + 1)
        }}
      >
        {t("加载失败，点击重试")}
      </Button>
    ) : (
      <p role="status">{t("加载中")}</p>
    )
  return <ProxyForm initial={snapshot} />
}

function ProxyForm({ initial }: { initial: ProxySnapshot }) {
  const { t } = useI18n()
  const [saved, save] = useState(initial)
  const [d, set] = useState(() => proxyDraft(initial))
  const [target, setTarget] = useState("")
  const [busy, lock] = useState("")
  const [visible, show] = useState(false)
  const [confirm, ask] = useState(false)
  const [warn, warning] = useState(false)
  const [result, report] = useState<{ ok: boolean; text: string }>()
  const remote = !!extractRelayBasePrefix(location.pathname)
  const patch = (p: Partial<typeof d>) => {
    set({ ...d, ...p })
    report(undefined)
  }
  const payload = proxyPayload(d)
  const dirty =
    JSON.stringify(payload) !== JSON.stringify(proxyPayload(proxyDraft(saved)))
  const missing =
    d.mode === "manual" && !payload.allProxy && !d.httpProxy && !d.httpsProxy
  const invalid = (key: string, v: string) =>
    key === "username"
      ? !d.clearAuth && !v && (!!d.password || saved.auth.hasPassword)
      : key === "password"
        ? false
        : !validAddress(v, key === "target") || (key === "allProxy" && missing)
  const blocked =
    missing ||
    [d.httpProxy, d.httpsProxy, d.allProxy, d.override].some(
      (v) => !validAddress(v)
    ) ||
    invalid("username", d.username)
  const risk = t("代理异常可能导致远程连接中断")
  const runtime = t("新请求已生效，常驻进程将在下一回合或重启网关后使用新代理")
  const summary = [
    !d.clearAuth && (saved.auth.hasPassword || d.username) && t("已配置认证"),
    payload.noProxy.length > 0 &&
      t("直连规则") + " · " + payload.noProxy.length,
    d.proxyRelayWs && "Relay",
  ]
    .filter(Boolean)
    .slice(0, 2)
    .join(" · ")
  async function run(test: boolean) {
    if (busy || blocked) return
    lock(test ? "test" : "save")
    report(undefined)
    try {
      if (test) {
        const r = await gatewayApi.testProxy(payload, target || undefined)
        report({
          ok: r.ok,
          text: r.ok
            ? [
                r.proxyProtocol?.toUpperCase() || t("直连"),
                "HTTP " + r.statusCode,
                r.latencyMs + " ms",
              ].join(" · ")
            : [r.message, r.hint].filter(Boolean).join(" — "),
        })
      } else {
        const s = await gatewayApi.saveProxy(payload)
        save(s)
        set(proxyDraft(s))
        show(false)
        warning(s.activeLongLivedRuntimes.length > 0)
        report({ ok: true, text: t("已保存") })
      }
    } catch {
      report({ ok: false, text: t("请求失败，请检查网络和代理设置后重试") })
    } finally {
      lock("")
    }
  }
  function field(
    key:
      | "httpProxy"
      | "httpsProxy"
      | "allProxy"
      | "override"
      | "username"
      | "password"
      | "target",
    label: string,
    placeholder = ""
  ) {
    const v = key === "target" ? target : d[key],
      error = invalid(key, v)
    const secret = key === "password",
      id = "proxy-" + key
    return (
      <div className="flex min-w-0 flex-col gap-2">
        <label htmlFor={id}>{t(label)}</label>
        <div className="flex gap-1">
          <Input
            className="min-w-0 font-mono"
            id={id}
            disabled={d.clearAuth && (secret || key === "username")}
            type={secret && !visible ? "password" : "text"}
            autoComplete={secret ? "new-password" : "off"}
            value={v}
            placeholder={placeholder}
            aria-invalid={error}
            aria-describedby={error ? id + "-error" : undefined}
            onChange={(e) => {
              if (key === "target") {
                setTarget(e.target.value)
                report(undefined)
              } else patch({ [key]: e.target.value })
            }}
          />
          {secret && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("显示密码")}
              aria-pressed={visible}
              onClick={() => show(!visible)}
            >
              {visible ? <EyeOffIcon /> : <EyeIcon />}
            </Button>
          )}
        </div>
        {error && (
          <p id={id + "-error"} className="text-xs text-destructive-foreground">
            {t(
              key === "username"
                ? "请填写用户名或清除认证"
                : "请填写有效地址，账号密码请单独填写"
            )}
          </p>
        )}
      </div>
    )
  }
  function toggle(
    label: string,
    value: boolean,
    onChange: (v: boolean) => void
  ) {
    return (
      <label className="flex items-center justify-between gap-3">
        {t(label)}
        <Switch checked={value} disabled={!!busy} onCheckedChange={onChange} />
      </label>
    )
  }
  return (
    <fieldset
      disabled={!!busy}
      className="mx-auto flex max-w-3xl min-w-0 flex-col gap-4 pb-8 text-sm"
    >
      <h2 className="text-lg font-semibold">{t("网络代理")}</h2>
      <p className="text-muted-foreground">
        {t("配置当前网关访问外网的全局代理")}
      </p>
      {saved.effectiveSource === "env" && (
        <p className="rounded-xl bg-muted p-4 wrap-anywhere">
          {t("当前正使用宿主机环境变量代理（只读）")}{" "}
          {Object.values(saved.envPreview)
            .filter((v) => typeof v === "string")
            .join(" · ")}
        </p>
      )}
      {warn && (
        <div className="flex items-start justify-between gap-3 rounded-xl bg-warning-soft px-4 py-3 text-xs text-warning-foreground">
          {runtime}（{saved.activeLongLivedRuntimes.join("、")}）
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t("关闭")}
            onClick={() => warning(false)}
          >
            <XIcon />
          </Button>
        </div>
      )}
      <h3 className="px-1 text-xs font-medium text-muted-foreground">
        {t("基础配置")}
      </h3>
      <Card className="p-5">
        {toggle("启用网络代理", d.mode !== "off", (v) =>
          patch({ mode: v ? "manual" : "off" })
        )}
        <div className="h-px bg-border/50" />
        {field(
          "allProxy",
          "代理地址",
          t("http://127.0.0.1:7890 或 socks5://127.0.0.1:7891")
        )}
        {d.mode === "env" && (
          <Button variant="secondary" onClick={() => patch({ mode: "manual" })}>
            {t("使用手动配置")}
          </Button>
        )}
        {result && (
          <p
            role="status"
            className={
              result.ok
                ? "rounded-lg bg-success-soft p-3 text-success-foreground"
                : "rounded-lg bg-destructive-soft p-3 text-destructive-foreground"
            }
          >
            {result.text}
          </p>
        )}
        <div className="flex flex-wrap gap-2.5">
          <Button
            disabled={!dirty || blocked || !!busy}
            onClick={() => run(false)}
          >
            {t(busy === "save" ? "保存中" : "保存设置")}
          </Button>
          <Button
            variant="secondary"
            disabled={blocked || !!busy || !validAddress(target, true)}
            onClick={() => run(true)}
          >
            {t(busy === "test" ? "测试中" : "测试连通性")}
          </Button>
        </div>
      </Card>
      <Card className="p-0">
        <details>
          <summary className="cursor-pointer px-5 py-3.5 hover:bg-muted/40">
            {t("高级设置")}{" "}
            <span className="text-xs text-muted-foreground">{summary}</span>
          </summary>
          <div className="space-y-5 border-t border-border/50 px-5 py-4">
            {field("httpProxy", "HTTP 代理", d.allProxy)}
            {field("httpsProxy", "HTTPS 代理", d.httpProxy || d.allProxy)}
            {field("override", "ALL / SOCKS5 代理", d.allProxy)}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {field("username", "用户名")}
              {field(
                "password",
                "密码",
                saved.auth.hasPassword ? t("已保存密码，留空保持不变") : ""
              )}
            </div>
            {saved.auth.hasPassword &&
              toggle("清除已保存认证", d.clearAuth, (v) =>
                patch({ clearAuth: v })
              )}
            {toggle("局域网地址直连", d.bypassPrivateNetworks, (v) =>
              patch({ bypassPrivateNetworks: v })
            )}
            <label className="grid gap-2">
              {t("附加直连域名（NO_PROXY）")}
              <Textarea
                placeholder="internal.company.com, *.corp.local"
                value={d.noProxy}
                onChange={(e) => patch({ noProxy: e.target.value })}
              />
            </label>
            <p className="text-xs text-muted-foreground">
              {t(
                "目标地址为本机 127.0.0.1 时始终直连；代理地址本身支持本机地址（如 127.0.0.1:7890）。"
              )}
            </p>
            {toggle("Relay 远程隧道走代理", d.proxyRelayWs, (v) =>
              v && remote ? ask(true) : patch({ proxyRelayWs: v })
            )}
            {d.proxyRelayWs && (
              <p className="rounded-lg bg-warning-soft p-3 text-warning-foreground">
                {risk}
              </p>
            )}
            {field("target", "自定义测试地址")}
          </div>
        </details>
      </Card>
      <Dialog open={confirm} onOpenChange={ask}>
        <DialogContent>
          <DialogTitle>{t("Relay 远程隧道走代理")}</DialogTitle>
          <DialogDescription>{risk}</DialogDescription>
          <DialogFooter>
            <Button
              variant="secondary"
              onClick={() => {
                ask(false)
                void run(true)
              }}
            >
              {t("先测试")}
            </Button>
            <Button
              onClick={() => {
                ask(false)
                patch({ proxyRelayWs: true })
              }}
            >
              {t("仍要开启")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </fieldset>
  )
}
