/** 只在一次性 Windows 运行器上使用公开安装包，避免触碰开发机器的安装和配置。 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright-core";

const { SCENARIO: scenario, EXPECTED_SHA: expected } = process.env;
assert.equal(process.env.DC_RUNNER, "github-hosted");
assert.equal(process.platform, "win32");
assert.match(expected, /^[a-f0-9]{64}$/i);
assert.ok(["clean", "upgrade"].includes(scenario));
const out = "out/release/acceptance";
mkdirSync(out, { recursive: true });
const config = JSON.parse(readFileSync("editor/src-tauri/tauri.conf.json", "utf8"));
const version = config.version;
const releases = "https://github.com/Mangteng1994/DocumentCraft/releases";
const oldHash = "7CF71717D97FEE2692655B755420C5A36CDF779284997AAA9359819390297AA4";
const endpoint = "http://127.0.0.1:9223";
const exe = "documentcraft-editor.exe";
const uninstall = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\DocumentCraft";
const ps = (command) => execFileSync("pwsh", ["-NoProfile", "-Command", command], { encoding: "utf8" }).trim();

function verify(path, hash) {
  const actual = createHash("sha256").update(readFileSync(path)).digest("hex");
  assert.equal(actual, hash.toLowerCase());
  console.log(path, actual);
}

async function download(url) {
  const response = await fetch(url);
  assert.equal(response.status, 200, url);
  return response;
}

/** 同时核对卸载注册表和实际进程，避免将旧窗口或仅替换文件判作升级成功。 */
function installed(target, previous = 0) {
  const data = ps("$r=Get-ItemProperty '" + uninstall + "' -ErrorAction Stop; " +
    "$p=Get-Process documentcraft-editor -ErrorAction SilentlyContinue; " +
    "@{version=$r.DisplayVersion;dir=$r.InstallLocation.Trim('\"');pid=$p.Id;path=$p.Path} | ConvertTo-Json -Compress");
  const info = JSON.parse(data);
  assert.equal(info.version, target);
  if (previous) {
    assert.ok(info.pid && info.pid !== previous);
    assert.equal(info.path.toLowerCase(), join(info.dir, exe).toLowerCase());
  }
  console.log(info);
  return info.dir;
}

/** 等待真实的 WebView2 页面，安装重启期间调试端口会暂时断开。 */
async function openEditor() {
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    const targets = await fetch(endpoint + "/json/list").then(r => r.json()).catch(() => []);
    if (i === 5 || i === 25) {
      console.log("窗口", targets.map(t => [t.type, t.title, t.url]));
      console.log(ps("Get-Process documentcraft-editor,msedgewebview2 -ErrorAction SilentlyContinue | Format-Table Id,Name,Responding,MainWindowTitle; Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | ForEach-Object { $_.CommandLine -split ' ' | Where-Object { $_ -like '--remote-debugging*' } }; Write-Output 'end'"));
    }
    if (!targets.some(t => t.type === "page" || t.type === "webview")) {
      continue;
    }
    const browser = await chromium.connectOverCDP(endpoint, { timeout: 15000 });
    const [page] = browser.contexts().flatMap(c => c.pages());
    assert.ok(page, JSON.stringify(targets.map(t => t.type)));
    console.log("WebView2", page.url());
    page.setDefaultTimeout(15000);
    await button(page, "设置").waitFor().catch(async error => {
      console.log(await page.locator("body").innerText());
      await screenshot(page, "startup");
      throw error;
    });
    return page;
  }
  throw new Error("未检测到编辑器窗口");
}

const button = (page, name) => page.getByRole("button", { name, exact: true });
const screenshot = (page, name) => page.screenshot({ path: join(out, scenario + "-" + name + ".png") });

async function settings(page, target) {
  await button(page, "设置").click();
  await button(page, "关于与更新").click();
  await page.getByText("v" + target, { exact: true }).waitFor();
}

/** 不点击检查或下载，等待旧版的默认自动更新完成，并由界面触发安装。 */
async function upgrade(page, pid) {
  await settings(page, "0.4.9");
  const ready = button(page, "重启并安装");
  await ready.or(page.locator(".dc-status-line.is-error")).first().waitFor({ timeout: 240000 });
  assert.ok(await ready.isVisible(), await page.locator(".dc-settings-content").innerText());
  await page.getByText("新版本 v" + version, { exact: true }).waitFor();
  await screenshot(page, "ready");
  console.log("0.4.9 已自动下载并验签", version);
  const closed = page.waitForEvent("close", { timeout: 60000 });
  await ready.click().catch(error => {
    if (!page.isClosed()) {
      throw error;
    }
  });
  await closed;
  for (let i = 0; i < 90; i++) {
    await sleep(1000);
    const current = ps("$p=Get-Process documentcraft-editor -ErrorAction SilentlyContinue; Write-Output $p.Id");
    if (Number(current) && Number(current) !== pid) {
      return installed(version, pid);
    }
  }
  throw new Error("新版未自动重启");
}

const manifest = await (await download(config.plugins.updater.endpoints[0])).json();
assert.equal(manifest.version, version);
const base = releases + "/download/v" + version + "/";
const receipt = await (await download(base + "receipt-" + version + ".json")).json();
assert.equal(receipt.installerSHA256.toLowerCase(), expected.toLowerCase());
assert.equal(ps("Test-Path '" + uninstall + "'"), "False");
const upgrading = scenario === "upgrade";
const initial = upgrading ? "0.4.9" : version;
const name = "DocumentCraft_" + initial + "_x64-setup.exe";
const installer = join(out, name);
const url = releases + "/download/v" + initial + "/" + name;
writeFileSync(installer, new Uint8Array(await (await download(url)).arrayBuffer()));
verify(installer, upgrading ? oldHash : expected);
execFileSync(installer, ["/S", "/NS"], { timeout: 180000, windowsHide: true });
const dir = installed(initial);
// 仅对临时机上的编辑器生效，确保 NSIS 重新启动的 WebView2 也能接受界面检查。
ps("$k='HKCU:\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments'; " +
   "New-Item $k -Force | Out-Null; New-ItemProperty $k -Name '" + exe + "' -Value '--remote-debugging-port=9223' -Force");
const app = spawn(join(dir, exe), [], {
  stdio: "inherit",
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9223" },
});
app.on("exit", code => console.log("初始进程退出码", code));
app.unref();
let page;
try {
  page = await openEditor();
  if (upgrading) {
    assert.equal(await upgrade(page, app.pid), dir);
    page = await openEditor();
  }
  verify(join(dir, exe), receipt.editorSHA256);
  verify(join(dir, "DocumentCraft-cli.exe"), receipt.sidecarSHA256);
  verify(join(dir, "builtin-template.docx"), receipt.templateSHA256);
  await settings(page, version);
  const offline = page.getByRole("switch", { name: "本地模式" });
  const localMode = await offline.getAttribute("aria-checked");
  console.log("本地模式", localMode);
  if (!upgrading) {
    assert.equal(localMode, "true");
  }
  if (localMode === "true") {
    await button(page, "检查更新").click();
    await page.getByText("本地模式已阻止联网。").waitFor();
    await screenshot(page, "offline");
    await offline.click();
  }
  await button(page, "检查更新").click();
  await page.getByText("当前已是最新版本。").waitFor({ timeout: 60000 });
  await screenshot(page, "current");
  console.log(scenario, version, "当前已是最新版本");
} catch (error) {
  if (page && !page.isClosed()) {
    console.log(await page.locator("body").innerText());
    await screenshot(page, "failure");
  }
  throw error;
} finally {
  await page?.context().browser()?.close();
}
