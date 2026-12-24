import * as React from "react"
import { cn } from "@/lib/utils"
import {
  getCachedAvatarBlobUrl,
  loadAvatarBlobUrl,
  type TaskBotAvatar,
} from "@/lib/gateway-api"

const PALETTES = [
  { id: "coral", bgStart: "#FFF1EB", bgEnd: "#FFD8C9", primary: "#F06543", accent: "#C94326", cheek: "#FF9F87" },
  { id: "ocean", bgStart: "#EAF4FF", bgEnd: "#C8E2FF", primary: "#2563EB", accent: "#1D4ED8", cheek: "#7DB3FF" },
  { id: "iris", bgStart: "#F3EEFF", bgEnd: "#DFD1FF", primary: "#7C3AED", accent: "#5B21B6", cheek: "#C4A7FF" },
  { id: "moss", bgStart: "#EBF9F0", bgEnd: "#C6F0D5", primary: "#16A34A", accent: "#15803D", cheek: "#7CE0A0" },
  { id: "amber", bgStart: "#FFF8E6", bgEnd: "#FDE4A6", primary: "#D97706", accent: "#B45309", cheek: "#FBBF24" },
  { id: "rose", bgStart: "#FFF0F5", bgEnd: "#FFD0E0", primary: "#E11D48", accent: "#BE123C", cheek: "#FB7185" },
  { id: "cyan", bgStart: "#E9FAFD", bgEnd: "#C2F0F8", primary: "#0891B2", accent: "#0E7490", cheek: "#67E8F9" },
  { id: "slate", bgStart: "#F1F5F9", bgEnd: "#CBD5E1", primary: "#475569", accent: "#334155", cheek: "#94A3B8" },
] as const

const MASCOT_IDS = ["coral", "orca", "fox", "owl", "octo", "cat", "bot", "sprout"] as const
const ACCESSORY_IDS = ["hardhat", "headset", "visor", "spark", "antenna", "none"] as const

function stableHash(seed: string): number {
  let h = 2166136261
  for (const ch of seed || "taskbot") {
    h ^= ch.codePointAt(0) || 0
    h = Math.imul(h, 16777619) >>> 0
  }
  return h >>> 0
}

