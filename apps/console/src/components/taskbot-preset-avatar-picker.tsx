import { CheckIcon } from "lucide-react"
import { BotAvatar } from "@/components/bot-avatar"
import { cn } from "@/lib/utils"
import type { TaskBotAvatar, TaskBotPresetAvatar } from "@/lib/gateway-api"

/**
 * 内置拟人卡通职能头像库（支持一键切换，选中态高亮且兼容亮/暗双主题）：
 * - 通过 BotAvatar 复用鉴权强缓存 Blob 加载，切换无闪烁；
 * - 独立拆分为子组件，保持 taskbots-view.tsx 体积可控。
 */
export function TaskBotPresetAvatarPicker({
  presets,
  currentAvatar,
  busy = false,
  onSelect,
}: {
  presets: TaskBotPresetAvatar[]
  currentAvatar?: TaskBotAvatar | null
  busy?: boolean
  onSelect: (preset: TaskBotPresetAvatar) => void
}) {
  if (presets.length === 0) return null
  const activeUrl = currentAvatar?.mediaUrl?.trim() || ""

  return (
    <div className="flex flex-col gap-2.5 pt-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-foreground/85">内置拟人职能头像</span>
        <span className="text-[11px] text-muted-foreground">
          {presets.length} 款 · 点击即时应用
        </span>
      </div>
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
        {presets.map((preset) => {
          const isSelected = activeUrl === preset.mediaUrl
          return (
            <button
              key={preset.id}
              type="button"
              disabled={busy}
              onClick={() => onSelect(preset)}
              title={`${preset.name} · ${preset.role}`}
              className={cn(
                "group relative flex flex-col items-center gap-1 rounded-xl border p-1.5 text-center transition-all focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
                isSelected
                  ? "border-primary bg-primary/8 shadow-2xs"
                  : "border-transparent bg-background/60 hover:border-border/80 hover:bg-background",
                busy && "pointer-events-none opacity-60"
              )}
            >
              <div className="relative">
                <BotAvatar
                  avatar={{
                    mascot: preset.mascot,
                    accessory: preset.accessory,
                    palette: preset.palette,
                    mediaUrl: preset.mediaUrl,
                    mediaKind: "image",
                  }}
                  seed={`preset-${preset.id}`}
                  size="lg"
                  preferStatic
                  className={cn(
                    "size-11 rounded-xl transition-transform duration-150 group-hover:scale-[1.03]",
                    isSelected && "ring-2 ring-primary ring-offset-2 ring-offset-background"
                  )}
                />
                {isSelected && (
                  <span className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs">
                    <CheckIcon className="size-2.5 stroke-[3]" />
                  </span>
                )}
              </div>
              <span
                className={cn(
                  "w-full truncate text-[10px] leading-tight",
                  isSelected ? "font-semibold text-primary" : "text-muted-foreground"
                )}
              >
                {preset.name}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
