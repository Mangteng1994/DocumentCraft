/**
 * 调用 docflow chat 的流式对话。AI 连接沿用「设置 → AI 连接」中保存的配置。
 */

import { ask } from "@tauri-apps/plugin-dialog";
import { getSettings } from "../../settings/settingsStore";
import { aiDestination, loadAiStatus } from "../settings/aiStatus";
import { cancelDocflow, docflowStream, newJobId } from "../../backend";
import { useAppStore } from "../../store";

export interface ApiMessage {
  role: "user" | "assistant";
  content: string;
}

interface DeltaLine {
  type?: string;
  text?: string;
}

export interface ChatRequest {
  job: string;
  done: Promise<void>;
  cancel: () => Promise<void>;
}

/** 发起一次流式对话，每段文字回调 onDelta。 */
export function streamChat(system: string, messages: ApiMessage[], onDelta: (text: string) => void): ChatRequest {
  const job = newJobId("chat");
  let cancelled = false;
  let started = false;
  const run = async () => {
    if (getSettings().update.offline) {
      throw new Error("本地模式已阻止外发，请在更新设置中关闭本地模式。");
    }
    const status = await loadAiStatus();
    const connection = { provider: status.provider, endpoint: status.endpoint };
    const preview = messages.map(({ role, content }) => {
      return role + "（" + content.length + " 字符）" + content.slice(0, 100);
    });
    const confirmed = !cancelled && await ask(
      "将向 " + aiDestination(status) + " 发送系统指令（" + system.length
      + " 字符）及以下消息全文，含已附加的笔记和选区。每条预览前 100 字符。\n"
      + preview.join("\n"),
      { title: "确认本次对话外发", okLabel: "发送", cancelLabel: "取消" },
    );
    if (!confirmed || cancelled) {
      throw new Error("已取消外发。");
    }
    started = true;
    const handle = docflowStream(["chat"], (value) => {
      const line = value as DeltaLine;
      if (line.type === "delta" && typeof line.text === "string") {
        onDelta(line.text);
      }
    }, { job, input: { system, messages, connection }, apiKey: useAppStore.getState().apiKey });
    await handle.done;
  };
  return {
    job,
    done: run(),
    cancel: async () => {
      cancelled = true;
      if (started) {
        await cancelDocflow(job);
      }
    },
  };
}
