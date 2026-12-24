import * as React from "react"
import { UploadIcon } from "lucide-react"
import { ConfirmAlertDialog } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Spinner } from "@/components/ui/spinner"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/toast"
import {
  SKILL_ID_PATTERN,
  skillCenterApi,
  slugifySkillId,
  type SkillCenterSkillView,
} from "@/lib/skill-center-api"

export type SkillEditorMode = "create" | "edit" | "import"

interface SkillEditorDrawerProps {
  open: boolean
  mode: SkillEditorMode
  skill: SkillCenterSkillView | null
  onOpenChange: (open: boolean) => void
  onSaved: (item: SkillCenterSkillView) => void
}

const DEFAULT_SKILL_TEMPLATE = `---
name: my-skill
description: 
---

# 指令说明

`

export function SkillEditorDrawer({
  open,
  mode,
  skill,
  onOpenChange,
  onSaved,
}: SkillEditorDrawerProps) {
  const [importSource, setImportSource] = React.useState<"markdown" | "git">("markdown")
  const [name, setName] = React.useState("")
  const [skillId, setSkillId] = React.useState("")
  const [idEdited, setIdEdited] = React.useState(false)
  const [description, setDescription] = React.useState("")
  const [markdown, setMarkdown] = React.useState(DEFAULT_SKILL_TEMPLATE)
  const [repoUrl, setRepoUrl] = React.useState("")
  const [gitRef, setGitRef] = React.useState("")
  const [subdir, setSubdir] = React.useState("")
  const [error, setError] = React.useState("")
  const [saving, setSaving] = React.useState(false)
  const [confirmDiscardOpen, setConfirmDiscardOpen] = React.useState(false)
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)
  const [initialSnapshot, setInitialSnapshot] = React.useState("")

  React.useEffect(() => {
    if (!open) return
    setError("")
    setConfirmDiscardOpen(false)
    if (mode === "edit" && skill) {
      const nextName = skill.name || skill.id
      const nextDesc = skill.description || ""
      const nextMd = skill.markdown || DEFAULT_SKILL_TEMPLATE
      setName(nextName)
      setSkillId(skill.id)
      setIdEdited(true)
      setDescription(nextDesc)
      setMarkdown(nextMd)
      setRepoUrl("")
      setGitRef("")
      setSubdir("")
      setInitialSnapshot(
        JSON.stringify({
          name: nextName,
          skillId: skill.id,
          description: nextDesc,
          markdown: nextMd,
          repoUrl: "",
          gitRef: "",
          subdir: "",
          importSource: "markdown",
        })
      )
      return
    }
    const nextMd = mode === "create" ? DEFAULT_SKILL_TEMPLATE : ""
    setImportSource("markdown")
    setName("")
    setSkillId("")
    setIdEdited(false)
    setDescription("")
    setMarkdown(nextMd)
    setRepoUrl("")
    setGitRef("")
    setSubdir("")
    setInitialSnapshot(
      JSON.stringify({
        name: "",
        skillId: "",
        description: "",
        markdown: nextMd,
        repoUrl: "",
        gitRef: "",
        subdir: "",
        importSource: "markdown",
      })
    )
  }, [open, mode, skill])

  const currentSnapshot = JSON.stringify({
    name,
    skillId,
    description,
    markdown,
    repoUrl,
    gitRef,
    subdir,
    importSource,
  })
  const isDirty = open && currentSnapshot !== initialSnapshot

  const requestClose = () => {
    if (saving) return
    if (isDirty) {
      setConfirmDiscardOpen(true)
      return
    }
    onOpenChange(false)
  }

  const handleNameChange = (nextName: string) => {
    setName(nextName)
    setError("")
    if (mode !== "edit" && !idEdited) {
      setSkillId(slugifySkillId(nextName))
    }
  }

  const handlePickFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    try {
      const content = await file.text()
      setMarkdown(content)
      if (!name.trim()) {
        const base = file.name.replace(/\.(md|markdown)$/i, "")
        if (base && base.toLowerCase() !== "skill") {
          handleNameChange(base)
        }
      }
    } catch {
      toast.add({ title: "读取文件失败", type: "error" })
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return

    const trimmedName = name.trim()
    const trimmedId = (skill?.id || skillId).trim()
    const isGitImport = mode === "import" && importSource === "git"

    if (!isGitImport && !trimmedName) {
      setError("请输入技能名称")
      return
    }
    if (mode !== "edit" && !isGitImport && !SKILL_ID_PATTERN.test(trimmedId)) {
      setError("技能标识须为 2~64 位小写字母、数字、连字符或下划线")
      return
    }
    if (!isGitImport && !markdown.trim()) {
      setError("请填写技能规则正文")
      return
    }
    if (isGitImport) {
      const urlTrimmed = repoUrl.trim()
      if (!urlTrimmed || !/^(https:\/\/|ssh:\/\/|git@)/i.test(urlTrimmed)) {
        setError("请输入合法的 Git 仓库地址")
        return
      }
    }

    setError("")
    setSaving(true)
    try {
      if (mode === "edit" && skill) {
        const resp = await skillCenterApi.updateSkill(skill.id, {
          name: trimmedName,
          description: description.trim(),
          markdown,
        })
        toast.add({ title: `已保存「${resp.item.name}」`, type: "success" })
        onOpenChange(false)
        onSaved(resp.item)
      } else {
        const finalId =
          trimmedId ||
          slugifySkillId(trimmedName || repoUrl.split("/").pop()?.replace(/\.git$/, "") || "skill")
        const gitRefVal = isGitImport ? gitRef.trim() || undefined : undefined
        const resp = await skillCenterApi.createSkill({
          id: finalId,
          name: trimmedName || finalId,
          description: description.trim() || undefined,
          markdown: isGitImport ? undefined : markdown,
          repoUrl: isGitImport ? repoUrl.trim() : undefined,
          gitRef: gitRefVal,
          ref: gitRefVal,
          subdir: isGitImport ? subdir.trim() || undefined : undefined,
        })
        toast.add({
          title: mode === "import" ? `已导入「${resp.item.name}」` : `已创建「${resp.item.name}」`,
          type: "success",
        })
        onOpenChange(false)
        onSaved(resp.item)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存技能失败，请稍后重试")
    } finally {
      setSaving(false)
    }
  }

  const title = mode === "edit" ? "编辑技能" : mode === "import" ? "导入技能" : "新建技能"

  return (
    <>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose()
        }}
      >
        <SheetContent
          side="right"
          showCloseButton={!saving}
          className="flex w-full flex-col gap-0 p-0 sm:max-w-[440px]"
        >
          <SheetHeader className="border-b border-border px-5 py-4">
            <SheetTitle className="text-sm font-semibold">{title}</SheetTitle>
          </SheetHeader>

          <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {mode === "import" && (
                <Tabs
                  value={importSource}
                  onValueChange={(v) => {
                    if (v === "markdown" || v === "git") {
                      setImportSource(v)
                      setError("")
                    }
                  }}
                >
                  <TabsList className="w-full">
                    <TabsTrigger value="markdown" className="flex-1 text-xs">
                      本地 Markdown
                    </TabsTrigger>
                    <TabsTrigger value="git" className="flex-1 text-xs">
                      Git 仓库
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              )}

              {mode === "import" && importSource === "git" ? (
                <FieldGroup className="gap-3.5">
                  <Field>
                    <FieldLabel className="text-xs">仓库地址</FieldLabel>
                    <Input
                      value={repoUrl}
                      onChange={(e) => {
                        setRepoUrl(e.target.value)
                        setError("")
                      }}
                      placeholder="https://github.com/owner/repo.git"
                      className="font-mono text-xs"
                    />
                  </Field>
                  <div className="grid grid-cols-2 gap-2.5">
                    <Field>
                      <FieldLabel className="text-xs">分支 / 标签</FieldLabel>
                      <Input
                        value={gitRef}
                        onChange={(e) => setGitRef(e.target.value)}
                        placeholder="main"
                        className="font-mono text-xs"
                      />
                    </Field>
                    <Field>
                      <FieldLabel className="text-xs">子目录</FieldLabel>
                      <Input
                        value={subdir}
                        onChange={(e) => setSubdir(e.target.value)}
                        placeholder="skills/my-skill"
                        className="font-mono text-xs"
                      />
                    </Field>
                  </div>
                  <Field>
                    <FieldLabel className="text-xs">显示名称（可选）</FieldLabel>
                    <Input
                      value={name}
                      onChange={(e) => handleNameChange(e.target.value)}
                      placeholder="默认读取清单名称"
                      className="text-xs"
                    />
                  </Field>
                </FieldGroup>
              ) : (
                <FieldGroup className="gap-3.5">
                  <Field>
                    <FieldLabel className="text-xs">技能名称</FieldLabel>
                    <Input
                      value={name}
                      onChange={(e) => handleNameChange(e.target.value)}
                      placeholder="例如：代码审查规范"
                      className="text-xs"
                    />
                  </Field>

                  {mode !== "edit" && (
                    <Field>
                      <FieldLabel className="text-xs">技能标识</FieldLabel>
                      <Input
                        value={skillId}
                        onChange={(e) => {
                          setIdEdited(true)
                          setSkillId(e.target.value)
                          setError("")
                        }}
                        placeholder="my-skill"
                        className="font-mono text-xs"
                      />
                    </Field>
                  )}

                  <Field>
                    <FieldLabel className="text-xs">简短描述</FieldLabel>
                    <Input
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="适用场景与触发时机"
                      className="text-xs"
                    />
                  </Field>

                  <Field>
                    <div className="flex items-center justify-between gap-2">
                      <FieldLabel className="text-xs">SKILL.md 正文</FieldLabel>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <UploadIcon data-icon="inline-start" />
                        导入文件
                      </Button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".md,.markdown,text/markdown"
                        className="hidden"
                        onChange={handlePickFile}
                      />
                    </div>
                    <Textarea
                      value={markdown}
                      onChange={(e) => {
                        setMarkdown(e.target.value)
                        setError("")
                      }}
                      rows={11}
                      className="font-mono text-xs leading-relaxed"
                    />
                  </Field>
                </FieldGroup>
              )}

              {error && <FieldError>{error}</FieldError>}
            </div>

            <SheetFooter className="flex-row justify-end gap-2 border-t border-border px-5 py-3.5">
              <Button type="button" variant="outline" size="sm" disabled={saving} onClick={requestClose}>
                取消
              </Button>
              <Button type="submit" size="sm" disabled={saving}>
                {saving && <Spinner data-icon="inline-start" />}
                {mode === "import" ? "导入" : "保存"}
              </Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>

      <ConfirmAlertDialog
        open={confirmDiscardOpen}
        onOpenChange={setConfirmDiscardOpen}
        title="放弃未保存的更改？"
        description="离开后当前编辑内容将会丢失。"
        cancelLabel="继续编辑"
        confirmLabel="放弃更改"
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false)
          onOpenChange(false)
        }}
      />
    </>
  )
}
