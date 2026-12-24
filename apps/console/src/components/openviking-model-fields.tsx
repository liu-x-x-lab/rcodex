import { useId, useState } from "react"
import { EyeIcon, EyeOffIcon, ShieldCheckIcon } from "lucide-react"
import { useI18n } from "@/lib/i18n"
import {
  applyPreset,
  errors,
  type Draft,
  type Preset,
  type ModelSettings,
} from "@/lib/openviking-model-config"
import { Button } from "./ui/button"
import { Field, FieldLabel, FieldError } from "./ui/field"
import { Input } from "./ui/input"
import { Switch } from "./ui/switch"
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
} from "./ui/select"
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "./ui/accordion"

export function KeyField({
  label,
  value,
  onChange,
  placeholder,
  error,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder: string
  error?: string
}) {
  const { t } = useI18n()
  const id = useId()
  const [show, setShow] = useState(false)
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="relative">
        <Input
          id={id}
          className="pr-10"
          type={show ? "text" : "password"}
          value={value}
          autoComplete="new-password"
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t(show ? "隐藏密钥" : "显示密钥")}
          className="absolute top-1/2 right-1 -translate-y-1/2"
          onClick={() => setShow(!show)}
        >
          {show ? <EyeOffIcon /> : <EyeIcon />}
        </Button>
      </div>
      {error && <FieldError>{error}</FieldError>}
    </Field>
  )
}

function Choice({
  label,
  items,
  value,
  change,
}: {
  label: string
  items: Record<string, string>
  value: string
  change: (v: string) => void
}) {
  const id = useId()
  return (
    <Field className="min-w-0">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select
        items={items}
        value={value}
        onValueChange={(v) => {
          if (v) change(v)
        }}
      >
        <SelectTrigger id={id} className="w-full min-w-0">
          <SelectValue className="truncate" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {Object.entries(items).map(([k, v]) => (
              <SelectItem key={k} value={k}>
                {v}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  )
}

export function ModelFields({
  model,
  providers,
  value: d,
  change,
  dense = false,
}: {
  model: ModelSettings
  providers: Preset[]
  value: Draft
  change: (v: Draft) => void
  dense?: boolean
}) {
  const { t } = useI18n()
  const id = useId()
  const update = (v: Partial<Draft>) => change({ ...d, ...v })
  const bad = errors(d, dense)
  const preset = providers.find((p) => p.providerId === d.providerId)
  const items = {
    __manual__: t("手动填写"),
    ...Object.fromEntries(providers.map((p) => [p.providerId, p.name])),
  }
  const types = {
    ...(model.provider ? { [model.provider]: model.provider } : {}),
    openai: t("OpenAI 兼容"),
    volcengine: t("火山方舟"),
    ...(dense ? {} : { anthropic: "Anthropic" }),
  }
  return (
    <div className="grid min-w-0 gap-3.5">
      <Choice
        label={t("从已有模型商填入")}
        items={items}
        value={d.providerId || "__manual__"}
        change={(v) =>
          change(
            applyPreset(
              d,
              providers.find((p) => p.providerId === v)
            )
          )
        }
      />
      <Field>
        <FieldLabel htmlFor={id + "model"}>{t("模型名称")}</FieldLabel>
        <Input
          id={id + "model"}
          value={d.model}
          maxLength={256}
          onChange={(e) => update({ model: e.target.value })}
        />
        {bad.model && <FieldError>{t("请填写模型名称")}</FieldError>}
        {!!preset?.models.length && (
          <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
            {preset.models.map((m) => (
              <Button
                key={m}
                size="xs"
                variant="ghost"
                className="max-w-full"
                onClick={() => update({ model: m })}
              >
                <span className="truncate">{m}</span>
              </Button>
            ))}
          </div>
        )}
      </Field>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Choice
          label={t("接口类型")}
          items={types}
          value={d.provider}
          change={(provider) => update({ provider })}
        />
        <Field className="min-w-0">
          <FieldLabel htmlFor={id + "base"}>{t("接口地址")}</FieldLabel>
          <Input
            id={id + "base"}
            value={d.apiBase}
            readOnly={!!preset}
            onChange={(e) => update({ apiBase: e.target.value })}
          />
          {bad.apiBase && (
            <FieldError>
              {t("请填写不含凭据或查询参数的 HTTP 或 HTTPS 地址")}
            </FieldError>
          )}
        </Field>
      </div>
      {preset ? (
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/65 px-3 py-1 text-xs">
          <span className="flex min-w-0 items-center gap-2 wrap-anywhere">
            <ShieldCheckIcon className="size-4 shrink-0 text-primary" />
            {t("将使用「{name}」已配置的密钥").replace("{name}", preset.name)}
          </span>
          <Button
            variant="ghost"
            size="xs"
            onClick={() => update({ providerId: "" })}
          >
            {t("改用自定义密钥")}
          </Button>
        </div>
      ) : (
        <KeyField
          label={t("访问密钥")}
          value={d.apiKey}
          onChange={(apiKey) => update({ apiKey })}
          placeholder={
            model.hasApiKey
              ? t("已配置（{mask}），留空保持原密钥").replace(
                  "{mask}",
                  model.apiKeyMasked || "****"
                )
              : t("填写访问密钥")
          }
          error={bad.apiKey ? t("请填写有效的新密钥") : undefined}
        />
      )}
      {dense ? (
        <Field>
          <FieldLabel htmlFor={id + "dim"}>{t("向量维度")}</FieldLabel>
          <Input
            id={id + "dim"}
            className="font-mono tabular-nums"
            type="number"
            min={1}
            max={65536}
            value={d.dimension}
            onChange={(e) => update({ dimension: e.target.value })}
          />
          {bad.dimension && (
            <FieldError>{t("请输入 1 到 65536 的整数")}</FieldError>
          )}
        </Field>
      ) : (
        <Accordion>
          <AccordionItem>
            <AccordionTrigger>
              {t("更多参数（温度 / 深度思考）")}
            </AccordionTrigger>
            <AccordionContent className="grid items-center gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor={id + "temp"}>{t("温度")}</FieldLabel>
                <Input
                  id={id + "temp"}
                  type="number"
                  min={0}
                  max={2}
                  step="any"
                  value={d.temperature}
                  onChange={(e) => update({ temperature: e.target.value })}
                />
                {bad.temperature && (
                  <FieldError>{t("温度范围为 0 到 2")}</FieldError>
                )}
              </Field>
              <Field orientation="horizontal">
                <FieldLabel htmlFor={id + "think"}>{t("深度思考")}</FieldLabel>
                <Switch
                  id={id + "think"}
                  checked={d.thinking}
                  onCheckedChange={(thinking) => update({ thinking })}
                />
              </Field>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
    </div>
  )
}
