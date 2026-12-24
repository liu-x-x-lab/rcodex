import { validNickname } from "./leaderboard.ts"

export const reportIntervals = [60, 180, 360, 1440] as const
export type ReportInterval = (typeof reportIntervals)[number]
export type UsageReport = {
  enabled: boolean
  lockedByEnv: boolean
  tokenReportIntervalMinutes: ReportInterval
  lastReportedAt?: string
}
export type ReportPatch = Partial<
  Pick<UsageReport, "enabled" | "tokenReportIntervalMinutes">
>

export function validPublicName(name: string) {
  const normalized = name.normalize("NFKC").trim()
  return normalized !== "管理员" && validNickname(name)
}
export function publicProfilePatch(
  name: string,
  original: string,
  enableTelemetry = false
) {
  if (!validPublicName(name)) return null
  return {
    publicOptIn: true,
    ...(enableTelemetry ? { enableTelemetry: true } : {}),
    syncFromAccountProfile: true,
    ...(name.trim() === original ? {} : { displayName: name.trim() }),
  }
}
export function avatarProxyPath(hash?: string | null, url?: string | null) {
  if (!hash || !/^[a-f0-9]{64}$/.test(hash)) return ""
  const path = "/console-api/leaderboard/avatars/" + hash
  return url === path ? path : ""
}

export async function isRaster(blob: Blob) {
  if (!blob.size || blob.size > 2 * 1024 * 1024) return false
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer())
  const starts = (bytes: number[], at = 0) =>
    bytes.every((v, i) => b[at + i] === v)
  switch (blob.type) {
    case "image/png":
      return starts([137, 80, 78, 71, 13, 10, 26, 10])
    case "image/jpeg":
      return starts([255, 216, 255])
    case "image/webp":
      return starts([82, 73, 70, 70]) && starts([87, 69, 66, 80], 8)
    default:
      return false
  }
}

export async function avatarThumbnail(source: Blob) {
  if (!(await isRaster(source))) throw new Error("invalid_image")
  const image = await createImageBitmap(source)
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 96
  try {
    const context = canvas.getContext("2d")
    if (!context) throw new Error("canvas_unavailable")
    const edge = Math.min(image.width, image.height)
    context.drawImage(
      image,
      (image.width - edge) / 2,
      (image.height - edge) / 2,
      edge,
      edge,
      0,
      0,
      96,
      96
    )
  } finally {
    image.close()
  }
  // 仅发送重新编码的像素，不携带原图元数据。部分浏览器会自动回落 PNG。
  for (const type of ["image/webp", "image/png"]) {
    const thumb = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, type, 0.82)
    )
    if (
      thumb &&
      thumb.size <= 32768 &&
      ["image/webp", "image/png"].includes(thumb.type) &&
      (await isRaster(thumb))
    )
      return thumb
  }
  throw new Error("thumbnail_unavailable")
}
