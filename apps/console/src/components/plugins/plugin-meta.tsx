import {
  BellIcon, BotIcon, ChartNoAxesColumnIcon, ClockIcon, DatabaseIcon, FolderCodeIcon,
  GlobeIcon, LayoutPanelTopIcon, MessageSquareIcon, PackageIcon, PawPrintIcon,
  PlugIcon, ShieldCheckIcon, ShieldIcon, SparklesIcon, TerminalIcon, UsersIcon, type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { IconMeta, MetaText } from "@/components/ui/tag-meta"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { formatPluginCapabilityLabel, isHighRiskPluginCapability } from "@/lib/plugins-helpers"
import { useI18n } from "@/lib/i18n"

type Feature = { label: string; icon: LucideIcon; sensitive?: boolean }
const icons: Record<string, LucideIcon> = {
  workspace: FolderCodeIcon, session: MessageSquareIcon, botgroup: UsersIcon,
  agent: BotIcon, storage: DatabaseIcon, network: GlobeIcon,
  telemetry: ChartNoAxesColumnIcon, ui: BellIcon, hooks: ClockIcon,
}

// 市场摘要只是功能描述。权限与风险等级只读取声明清单。
export function summaryIcon(label: string) {
  if (/命令|command/i.test(label)) return TerminalIcon
  if (/面板|panel/i.test(label)) return LayoutPanelTopIcon
  if (/文件|viewer/i.test(label)) return FolderCodeIcon
  if (/消息|message/i.test(label)) return MessageSquareIcon
  if (/技能|skill/i.test(label)) return SparklesIcon
  if (/桌宠|pet/i.test(label)) return PawPrintIcon
  if (/事件|hook/i.test(label)) return ClockIcon
  return PlugIcon
}

export function TrustIcon({ tier }: { tier: string }) {
  const trusted = tier === "verified" || tier === "builtin"
  const label = tier === "verified" ? "官方认证" : tier === "builtin" ? "内置" : tier === "local" ? "本地开发" : "社区"
  return <IconMeta label={label} tone={trusted ? "success" : "muted"}>
    {trusted ? <ShieldCheckIcon aria-hidden /> : <PackageIcon aria-hidden />}
  </IconMeta>
}

export function PluginFeatures({ permissions = [], allowlist, features }: {
  permissions?: string[]
  allowlist?: string[]
  features: Feature[]
}) {
  const { t } = useI18n()
  const items: Feature[] = [...new Set(permissions)].map((cap) => {
    const key = cap.split(":")[0]
    return {
      label: formatPluginCapabilityLabel(cap, allowlist),
      icon: Object.hasOwn(icons, key) ? icons[key] : ShieldIcon,
      sensitive: isHighRiskPluginCapability(cap),
    }
  })
  items.push(...features)
  items.sort((a,b) => Number(!!b.sensitive) - Number(!!a.sensitive))
  const visible = items.slice(0, 4)
  const rest = items.slice(4)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-0.5">
      {visible.map(({ label, icon: Icon, sensitive }, index) => (
        <IconMeta key={index} label={label} tone={sensitive ? "warning" : "muted"}>
          <Icon aria-hidden />
        </IconMeta>
      ))}
      {rest.length > 0 && (
        <Popover>
          <PopoverTrigger render={<Button type="button" variant="ghost" size="xs" aria-label={t("更多能力")} />}>
            +{rest.length}
          </PopoverTrigger>
          <PopoverContent className="max-h-64 max-w-[85vw] overflow-y-auto">
            {rest.map(({label, icon: Icon, sensitive}, index) => (
              <MetaText key={index} className={sensitive ? "text-warning-foreground" : undefined}>
                <Icon aria-hidden />{t(label)}
              </MetaText>
            ))}
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}
