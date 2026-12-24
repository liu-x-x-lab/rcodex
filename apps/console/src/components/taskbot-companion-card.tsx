import * as React from "react"
import { ChevronRightIcon } from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import { cn } from "@/lib/utils"
import {
  getCachedAvatarBlobUrl,
  loadAvatarBlobUrl,
  type TargetScheduleSummary,
  type TaskBot,
  type TaskBotAvatar,
  type TaskBotAvatarStateKey,
  type TaskBotAvatarStateMedia,
  type TaskBotHeartbeatState,
  type TaskBotLiveActivity,
} from "@/lib/gateway-api"

export interface AvatarStateMeta {
  key: TaskBotAvatarStateKey
  label: string
  shortLabel: string
  dotClass: string
  motionClass: string
  pulse?: boolean
}

export const AVATAR_STATE_ORDER: TaskBotAvatarStateKey[] = [
  "idle",
  "warming",
  "thinking",
  "working",
  "patrolling",
  "resting",
  "waiting",
  "celebrating",
  "error",
]

export const AVATAR_STATE_META: Record<TaskBotAvatarStateKey, AvatarStateMeta> = {
  idle: {
    key: "idle",
    label: "待机中",
    shortLabel: "待机",
    dotClass: "bg-success",
    motionClass: "rc-bot-motion-idle",
  },
  warming: {
    key: "warming",
    label: "预热就位",
    shortLabel: "预热",
    dotClass: "bg-orange-500",
    motionClass: "rc-bot-motion-warming",
    pulse: true,
  },
  thinking: {
    key: "thinking",
    label: "思考推理",
    shortLabel: "思考",
    dotClass: "bg-violet-500",
    motionClass: "rc-bot-motion-thinking",
    pulse: true,
  },
  working: {
    key: "working",
    label: "专注干活",
    shortLabel: "干活",
    dotClass: "bg-info",
    motionClass: "rc-bot-motion-working",
    pulse: true,
  },
  patrolling: {
    key: "patrolling",
    label: "主动巡检",
    shortLabel: "巡检",
    dotClass: "bg-teal-500",
    motionClass: "rc-bot-motion-patrolling",
    pulse: true,
  },
  resting: {
    key: "resting",
    label: "休息打盹",
    shortLabel: "休息",
    dotClass: "bg-muted-foreground/60",
    motionClass: "rc-bot-motion-resting",
  },
  waiting: {
    key: "waiting",
    label: "等你确认",
    shortLabel: "待确认",
    dotClass: "bg-warning",
    motionClass: "rc-bot-motion-idle",
    pulse: true,
  },
  celebrating: {
    key: "celebrating",
    label: "刚刚完工",
    shortLabel: "完工",
    dotClass: "bg-success",
    motionClass: "rc-bot-motion-celebrating",
  },
  error: {
    key: "error",
    label: "执行异常",
    shortLabel: "异常",
    dotClass: "bg-destructive",
    motionClass: "",
  },
}

const FALLBACK_CHAINS: Record<TaskBotAvatarStateKey, TaskBotAvatarStateKey[]> = {
  idle: ["idle"],
  warming: ["warming", "thinking", "working", "idle"],
  thinking: ["thinking", "working", "idle"],
  working: ["working", "thinking", "idle"],
  patrolling: ["patrolling", "working", "idle"],
  resting: ["resting", "idle"],
  waiting: ["waiting", "idle"],
  celebrating: ["celebrating", "idle"],
  error: ["error", "waiting", "idle"],
}

/** 根据状态回退链解析当前应展示的受管媒体；未配置任何状态图时回退到主头像。 */
export function resolveAvatarMediaForState(
  avatar: TaskBotAvatar | undefined,
  state: TaskBotAvatarStateKey
): TaskBotAvatarStateMedia | null {
  const states = avatar?.states
  if (states) {
    for (const candidate of FALLBACK_CHAINS[state]) {
      const entry = states[candidate]
      if (entry?.mediaUrl) {
        return entry
      }
    }
  }
  if (avatar?.mediaUrl) {
    return {
      mediaUrl: avatar.mediaUrl,
      mediaKind: avatar.mediaKind === "video" ? "video" : "image",
      ...(avatar.posterUrl ? { posterUrl: avatar.posterUrl } : {}),
    }
  }
  return null
}