function MascotPaths({
  mascot,
  p,
}: {
  mascot: string
  p: (typeof PALETTES)[number]
}) {
  switch (mascot) {
    case "orca":
      return (
        <>
          <path d="M14 38 C14 23 23 16 33 16 C44 16 51 24 51 37 C51 47 44 52 32 52 C20 52 14 47 14 38 Z" fill="#1E293B" />
          <path d="M18 42 C22 36 28 34 33 34 C40 34 45 37 47 43 C44 49 39 51 32 51 C24 51 19 48 18 42 Z" fill="#FFFFFF" />
          <ellipse cx="22" cy="30" rx="4.2" ry="2.4" transform="rotate(-18 22 30)" fill="#FFFFFF" />
          <ellipse cx="42" cy="30" rx="4.2" ry="2.4" transform="rotate(18 42 30)" fill="#FFFFFF" />
          <circle cx="25.5" cy="34.5" r="2.1" fill="#0F172A" />
          <circle cx="38.5" cy="34.5" r="2.1" fill="#0F172A" />
          <circle cx="26.2" cy="33.8" r="0.7" fill="#FFFFFF" />
          <circle cx="39.2" cy="33.8" r="0.7" fill="#FFFFFF" />
          <path d="M29 40 Q32 42.8 35 40" fill="none" stroke="#1E293B" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )
    case "fox":
      return (
        <>
          <path d="M16 18 L26 24 L18 32 Z" fill={p.primary} />
          <path d="M48 18 L38 24 L46 32 Z" fill={p.primary} />
          <path d="M18 21 L24 25 L19.5 29 Z" fill="#FFF7ED" />
          <path d="M46 21 L40 25 L44.5 29 Z" fill="#FFF7ED" />
          <path d="M16 36 C16 25 23 21 32 21 C41 21 48 25 48 36 C48 46 40 52 32 52 C24 52 16 46 16 36 Z" fill={p.primary} />
          <path d="M19 41 C22 36 27 35 32 39 C37 35 42 36 45 41 C42 48 37 51 32 51 C27 51 22 48 19 41 Z" fill="#FFFFFF" />
          <circle cx="25.5" cy="35" r="2.2" fill="#1E293B" />
          <circle cx="38.5" cy="35" r="2.2" fill="#1E293B" />
          <path d="M30 40 L34 40 L32 42.5 Z" fill="#1E293B" />
        </>
      )
    case "owl":
      return (
        <>
          <path d="M18 22 L24 26 L20 30 Z" fill={p.accent} />
          <path d="M46 22 L40 26 L44 30 Z" fill={p.accent} />
          <rect x="16" y="21" width="32" height="31" rx="15" fill={p.primary} />
          <circle cx="25.5" cy="34" r="6.2" fill="#FFFFFF" />
          <circle cx="38.5" cy="34" r="6.2" fill="#FFFFFF" />
          <circle cx="25.5" cy="34" r="2.8" fill="#1E293B" />
          <circle cx="38.5" cy="34" r="2.8" fill="#1E293B" />
          <circle cx="26.5" cy="33" r="0.9" fill="#FFFFFF" />
          <circle cx="39.5" cy="33" r="0.9" fill="#FFFFFF" />
          <path d="M29.5 39 L34.5 39 L32 43.5 Z" fill="#F59E0B" />
        </>
      )
    case "octo":
      return (
        <>
          <path d="M17 34 C17 22 23 18 32 18 C41 18 47 22 47 34 C47 41 44 45 40 46 L42 52 C38 52 36 49 35 47 L32 52 L29 47 C28 49 26 52 22 52 L24 46 C20 45 17 41 17 34 Z" fill={p.primary} />
          <circle cx="25.5" cy="33" r="2.4" fill="#1E293B" />
          <circle cx="38.5" cy="33" r="2.4" fill="#1E293B" />
          <circle cx="26.3" cy="32.2" r="0.8" fill="#FFFFFF" />
          <circle cx="39.3" cy="32.2" r="0.8" fill="#FFFFFF" />
          <ellipse cx="21" cy="37.5" rx="2.6" ry="1.5" fill={p.cheek} />
          <ellipse cx="43" cy="37.5" rx="2.6" ry="1.5" fill={p.cheek} />
          <path d="M29 38.5 Q32 41.5 35 38.5" fill="none" stroke="#1E293B" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )
    case "cat":
      return (
        <>
          <path d="M18 19 L26 24 L18 30 Z" fill={p.primary} />
          <path d="M46 19 L38 24 L46 30 Z" fill={p.primary} />
          <rect x="16" y="23" width="32" height="28" rx="13" fill={p.primary} />
          <rect x="21" y="29" width="22" height="13" rx="6.5" fill="#1E293B" />
          <circle cx="27" cy="35.5" r="2.2" fill="#38BDF8" />
          <circle cx="37" cy="35.5" r="2.2" fill="#38BDF8" />
          <path d="M30 44.5 Q32 46.5 34 44.5" fill="none" stroke="#FFFFFF" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )
    case "bot":
      return (
        <>
          <rect x="15" y="22" width="34" height="28" rx="10" fill={p.primary} />
          <rect x="11" y="31" width="4" height="10" rx="2" fill={p.accent} />
          <rect x="49" y="31" width="4" height="10" rx="2" fill={p.accent} />
          <rect x="20" y="28" width="24" height="14" rx="5" fill="#0F172A" />
          <rect x="24" y="33" width="5" height="4" rx="1.5" fill="#7DD3FC" />
          <rect x="35" y="33" width="5" height="4" rx="1.5" fill="#7DD3FC" />
          <rect x="27" y="45" width="10" height="2.2" rx="1.1" fill="#FFFFFF" opacity="0.85" />
        </>
      )
    case "sprout":
      return (
        <>
          <path d="M32 22 C32 14 25 11 21 15 C24 19 28 21 32 22 Z" fill="#16A34A" />
          <path d="M32 22 C33 13 40 11 43 15 C40 19 36 21 32 22 Z" fill="#22C55E" />
          <circle cx="32" cy="37" r="15" fill={p.primary} />
          <circle cx="26.5" cy="35.5" r="2.2" fill="#1E293B" />
          <circle cx="37.5" cy="35.5" r="2.2" fill="#1E293B" />
          <ellipse cx="22" cy="39.5" rx="2.5" ry="1.5" fill={p.cheek} />
          <ellipse cx="42" cy="39.5" rx="2.5" ry="1.5" fill={p.cheek} />
          <path d="M29 40.5 Q32 43.2 35 40.5" fill="none" stroke="#1E293B" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )
    default:
      return (
        <>
          <path d="M18 35 C18 24 23 19 32 19 C41 19 46 24 46 35 C46 46 41 51 32 51 C23 51 18 46 18 35 Z" fill={p.primary} />
          <circle cx="17.5" cy="32" r="4.2" fill={p.primary} />
          <circle cx="46.5" cy="32" r="4.2" fill={p.primary} />
          <circle cx="26" cy="35" r="2.3" fill="#1E293B" />
          <circle cx="38" cy="35" r="2.3" fill="#1E293B" />
          <circle cx="26.8" cy="34.2" r="0.8" fill="#FFFFFF" />
          <circle cx="38.8" cy="34.2" r="0.8" fill="#FFFFFF" />
          <ellipse cx="22" cy="39" rx="2.7" ry="1.5" fill={p.cheek} />
          <ellipse cx="42" cy="39" rx="2.7" ry="1.5" fill={p.cheek} />
          <path d="M29 40.2 Q32 43.2 35 40.2" fill="none" stroke="#1E293B" strokeWidth="1.8" strokeLinecap="round" />
        </>
      )
  }
}

