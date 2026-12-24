import * as React from "react"
import { EyeIcon, EyeOffIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/toast"
import { PluginExternalOriginConfirmDialog } from "@/components/plugins/plugin-confirm-dialogs"
import { GatewayApiError } from "@/lib/gateway-api"
import {
  DISPLAY_MODE_LABELS,
  OPEN_MODE_LABELS,
  PLACEMENT_LABELS,
  resolveAllowedPlacementsForPanel,
  resolvePanelPresentation,
} from "@/lib/plugin-slot-helpers"
import {
  getEffectivePluginUiOverrides,
  saveLocalPluginUiOverrides,
} from "@/lib/plugin-ui-overrides"
import {
  isSecretSettingField,
  normalizePluginSettingOptions,
  notifyUserPluginsChanged,
  pluginsApi,
  type PluginDisplayMode,
  type PluginOpenMode,
  type PluginPlacementWithHidden,
  type PluginSettingField,
  type PluginUiOverride,
  type PluginView,
} from "@/lib/plugins-api"
import { cn } from "@/lib/utils"

interface PluginSettingsDialogProps {
  plugin: PluginView | null
  enableAfterSave?: boolean
  onOpenChange: (open: boolean) => void
  onSaved: (updated: PluginView | undefined, enableAfterSave: boolean) => void | Promise<void>
}

interface FieldDraftState {
  values: Record<string, string | boolean>
  clearSecrets: Record<string, boolean>
  revealedSecrets: Record<string, boolean>
  uiOverrides: Record<string, PluginUiOverride>
}

const DEFAULT_VALUE = "__default__"

function cleanUiOverridesMap(
  raw: Record<string, PluginUiOverride>
): Record<string, PluginUiOverride> {
  const cleaned: Record<string, PluginUiOverride> = {}
  for (const [key, item] of Object.entries(raw)) {
    if (!item || typeof item !== "object") continue
    const next: PluginUiOverride = {}
    if (item.placement) next.placement = item.placement
    if (item.displayMode) next.displayMode = item.displayMode
    if (item.openMode) next.openMode = item.openMode
    if (next.placement || next.displayMode || next.openMode) {
      cleaned[key] = next
    }
  }
  return cleaned
}

function buildInitialDraft(plugin: PluginView): FieldDraftState {
  const values: Record<string, string | boolean> = {}
  for (const field of plugin.settingsSchema ?? []) {
    const raw = plugin.settings?.[field.key]
    if (isSecretSettingField(field)) {
      values[field.key] = ""
    } else if (field.type === "boolean") {
      values[field.key] = typeof raw === "boolean" ? raw : Boolean(field.default)
    } else if (raw !== undefined && raw !== null) {
      values[field.key] = String(raw)
    } else if (field.default !== undefined && field.default !== null) {
      values[field.key] = String(field.default)
    } else {
      values[field.key] = ""
    }
  }
  return {
    values,
    clearSecrets: {},
    revealedSecrets: {},
    uiOverrides: cleanUiOverridesMap(getEffectivePluginUiOverrides(plugin)),
  }
}

export function PluginSettingsDialog({
  plugin,
  enableAfterSave = false,
  onOpenChange,
  onSaved,
}: PluginSettingsDialogProps) {
  const [draft, setDraft] = React.useState<FieldDraftState>({
    values: {},
    clearSecrets: {},
    revealedSecrets: {},
    uiOverrides: {},
  })
  const [initialJson, setInitialJson] = React.useState("")
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const [saving, setSaving] = React.useState(false)
  const [pendingOriginConfirm, setPendingOriginConfirm] = React.useState<{
    values: Record<string, unknown>
    clearSecrets: string[]
    uiOverrides: Record<string, PluginUiOverride>
    origins: string[]
  } | null>(null)

  React.useEffect(() => {
    if (!plugin) return
    const next = buildInitialDraft(plugin)
    setDraft(next)
    setInitialJson(
      JSON.stringify({
        values: next.values,
        clearSecrets: next.clearSecrets,
        uiOverrides: next.uiOverrides,
      })
    )
    setErrors({})
  }, [plugin])

  const schema = plugin?.settingsSchema ?? []
  const panels = plugin?.capabilities?.panels ?? []
  const messageActions = plugin?.capabilities?.messageActions ?? []
  const hasUiSlots = panels.length > 0 || messageActions.length > 0
  const configuredSecrets = React.useMemo(
    () => new Set(plugin?.configuredSecrets ?? []),
    [plugin]
  )

  const currentJson = JSON.stringify({
    values: draft.values,
    clearSecrets: draft.clearSecrets,
    uiOverrides: cleanUiOverridesMap(draft.uiOverrides),
  })
  const dirty = Boolean(plugin) && (currentJson !== initialJson || enableAfterSave)

  function setOverrideField<K extends keyof PluginUiOverride>(
    slotId: string,
    key: K,
    val: PluginUiOverride[K] | undefined
  ) {
    setDraft((prev) => {
      const nextSlot: PluginUiOverride = { ...(prev.uiOverrides[slotId] ?? {}) }
      if (val === undefined) {
        delete nextSlot[key]
      } else {
        nextSlot[key] = val
      }
      const nextMap = { ...prev.uiOverrides }
      if (nextSlot.placement || nextSlot.displayMode || nextSlot.openMode) {
        nextMap[slotId] = nextSlot
      } else {
        delete nextMap[slotId]
      }
      return { ...prev, uiOverrides: nextMap }
    })
  }

  function setFieldValue(key: string, val: string | boolean) {
    setDraft((prev) => ({
      ...prev,
      values: { ...prev.values, [key]: val },
    }))
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev }
        delete next[key]
        return next
      })
    }
  }

  function validate(fields: PluginSettingField[]): boolean {
    const nextErrors: Record<string, string> = {}
    for (const field of fields) {
      const secret = isSecretSettingField(field)
      const val = draft.values[field.key]
      if (secret) {
        const hasExisting = configuredSecrets.has(field.key) && !draft.clearSecrets[field.key]
        const inputStr = typeof val === "string" ? val.trim() : ""
        if (field.required && !inputStr && !hasExisting) {
          nextErrors[field.key] = `请填写${field.label}`
        }
        continue
      }

      if (field.type === "boolean") continue

      const strVal = typeof val === "string" ? val.trim() : ""
      if (field.required && !strVal) {
        nextErrors[field.key] = `请填写${field.label}`
        continue
      }

      if (field.type === "number" && strVal) {
        const num = Number(strVal)
        if (!Number.isFinite(num)) {
          nextErrors[field.key] = "请输入有效数字"
        } else if (field.min !== undefined && num < field.min) {
          nextErrors[field.key] = `不能小于 ${field.min}`
        } else if (field.max !== undefined && num > field.max) {
          nextErrors[field.key] = `不能大于 ${field.max}`
        }
      }
    }
    setErrors(nextErrors)
    return Object.keys(nextErrors).length === 0
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!plugin || saving) return
    if (!validate(schema)) return

    const valuesPayload: Record<string, unknown> = {}
    const clearSecretsList: string[] = []

    for (const field of schema) {
      const secret = isSecretSettingField(field)
      const raw = draft.values[field.key]
      if (secret) {
        if (draft.clearSecrets[field.key]) {
          clearSecretsList.push(field.key)
        } else if (typeof raw === "string" && raw.trim() !== "") {
          valuesPayload[field.key] = raw.trim()
        }
        continue
      }

      if (field.type === "boolean") {
        valuesPayload[field.key] = Boolean(raw)
      } else if (field.type === "number") {
        const str = typeof raw === "string" ? raw.trim() : ""
        if (str !== "") {
          valuesPayload[field.key] = Number(str)
        }
      } else {
        valuesPayload[field.key] = typeof raw === "string" ? raw.trim() : ""
      }
    }

    const cleanedOverrides = cleanUiOverridesMap(draft.uiOverrides)

    setSaving(true)
    try {
      if (hasUiSlots) {
        saveLocalPluginUiOverrides(plugin.id, cleanedOverrides)
      }
      const resp = await pluginsApi.updateSettings(
        plugin.id,
        valuesPayload,
        clearSecretsList,
        false,
        hasUiSlots ? cleanedOverrides : undefined
      )
      notifyUserPluginsChanged()
      if (!enableAfterSave) {
        toast.add({
          title: plugin.enabled ? "设置已保存并立即生效" : "插件设置已保存",
          type: "success",
        })
      }
      onOpenChange(false)
      await onSaved(resp.plugin, enableAfterSave)
    } catch (error) {
      if (
        error instanceof GatewayApiError &&
        error.status === 409 &&
        error.code === "plugin_permission_confirm_required"
      ) {
        const origins = Array.isArray(error.details?.externalOrigins)
          ? error.details.externalOrigins.filter((item): item is string => typeof item === "string")
          : []
        setPendingOriginConfirm({
          values: valuesPayload,
          clearSecrets: clearSecretsList,
          uiOverrides: cleanedOverrides,
          origins,
        })
        return
      }
      const msg = error instanceof Error ? error.message : "请检查填写内容后重试"
      toast.add({ title: "保存配置失败", description: msg, type: "error" })
    } finally {
      setSaving(false)
    }
  }

  async function handleConfirmExternalSave() {
    if (!plugin || !pendingOriginConfirm || saving) return
    setSaving(true)
    try {
      const resp = await pluginsApi.updateSettings(
        plugin.id,
        pendingOriginConfirm.values,
        pendingOriginConfirm.clearSecrets,
        true,
        hasUiSlots ? pendingOriginConfirm.uiOverrides : undefined
      )
      notifyUserPluginsChanged()
      setPendingOriginConfirm(null)
      if (!enableAfterSave) {
        toast.add({
          title: plugin.enabled ? "设置已保存并立即生效" : "插件设置已保存",
          type: "success",
        })
      }
      onOpenChange(false)
      await onSaved(resp.plugin, enableAfterSave)
    } catch (error) {
      const msg = error instanceof Error ? error.message : "请检查填写内容后重试"
      toast.add({ title: "保存配置失败", description: msg, type: "error" })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={Boolean(plugin)}
      onOpenChange={(next) => {
        if (saving) return
        if (!next) onOpenChange(false)
      }}
    >
      <DialogContent showCloseButton={!saving} className="tonal-form bg-background max-h-[88vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>设置「{plugin?.name || plugin?.id}」</DialogTitle>
          <DialogDescription>
            {enableAfterSave
              ? "补齐必填参数后将自动保存并启用插件。"
              : "保存后立即生效。"}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-4">
          {hasUiSlots && (
            <div className="flex flex-col gap-3">
              {schema.length > 0 && (
                <div className="text-xs font-medium text-foreground">界面展示</div>
              )}
              {panels.map((panel) => {
                const resolved = resolvePanelPresentation(panel)
                const cur = draft.uiOverrides[panel.id] ?? {}
                const allowed = resolveAllowedPlacementsForPanel(panel)
                const placementOptions: Array<{ value: string; label: string }> = [
                  {
                    value: DEFAULT_VALUE,
                    label: `跟随插件默认（${PLACEMENT_LABELS[resolved.defaultPlacement]}）`,
                  },
                  ...allowed.map((id) => ({ value: id, label: PLACEMENT_LABELS[id] })),
                  { value: "hidden", label: PLACEMENT_LABELS.hidden },
                ]
                const showEntryHeader = panels.length + messageActions.length > 1

                return (
                  <div
                    key={panel.id}
                    className="flex flex-col gap-3 rounded-xl tonal-surface p-3"
                  >
                    {showEntryHeader && (
                      <div className="text-xs font-medium text-foreground">
                        {panel.title || panel.id}
                      </div>
                    )}

                    <Field>
                      <FieldLabel>显示位置</FieldLabel>
                      <Select
                        value={cur.placement ?? DEFAULT_VALUE}
                        items={placementOptions}
                        disabled={saving}
                        onValueChange={(next) => {
                          setOverrideField(
                            panel.id,
                            "placement",
                            !next || next === DEFAULT_VALUE
                              ? undefined
                              : (next as PluginPlacementWithHidden)
                          )
                        }}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {placementOptions.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>

                    <Field>
                      <FieldLabel>入口样式</FieldLabel>
                      <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
                        {[
                          { value: undefined, label: "跟随默认" },
                          { value: "icon-only" as PluginDisplayMode, label: DISPLAY_MODE_LABELS["icon-only"] },
                          { value: "icon-label" as PluginDisplayMode, label: DISPLAY_MODE_LABELS["icon-label"] },
                        ].map((opt) => {
                          const selected = (cur.displayMode ?? undefined) === opt.value
                          return (
                            <button
                              key={opt.value ?? "default"}
                              type="button"
                              disabled={saving}
                              onClick={() => setOverrideField(panel.id, "displayMode", opt.value)}
                              className={cn(
                                "h-7 cursor-pointer rounded-md px-2 text-xs transition-colors",
                                selected
                                  ? "bg-primary font-medium text-primary-foreground"
                                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
                              )}
                            >
                              {opt.label}
                            </button>
                          )
                        })}
                      </div>
                    </Field>

                    <Field>
                      <FieldLabel>打开方式</FieldLabel>
                      <div className="grid grid-cols-5 gap-1 rounded-lg bg-muted p-1">
                        {[
                          { value: undefined, label: "默认" },
                          { value: "drawer" as PluginOpenMode, label: OPEN_MODE_LABELS.drawer },
                          { value: "modal" as PluginOpenMode, label: OPEN_MODE_LABELS.modal },
                          { value: "page" as PluginOpenMode, label: OPEN_MODE_LABELS.page },
                          { value: "popover" as PluginOpenMode, label: OPEN_MODE_LABELS.popover },
                        ].map((opt) => {
                          const selected = (cur.openMode ?? undefined) === opt.value
                          return (
                            <button
                              key={opt.value ?? "default"}
                              type="button"
                              disabled={saving}
                              onClick={() => setOverrideField(panel.id, "openMode", opt.value)}
                              className={cn(
                                "h-7 cursor-pointer rounded-md px-1 text-[11px] transition-colors",
                                selected
                                  ? "bg-primary font-medium text-primary-foreground"
                                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
                              )}
                            >
                              {opt.label}
                            </button>
                          )
                        })}
                      </div>
                    </Field>
                  </div>
                )
              })}

              {messageActions.map((action) => {
                const slotKey = `action:${action.id}`
                const cur = draft.uiOverrides[slotKey] ?? {}
                const showEntryHeader = panels.length + messageActions.length > 1
                const actionPlacementOptions = [
                  { value: DEFAULT_VALUE, label: `跟随插件默认（${PLACEMENT_LABELS["message.actions"]}）` },
                  { value: "message.actions", label: PLACEMENT_LABELS["message.actions"] },
                  { value: "hidden", label: PLACEMENT_LABELS.hidden },
                ]
                return (
                  <div
                    key={slotKey}
                    className="flex flex-col gap-3 rounded-xl tonal-surface p-3"
                  >
                    {showEntryHeader && (
                      <div className="text-xs font-medium text-foreground">
                        {action.title || action.id}
                      </div>
                    )}
                    <Field>
                      <FieldLabel>显示位置</FieldLabel>
                      <Select
                        value={cur.placement ?? DEFAULT_VALUE}
                        items={actionPlacementOptions}
                        disabled={saving}
                        onValueChange={(next) => {
                          setOverrideField(
                            slotKey,
                            "placement",
                            !next || next === DEFAULT_VALUE
                              ? undefined
                              : (next as PluginPlacementWithHidden)
                          )
                        }}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {actionPlacementOptions.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field>
                      <FieldLabel>入口样式</FieldLabel>
                      <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
                        {[
                          { value: undefined, label: "跟随默认" },
                          { value: "icon-only" as PluginDisplayMode, label: DISPLAY_MODE_LABELS["icon-only"] },
                          { value: "icon-label" as PluginDisplayMode, label: DISPLAY_MODE_LABELS["icon-label"] },
                        ].map((opt) => {
                          const selected = (cur.displayMode ?? undefined) === opt.value
                          return (
                            <button
                              key={opt.value ?? "default"}
                              type="button"
                              disabled={saving}
                              onClick={() => setOverrideField(slotKey, "displayMode", opt.value)}
                              className={cn(
                                "h-7 cursor-pointer rounded-md px-2 text-xs transition-colors",
                                selected
                                  ? "bg-primary font-medium text-primary-foreground"
                                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
                              )}
                            >
                              {opt.label}
                            </button>
                          )
                        })}
                      </div>
                    </Field>
                  </div>
                )
              })}
            </div>
          )}

          {schema.length > 0 && (
            <FieldGroup className="gap-3.5">
            {schema.map((field) => {
              const secret = isSecretSettingField(field)
              const fieldId = `plugin-setting-${field.key}`

              if (secret) {
                const isConfigured = configuredSecrets.has(field.key)
                const clearing = Boolean(draft.clearSecrets[field.key])
                const revealed = Boolean(draft.revealedSecrets[field.key])
                return (
                  <Field key={field.key}>
                    <div className="flex items-center justify-between gap-2">
                      <FieldLabel htmlFor={fieldId}>
                        <span>{field.label}</span>
                        {field.required && <span className="text-destructive">*</span>}
                      </FieldLabel>
                      <span className="text-[11px] text-muted-foreground">
                        {isConfigured ? "已配置" : "未配置"}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Input
                        id={fieldId}
                        type={revealed ? "text" : "password"}
                        autoComplete="new-password"
                        disabled={saving || clearing}
                        value={typeof draft.values[field.key] === "string" ? (draft.values[field.key] as string) : ""}
                        onChange={(e) => setFieldValue(field.key, e.target.value)}
                        placeholder={
                          isConfigured
                            ? "留空保持不变，输入新值可覆盖"
                            : field.placeholder || "请输入密钥"
                        }
                        className="font-mono text-xs"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={saving || clearing}
                        aria-label={revealed ? "隐藏密钥" : "显示密钥"}
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            revealedSecrets: {
                              ...prev.revealedSecrets,
                              [field.key]: !revealed,
                            },
                          }))
                        }
                      >
                        {revealed ? (
                          <EyeOffIcon className="size-3.5" />
                        ) : (
                          <EyeIcon className="size-3.5" />
                        )}
                      </Button>
                    </div>
                    {isConfigured && (
                      <Label className="mt-1 inline-flex cursor-pointer items-center gap-2 text-xs font-normal text-muted-foreground">
                        <Checkbox
                          checked={clearing}
                          disabled={saving}
                          onCheckedChange={(checked) => {
                            setDraft((prev) => ({
                              ...prev,
                              clearSecrets: { ...prev.clearSecrets, [field.key]: checked },
                              values: checked
                                ? { ...prev.values, [field.key]: "" }
                                : prev.values,
                            }))
                          }}
                        />
                        <span>保存时清除已保存密钥</span>
                      </Label>
                    )}
                    {field.description && <FieldDescription>{field.description}</FieldDescription>}
                    <FieldError>{errors[field.key]}</FieldError>
                  </Field>
                )
              }

              if (field.type === "boolean") {
                const checked = Boolean(draft.values[field.key])
                return (
                  <Field key={field.key}>
                    <Label
                      htmlFor={fieldId}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs font-medium"
                    >
                      <span>{field.label}</span>
                      <Switch
                        id={fieldId}
                        size="sm"
                        checked={checked}
                        disabled={saving}
                        onCheckedChange={(next) => setFieldValue(field.key, next)}
                      />
                    </Label>
                    {field.description && <FieldDescription>{field.description}</FieldDescription>}
                  </Field>
                )
              }

              if (field.type === "enum") {
                const options = normalizePluginSettingOptions(field.options)
                const currentVal =
                  typeof draft.values[field.key] === "string"
                    ? (draft.values[field.key] as string)
                    : ""
                return (
                  <Field key={field.key}>
                    <FieldLabel htmlFor={fieldId}>
                      <span>{field.label}</span>
                      {field.required && <span className="text-destructive">*</span>}
                    </FieldLabel>
                    <Select
                      id={fieldId}
                      value={currentVal || null}
                      items={options}
                      disabled={saving}
                      onValueChange={(next) => setFieldValue(field.key, next ?? "")}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder={field.placeholder || "请选择"} />
                      </SelectTrigger>
                      <SelectContent>
                        {options.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {field.description && <FieldDescription>{field.description}</FieldDescription>}
                    <FieldError>{errors[field.key]}</FieldError>
                  </Field>
                )
              }

              const inputVal =
                typeof draft.values[field.key] === "string"
                  ? (draft.values[field.key] as string)
                  : ""
              return (
                <Field key={field.key}>
                  <FieldLabel htmlFor={fieldId}>
                    <span>{field.label}</span>
                    {field.required && <span className="text-destructive">*</span>}
                  </FieldLabel>
                  <Input
                    id={fieldId}
                    type={field.type === "number" ? "number" : "text"}
                    min={field.type === "number" ? field.min : undefined}
                    max={field.type === "number" ? field.max : undefined}
                    step={field.type === "number" ? field.step : undefined}
                    disabled={saving}
                    value={inputVal}
                    onChange={(e) => setFieldValue(field.key, e.target.value)}
                    placeholder={field.placeholder}
                  />
                  {field.description && <FieldDescription>{field.description}</FieldDescription>}
                  <FieldError>{errors[field.key]}</FieldError>
                </Field>
              )
            })}
            </FieldGroup>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button type="submit" disabled={saving || !dirty}>
              {saving && <Spinner data-icon="inline-start" />}
              {enableAfterSave ? "保存并启用" : "保存配置"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>

      <PluginExternalOriginConfirmDialog
        open={Boolean(pendingOriginConfirm)}
        pluginName={plugin?.name || plugin?.id || ""}
        externalOrigins={pendingOriginConfirm?.origins ?? []}
        pending={saving}
        onOpenChange={(next) => {
          if (!next) setPendingOriginConfirm(null)
        }}
        onConfirm={handleConfirmExternalSave}
      />
    </Dialog>
  )
}
