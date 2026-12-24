import * as React from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { RemoteNodeInput, RemoteNodeSummary } from "@/lib/remote-nodes-api"

const DEFAULT_REMOTE_PORT = 8787

export function RemoteNodeForm({ node, saving, error, onClose, onSave }: {
  node: RemoteNodeSummary | null
  saving: boolean
  error: string
  onClose: () => void
  onSave: (input: RemoteNodeInput) => void
}) {
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const text = (field: string) => String(values.get(field) ?? "").trim()
    onSave({
      name: text("name"), sshHost: text("sshHost"), remotePort: Number(text("remotePort")),
      remoteToken: text("remoteToken") || undefined,
      autoStartRemoteGateway: values.has("autoStartRemoteGateway"),
      hostname: text("hostname"), user: text("user"), port: text("port") ? Number(text("port")) : null,
      remoteGatewayBin: text("remoteGatewayBin"),
      identityFile: text("identityFile") || undefined,
    })
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{node ? "编辑远程主机" : "添加远程主机"}</DialogTitle></DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          <Label className="flex flex-col items-start gap-1.5">显示名称<Input name="name" defaultValue={node?.name} maxLength={80} /></Label>
          <Label className="flex flex-col items-start gap-1.5">SSH 主机或别名<Input name="sshHost" defaultValue={node?.sshHost} required maxLength={253} autoComplete="off" /></Label>
          <Label className="flex flex-col items-start gap-1.5">远端 Gateway 端口<Input name="remotePort" type="number" min={1024} max={65535} required defaultValue={node?.remotePort ?? DEFAULT_REMOTE_PORT} /></Label>
          <Label className="flex flex-col items-start gap-1.5">
            远端 Gateway 令牌
            <Input name="remoteToken" type="password" autoComplete="new-password" maxLength={1024} />
          </Label>
          <p className="text-xs text-muted-foreground">{node ? "留空则保留现有令牌。" : "复用已有 Gateway 时填写其令牌；否则自动生成。"}</p>
          {!node && <p className="text-xs text-muted-foreground">请先在 Gateway 主机上验证该 SSH 主机的密钥，并确认可免密登录。</p>}
          <Label className="flex items-center gap-2"><input name="autoStartRemoteGateway" type="checkbox" defaultChecked={node?.autoStartRemoteGateway ?? true} />需要时启动远端 Gateway</Label>
          <details className="rounded-lg border border-border p-3">
            <summary className="cursor-pointer text-sm">高级 SSH 设置</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Label className="flex flex-col items-start gap-1.5">主机地址<Input name="hostname" maxLength={253} defaultValue={node?.hostname} /></Label>
              <Label className="flex flex-col items-start gap-1.5">SSH 用户<Input name="user" maxLength={64} defaultValue={node?.user} /></Label>
              <Label className="flex flex-col items-start gap-1.5">SSH 端口<Input name="port" type="number" min={1} max={65535} defaultValue={node?.port} /></Label>
              <Label className="flex flex-col items-start gap-1.5">SSH 密钥文件路径<Input name="identityFile" maxLength={512} /></Label>
              <Label className="flex flex-col items-start gap-1.5 sm:col-span-2">远端 Gateway 可执行文件<Input name="remoteGatewayBin" maxLength={512} defaultValue={node?.remoteGatewayBin} /></Label>
            </div>
          </details>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>取消</Button>
            <Button type="submit" disabled={saving}>保存</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
