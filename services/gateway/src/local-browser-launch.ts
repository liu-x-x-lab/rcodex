import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const options = { timeout: 10_000, maxBuffer: 64 * 1024, windowsHide: true };
let cachedMacBrowser: { expires: number; app: Promise<string | undefined> } | undefined;

function macBrowser() {
  if (!cachedMacBrowser || cachedMacBrowser.expires <= Date.now()) {
    // 只向系统查询 HTTPS 默认处理器，不访问示例网址。并发打开共享查询。
    const script = `ObjC.import("AppKit");
      const url = $.NSURL.URLWithString("https://example.com");
      ObjC.unwrap($.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL(url).path)`;
    const app = run("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { ...options, timeout: 2000 })
      .then(({ stdout }) => {
        const value = stdout.replace(/\r?\n$/, "");
        return path.isAbsolute(value) && value.endsWith(".app") && !/\p{Cc}/u.test(value) ? value : undefined;
      }, () => undefined);
    cachedMacBrowser = { expires: Date.now() + 30_000, app };
  }
  return cachedMacBrowser.app;
}

// 只读取注册命令中的可执行文件路径，不执行注册表命令串。文件名始终经环境变量传入。
const windowsBrowser = String.raw`
$ErrorActionPreference = 'Stop'
try {
  $id = (Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice').ProgId
  if ($id -match '^[a-zA-Z0-9._-]+$') {
    $cmd = (Get-Item -LiteralPath ("Registry::HKEY_CLASSES_ROOT\" + $id + "\shell\open\command")).GetValue('')
    if ($cmd -match '^\s*"?([A-Za-z]:\\[^"]+?\.exe)"?(?:\s|$)') {
      Start-Process -FilePath $Matches[1] -ArgumentList ('"' + $env:RCODEX_LOCAL_OPEN_PATH + '"')
      exit 0
    }
  }
} catch {}
Invoke-Item -LiteralPath $env:RCODEX_LOCAL_OPEN_PATH`;

export async function launchBrowser(file: string): Promise<void> {
  if (process.platform === "darwin") {
    const app = await macBrowser();
    if (app) {
      try {
        await run("/usr/bin/open", ["-a", app, file], options);
        return;
      } catch { cachedMacBrowser = undefined; }
    }
    await run("/usr/bin/open", [file], options);
  } else if (process.platform === "win32") {
    await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", windowsBrowser], {
      ...options, env: { ...process.env, RCODEX_LOCAL_OPEN_PATH: file },
    });
  } else {
    await run("xdg-open", [file], options);
  }
}