function AccessoryPaths({ accessory }: { accessory: string }) {
  switch (accessory) {
    case "hardhat":
      return (
        <>
          <path d="M18 22 C18 13.5 24 9.5 32 9.5 C40 9.5 46 13.5 46 22 Z" fill="#FACC15" stroke="#CA8A04" strokeWidth="1.4" />
          <rect x="29.5" y="9.5" width="5" height="11.5" rx="2" fill="#FEF08A" />
          <rect x="15" y="20.5" width="34" height="3.6" rx="1.8" fill="#EAB308" stroke="#CA8A04" strokeWidth="1.1" />
        </>
      )
    case "headset":
      return (
        <>
          <path d="M15 33 C15 17 22 12 32 12 C42 12 49 17 49 33" fill="none" stroke="#334155" strokeWidth="3" strokeLinecap="round" />
          <rect x="11.5" y="29" width="5" height="10" rx="2.5" fill="#0F172A" />
          <rect x="47.5" y="29" width="5" height="10" rx="2.5" fill="#0F172A" />
          <path d="M49 38 Q48 45 38 45" fill="none" stroke="#334155" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="37" cy="45" r="2" fill="#38BDF8" />
        </>
      )
    case "visor":
      return (
        <>
          <rect x="18" y="30" width="28" height="9" rx="4.5" fill="#0EA5E9" fillOpacity="0.32" stroke="#0284C7" strokeWidth="1.6" />
          <line x1="22" y1="33" x2="29" y2="33" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" opacity="0.8" />
        </>
      )
    case "spark":
      return (
        <>
          <path d="M48 9 L49.8 13.2 L54 15 L49.8 16.8 L48 21 L46.2 16.8 L42 15 L46.2 13.2 Z" fill="#F59E0B" />
          <circle cx="15" cy="14" r="2.2" fill="#F59E0B" opacity="0.85" />
        </>
      )
    case "antenna":
      return (
        <>
          <line x1="32" y1="19" x2="32" y2="10" stroke="#475569" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="32" cy="9" r="3.4" fill="#38BDF8" stroke="#0284C7" strokeWidth="1.2" />
        </>
      )
    default:
      return null
  }
}

const SIZE_MAP = {
  xs: "size-5 rounded-md",
  sm: "size-6 rounded-md",
  md: "size-8 rounded-lg",
  lg: "size-10 rounded-xl",
  xl: "size-16 rounded-2xl",
} as const

export interface BotAvatarProps {
  avatar?: TaskBotAvatar | null
  seed: string
  size?: keyof typeof SIZE_MAP
  preferStatic?: boolean
  className?: string
  title?: string
}

