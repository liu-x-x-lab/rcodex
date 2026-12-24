import type { sessionsApi } from "./sessions-api"

type Api = Pick<
  typeof sessionsApi,
  "create" | "uploadAttachments" | "sendTurn" | "remove" | "get"
>
type Input = Parameters<Api["create"]>[0]
export type DraftStage = "create" | "upload" | "send"

// 每个草稿实例独占缓存。文件对象而非文件名作为键，移除后重选同名文件仍需上传。
export class FirstTurnDraft {
  private requestId = Array.from(
    crypto.getRandomValues(new Uint32Array(4))
  ).join("-")
  private id = ""
  private uploaded = new WeakMap<File, unknown>()
  private sending = false
  get submitting() {
    return this.busy
  }
  private abandoned = false
  private busy = false

  abandon(api: Api) {
    this.abandoned = true
    if (!this.busy) this.cleanup(api)
  }

  private cleanup(api: Api) {
    // 激活响应可能在网络中丢失，不能误删已正式启动的会话。
    const id = this.id
    if (!id) return
    if (this.sending) {
      void api
        .get(id)
        .then(({ session }) =>
          session.pendingFirstTurn ? api.remove(id) : undefined
        )
        .catch(() => {})
    } else {
      void api.remove(id).catch(() => {})
    }
    this.id = ""
  }

  async submit(
    api: Api,
    input: Input,
    files: File[],
    progress: (stage: DraftStage, index?: number) => void
  ) {
    if (this.busy || this.abandoned) return
    this.busy = true
    try {
      progress("create")
      if (!files.length) return (await api.create(input)).session.id
      if (this.sending && this.id) {
        try {
          const { session } = await api.get(this.id)
          if (!session.pendingFirstTurn) return this.id
        } catch (error) {
          if ((error as { status?: number }).status !== 404) throw error
        }
        if (this.abandoned) return
        this.sending = false
      }
      const { session } = await api.create({
        ...input,
        prompt: "",
        deferFirstTurn: true,
        hasAttachments: true,
        clientRequestId: this.requestId,
      })
      if (!session.id || !session.pendingFirstTurn)
        throw new Error("draft_unavailable")
      if (session.id !== this.id) this.uploaded = new WeakMap()
      this.id = session.id
      for (const [i, file] of files.entries()) {
        if (this.abandoned) return
        if (this.uploaded.has(file)) continue
        progress("upload", i + 1)
        const [item] = await api.uploadAttachments(this.id, [file])
        if (!item) throw new Error("attachment_missing")
        this.uploaded.set(file, item)
      }
      if (this.abandoned) return
      progress("send")
      this.sending = true
      await api.sendTurn(
        this.id,
        input.prompt,
        false,
        files.map((file) => this.uploaded.get(file))
      )
      const activated = this.id
      this.id = ""
      return activated
    } finally {
      this.busy = false
      if (this.abandoned) this.cleanup(api)
    }
  }
}
