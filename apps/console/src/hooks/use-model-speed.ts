import * as React from "react"
import {
  errorCode,
  metric,
  reason,
  speedApi,
  speedConfig,
  type SpeedResult,
  type SortKey,
} from "@/lib/model-speed"
import type { ProviderConfigItem, RuntimeStatusInfo } from "@/lib/platform-api"
import type { ProviderFormDraft } from "@/lib/provider-form-utils"
import { getActiveRemoteNode } from "@/lib/remote-node-selection"

// 仅保留草稿结果的身份信息，重开抽屉时不把它当成已保存配置的测量值。
const draftTests = new Set<string>()
const sampleId = (r: SpeedResult) =>
  JSON.stringify([
    getActiveRemoteNode().epoch,
    r.providerId,
    r.model,
    r.testedAt,
  ])

interface Sample {
  result: SpeedResult
  revision: symbol
  dirty: boolean
}
interface Batch {
  models: string[]
  completed: number
  succeeded: number
  failed: number
  fastest?: SpeedResult
  dirty: boolean
  revision: symbol
  state: "running" | "done" | "stopped"
  message?: string
}

function revisionOf(...fields: unknown[]) {
  // 字段只用于声明版本依赖，不序列化或保存凭据。
  void fields
  return Symbol()
}

export function useModelSpeed(
  p: ProviderConfigItem | null,
  d: ProviderFormDraft | null,
  runtime: RuntimeStatusInfo | null,
  onResult: (r: SpeedResult) => void,
  openConnection: () => void
) {
  const id = p?.id
  const config =
    p && d
      ? speedConfig(p, d)
      : { dirty: false, blocked: "", params: {}, limit: 20 }
  const cli =
    !!p &&
    (["antigravity", "codex", "deveco-code"].includes(p.type) ||
      (p.type === "claude-code" && !p.hasApiKey && !d?.apiKey.trim()))
  const blocked =
    config.blocked ||
    (cli && runtime && !runtime.installed ? "运行时未安装" : "")
  // 结果只记录配置代次，绝不把草稿密钥写入缓存或渲染键。
  const saved = React.useMemo(
    () => revisionOf(id, p?.baseUrl, p?.modelApi, p?.updatedAt),
    [id, p?.baseUrl, p?.modelApi, p?.updatedAt]
  )
  const draftRevision = React.useMemo(
    () => revisionOf(saved, d?.baseUrl, d?.modelApi, d?.apiKey, d?.clearApiKey),
    [saved, d?.baseUrl, d?.modelApi, d?.apiKey, d?.clearApiKey]
  )
  const revision = config.dirty ? draftRevision : saved
  const [samples, setSamples] = React.useState(new Map<string, Sample>())
  const [sort, setSort] = React.useState<SortKey>("default")
  const [batch, setBatch] = React.useState<Batch | null>(null)
  const [queueRevision, setQueueRevision] = React.useState<symbol | null>(null)
  const [queue, setQueue] = React.useState<string[]>([])
  const [cacheFailed, setCacheFailed] = React.useState(false)
  const [now, setNow] = React.useState(Date.now)
  const work = React.useRef<{
    controller: AbortController
    models: string[]
    batch: boolean
    revision: symbol
  } | null>(null)
  React.useEffect(() => {
    if (!id) return
    const timer = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(timer)
  }, [id])
  React.useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    speedApi
      .cache(id, controller.signal)
      .then(({ items }) => {
        if (controller.signal.aborted) return
        setSamples((old) => {
          const next = new Map(old)
          for (const r of items) {
            const age = Date.now() - Date.parse(r.testedAt)
            if (
              draftTests.has(sampleId(r)) ||
              r.providerId !== id ||
              !(age >= -60000 && age <= 1800000) ||
              r.status === "cancelled" ||
              old.has(r.model)
            )
              continue
            const prev = next.get(r.model)
            if (
              !prev ||
              Date.parse(prev.result.testedAt) < Date.parse(r.testedAt)
            )
              next.set(r.model, { result: r, revision: saved, dirty: false })
          }
          return next
        })
      })
      .catch(() => {
        if (!controller.signal.aborted) setCacheFailed(true)
      })
    return () => controller.abort()
  }, [id, saved])
  React.useEffect(() => {
    const node = getActiveRemoteNode()
    function stop() {
      const job = work.current
      work.current = null
      job?.controller.abort()
    }
    node.signal.addEventListener("abort", stop)
    return () => {
      node.signal.removeEventListener("abort", stop)
      stop()
    }
  }, [id])

  function put(result: SpeedResult, model: string) {
    if (result.status === "cancelled") return
    if (config.dirty) {
      draftTests.add(sampleId(result))
      if (draftTests.size > 256)
        draftTests.delete(draftTests.values().next().value!)
    }
    const r = { ...result, model }
    setSamples((prev) => {
      const next = new Map(prev)
      next.delete(model)
      next.set(model, { result: r, revision, dirty: config.dirty })
      if (next.size > 256) next.delete(next.keys().next().value!)
      return next
    })
    setNow(Date.now())
    if (!config.dirty) onResult(r)
  }
  async function single(model: string) {
    if (!id || blocked) return
    const active = work.current
    if (active) {
      if (
        active.revision === revision &&
        !active.batch &&
        !active.models.includes(model)
      ) {
        active.models.push(model)
        setQueue([...active.models])
      }
      return
    }
    const job = {
      controller: new AbortController(),
      models: [model],
      batch: false,
      revision,
    }
    work.current = job
    setQueueRevision(revision)
    setBatch(null)
    // 同一轮使用发起时的配置快照，终止一项不会清空其余单测。
    while (job.models.length && work.current === job) {
      const current = job.models[0]
      job.controller = new AbortController()
      const signal = job.controller.signal
      setQueue([...job.models])
      try {
        const result = await speedApi.single(id, current, config.params, signal)
        if (result.providerId !== id || (current && result.model !== current))
          throw new Error()
        if (!signal.aborted) put(result, current)
      } catch (e) {
        if (!signal.aborted)
          put(
            {
              providerId: id,
              model: current,
              testedAt: new Date().toISOString(),
              mode: "api_stream",
              status: "error",
              errorCode: errorCode(e),
            },
            current
          )
      }
      job.models.shift()
    }
    if (work.current === job) {
      work.current = null
      setQueue([])
    }
  }
  function cancel(model: string) {
    const job = work.current
    if (!job || job.batch) return
    if (job.models[0] === model) job.controller.abort()
    else {
      job.models = job.models.filter((m) => m !== model)
      setQueue([...job.models])
    }
  }
  async function start(selection: string[]) {
    const models = [...new Set(selection)]
    if (
      !id ||
      blocked ||
      work.current ||
      !models.length ||
      models.length > config.limit
    )
      return
    const job = {
      models,
      controller: new AbortController(),
      batch: true,
      revision,
    }
    work.current = job
    let progress: Batch = {
      models,
      state: "running",
      completed: 0,
      succeeded: 0,
      failed: 0,
      dirty: config.dirty,
      revision,
    }
    setBatch(progress)
    try {
      await speedApi.batch(id, models, config.params, job.controller, (r) => {
        if (work.current !== job) return
        put(r, r.model)
        const ttft = metric(r, "ttft")
        progress = {
          ...progress,
          completed: progress.completed + 1,
          succeeded: progress.succeeded + Number(r.status === "ok"),
          failed:
            progress.failed +
            Number(
              r.status !== "ok" &&
                r.status !== "unsupported" &&
                r.status !== "cancelled"
            ),
          fastest:
            ttft && ttft < (metric(progress.fastest, "ttft") ?? Infinity)
              ? r
              : progress.fastest,
        }
        setBatch(progress)
      })
      if (work.current === job) setBatch({ ...progress, state: "done" })
    } catch (e) {
      if (work.current === job)
        setBatch({
          ...progress,
          state: "stopped",
          message: reason(errorCode(e)),
        })
    } finally {
      if (work.current === job) work.current = null
    }
  }
  function stop() {
    if (!work.current?.batch) return
    work.current.controller.abort()
    work.current = null
    setBatch((prev) => prev && { ...prev, state: "stopped" })
  }
  const running = batch?.state === "running"
  const pending = running ? batch.models.slice(batch.completed) : queue
  function current(model: string) {
    const sample = samples.get(model)
    if (
      sample?.revision === revision &&
      now - Date.parse(sample.result.testedAt) <= 3600000
    )
      return sample.result
  }
  return {
    openConnection,
    queueChanged: queue.length > 0 && queueRevision !== revision,
    samples,
    current,
    revision,
    dirty: config.dirty,
    now,
    sort,
    setSort,
    batch,
    hide: () => setBatch(null),
    running,
    pending,
    active: running || queue.length > 0,
    blocked,
    cli,
    limit: config.limit,
    cacheFailed,
    single,
    cancel,
    start,
    stop,
  }
}

export type ModelSpeed = ReturnType<typeof useModelSpeed>
