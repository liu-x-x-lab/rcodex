param(
  [switch]$Publish,
  [string]$Tag = "latest"
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$RootDir = Split-Path -Parent $PSScriptRoot
$ConsoleDir = Join-Path $RootDir "apps\console"
$GatewayDir = Join-Path $RootDir "services\gateway"
$DistDir = Join-Path $RootDir "dist\npm"

function Require-Command {
  param([Parameter(Mandatory = $true)][string]$Name)
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "未找到命令：$Name"
  }
}

function Test-NpmPackage {
  param([Parameter(Mandatory = $true)][string]$PackagePath)

  $entries = & tar -tf $PackagePath
  if ($LASTEXITCODE -ne 0) {
    throw "读取 npm 包内容失败：$PackagePath"
  }

  $blocked = $entries | Where-Object {
    $_ -match '^package/(src|native|runtime)/' -or
    $_ -match '\.(ts|cts|mts|map|go|ps1|sh|pyc|pyo)$' -or
    $_ -match '\.(qcow2|img|raw|vmdk|iso|zst)(\.|$)' -or
    $_ -match '\.test\.' -or
    $_ -match '(^|/)(test|tests|__tests__|__pycache__|docs/plans|tmp)(/|$)' -or
    $_ -match '(^|/)\.env$' -or
    $_ -match '(^|/)\.git(/|$)' -or
    $_ -match '(^|/)AGENTS\.md$' -or
    $_ -match '^package/dist/(.*/)?voucher-(builtin-keys|crypto)(\.|$)' -or
    $_ -match '^package/dist/provider-reasoning-policy(-route)?\.js$' -or
    $_ -match '^package/dist/console-assets(/|$)'
  }

  if ($blocked) {
    throw "npm 包包含禁止分发内容：$($blocked -join ', ')"
  }

  # 防止增量构建重新带入已撤下的搜索资源或旧自动安装器。
  if ($entries | Where-Object { $_ -match '^package/dist/(runtime-skills/houhoukang-search(/|$)|bundled-codex-skills\.js$)' }) {
    throw "npm 包包含已移除的 Houhoukang Search 资源"
  }

  $unexpectedExecutables = $entries | Where-Object {
    $_ -match '\.exe$' -and
    $_ -notmatch '^package/dist/windows-launcher/windows-(x64|arm64)/rcodex-windows-launcher\.exe$'
  }
  if ($unexpectedExecutables) {
    throw "npm 包包含未授权的 Windows 可执行文件：$($unexpectedExecutables -join ', ')"
  }

  $required = @(
    '^package/dist/index\.js$',
    '^package/dist/cli\.js$',
    '^package/dist/retired-codex-skills\.js$',
    '^package/dist/model-reasoning-policy\.json$',
    '^package/dist/builtin-templates/manifest\.json$',
    '^package/dist/third-party-notices/OpenMausBot/LICENSE$',
    '^package/dist/third-party-notices/OpenMausBot/NOTICE$',
    '^package/dist/model-reasoning-policy-store\.js$',
    '^package/dist/model-reasoning-policy-route\.js$',
    '^package/dist/console-v2/index\.html$',
    '^package/dist/vm-agent-runtime/rcodex-guest\.cjs$',
    '^package/dist/windows-launcher/windows-x64/rcodex-windows-launcher\.exe$',
    '^package/dist/windows-launcher/windows-arm64/rcodex-windows-launcher\.exe$',
    '^package/package\.json$',
    '^package/README\.md$',
    '^package/LICENSE$'
  )

  foreach ($pattern in $required) {
    if (-not ($entries | Where-Object { $_ -match $pattern })) {
      throw "npm 包缺少必要内容：$pattern"
    }
  }

  $nonJsonBuiltinTemplates = $entries | Where-Object {
    $_ -match '^package/dist/builtin-templates/' -and $_ -notmatch '(/|\.json)$'
  }
  if ($nonJsonBuiltinTemplates) {
    throw "npm 包 dist/builtin-templates/ 包含非 JSON 文件：$($nonJsonBuiltinTemplates -join ', ')"
  }

  # 校验 Console v2 index.html 引用的哈希 JS/CSS 资源及其压缩产物均已打入包内。
  $v2Dir = Join-Path $GatewayDir "dist\console-v2"
  $v2Index = Join-Path $v2Dir "index.html"
  if (-not (Test-Path $v2Index)) {
    throw "缺少 Console v2 构建入口：$v2Index"
  }
  $html = Get-Content -LiteralPath $v2Index -Raw -Encoding UTF8
  $assetMatches = [regex]::Matches($html, '(?:src|href)=["'']\.\/(assets\/[^"'']+\.(?:js|css))["'']')
  if ($assetMatches.Count -eq 0) {
    throw "Console v2 index.html 未找到引用的哈希 JS/CSS 资源"
  }
  $entrySet = [System.Collections.Generic.HashSet[string]]::new([string[]]$entries)
  foreach ($m in $assetMatches) {
    $rel = $m.Groups[1].Value
    $pkgEntry = "package/dist/console-v2/$rel"
    if (-not $entrySet.Contains($pkgEntry)) {
      throw "npm 包缺少 Console v2 引用资源：$pkgEntry"
    }
    $localFile = Join-Path $v2Dir ($rel -replace '/', '\')
    if ((Get-Item -LiteralPath $localFile).Length -ge 1024) {
      foreach ($ext in @(".br", ".gz")) {
        if (-not $entrySet.Contains("$pkgEntry$ext")) {
          throw "npm 包缺少 Console v2 压缩资源：$pkgEntry$ext"
        }
      }
    }
  }

  $v2FontCount = ($entries | Where-Object { $_ -match '^package/dist/console-v2/assets/[^/]+\.woff2$' }).Count
  if ($v2FontCount -lt 1) {
    throw "npm 包缺少 Console v2 内嵌字体资源 (dist/console-v2/assets/*.woff2)"
  }

  $unexpectedVmRuntime = $entries | Where-Object {
    $_ -match '^package/dist/vm-agent-runtime/.+' -and
    $_ -notmatch '^package/dist/vm-agent-runtime/rcodex-guest\.cjs$'
  }
  if ($unexpectedVmRuntime) {
    throw "npm 包 dist/vm-agent-runtime/ 包含非预期文件：$($unexpectedVmRuntime -join ', ')"
  }

  $guestBundlePath = Join-Path $GatewayDir "dist\vm-agent-runtime\rcodex-guest.cjs"
  if (-not (Test-Path $guestBundlePath)) {
    throw "缺少来宾运行产物：$guestBundlePath"
  }
  $guestBundleLength = (Get-Item -LiteralPath $guestBundlePath).Length
  if ($guestBundleLength -le 0 -or $guestBundleLength -gt 1572864) {
    throw "npm 包 rcodex-guest.cjs 体积超限或无效：$guestBundleLength bytes (上限 1572864 bytes)"
  }
}

function Invoke-NpmPublish {
  param(
    [Parameter(Mandatory = $true)][string]$PackagePath,
    [Parameter(Mandatory = $true)][string]$Tag
  )

  $publishArgs = @("publish", $PackagePath, "--access", "public", "--tag", $Tag)
  $token = $env:NPM_TOKEN
  if ([string]::IsNullOrWhiteSpace($token)) {
    npm @publishArgs
    return
  }

  $temporaryNpmrc = Join-Path ([System.IO.Path]::GetTempPath()) ("rcodex-npm-" + [guid]::NewGuid().ToString() + ".npmrc")
  try {
    Set-Content -LiteralPath $temporaryNpmrc -Encoding ASCII -Value @(
      "registry=https://registry.npmjs.org/",
      "//registry.npmjs.org/:_authToken=$token"
    )
    npm @publishArgs --userconfig $temporaryNpmrc
  } finally {
    Remove-Item -LiteralPath $temporaryNpmrc -Force -ErrorAction SilentlyContinue
  }
}

Require-Command npm
Require-Command pnpm
Require-Command tar

New-Item -ItemType Directory -Force -Path $DistDir | Out-Null

# 先干净构建 Console v2，缺失 dist/index.html 时立刻阻断打包。
Push-Location $ConsoleDir
try {
  $previousCi = $env:CI
  $env:CI = "true"
  try {
    pnpm install --frozen-lockfile --config.minimum-release-age=0
  } finally {
    if ($null -eq $previousCi) {
      Remove-Item Env:CI -ErrorAction SilentlyContinue
    } else {
      $env:CI = $previousCi
    }
  }
  if ($LASTEXITCODE -ne 0) { throw "Console v2 依赖安装失败" }
  $consoleDist = Join-Path $ConsoleDir "dist"
  if (Test-Path $consoleDist) {
    Remove-Item -LiteralPath $consoleDist -Recurse -Force
  }
  pnpm run build
  if ($LASTEXITCODE -ne 0) { throw "Console v2 构建失败" }
  if (-not (Test-Path (Join-Path $consoleDist "index.html"))) {
    throw "缺少 Console v2 构建入口：$(Join-Path $consoleDist 'index.html')"
  }
} finally {
  Pop-Location
}

Push-Location $GatewayDir
try {
  npm ci
  $gatewayDist = Join-Path $GatewayDir "dist"
  if (Test-Path $gatewayDist) {
    Remove-Item -LiteralPath $gatewayDist -Recurse -Force
  }
  $env:RCODEX_SKIP_CONSOLE_V2_BUILD = "1"
  try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "Gateway 构建失败" }
    $v2DistDir = Join-Path $GatewayDir "dist\console-v2"
    if (Test-Path $v2DistDir) {
      $leakedMaps = @(Get-ChildItem -LiteralPath $v2DistDir -Recurse -File -Filter "*.map")
      if ($leakedMaps.Count -gt 0) {
        throw "dist\console-v2 包含禁止分发的 Source Map 文件：$($leakedMaps.FullName -join ', ')"
      }
    }
  } finally {
    Remove-Item Env:RCODEX_SKIP_CONSOLE_V2_BUILD -ErrorAction SilentlyContinue
  }
  $packOutput = npm pack --ignore-scripts=false --pack-destination $DistDir
  if ($LASTEXITCODE -ne 0) {
    throw "npm pack 执行失败"
  }

  $packageName = ($packOutput | Select-Object -Last 1).Trim()
  $packagePath = Join-Path $DistDir $packageName
  Test-NpmPackage -PackagePath $packagePath

  $hash = Get-FileHash -Algorithm SHA256 -LiteralPath $packagePath
  Write-Host "npm 包已生成：$packagePath"
  Write-Host "SHA256 $($hash.Hash.ToLowerInvariant())"

  if ($Publish) {
    Invoke-NpmPublish -PackagePath $packagePath -Tag $Tag
    if ($LASTEXITCODE -ne 0) {
      throw "npm publish 执行失败"
    }
  }
} finally {
  Pop-Location
}