/** 基于小助手现有实时运行态推导当前动作状态（零额外大模型调用）。 */
export function deriveTaskBotAvatarState(input: {
  threadStatus?: string
  liveActivity?: TaskBotLiveActivity | null
  pendingCount: number
  heartbeatState?: TaskBotHeartbeatState
  scheduleSummary?: TargetScheduleSummary
  justSentAt?: number
  lastCompletedAt?: number
  lastInteractionAt?: number
  nowMs: number
}): { state: TaskBotAvatarStateKey; detail?: string } {
  const {
    threadStatus,
    liveActivity,
    pendingCount,
    heartbeatState,
    scheduleSummary,
    justSentAt,
    lastCompletedAt,
    lastInteractionAt,
    nowMs,
  } = input

  if (threadStatus === "waiting_approval" || pendingCount > 0) {
    return {
      state: "waiting",
      detail: pendingCount > 0 ? `${pendingCount} 项方案待确认` : "等待权限确认",
    }
  }

  if (heartbeatState?.running || liveActivity?.kind === "heartbeat") {
    return { state: "patrolling", detail: liveActivity?.label || "正在按清单巡检" }
  }

  if (liveActivity) {
    if (liveActivity.kind === "schedule") {
      return { state: "working", detail: liveActivity.label || "定时任务执行中" }
    }
    if (liveActivity.status === "queued" || liveActivity.status === "queued_execute") {
      return { state: "warming", detail: liveActivity.label || "排队准备中" }
    }
    if (justSentAt && nowMs - justSentAt < 2_500 && (!liveActivity.steps || liveActivity.steps.length === 0)) {
      return { state: "warming", detail: "准备上下文中…" }
    }
    const activePlanStep = liveActivity.plan?.steps?.find(
      (s) => s.status === "inProgress" || s.status === "in_progress"
    )
    const latestStep = liveActivity.steps?.[liveActivity.steps.length - 1]
    if (
      activePlanStep ||
      latestStep?.kind === "command" ||
      latestStep?.kind === "file" ||
      latestStep?.kind === "tool" ||
      liveActivity.kind === "task"
    ) {
      return { state: "working", detail: activePlanStep?.step || liveActivity.label }
    }
    return { state: "thinking", detail: liveActivity.label || "正在思考回复…" }
  }

  if ((scheduleSummary?.runningCount ?? 0) > 0) {
    return { state: "working", detail: "定时任务运行中" }
  }

  if (threadStatus === "running") {
    if (justSentAt && nowMs - justSentAt < 2_500) {
      return { state: "warming", detail: "正在唤醒…" }
    }
    return { state: "thinking", detail: "正在思考回复…" }
  }

  if (threadStatus === "error") {
    return { state: "error", detail: "上轮执行出错" }
  }

  if (lastCompletedAt && nowMs - lastCompletedAt < 6_000) {
    return { state: "celebrating", detail: "本轮任务已完成" }
  }

  if (lastInteractionAt && nowMs - lastInteractionAt >= 5 * 60_000) {
    return { state: "resting" }
  }

  return { state: "idle" }
}

/**
 * 可复用的动态状态头像画布：
 * - 双层淡入淡出过渡，避免状态切换瞬间白屏闪烁；
 * - 支持静态图 / GIF / 动画 WebP / MP4 / WebM；页面切后台自动暂停视频省电。
 */
