import { useState } from "react"
import { Switch } from "@/components/ui/switch"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import type { BotGroup, TaskBotGroupDispatchPolicy } from "@/lib/gateway-api"
import { useI18n } from "@/lib/i18n"

export function policyDraft(policy?: TaskBotGroupDispatchPolicy) {
  const autoCallback = policy?.autoCallback !== false
  return {
    enabled: policy?.enabled === true,
    allowedGroupIds: [...new Set(policy?.allowedGroupIds)].slice(0, 20),
    autoCallback,
    wakeSourceBot: autoCallback && policy?.wakeSourceBot !== false,
  }
}

export function DispatchPolicyEditor({
  groups,
  value,
  onChange,
}: {
  groups: BotGroup[]
  value: ReturnType<typeof policyDraft>
  onChange: (value: ReturnType<typeof policyDraft>) => void
}) {
  const { t } = useI18n()
  const [query, setQuery] = useState("")
  const ids = value.allowedGroupIds
  const options = [
    ...groups,
    ...ids
      .filter((id) => !groups.some((g) => g.id === id))
      .map((id) => ({ id, name: t("不可用协作群"), enabled: false })),
  ]
  const toggle = (
    label: string,
    checked: boolean,
    change: (next: boolean) => void
  ) => (
    <label className="flex min-h-11 items-center justify-between gap-2">
      {label}
      <Switch checked={checked} onCheckedChange={change} />
    </label>
  )
  return (
    <section className="space-y-2 text-sm">
      <h2 className="font-semibold">{t("协作群直投")}</h2>
      <div className="rounded-xl bg-card px-5 py-1">
        {toggle(t("协作群直投授权"), value.enabled, (enabled) =>
          onChange({ ...value, enabled })
        )}
        {value.enabled && (
          <>
            <div className="space-y-2 py-2">
              {t("免确认白名单群")} ({ids.length}/20)
              {options.length > 6 && (
                <Input
                  value={query}
                  placeholder={t("搜索协作群")}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
              <div className="max-h-56 overflow-y-auto">
                {options
                  .filter((g) =>
                    g.name
                      .toLowerCase()
                      .includes(
                        options.length > 6 ? query.trim().toLowerCase() : ""
                      )
                  )
                  .map((g) => {
                    const selected = ids.includes(g.id)
                    return (
                      <label
                        key={g.id}
                        className="flex min-h-11 items-center gap-2"
                      >
                        <Checkbox
                          checked={selected}
                          disabled={
                            !selected &&
                            (ids.length >= 20 || g.enabled === false)
                          }
                          onCheckedChange={(checked) =>
                            onChange({
                              ...value,
                              allowedGroupIds: checked
                                ? [...ids, g.id]
                                : ids.filter((id) => id !== g.id),
                            })
                          }
                        />
                        <span className="truncate" data-i18n-ignore="true">
                          {g.name}
                        </span>
                        {g.enabled === false && t("已停用")}
                      </label>
                    )
                  })}
              </div>
              {!ids.length && (
                <p role="status">{t("请至少选 1 个群，否则仍需确认")}</p>
              )}
            </div>
            {toggle(
              t("直投后自动回传结果"),
              value.autoCallback,
              (autoCallback) =>
                onChange({
                  ...value,
                  autoCallback,
                  wakeSourceBot: autoCallback,
                })
            )}
            {value.autoCallback &&
              toggle(
                t("回传后自动唤醒继续"),
                value.wakeSourceBot,
                (wakeSourceBot) => onChange({ ...value, wakeSourceBot })
              )}
          </>
        )}
      </div>
    </section>
  )
}