/** 统一小助手与 BOT 群成员头像：无多余白圈，支持鉴权图片/GIF/MP4 循环播放与平滑回退。 */
export function BotAvatar({
  avatar,
  seed,
  size = "md",
  preferStatic = false,
  className,
  title,
}: BotAvatarProps) {
  const hash = stableHash(seed)
  const mascot = MASCOT_IDS.includes(avatar?.mascot as (typeof MASCOT_IDS)[number])
    ? (avatar?.mascot as string)
    : MASCOT_IDS[hash % MASCOT_IDS.length]
  const accessory = ACCESSORY_IDS.includes(avatar?.accessory as (typeof ACCESSORY_IDS)[number])
    ? (avatar?.accessory as string)
    : ACCESSORY_IDS[(hash >>> 4) % ACCESSORY_IDS.length]
  const palette =
    PALETTES.find((item) => item.id === avatar?.palette) ??
    PALETTES[(hash >>> 8) % PALETTES.length]

  const isVideo =
    avatar?.mediaKind === "video" || Boolean(avatar?.mediaUrl && /\.(mp4|webm)$/.test(avatar.mediaUrl))
  const targetMediaPath =
    isVideo && preferStatic && avatar?.posterUrl ? avatar.posterUrl : avatar?.mediaUrl || ""
  const renderAsVideo = Boolean(isVideo && !(preferStatic && avatar?.posterUrl) && targetMediaPath)
  const posterPath = renderAsVideo ? avatar?.posterUrl || "" : ""

  const [mediaSrc, setMediaSrc] = React.useState(() => getCachedAvatarBlobUrl(targetMediaPath))
  const [posterSrc, setPosterSrc] = React.useState(() => getCachedAvatarBlobUrl(posterPath))
  const [loaded, setLoaded] = React.useState(Boolean(getCachedAvatarBlobUrl(targetMediaPath)))
  const videoRef = React.useRef<HTMLVideoElement | null>(null)

  React.useEffect(() => {
    let active = true
    const cached = getCachedAvatarBlobUrl(targetMediaPath)
    if (cached) {
      setMediaSrc(cached)
      setLoaded(true)
    } else {
      setMediaSrc("")
      setLoaded(false)
      if (targetMediaPath) {
        loadAvatarBlobUrl(targetMediaPath).then((url) => {
          if (active && url) setMediaSrc(url)
        })
      }
    }
    if (posterPath) {
      const cachedPoster = getCachedAvatarBlobUrl(posterPath)
      if (cachedPoster) {
        setPosterSrc(cachedPoster)
      } else {
        loadAvatarBlobUrl(posterPath).then((url) => {
          if (active && url) setPosterSrc(url)
        })
      }
    } else {
      setPosterSrc("")
    }
    return () => {
      active = false
    }
  }, [targetMediaPath, posterPath])

  React.useEffect(() => {
    const el = videoRef.current
    if (!el || !mediaSrc) return
    el.muted = true
    el.defaultMuted = true
    el.loop = true
    el.playsInline = true
    el.play().catch(() => {})
  }, [mediaSrc])

  return (
    <span
      title={title}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden select-none",
        SIZE_MAP[size],
        className
      )}
      style={{
        background: `linear-gradient(135deg, ${palette.bgStart}, ${palette.bgEnd})`,
      }}
    >
      <svg
        viewBox="0 0 64 64"
        className={cn("size-full transition-opacity duration-150", loaded && "opacity-0")}
        aria-hidden="true"
      >
        <MascotPaths mascot={mascot} p={palette} />
        <AccessoryPaths accessory={accessory} />
      </svg>

      {mediaSrc &&
        (renderAsVideo ? (
          <video
            ref={videoRef}
            src={mediaSrc}
            poster={posterSrc || undefined}
            autoPlay
            loop
            muted
            playsInline
            preload="auto"
            onLoadedData={() => setLoaded(true)}
            onCanPlay={() => setLoaded(true)}
            onError={() => setLoaded(false)}
            className={cn(
              "pointer-events-none absolute inset-0 size-full object-cover transition-opacity duration-150",
              loaded ? "opacity-100" : "opacity-0"
            )}
          />
        ) : (
          <img
            src={mediaSrc}
            alt=""
            decoding="async"
            onLoad={() => setLoaded(true)}
            onError={() => setLoaded(false)}
            className={cn(
              "pointer-events-none absolute inset-0 size-full object-cover transition-opacity duration-150",
              loaded ? "opacity-100" : "opacity-0"
            )}
          />
        ))}
    </span>
  )
}