export function AnimatedStateAvatarSurface({
  bot,
  state,
  active = true,
  sizeClass = "size-32",
}: {
  bot: Pick<TaskBot, "id" | "avatar">
  state: TaskBotAvatarStateKey
  active?: boolean
  sizeClass?: string
}) {
  const media = React.useMemo(
    () => resolveAvatarMediaForState(bot.avatar, state),
    [bot.avatar, state]
  )
  const [resolvedUrl, setResolvedUrl] = React.useState<string>(() =>
    media?.mediaUrl ? getCachedAvatarBlobUrl(media.mediaUrl) : ""
  )
  const [posterUrl, setPosterUrl] = React.useState<string>(() =>
    media?.posterUrl ? getCachedAvatarBlobUrl(media.posterUrl) : ""
  )
  const [prevLayer, setPrevLayer] = React.useState<{
    url: string
    kind: "image" | "video"
  } | null>(null)
  const currentRef = React.useRef<{ url: string; kind: "image" | "video" } | null>(null)
  const videoRef = React.useRef<HTMLVideoElement | null>(null)

  React.useEffect(() => {
    let alive = true
    if (!media?.mediaUrl) {
      setResolvedUrl("")
      setPosterUrl("")
      currentRef.current = null
      return
    }
    const cached = getCachedAvatarBlobUrl(media.mediaUrl)
    const applyNext = (nextUrl: string) => {
      if (!alive) return
      const prev = currentRef.current
      if (prev && prev.url && prev.url !== nextUrl) {
        setPrevLayer(prev)
        window.setTimeout(() => {
          setPrevLayer((p) => (p?.url === prev.url ? null : p))
        }, 320)
      }
      currentRef.current = { url: nextUrl, kind: media.mediaKind }
      setResolvedUrl(nextUrl)
    }

    if (cached) {
      applyNext(cached)
    } else {
      void loadAvatarBlobUrl(media.mediaUrl).then((url) => {
        if (url) applyNext(url)
      })
    }

    if (media.posterUrl) {
      const cachedPoster = getCachedAvatarBlobUrl(media.posterUrl)
      if (cachedPoster) {
        setPosterUrl(cachedPoster)
      } else {
        void loadAvatarBlobUrl(media.posterUrl).then((url) => {
          if (alive && url) setPosterUrl(url)
        })
      }
    } else {
      setPosterUrl("")
    }

    return () => {
      alive = false
    }
  }, [media?.mediaUrl, media?.mediaKind, media?.posterUrl])

  // 页面切到后台或组件失活时暂停视频播放，节省 GPU/CPU
  React.useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const syncPlayback = () => {
      if (!active || document.hidden) {
        video.pause()
      } else {
        void video.play().catch(() => undefined)
      }
    }
    syncPlayback()
    document.addEventListener("visibilitychange", syncPlayback)
    return () => document.removeEventListener("visibilitychange", syncPlayback)
  }, [active, resolvedUrl])

  const meta = AVATAR_STATE_META[state]

  return (
    <div
      className={cn(
        "relative flex items-center justify-center overflow-hidden rounded-2xl bg-muted transition-colors duration-300",
        sizeClass
      )}
    >
      {prevLayer && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-300">
          {prevLayer.kind === "video" ? (
            <video src={prevLayer.url} muted playsInline className="size-full object-cover" />
          ) : (
            <img src={prevLayer.url} alt="" className="size-full object-cover" />
          )}
        </div>
      )}

      {media && resolvedUrl ? (
        media.mediaKind === "video" ? (
          <video
            ref={videoRef}
            key={resolvedUrl}
            src={resolvedUrl}
            poster={posterUrl || undefined}
            autoPlay
            loop
            muted
            playsInline
            className="size-full object-cover transition-opacity duration-300"
          />
        ) : (
          <img
            key={resolvedUrl}
            src={resolvedUrl}
            alt={meta.label}
            className={cn(
              "size-full object-cover transition-opacity duration-300",
              meta.motionClass
            )}
          />
        )
      ) : (
        <div className={cn("flex items-center justify-center", meta.motionClass)}>
          <BotAvatar avatar={bot.avatar} seed={bot.id} size="xl" />
        </div>
      )}
    </div>
  )
}

/**
 * 小助手右上角紧凑伴随头像与状态卡：
 * - 不占整栏空间，自然悬浮在宽屏聊天留白区；
 * - 上方为动态头像（124x124），下方紧跟 1 行状态胶囊与极简动作文字；
 * - 内置 1.5s 防抖避免工具快切导致闪烁，支持一键收起。
 */
