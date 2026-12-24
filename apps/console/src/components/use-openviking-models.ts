import { useCallback, useEffect, useState } from "react"
import { GatewayApiError, requestJson } from "@/lib/gateway-api"
import { platformApi } from "@/lib/platform-api"
import {
  draft,
  changes,
  savedModel,
  type ModelConfig,
} from "@/lib/openviking-model-config"

const url = "/console-api/system/components/openviking"
const read = (signal?: AbortSignal) =>
  requestJson<ModelConfig>(url + "/models", { signal })
const messages: Record<string, string> = {
  provider_not_eligible: "该模型商不可用或地址不匹配，请重新选择",
  provider_api_key_missing: "该模型商尚未配置密钥",
  openviking_config_invalid: "请核对模型参数和密钥后重试",
  openviking_operation_in_progress: "正在保存或重启，请稍后重试",
  openviking_root_required: "当前密钥没有修改权限",
  openviking_env_managed: "请在服务端修改管理密钥",
  openviking_admin_unsupported: "当前版本不支持在线配置",
}
export function useOpenVikingModels(degraded: boolean) {
  const [data, setData] = useState<ModelConfig>()
  const [offline, setOffline] = useState(degraded)
  const [phase, setPhase] = useState("")
  const [notice, setNotice] = useState("")
  const [elapsed, setElapsed] = useState<number | null>(null)
  const [root, setRoot] = useState("")
  const [open, setOpen] = useState(false)
  const [denied, setDenied] = useState(false)
  const [vlm, setVlm] = useState(draft())
  const [embedding, setEmbedding] = useState(draft())
  const [unlocked, setUnlocked] = useState(false)
  const a = changes(data?.file?.vlm, vlm, false)
  const b = changes(data?.file?.embedding, embedding, true)
  const dirty = !!(
    a.patch ||
    b.patch ||
    (unlocked &&
      embedding.dimension !== draft(data?.file?.embedding).dimension &&
      !embedding.dimension)
  )
  const reset = useCallback((next?: ModelConfig) => {
    setVlm(draft(next?.file?.vlm))
    setEmbedding(draft(next?.file?.embedding))
    setUnlocked(false)
  }, [])
  const accept = useCallback(
    (next: ModelConfig) => {
      setData(next)
      setOffline(["unavailable", "disabled"].includes(next.accessMode))
      setNotice("")
      setDenied(false)
      reset(next)
    },
    [reset]
  )
  useEffect(() => {
    if (degraded) return
    const controller = new AbortController()
    read(controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) accept(next)
      })
      .catch(() => {
        if (!controller.signal.aborted) setOffline(true)
      })
    return () => controller.abort()
  }, [accept, degraded])

  const restarting = elapsed !== null
  useEffect(() => {
    if (!restarting) return
    // 等上一轮检查返回再调度，独立截止定时器中止卡住的请求。
    const controller = new AbortController()
    const start = Date.now()
    const clock = setInterval(
      () =>
        setElapsed((current) =>
          current === null ? null : Math.floor((Date.now() - start) / 1000)
        ),
      1000
    )
    const deadline = setTimeout(() => {
      controller.abort()
      setElapsed(null)
      setNotice("timeout")
    }, 45000)
    let timer = setTimeout(check, 1500)
    async function check() {
      const next = await read(controller.signal).catch(() => null)
      if (controller.signal.aborted) return
      if (next?.healthy && !next.pendingRestart) {
        accept(next)
        setElapsed(null)
      } else timer = setTimeout(check, 1500)
    }
    return () => {
      controller.abort()
      clearTimeout(timer)
      clearTimeout(deadline)
      clearInterval(clock)
    }
  }, [accept, restarting])
  const busy = !!phase || restarting
  async function run(action: string, fn: () => Promise<void>) {
    if (busy) return
    setPhase(action)
    try {
      await fn()
    } catch (e) {
      const code = e instanceof GatewayApiError ? e.code : ""
      if (code === "openviking_config_conflict") setNotice("conflict")
      else if (code === "openviking_restart_unsupported") setNotice("manual")
      else if (code === "openviking_root_required" && action === "key")
        setDenied(true)
      else setNotice(messages[code] || "操作失败，请检查连接后重试")
    } finally {
      setPhase("")
    }
  }
  const reload = () =>
    run("read", async () => {
      const next = await read()
      if (dirty && next.accessMode === "unavailable") {
        setNotice("暂时无法读取配置，请稍后重试")
        return
      }
      accept(next)
    })
  const saveRoot = (clear: boolean) =>
    run("key", async () => {
      await platformApi.updateOpenVikingComponent({
        rootApiKey: clear ? null : root.trim(),
      })
      setRoot("")
      const next = await read()
      accept(next)
      const failed = !clear && next.readonlyReason === "root_key_required"
      setDenied(failed)
      setOpen(failed)
    })
  const restart = () =>
    run("restart", async () => {
      const result = await requestJson<{ accepted: boolean }>(
        url + "/restart",
        {
          method: "POST",
          body: JSON.stringify({ revision: data?.revision }),
          timeoutMs: 45000,
        }
      )
      if (result.accepted) {
        setNotice("")
        setElapsed(0)
      }
    })
  const save = (withRestart: boolean, confirmed = false) =>
    run("validate", async () => {
      if (
        !data?.revision ||
        !data.file ||
        !dirty ||
        a.invalid ||
        b.invalid ||
        (b.risk && !confirmed)
      )
        return
      const patch = {
        revision: data.revision,
        vlm: a.patch,
        embedding: b.patch,
        confirmEmbeddingRisk: confirmed,
      }
      const submit = <T>(dryRun: boolean) =>
        requestJson<T>(url + "/models", {
          method: "PATCH",
          body: JSON.stringify({
            ...patch,
            dryRun,
            restart: !dryRun && withRestart,
          }),
          timeoutMs: 60000,
        })
      const preview = await submit<{ valid: boolean }>(true)
      if (!preview.valid) {
        setNotice("请核对模型参数和密钥后重试")
        return
      }
      setPhase("save")
      const result = await submit<{
        saved: boolean
        revision: string
        restart: { accepted: boolean; code: string | null }
      }>(false)
      if (!result.saved) {
        setNotice("未确认保存结果，请刷新配置")
        return
      }
      // 保存已成功，后续检查失败也不能用旧版本重提或保留明文草稿。
      const saved = {
        ...data,
        revision: result.revision,
        pendingRestart: true,
        file: {
          vlm: savedModel(data.file.vlm, vlm, false),
          embedding: savedModel(data.file.embedding, embedding, true),
        },
      }
      accept(saved)
      if (result.restart.accepted) {
        setElapsed(0)
        return
      }
      const next = await read().catch(() => null)
      if (next && next.accessMode !== "unavailable")
        accept({ ...next, pendingRestart: true })
      else setNotice("配置已保存，请刷新查看最新内容")
      if (withRestart)
        setNotice(
          result.restart.code === "openviking_restart_unsupported"
            ? "manual"
            : "配置已保存，重启失败，请稍后重试"
        )
    })
  return {
    data,
    offline,
    phase,
    notice,
    elapsed,
    root,
    setRoot,
    open,
    setOpen,
    denied,
    vlm,
    setVlm,
    embedding,
    setEmbedding,
    unlocked,
    setUnlocked,
    dirty,
    busy,
    reload,
    saveRoot,
    restart,
    save,
    risk: b.risk,
    invalid: a.invalid || b.invalid || (unlocked && !embedding.dimension),
    discard: () => reset(data),
  }
}
