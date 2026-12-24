import { useState } from "react"
import {
  MemberError,
  ModelGroupMemberPicker,
  MemberFooter,
} from "./model-group-member-picker"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"
import { useI18n } from "@/lib/i18n"
import { Alert, AlertDescription } from "@/components/ui/alert"

import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ModelPickerPopover } from "@/components/model-picker-popover"

import type { ModelGroupDialogProps } from "@/components/taskbot-model-group-types"
import { modelDraftReady } from "@/components/taskbot-model-group-types"

function DialogError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <Alert variant="destructive" role="alert">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  )
}

export function TaskBotModelGroupDialogs({
  catalog,
  bots,
  onRefresh,
  createOpen,
  setCreateOpen,
  createName,
  setCreateName,
  createDescription,
  setCreateDescription,
  createModel,
  setCreateModel,
  createMembers,
  setCreateMembers,
  saving,
  deleteOpen,
  setDeleteOpen,
  deleting,
  dialogError,
  clearDialogError,
  onCreate,
  onDelete,
  resetCreate,
}: ModelGroupDialogProps) {
  const [step, setStep] = useState("base")
  if (!createOpen && step !== "base") setStep("base")
  const { t } = useI18n()
  function close() {
    if (saving) return
    setCreateOpen(false)
    resetCreate()
    clearDialogError()
    setStep("base")
  }
  return (
    <>
      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!open) close()
        }}
      >
        <DialogContent
          showCloseButton={!saving}
          className="flex h-[min(680px,88dvh)] max-w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(56rem,calc(100%-1.5rem))]"
        >
          <DialogHeader className="h-13 shrink-0 justify-center border-b border-border/60 px-5">
            <DialogTitle>{t("新建模型分组")}</DialogTitle>
          </DialogHeader>
          <MemberError
            message={dialogError}
            onRefresh={onRefresh}
            saving={saving}
          />
          <Tabs
            className="shrink-0 md:hidden"
            value={step}
            onValueChange={(v) => setStep(String(v))}
          >
            <TabsList className="mx-4 mt-3 grid w-[calc(100%-2rem)] grid-cols-2">
              <TabsTrigger disabled={saving} value="base">
                {t("1. 基础与模型")}
              </TabsTrigger>
              <TabsTrigger disabled={saving} value="members">
                {t("2. 选择成员")} ({createMembers.length})
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="flex min-h-0 flex-1">
            <ScrollArea
              className={cn(
                "min-w-0 flex-1 md:flex md:flex-[42] md:border-r md:border-border/50",
                step !== "base" && "hidden"
              )}
            >
              <FieldGroup className="tonal-form gap-4 p-5 [&_[data-slot=model-field]]:border-0 [&_[data-slot=model-field]]:bg-muted/60">
                <Field>
                  <FieldLabel htmlFor="create-model-group-name">
                    名称
                  </FieldLabel>
                  <Input
                    disabled={saving}
                    id="create-model-group-name"
                    value={createName}
                    onChange={(event) => setCreateName(event.target.value)}
                    placeholder="例如：研发主力"
                    maxLength={40}
                    autoFocus
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="create-model-group-description">
                    说明（可选）
                  </FieldLabel>
                  <Input
                    disabled={saving}
                    id="create-model-group-description"
                    value={createDescription}
                    onChange={(event) =>
                      setCreateDescription(event.target.value)
                    }
                    placeholder="用途或职责范围"
                    maxLength={200}
                  />
                </Field>
                <Field>
                  <FieldLabel>模型与推理强度</FieldLabel>
                  <ModelPickerPopover
                    catalog={catalog}
                    value={createModel}
                    onChange={setCreateModel}
                    triggerVariant="field"
                    inlineRuntimeControls
                    showServiceTier={false}
                    disabled={catalog.length === 0 || saving}
                  />
                </Field>
              </FieldGroup>
            </ScrollArea>
            <div
              className={cn(
                "min-h-0 min-w-0 flex-1 flex-col md:flex md:flex-[58]",
                step === "base" ? "hidden" : "flex"
              )}
            >
              {createOpen && (
                <ModelGroupMemberPicker
                  mode="create"
                  bots={bots}
                  ids={createMembers}
                  setIds={setCreateMembers}
                  catalog={catalog}
                  saving={saving}
                />
              )}
            </div>
          </div>
          <MemberFooter
            bots={bots}
            ids={createMembers}
            saving={saving}
            disabled={!createName.trim() || !modelDraftReady(createModel)}
            onCancel={close}
            next={step === "base" ? () => setStep("members") : undefined}
            onSubmit={onCreate}
          />
        </DialogContent>
      </Dialog>

      <ConfirmAlertDialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (!open) clearDialogError()
          setDeleteOpen(open)
        }}
        title="删除模型分组？"
        description="删除后，组内智能体不会被删除，将保留当前模型并转为独立配置。"
        confirmLabel="删除分组"
        pending={deleting}
        onConfirm={onDelete}
        extraContent={<DialogError message={dialogError} />}
      />
    </>
  )
}