export function TaskBotCompanionCard({
  bot,
  active = true,
  threadStatus,
  liveActivity,
  pendingCount,
  heartbeatState,
  scheduleSummary,
  justSentAt,
  lastCompletedAt,
  lastInteractionAt,
}: {
  bot: TaskBot
  active?: boolean
  threadStatus?: string
  liveActivity?: TaskBotLiveActivity | null
  pendingCount: number
  heartbeatState?: TaskBotHeartbeatState
  scheduleSummary?: TargetScheduleSummary
  justSentAt?: number
  lastCompletedAt?: number
  lastInteractionAt?: number
}) {
  const [collapsed, setCollapsed] = React.useState(false)
  const [nowMs, setNowMs] = React.useState(() => Date.now())

  // 每 3 秒轻推一次时钟，用于自动从 warming -> thinking、celebrating -> idle、idle -> resting
  React.useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 3000)
    return () => window.clearInterval(timer)
  }, [active])

  const derived = React.useMemo(
    () =>
      deriveTaskBotAvatarState({
        threadStatus,
        liveActivity,
        pendingCount,
        heartbeatState,
        scheduleSummary,
        justSentAt,
        lastCompletedAt,
        lastInteractionAt,
        nowMs,
      }),
    [
      threadStatus,
      liveActivity,
      pendingCount,
      heartbeatState,
      scheduleSummary,
      justSentAt,
      lastCompletedAt,
      lastInteractionAt,
      nowMs,
    ]
  )

  // 状态防抖：紧急态（waiting/error/warming/patrolling）立即响应，普通态最少停留 1.5s 防抖动
  const [displayState, setDisplayState] = React.useState<TaskBotAvatarStateKey>(derived.state)
  const lastSwitchRef = React.useRef<number>(0)

  React.useEffect(() => {
    if (derived.state === displayState) return
    const immediate =
      derived.state === "waiting" ||
      derived.state === "error" ||
      derived.state === "warming" ||
      derived.state === "patrolling"
    const elapsed = Date.now() - lastSwitchRef.current
    if (immediate || elapsed >= 1500) {
      lastSwitchRef.current = Date.now()
      setDisplayState(derived.state)
      return
    }
    const wait = Math.max(200, 1500 - elapsed)
    const timer = window.setTimeout(() => {
      lastSwitchRef.current = Date.now()
      setDisplayState(derived.state)
    }, wait)
    return () => window.clearTimeout(timer)
  }, [derived.state, displayState])

  // 切换小助手时立即同步状态，不残留上一个小助手的防抖态
  React.useEffect(() => {
    lastSwitchRef.current = 0
    setDisplayState(derived.state)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot.id])

  const meta = AVATAR_STATE_META[displayState]

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={() => setCollapsed(false)}
        className="hidden xl:inline-flex absolute top-3.5 right-4 z-10 items-center gap-1.5 rounded-full tonal-surface px-2.5 py-1 text-xs font-medium transition-colors hover:bg-accent"
        title="展开智能体状态头像"
      >
        <span
          className={cn(
            "size-2 rounded-full",
            meta.dotClass,
            meta.pulse && "animate-pulse"
          )}
        />
        <span>{meta.label}</span>
      </button>
    )
  }

  return (
    <div className="group/companion hidden xl:flex absolute top-3.5 right-4 z-10 w-[144px] flex-col items-center gap-2 rounded-2xl tonal-surface p-2.5">
      <button
        type="button"
        onClick={() => setCollapsed(true)}
        aria-label="收起状态头像"
        title="收起"
        className="absolute top-1.5 right-1.5 z-10 inline-flex size-5 items-center justify-center rounded-md text-muted-foreground/70 opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover/companion:opacity-100"
      >
        <ChevronRightIcon className="size-3.5" />
      </button>

      <AnimatedStateAvatarSurface
        bot={bot}
        state={displayState}
        active={active}
        sizeClass="size-[122px]"
      />

      <div className="flex w-full flex-col items-center gap-0.5 text-center">
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              meta.dotClass,
              meta.pulse && "animate-pulse"
            )}
          />
          <span>{meta.label}</span>
        </div>
        {derived.detail && (
          <span
            className="w-full truncate px-1 text-[10px] text-muted-foreground"
            title={derived.detail}
          >
            {derived.detail}
          </span>
        )}
      </div>
    </div>
  )
}
