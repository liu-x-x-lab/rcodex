import * as React from "react"
import {
  CheckIcon,
  LanguagesIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  SlidersIcon,
  SunIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { SidebarMenuButton } from "@/components/ui/sidebar"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useI18n } from "@/lib/i18n"
import { THEME_ACCENT_OPTIONS, useTheme, type ThemeMode } from "@/lib/theme"
import {
  deriveCustomAccentTokens,
  normalizeCustomAccentHex,
} from "@/lib/theme-color-utils"
import { cn } from "@/lib/utils"

const MODE_OPTIONS: ReadonlyArray<{
  id: ThemeMode
  label: string
  icon: React.ComponentType<{ className?: string }>
}> = [
  { id: "light", label: "浅色", icon: SunIcon },
  { id: "dark", label: "暗色", icon: MoonIcon },
  { id: "system", label: "跟随系统", icon: MonitorIcon },
]

/** 左侧栏快捷偏好浮层：统一收纳外观模式、主题色、提示音与界面语言，为导轨降噪。 */
export function PreferencesPopover({
  soundEnabled,
  onToggleSound,
  showQuotaBar,
  onToggleQuotaBar,
}: {
  soundEnabled: boolean
  onToggleSound: () => void
  showQuotaBar: boolean
  onToggleQuotaBar: () => void
}) {
  const { mode, resolved, accent, customAccent, setMode, setAccent, setCustomAccent } = useTheme()
  const { isEnglish, setLocale } = useI18n()
  const [open, setOpen] = React.useState(false)
  const [hexDraft, setHexDraft] = React.useState(customAccent)
  const colorInputRef = React.useRef<HTMLInputElement | null>(null)

  React.useEffect(() => {
    setHexDraft(customAccent)
  }, [customAccent])

  const customPreview = React.useMemo(
    () => deriveCustomAccentTokens(customAccent, resolved),
    [customAccent, resolved]
  )

  function commitHexDraft() {
    const normalized = normalizeCustomAccentHex(hexDraft)
    if (normalized) {
      setCustomAccent(normalized)
      setHexDraft(normalized)
    } else {
      setHexDraft(customAccent)
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <SidebarMenuButton tooltip="外观偏好" isActive={open}>
            <SlidersIcon />
            <span className="truncate group-data-[collapsible=icon]:hidden">外观偏好</span>
          </SidebarMenuButton>
        }
      />
      <PopoverContent side="right" align="end" sideOffset={10} className="w-72 p-3">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">外观模式</span>
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              aria-label="外观模式"
              className="w-full"
              value={[mode]}
              onValueChange={(nextValues) => {
                const next = nextValues[0] as ThemeMode | undefined
                if (next) setMode(next)
              }}
            >
              {MODE_OPTIONS.map((opt) => {
                const Icon = opt.icon
                return (
                  <ToggleGroupItem
                    key={opt.id}
                    value={opt.id}
                    className="flex-1 whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground"
                  >
                    <Icon className="size-3.5 shrink-0" />
                    <span>{opt.label}</span>
                  </ToggleGroupItem>
                )
              })}
            </ToggleGroup>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">主题色</span>
            <div className="grid grid-cols-6 gap-1">
              {THEME_ACCENT_OPTIONS.map((opt) => {
                const active = accent === opt.id
                const darkSwatch = resolved === "dark" ? opt.darkSwatch : undefined
                return (
                  <button
                    key={opt.id}
                    type="button"
                    title={opt.label}
                    aria-label={`主题色：${opt.label}`}
                    aria-pressed={active}
                    onClick={() => setAccent(opt.id)}
                    className={cn(
                      "flex flex-col items-center gap-1 rounded-lg py-1.5 transition-colors hover:bg-muted/70",
                      active && "bg-muted"
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-5 items-center justify-center rounded-full shadow-xs transition-transform",
                        darkSwatch ? "text-background" : "text-white",
                        active && "ring-2 ring-ring ring-offset-2 ring-offset-popover"
                      )}
                      style={{ backgroundColor: darkSwatch ?? opt.swatch }}
                    >
                      {active && <CheckIcon className="size-3 stroke-[2.5]" />}
                    </span>
                    <span className="text-[10px] leading-none text-muted-foreground">
                      {opt.label.slice(-2)}
                    </span>
                  </button>
                )
              })}

              <button
                type="button"
                title="自定义"
                aria-label="主题色：自定义"
                aria-pressed={accent === "custom"}
                onClick={() => {
                  if (accent === "custom") {
                    colorInputRef.current?.click()
                  } else {
                    setAccent("custom")
                  }
                }}
                className={cn(
                  "flex flex-col items-center gap-1 rounded-lg py-1.5 transition-colors hover:bg-muted/70",
                  accent === "custom" && "bg-muted"
                )}
              >
                <span
                  className={cn(
                    "flex size-5 items-center justify-center rounded-full shadow-xs transition-transform",
                    accent === "custom" && "ring-2 ring-ring ring-offset-2 ring-offset-popover"
                  )}
                  style={
                    accent === "custom"
                      ? {
                          backgroundColor: customPreview.primary,
                          color: customPreview.primaryForeground,
                        }
                      : {
                          background:
                            "conic-gradient(from 90deg, #D94E2A, #F59E0B, #10B981, #3B82F6, #8B5CF6, #D94E2A)",
                          color: "#FFFFFF",
                        }
                  }
                >
                  {accent === "custom" ? (
                    <CheckIcon className="size-3 stroke-[2.5]" />
                  ) : (
                    <PaletteIcon className="size-3 drop-shadow-xs" />
                  )}
                </span>
                <span className="text-[10px] leading-none text-muted-foreground">自定义</span>
              </button>
            </div>

            {accent === "custom" && (
              <div className="flex items-center gap-2 rounded-lg bg-muted/55 p-1.5">
                <label
                  className="relative flex size-7 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-md border border-border/70 shadow-2xs"
                  style={{ backgroundColor: customAccent }}
                  title="选择自定义主题色"
                >
                  <input
                    ref={colorInputRef}
                    type="color"
                    value={customAccent}
                    aria-label="选择自定义主题色"
                    onChange={(e) => setCustomAccent(e.target.value)}
                    className="absolute inset-0 size-full cursor-pointer opacity-0"
                  />
                </label>
                <Input
                  value={hexDraft}
                  onChange={(e) => {
                    const next = e.target.value
                    setHexDraft(next)
                    const normalized = normalizeCustomAccentHex(next)
                    if (normalized && next.trim().replace(/^#/, "").length === 6) {
                      setCustomAccent(normalized)
                    }
                  }}
                  onBlur={commitHexDraft}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      commitHexDraft()
                    }
                  }}
                  maxLength={7}
                  spellCheck={false}
                  aria-label="输入十六进制色值"
                  placeholder="#D94E2A"
                  className="h-7 flex-1 bg-background font-mono text-xs uppercase"
                />
              </div>
            )}
          </div>

          <Label
            htmlFor="pref-sound"
            className="w-full cursor-pointer justify-between gap-2 border-t border-border/60 pt-2.5 text-xs font-medium"
          >
            <span className="flex items-center gap-1.5">
              {soundEnabled ? (
                <Volume2Icon className="size-3.5 text-muted-foreground" />
              ) : (
                <VolumeXIcon className="size-3.5 text-muted-foreground" />
              )}
              <span>提示音</span>
            </span>
            <Switch
              id="pref-sound"
              size="sm"
              checked={soundEnabled}
              onCheckedChange={() => onToggleSound()}
            />
          </Label>

          <Label
            htmlFor="pref-quota-bar"
            className="w-full cursor-pointer justify-between gap-2 border-t border-border/60 pt-2.5 text-xs font-medium"
          >
            <span>底部额度栏</span>
            <Switch
              id="pref-quota-bar"
              size="sm"
              checked={showQuotaBar}
              onCheckedChange={onToggleQuotaBar}
            />
          </Label>

          <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
            <span className="flex items-center gap-1.5 text-xs font-medium">
              <LanguagesIcon className="size-3.5 text-muted-foreground" />
              <span>语言</span>
            </span>
            <ToggleGroup
              variant="outline"
              size="sm"
              spacing={0}
              aria-label="语言"
              value={[isEnglish ? "en" : "zh"]}
              onValueChange={(nextValues) => {
                const next = nextValues[0]
                if (next === "zh" || next === "en") setLocale(next)
              }}
            >
              <ToggleGroupItem
                value="zh"
                data-i18n-ignore="true"
                className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground"
              >
                中文
              </ToggleGroupItem>
              <ToggleGroupItem
                value="en"
                className="whitespace-nowrap text-xs text-muted-foreground aria-pressed:text-foreground"
              >
                EN
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
