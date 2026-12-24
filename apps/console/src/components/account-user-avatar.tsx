import * as React from "react"
import { cn } from "@/lib/utils"
import { BotAvatar } from "@/components/bot-avatar"
import { RcLogoAvatar } from "@/components/rc-logo-avatar"
import {
  getCachedAvatarBlobUrl,
  loadAvatarBlobUrl,
  type TaskBotAvatar,
} from "@/lib/gateway-api"
import {
  getEffectiveDisplayName,
  resolveAccountAvatarMediaUrl,
  useAccountPresetAvatars,
  useAccountProfile,
} from "@/lib/account-profile-state"

const SIZE_MAP = {
  xs: "size-5 rounded-md",
  sm: "size-6 rounded-md",
  md: "size-8 rounded-lg",
  lg: "size-10 rounded-xl",
  xl: "size-16 rounded-2xl",
} as const

export interface AccountUserAvatarProps {
  size?: keyof typeof SIZE_MAP
  className?: string
  title?: string
}

/**
 * 当前登录账号统一头像组件：
 * - custom 模式走鉴权 Blob 缓存拉取 /account/avatar/:username，加载期间或失败自动回退品牌头像；
 * - preset 模式复用 BotAvatar 拟人形象（支持静态预览与内置图像资源）；
 * - default 或旧版 Gateway 未配置时保持原 rC Logo 头像。
 */
export function AccountUserAvatar({
  size = "md",
  className,
  title,
}: AccountUserAvatarProps) {
  const { profile, displayName } = useAccountProfile()
  const resolvedTitle = title || getEffectiveDisplayName(profile) || displayName
  const mediaUrl = resolveAccountAvatarMediaUrl(profile)
  const isPreset = profile?.avatarMode === "preset"
  const isCustom = profile?.avatarMode === "custom"
  const { presets } = useAccountPresetAvatars(isPreset)

  const matchedPreset = React.useMemo(() => {
    if (!isPreset) return undefined
    const targetId = profile?.avatarPresetId?.trim()
    if (!targetId) return undefined
    return presets.find((p) => p.id === targetId)
  }, [isPreset, presets, profile?.avatarPresetId])

  const [customBlobUrl, setCustomBlobUrl] = React.useState(() =>
    isCustom && mediaUrl ? getCachedAvatarBlobUrl(mediaUrl) : ""
  )
  const [customLoaded, setCustomLoaded] = React.useState(() =>
    Boolean(isCustom && mediaUrl && getCachedAvatarBlobUrl(mediaUrl))
  )

  React.useEffect(() => {
    if (!isCustom || !mediaUrl) {
      setCustomBlobUrl("")
      setCustomLoaded(false)
      return
    }
    const cached = getCachedAvatarBlobUrl(mediaUrl)
    if (cached) {
      setCustomBlobUrl(cached)
      setCustomLoaded(true)
      return
    }
    let active = true
    let retryTimer: number | undefined
    const attemptLoad = (allowRetry: boolean) => {
      void loadAvatarBlobUrl(mediaUrl).then((url) => {
        if (!active) return
        if (url) {
          setCustomBlobUrl(url)
          return
        }
        if (allowRetry) {
          retryTimer = window.setTimeout(() => attemptLoad(false), 2500)
        }
      })
    }
    attemptLoad(true)
    return () => {
      active = false
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer)
      }
    }
  }, [isCustom, mediaUrl])

  if (isPreset && (matchedPreset || mediaUrl)) {
    const presetAvatar: TaskBotAvatar = matchedPreset
      ? {
          mascot: matchedPreset.mascot,
          accessory: matchedPreset.accessory,
          palette: matchedPreset.palette,
          mediaUrl: mediaUrl || matchedPreset.mediaUrl,
          mediaKind: "image",
        }
      : {
          mascot: "bot",
          accessory: "none",
          palette: "ocean",
          mediaUrl,
          mediaKind: "image",
        }
    return (
      <BotAvatar
        avatar={presetAvatar}
        seed={`account-${profile?.avatarPresetId || profile?.username || "admin"}`}
        size={size}
        preferStatic
        title={resolvedTitle}
        className={className}
      />
    )
  }

  if (isCustom && mediaUrl) {
    return (
      <span
        title={resolvedTitle}
        aria-label={resolvedTitle}
        className={cn(
          "relative inline-flex shrink-0 items-center justify-center overflow-hidden select-none",
          SIZE_MAP[size],
          className
        )}
      >
        <RcLogoAvatar size={size} title={resolvedTitle} className="size-full" />
        {customBlobUrl && (
          <img
            src={customBlobUrl}
            alt={resolvedTitle}
            decoding="async"
            onLoad={() => setCustomLoaded(true)}
            onError={() => setCustomLoaded(false)}
            className={cn(
              "pointer-events-none absolute inset-0 size-full object-cover transition-opacity duration-150",
              customLoaded ? "opacity-100" : "opacity-0"
            )}
          />
        )}
      </span>
    )
  }

  return <RcLogoAvatar size={size} title={resolvedTitle} className={className} />
}
