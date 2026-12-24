param(
    [switch]$BuildOnly,
    [switch]$SyncConfigOnly,
    [string]$GatewayUrl = "",
    [string]$GatewayToken = ""
)

$ErrorActionPreference = "Stop"
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $scriptDir
$proj = Join-Path $root "android"
$build = Join-Path $proj "build"
$cfgPath = Join-Path $root "pairing-helper\config.json"

function Resolve-Jdk17 {
    $candidates = @(
        "$env:LOCALAPPDATA\rCodex\android-tools\jdk-17",
        "C:\Program Files\Eclipse Adoptium\jdk-17*",
        "C:\Program Files\Java\jdk-17*",
        "C:\Program Files\Java\jdk-21*",
        "C:\Program Files\Android\Android Studio\jbr",
        $env:JAVA_HOME
    )
    foreach ($pat in $candidates) {
        if (-not $pat) { continue }
        $resolved = Resolve-Path $pat -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($resolved) {
            $javac = Join-Path $resolved.Path "bin\javac.exe"
            if (Test-Path $javac) {
                $ver = & $javac -version 2>&1 | Out-String
                if ($ver -match "javac\s+(1[7-9]|2[0-9])\.") {
                    return $resolved.Path
                }
            }
        }
    }
    throw "JDK 17+ not found. Install JDK 17+ or set JAVA_HOME to a JDK 17+ directory."
}

function Resolve-AndroidSdk {
    $sdk = $env:ANDROID_HOME
    if (-not $sdk) { $sdk = "$env:LOCALAPPDATA\Android\Sdk" }
    if (-not (Test-Path $sdk)) { throw "Android SDK not found. Set ANDROID_HOME." }
    $bt = Get-ChildItem (Join-Path $sdk "build-tools") -Directory | Sort-Object Name -Descending | Select-Object -First 1
    $plat = Get-ChildItem (Join-Path $sdk "platforms") -Directory | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $bt -or -not $plat) { throw "Missing build-tools or platforms in Android SDK: $sdk" }
    return @{
        BuildTools = $bt.FullName
        AndroidJar = Join-Path $plat.FullName "android.jar"
    }
}

if (-not $SyncConfigOnly) {
    $jdkHome = Resolve-Jdk17
    $env:JAVA_HOME = $jdkHome
    $env:PATH = "$jdkHome\bin;$env:PATH"
    $sdk = Resolve-AndroidSdk
    $bt = $sdk.BuildTools
    $androidJar = $sdk.AndroidJar
    $ks = Join-Path $proj "debug.keystore"

    Remove-Item -Recurse -Force $build -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Force -Path "$build\obj", "$build\dex" | Out-Null

    Write-Host "[1/4] Compiling resources & packaging manifest..."
    $resDir = Join-Path $proj "res"
    $linkArgs = @("link", "-o", "$build\unsigned.apk", "-I", $androidJar, "--manifest", "$proj\AndroidManifest.xml", "--auto-add-overlay")
    if (Test-Path $resDir) {
        & "$bt\aapt2.exe" compile --dir $resDir -o "$build\res.zip"
        if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }
        $linkArgs += "$build\res.zip"
    }
    & "$bt\aapt2.exe" @linkArgs
    if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

    Write-Host "[2/4] Compiling Java & DEX..."
    $javaFiles = Get-ChildItem "$proj\src" -Recurse -Filter "*.java" | Select-Object -ExpandProperty FullName
    & "$jdkHome\bin\javac.exe" -encoding UTF-8 --release 11 -cp $androidJar -d "$build\obj" $javaFiles
    if ($LASTEXITCODE -ne 0) { throw "javac failed" }

    $classFiles = Get-ChildItem "$build\obj" -Recurse -Filter "*.class" | Select-Object -ExpandProperty FullName
    & "$bt\d8.bat" --lib $androidJar --min-api 30 --output "$build\dex" $classFiles
    if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

    Push-Location "$build\dex"
    & "$jdkHome\bin\jar.exe" uf "$build\unsigned.apk" classes.dex
    Pop-Location

    Write-Host "[3/4] Aligning & signing APK..."
    & "$bt\zipalign.exe" -f 4 "$build\unsigned.apk" "$build\aligned.apk"
    if (-not (Test-Path $ks)) {
        & "$jdkHome\bin\keytool.exe" -genkeypair -v -keystore $ks -storepass android -alias androiddebugkey -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=rCodex,O=Dev,C=CN" 2>&1 | Out-Null
    }
    & "$bt\apksigner.bat" sign --ks $ks --ks-pass pass:android --key-pass pass:android --out "$build\rearboard.apk" "$build\aligned.apk"
    if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }

    Write-Host "Built APK: $build\rearboard.apk ($((Get-Item "$build\rearboard.apk").Length) bytes)"
    if ($BuildOnly) { exit 0 }

    Write-Host "[4/4] Installing APK via ADB..."
    adb install -r "$build\rearboard.apk"
    if ($LASTEXITCODE -ne 0) { throw "adb install failed" }
}

if (-not $GatewayUrl -and (Test-Path $cfgPath)) {
    $cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
    if ($cfg.gatewayUrl) { $GatewayUrl = $cfg.gatewayUrl }
    if ($cfg.token) { $GatewayToken = $cfg.token }
}

if ($GatewayUrl -and $GatewayToken) {
    Write-Host "Syncing Gateway config ($GatewayUrl) to phone..."
    adb shell am start -n com.rcodex.rearboard/.RearBoardActivity --ez force_web true --es gw_url $GatewayUrl --es gw_token $GatewayToken
    Start-Sleep -Milliseconds 1200
    adb shell am broadcast -a com.rcodex.rearboard.SET_CONFIG -p com.rcodex.rearboard --es gw_url $GatewayUrl --es gw_token $GatewayToken
    Start-Sleep -Milliseconds 1000
    adb shell "am start -a android.intent.action.VIEW -d 'mrss://switch?current=1'"
}
Write-Host "Done!"
