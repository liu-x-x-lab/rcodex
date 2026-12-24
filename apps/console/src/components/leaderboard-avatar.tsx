import { useEffect, useState } from "react"
import { BotAvatar } from "@/components/bot-avatar"
import { useAccountPresetAvatars } from "@/lib/account-profile-state"
import { loadAvatarBlobUrl, getCachedAvatarBlobUrl } from "@/lib/gateway-api"
import { avatarProxyPath } from "@/lib/leaderboard-settings"
import type { LeaderboardIdentity } from "@/lib/leaderboard-api"
import { cn } from "@/lib/utils"

function Photo({ path }: { path: string }) {
  const [src, setSrc] = useState(() => getCachedAvatarBlobUrl(path))
  useEffect(() => {
    let active = true
    void loadAvatarBlobUrl(path).then((url) => {
      if (active) setSrc(url)
    })
    return () => {
      active = false
    }
  }, [path])
  return src ? (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      className="absolute inset-0 size-full object-cover"
      onError={() => setSrc("")}
    />
  ) : null
}

export function LeaderboardAvatar({
  user,
  top,
}: {
  user: LeaderboardIdentity
  top: boolean
}) {
  const { presets } = useAccountPresetAvatars(user.avatarMode === "preset")
  const preset =
    user.avatarMode === "preset"
      ? presets.find((p) => p.id === user.avatarPresetId)
      : null
  const path =
    user.avatarMode === "custom"
      ? avatarProxyPath(user.avatarHash, user.avatarUrl)
      : ""
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full border border-border bg-muted text-xs font-medium text-muted-foreground",
        top ? "size-8" : "size-7"
      )}
    >
      {preset ? (
        <BotAvatar
          size="md"
          preferStatic
          seed={"account-" + preset.id}
          avatar={{
            mascot: preset.mascot,
            accessory: preset.accessory,
            palette: preset.palette,
            mediaUrl: preset.mediaUrl,
            mediaKind: "image",
          }}
          className="size-full rounded-full"
        />
      ) : (
        <>
          {Array.from(user.displayName.trim())[0] || "?"}
          {path && <Photo key={path} path={path} />}
        </>
      )}
    </span>
  )
}
