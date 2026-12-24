import { GuestBrowserDriver } from "./guest-browser-driver.js";
import { GuestX11BrowserDriver } from "./guest-x11-driver.js";
import { serveStdio } from "./guest-stdio.js";

async function main() {
  if (process.argv.length !== 3 || process.argv[2] !== "--stdio") throw new Error("agent_arguments");
  const driver = process.env.RCODEX_VM_DRIVER === "cdp" ? new GuestBrowserDriver() : new GuestX11BrowserDriver();
  const stop = () => process.stdin.destroy();
  const deadline = setTimeout(stop, 30 * 60000);
  process.once("SIGTERM", stop);
  process.once("SIGHUP", stop);
  process.stdout.on("error", stop);
  try {
    await driver.start();
    await serveStdio(process.stdin, process.stdout, driver);
  } finally {
    clearTimeout(deadline);
    await driver.stop();
  }
}
main().catch(() => { process.exitCode = 1; });
