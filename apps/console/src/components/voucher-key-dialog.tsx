import * as React from "react"
import { EyeIcon, EyeOffIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { useI18n } from "@/lib/i18n"
import { isVoucherKeyValid, normalizeVoucherKey, VOUCHER_KEY_MAX_LENGTH } from "@/lib/voucher-redeem"

type VoucherKeyFormProps = {
  inline?: boolean
  busy: boolean
  error: string
  onClearError: () => void
  onSubmit: (apiKey: string) => void
}

export function VoucherKeyForm({
  inline,
  busy,
  error,
  onClearError,
  onSubmit,
}: VoucherKeyFormProps) {
  const { t } = useI18n()
  const id = React.useId()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [key, setKey] = React.useState("")
  const [revealed, setRevealed] = React.useState(false)
  const [inputError, setInputError] = React.useState("")
  const message = inputError || error
  const submitButton = (
    <Button type="submit" size={inline ? "sm" : "default"} disabled={busy || Boolean(inputError) || !key.trim()}>
      {busy && <Spinner aria-hidden="true" className="motion-reduce:animate-none" />}
      {t(busy ? "验证中…" : inline ? "一键启用" : "确认")}
    </Button>
  )

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || inputError) return
    const apiKey = normalizeVoucherKey(key)
    if (!apiKey) return
    if (!isVoucherKeyValid(apiKey)) {
      setInputError("请输入有效的体验码或个人 Key")
      inputRef.current?.focus()
      return
    }
    setRevealed(false)
    onSubmit(apiKey)
  }

  function updateKey(value: string) {
    setKey(value)
    setInputError("")
    if (error) onClearError()
  }

  function handlePaste(event: React.ClipboardEvent<HTMLInputElement>) {
    event.preventDefault()
    if (busy) return
    const input = event.currentTarget
    const start = input.selectionStart ?? key.length
    const end = input.selectionEnd ?? start
    const pasted = event.clipboardData.getData("text/plain")
    const next = normalizeVoucherKey(key.slice(0, start) + pasted + key.slice(end))
    if (next.length > VOUCHER_KEY_MAX_LENGTH) {
      setInputError("体验码或 Key 最多 4096 个字符")
      return
    }
    updateKey(next)
  }

  return (
    <form className={inline ? "grid w-full gap-1.5 sm:w-auto" : "grid gap-4"} onSubmit={handleSubmit}>
      <div className={inline ? "flex items-center gap-2" : undefined}>
        <div className={inline ? "relative min-w-0 flex-1 sm:w-56" : "relative"}>
          <label htmlFor={`${id}-key`} className="sr-only">{t("体验码或个人 Key")}</label>
          <Input
            id={`${id}-key`}
            ref={inputRef}
            type={revealed ? "text" : "password"}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={VOUCHER_KEY_MAX_LENGTH}
            value={key}
            readOnly={busy}
            aria-invalid={Boolean(message)}
            aria-describedby={message ? `${id}-error` : undefined}
            placeholder={t("粘贴体验码或个人 Key")}
            className={inline ? "h-8 w-full pr-9 font-mono text-xs" : "pr-9 font-mono"}
            onChange={(event) => updateKey(event.target.value)}
            onPaste={handlePaste}
          />
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="absolute top-0 right-0 h-full"
            disabled={busy}
            aria-label={t(revealed ? "隐藏输入内容" : "显示输入内容")}
            onClick={() => setRevealed(!revealed)}
          >
            {revealed ? <EyeOffIcon aria-hidden="true" /> : <EyeIcon aria-hidden="true" />}
          </Button>
        </div>
        {inline && submitButton}
      </div>
      {message && (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {t(message)}
        </p>
      )}
      {!inline && (
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" disabled={busy} />}>
            {t("取消")}
          </DialogClose>
          {submitButton}
        </DialogFooter>
      )}
    </form>
  )
}

export function VoucherKeyDialog({
  open,
  onOpenChange,
  ...formProps
}: Omit<VoucherKeyFormProps, "inline"> & {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()

  return (
    <Dialog
      open={open}
      disablePointerDismissal={formProps.busy}
      onOpenChange={(nextOpen, details) => {
        if (formProps.busy) details.cancel()
        else onOpenChange(nextOpen)
      }}
    >
      <DialogTrigger render={<Button type="button" size="sm" variant="outline" />}>
        {t("替换 Key")}
      </DialogTrigger>
      <DialogContent className="sm:max-w-[440px]" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("替换 Key")}</DialogTitle>
        </DialogHeader>
        <VoucherKeyForm key={String(open)} {...formProps} />
      </DialogContent>
    </Dialog>
  )
}
