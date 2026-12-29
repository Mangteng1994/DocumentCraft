// 在 IPC 边界观察真实发送内容。不得连接用户配置的模型。
import assert from "node:assert/strict";
import { load } from "./load-test-module.mjs";

for (const mode of ["offline", "cancel", "accept", "stop"]) {
  const calls = [];
  const settings = { getSettings: () => ({ update: { offline: mode === "offline" } }) };
  const backend = load("backend.ts", {
    "./settings/settingsStore": settings,
    "@tauri-apps/api/core": {
      Channel: class {},
      invoke: async (command, params) => {
        calls.push({ command, params });
        if (command === "docflow_run") {
          return JSON.stringify({ provider: "api", endpoint: "http://127.0.0.1:81" });
        }
        return "{}";
      },
    },
  });
  const status = load("features/settings/aiStatus.ts", { "../../backend": backend });
  const client = load("features/copilot/chatClient.ts", {
    "../../backend": backend,
    "../../store": { useAppStore: { getState: () => ({ apiKey: "KEY", filePath: "NEIGHBOR" }) } },
    "../../settings/settingsStore": settings,
    "../settings/aiStatus": status,
    "@tauri-apps/plugin-dialog": { ask: async (text) => {
      assert.match(text, /127\.0\.0\.1:81/);
      assert.match(text, /BODY/);
      assert.doesNotMatch(text, /KEY|NEIGHBOR/);
      return mode !== "cancel";
    } },
  });
  const request = client.streamChat("system", [{ role: "user", content: "BODY" }], () => {});
  if (mode === "stop") {
    await request.cancel();
  }
  if (mode === "accept") {
    await request.done;
  } else {
    await assert.rejects(request.done, /取消|本地模式/);
  }
  const sent = calls.filter(({ command }) => command === "docflow_stream");
  assert.equal(sent.length, Number(mode === "accept"));
  if (sent.length) {
    assert.doesNotMatch(sent[0].params.input, /KEY|NEIGHBOR/);
    assert.equal(JSON.parse(sent[0].params.input).connection.endpoint, "http://127.0.0.1:81");
  }
  if (mode === "offline") {
    await assert.rejects(backend.docflow(["illustrate"]), /本地模式/);
    assert.equal(calls.length, 0);
  }
  console.log(mode, sent.length);
}

// 更新插件替身只记录调用顺序。真实签名另由 Rust 验证器检查。
for (const mode of ["offline", "disconnect", "dirty", "failedBackup", "newEdit", "ready"]) {
  const calls = [];
  const tab = { path: "paper.md", dirty: mode === "dirty" };
  const updater = load("features/updater/updaterStore.ts", {
    zustand: await import("zustand"),
    "@tauri-apps/api/app": {},
    "@tauri-apps/api/core": { invoke: async (command) => {
      calls.push(command);
      return 0;
    } },
    "@tauri-apps/plugin-updater": { check: async () => {
      calls.push("check");
      return {
        version: "test",
        download: async () => {
          calls.push("download");
          if (mode === "disconnect") {
            throw new Error("disconnected");
          }
        },
        install: async () => calls.push("install"),
      };
    } },
    "../../paths": { fileName: (path) => path },
    "../../documentActions": { finishNoteWrites: async () => true, saveEditorSession() {} },
    "../../store": { useAppStore: { getState: () => ({ tabs: [tab] }) } },
    "../../settings/settingsStore": {
      getSettings: () => ({ update: { offline: mode === "offline", autoDownload: true } }),
      useSettings: { getState: () => ({ update() {} }) },
    },
    "../../backend": { requestNotes: async (action) => {
      calls.push(action);
      if (mode === "failedBackup") {
        throw new Error("backup failed");
      }
      tab.dirty = mode === "newEdit";
    } },
  });
  await updater.checkForUpdate();
  await updater.installUpdate();
  assert.equal(calls.includes("install"), mode === "ready");
  if (mode === "offline") {
    assert.deepEqual(calls, []);
  }
  if (mode === "ready") {
    assert.deepEqual(calls.slice(-3), ["snapshot", "docflow_active", "install"]);
  }
  console.log(mode, calls.join(" "));
}
