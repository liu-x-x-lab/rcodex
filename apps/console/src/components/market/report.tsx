import { useI18n } from "@/lib/i18n"
import { Alert } from "../ui/alert"
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "../ui/accordion"
import { PluginFeatures } from "../plugins/plugin-meta"
import {
  formatPluginCapabilityLabel,
  isHighRiskPluginCapability,
} from "@/lib/plugins-helpers"
import type { Contents, Permissions } from "./bundle"

export function useCopy() {
  const { locale, t } = useI18n()
  return (zh: string, en?: string) => (locale === "en" && en ? en : t(zh))
}
type Copy = ReturnType<typeof useCopy>
export function failure(err: unknown, t: Copy) {
  const { code, status, details } = err as {
    code?: string
    status?: number
    details?: Record<string, unknown>
  }
  const where =
    typeof details?.file === "string"
      ? details.file + ":" + details.line + " · "
      : ""
  switch (code) {
    case "market_secret_detected":
      return where + t("发现疑似密钥，请清理后重新体检")
    case "market_manifest_invalid":
      return t("请检查名称、描述与清单格式")
    case "market_bundle_forbidden_entry_type":
    case "market_bundle_binary_forbidden":
      return t("请移除链接或不支持的二进制文件")
    case "market_kind_disabled":
      return t("此类目暂未开放")
    case "market_rejected_unchanged":
      return t("请根据驳回意见修改后再提交")
    case "plugin_id_conflict":
      return t("已存在其他来源的同名插件")
    case "market_quota_exceeded":
      return t("发布已达上限，请先下架旧内容")
  }
  if (status === 429) return t("操作频繁，请稍后重试")
  if (status === 409) return t("内容已变化，请重新核对")
  if (status === 413) return t("文件过大，请精简后重试")
  if (status === 400) return t("请检查文件与填写信息")
  if (status === 404) return t("内容不存在或已下架")
  return t("社区服务暂不可用，请重试")
}
export function profile(p: Permissions["executionProfile"], t: Copy) {
  return {
    "data-only": t("纯数据扩展"),
    "sandboxed-ui": t("隔离界面"),
    worker: t("后台运行"),
  }[p]
}
export function PermissionsBlock({ p }: { p: Permissions }) {
  const t = useCopy()
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/65 p-3 text-xs">
      <span
        className={
          p.executionProfile === "worker"
            ? "rounded bg-warning-soft p-1 text-warning-foreground"
            : p.executionProfile === "sandboxed-ui"
              ? "rounded bg-info-soft p-1 text-info-foreground"
              : "text-muted-foreground"
        }
      >
        {profile(p.executionProfile, t)}
      </span>
      <PluginFeatures permissions={p.capabilities} features={[]} />
      <div className="flex w-full flex-wrap gap-1.5">
        {[...p.capabilities]
          .sort(
            (a, b) =>
              Number(isHighRiskPluginCapability(b)) -
              Number(isHighRiskPluginCapability(a))
          )
          .map((c) => (
            <span
              key={c}
              className={
                isHighRiskPluginCapability(c)
                  ? "rounded bg-warning-soft px-2 py-1 text-warning-foreground"
                  : "py-1"
              }
            >
              {t(formatPluginCapabilityLabel(c), c.replace(":", " · "))}
            </span>
          ))}
        {p.hasScriptHooks && <strong>{t("执行脚本")}</strong>}
        {p.hasStdioMcp && <strong>{t("启动本地进程")}</strong>}
        {p.egressDomains.map((d) => (
          <code key={d} className="w-full break-all text-warning-foreground">
            {d}
          </code>
        ))}
      </div>
    </div>
  )
}
const reasons: Record<string, string> = {
  remote_pipe_exec: "Downloads and executes commands",
  destructive_fs: "May delete files or loosen permissions",
  sensitive_path_access: "Accesses sensitive paths",
  dynamic_code_exec: "Dynamic code execution",
  child_process_spawn: "Starts a child process",
  svg_active_script: "Active SVG content",
  executable_script: "Includes a script",
}
export function ReportView({
  data,
  files = true,
}: {
  data: Contents
  files?: boolean
}) {
  const t = useCopy(),
    { riskFlags, warnings } = data.sanitizeReport
  return (
    <>
      {data.permissions && <PermissionsBlock p={data.permissions} />}
      {warnings.length > 0 && (
        <Alert variant="warning">
          <Accordion>
            <AccordionItem>
              <AccordionTrigger>
                {t("隐私提醒")} ({warnings.length})
              </AccordionTrigger>
              <AccordionContent>
                {warnings.map((w, i) => (
                  <div key={i}>
                    {w.file}:{w.line} →{" "}
                    {w.redacted ? t("[已脱敏]") : t("请手动核对")}
                  </div>
                ))}
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </Alert>
      )}
      {riskFlags.length ? (
        <Alert variant="warning">
          {t("审核员与安装者均可见以下风险")}
          {riskFlags.map((r, i) => (
            <div
              key={i}
              className={
                r.level === "high"
                  ? "rounded bg-destructive-soft p-2 text-xs text-destructive-foreground"
                  : "p-2 text-xs"
              }
            >
              {r.level === "high" ? t("高危") : t("中危")} ·{" "}
              <code>
                {r.file}:{r.line}
              </code>{" "}
              · {t(r.reason, reasons[r.code] || r.code)}
            </div>
          ))}
        </Alert>
      ) : (
        <div className="rounded-lg bg-success-soft p-2 text-xs text-success-foreground">
          {t("静态体检未发现风险项")}
        </div>
      )}
      {files && (
        <Accordion>
          <AccordionItem>
            <AccordionTrigger>
              {t("包含文件")} ({data.fileTree.length} · {data.bundleBytes} B)
            </AccordionTrigger>
            <AccordionContent>
              {data.fileTree.map((f) => (
                <div
                  key={f.path}
                  className="py-1 font-mono text-xs tabular-nums"
                >
                  {f.path} · {f.bytes} B{" "}
                  {riskFlags.some(
                    (r) => r.file === f.path && r.code === "executable_script"
                  ) && t("脚本")}
                  {f.path === "SKILL.md" && data.markdown && (
                    <pre
                      data-i18n-ignore
                      className="max-h-56 overflow-auto rounded-lg bg-muted/60 p-3 break-words whitespace-pre-wrap"
                    >
                      {data.markdown}
                    </pre>
                  )}
                </div>
              ))}
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
    </>
  )
}
