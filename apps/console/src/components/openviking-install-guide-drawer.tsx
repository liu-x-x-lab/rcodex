import * as React from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Field, FieldLabel, FieldError } from "@/components/ui/field"
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
} from "@/components/ui/select"
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetFooter,
} from "@/components/ui/sheet"
import { toast } from "@/components/ui/toast"
import { useI18n } from "@/lib/i18n"
import { copyTextToClipboard } from "@/lib/clipboard-files"
import {
  platformApi,
  type OpenVikingInstallPresetsResponse,
} from "@/lib/platform-api"
import {
  buildInstallGuide,
  generateAccessKey,
  type InstallMethod,
} from "@/lib/openviking-install-guide"

function Choice({
  label,
  value,
  items,
  change,
}: {
  label: string
  value: string
  items: { value: string; label: string }[]
  change: (value: string) => void
}) {
  const id = React.useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select
        items={items}
        value={value}
        onValueChange={(v) => {
          if (v !== null) change(v)
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {items.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}

async function copy(text: string) {
  try {
    await copyTextToClipboard(text)
    toast.add({ type: "success", title: "已复制" })
  } catch {
    toast.add({ type: "error", title: "复制失败，请手动复制" })
  }
}
function download(config: string) {
  const link = document.createElement("a")
  link.href = URL.createObjectURL(
    new Blob([config], { type: "application/json" })
  )
  link.download = "ov.conf"
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function OpenVikingInstallGuideDrawer({
  current,
  hasKey,
  apply,
}: {
  current: string
  hasKey: boolean
  apply: (url: string, key: string) => void
}) {
  const { t } = useI18n()
  const id = React.useId()
  const [open, setOpen] = React.useState(false)
  const [data, setData] = React.useState<OpenVikingInstallPresetsResponse>()
  const [failed, setFailed] = React.useState(false)
  const [method, setMethod] = React.useState<InstallMethod>("run")
  const [port, setPort] = React.useState("1933")
  const [image, setImage] = React.useState("")
  const [key, setKey] = React.useState("")
  const [visible, show] = React.useState(false)
  const [source, setSource] = React.useState("")
  const [vector, setVector] = React.useState("same")
  const [chatModel, setChat] = React.useState("")
  const [vectorModel, setEmbedding] = React.useState("")
  const [chatUrl, setChatUrl] = React.useState("https://api.openai.com/v1")
  const [vectorUrl, setVectorUrl] = React.useState("https://api.openai.com/v1")
  React.useEffect(() => {
    if (!open || data || failed) return
    const controller = new AbortController()
    void platformApi
      .getOpenVikingInstallPresets(controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return
        setData(res)
        setPort(String(res.defaults.port))
        // 将旧默认镜像别名解析为上游发布地址，保留自定义镜像。
        setImage(
          res.defaults.image === "openviking/openviking:latest"
            ? "ghcr.io/volcengine/openviking:latest"
            : res.defaults.image
        )
        setChat(res.defaults.llmModelPlaceholder)
        setEmbedding(res.defaults.embeddingModelPlaceholder)
        setKey(generateAccessKey())
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [open, data, failed])
  const docker = method === "run" || method === "compose"
  const providers = data?.providers ?? []
  const options = [
    { value: "", label: t("手动填写") },
    ...providers.map((p, i) => ({ value: String(i), label: p.name })),
  ]
  const chat = providers[Number.parseInt(source)]
  const embedding =
    vector === "same" ? chat : providers[Number.parseInt(vector)]
  const baseUrl = chat?.baseUrl ?? chatUrl
  const guide = buildInstallGuide({
    port,
    image,
    key,
    method,
    chat: { baseUrl, model: chatModel },
    embedding: {
      baseUrl: vector === "same" ? baseUrl : (embedding?.baseUrl ?? vectorUrl),
      model: vectorModel,
    },
  })
  function input(
    label: string,
    value: string,
    change: (v: string) => void,
    models?: string[]
  ) {
    const name = id + label
    return (
      <Field>
        <FieldLabel htmlFor={name}>{label}</FieldLabel>
        <Input
          id={name}
          value={value}
          list={models ? name + "-models" : undefined}
          onChange={(e) => change(e.target.value)}
        />
        {models && (
          <datalist id={name + "-models"}>
            {models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        )}
      </Field>
    )
  }
  function fill() {
    if ("error" in guide) return
    if (
      ((current.trim() && current.trim() !== guide.baseUrl) || hasKey) &&
      !window.confirm(t("覆盖当前服务地址和访问密钥？"))
    )
      return
    setOpen(false)
    show(false)
    apply(guide.baseUrl, key)
  }
  return (
    <>
      <Button size="xs" variant="outline" onClick={() => setOpen(true)}>
        安装指引
      </Button>
      <Sheet
        open={open}
        onOpenChange={(v) => {
          setOpen(v)
          show(false)
        }}
      >
        <SheetContent className="data-[side=right]:w-full sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>OpenViking 安装指引</SheetTitle>
          </SheetHeader>
          {failed ? (
            <div className="flex items-center gap-3 px-5">
              <FieldError>模型商加载失败</FieldError>
              <Button onClick={() => setFailed(false)}>重试</Button>
            </div>
          ) : !data ? (
            <p role="status" className="px-5">
              加载中…
            </p>
          ) : (
            <>
              <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5 pb-4">
                <h3 className="font-semibold">1 · 安装方式</h3>
                <div className="grid grid-cols-2 gap-3">
                  <Choice
                    label={t("安装方式")}
                    value={method}
                    items={[
                      { value: "run", label: t("Docker（推荐）") },
                      { value: "compose", label: "Docker Compose" },
                      { value: "uv", label: "Python · uv" },
                      { value: "pip", label: "Python · pip" },
                    ]}
                    change={(v) => setMethod(v as InstallMethod)}
                  />
                  {input(t("本机端口"), port, setPort)}
                </div>
                {docker && (
                  <details>
                    <summary className="cursor-pointer">镜像地址</summary>
                    {input(t("镜像地址"), image, setImage)}
                  </details>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Choice
                    label={t("对话模型商")}
                    items={options}
                    value={source}
                    change={(v) => {
                      setSource(v)
                      const p = providers[Number.parseInt(v)]
                      setChat(
                        p?.defaultModel ||
                          p?.models[0] ||
                          data.defaults.llmModelPlaceholder
                      )
                    }}
                  />
                  {input(t("对话模型"), chatModel, setChat, chat?.models)}
                </div>
                {!chat && input(t("对话模型地址"), chatUrl, setChatUrl)}
                <div className="grid gap-3 sm:grid-cols-2">
                  <Choice
                    label={t("向量模型商")}
                    items={[
                      { value: "same", label: t("与对话模型相同") },
                      ...options,
                    ]}
                    value={vector}
                    change={setVector}
                  />
                  {input(
                    t("向量模型"),
                    vectorModel,
                    setEmbedding,
                    embedding?.models
                  )}
                </div>
                {vector !== "same" &&
                  !embedding &&
                  input(t("向量模型地址"), vectorUrl, setVectorUrl)}
                <Field>
                  <FieldLabel htmlFor={id}>访问密钥</FieldLabel>
                  <div className="flex gap-2">
                    <Input
                      id={id}
                      readOnly
                      type={visible ? "text" : "password"}
                      value={key}
                    />
                    <Button variant="outline" onClick={() => show(!visible)}>
                      {visible ? "隐藏" : "显示"}
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => setKey(generateAccessKey())}
                    >
                      重新生成
                    </Button>
                  </div>
                </Field>
                {"error" in guide ? (
                  <FieldError>{guide.error}</FieldError>
                ) : (
                  <>
                    <h3 className="font-semibold">2 · 保存配置并启动</h3>
                    <p>保存后请将模型 API Key 占位符替换为真实密钥</p>
                    <details>
                      <summary className="cursor-pointer">ov.conf</summary>
                      <pre className="overflow-auto rounded-lg bg-muted p-3 text-xs">
                        {visible
                          ? guide.config
                          : guide.config.replaceAll(key, "••••••••")}
                      </pre>
                    </details>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        onClick={() => copy(guide.config)}
                      >
                        复制配置
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => download(guide.config)}
                      >
                        下载配置文件
                      </Button>
                    </div>
                    <p>在网关主机的配置文件目录中运行</p>
                    {method === "compose" && <code>docker-compose.yml</code>}
                    <pre className="shrink-0 rounded-lg bg-muted p-3 text-xs break-all whitespace-pre-wrap">
                      {guide.command}
                    </pre>
                    <Button
                      variant="outline"
                      onClick={() => copy(guide.command)}
                    >
                      {method === "compose"
                        ? "复制 Compose 文件"
                        : "复制启动命令"}
                    </Button>
                    {method === "compose" && (
                      <Button
                        variant="outline"
                        onClick={() => copy("docker compose up -d")}
                      >
                        docker compose up -d · 复制
                      </Button>
                    )}
                  </>
                )}
              </div>
              <SheetFooter>
                <h3 className="font-semibold">3 · 服务启动后</h3>
                <Button disabled={"error" in guide} onClick={fill}>
                  填入地址与密钥并测试连接
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  )
}
