export type InstallMethod = "run" | "compose" | "uv" | "pip"
export type Model = { baseUrl: string; model: string }
export type InstallOptions = {
  method: InstallMethod
  port: string
  image: string
  key: string
  chat: Model
  embedding: Model
}

export function generateAccessKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("")
}

export function buildInstallGuide({
  method,
  port,
  image,
  key,
  chat,
  embedding,
}: InstallOptions) {
  const docker = method === "run" || method === "compose"
  if (!/^[1-9]\d{3,4}$/.test(port) || +port < 1024 || +port > 65535)
    return { error: "端口范围为 1024 至 65535" } as const
  if (docker && !/^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{1,180}$/.test(image))
    return { error: "请检查镜像地址" } as const

  let bridge = false
  function endpoint({ baseUrl, model }: Model) {
    if (!URL.canParse(baseUrl) || !model.trim()) return null
    const url = new URL(baseUrl)
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null
    if (docker && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
      bridge = true
      url.hostname = "host.docker.internal"
    }
    // 只投影必要字段，不能透传模型商凭据或服务端提供的占位文本。
    return {
      provider: "openai",
      model: model.trim(),
      api_base: url.href.replace(/\/$/, ""),
      api_key: "<替换为你的模型 API Key>",
    }
  }
  const vlm = endpoint(chat)
  const dense = endpoint(embedding)
  if (!vlm || !dense) return { error: "请检查模型地址和名称" } as const
  const host = "127.0.0.1"
  const address = host + ":" + port
  // 容器端口固定，只有宿主机端口随表单变化。
  const config = JSON.stringify(
    {
      server: {
        host: docker ? "0.0.0.0" : host,
        port: docker ? 1933 : +port,
        root_api_key: key,
      },
      storage: { workspace: docker ? "/app/data" : "./ov-data" },
      embedding: { dense },
      vlm,
    },
    null,
    2
  )
  const mapping = address + ":1933"
  const alias = "host.docker.internal:host-gateway"
  const env = "OPENVIKING_CONFIG_FILE=/app/ov.conf"
  // run 由终端展开绝对路径，Compose 按配置文件所在目录解析相对路径。
  const root = method === "run" ? "$PWD" : "."
  const volumes = [
    `${root}/ov.conf:/app/ov.conf:ro`,
    `${root}/ov-data:/app/data`,
  ]
  const install =
    method === "uv"
      ? "uv venv && uv pip install openviking"
      : "python3 -m venv .venv && .venv/bin/python -m pip install openviking"
  const command =
    method === "compose"
      ? `services:
  openviking:
    image: "${image}"
    ports:
      - "${mapping}"${bridge ? '\n    extra_hosts:\n      - "' + alias + '"' : ""}
    environment:
      - ${env}
      - OPENVIKING_WITH_BOT=0
    volumes:
      - ${volumes.join("\n      - ")}`
      : docker
        ? `docker run -d -p ${mapping}${bridge ? " --add-host=" + alias : ""} -e ${env} -e OPENVIKING_WITH_BOT=0 -v "${volumes[0]}" -v "${volumes[1]}" ${image}`
        : `${install} && OPENVIKING_CONFIG_FILE=./ov.conf .venv/bin/openviking-server --host ${host} --port ${port}`
  return { config, command, baseUrl: "http://" + address, key }
}
