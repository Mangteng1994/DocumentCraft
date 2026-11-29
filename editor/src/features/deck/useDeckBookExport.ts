import { useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { docflowStream, errorText, revealEntry } from "../../backend";
import { joinPath, safeFileName } from "../../paths";
import type { DeckDocument } from "./deckModel";
import { queueDeckOfficeJob } from "./deckSource";
import { useDeckStore } from "./deckStore";

type BookStage = "queued" | "resolve" | "page" | "verify";

interface BookProgress {
  status: "progress";
  stage: BookStage;
  done: number;
  total: number;
}

interface BookResult {
  status: "ok";
  output: string;
  engine: string;
  pages: number;
  elements: number;
  warnings: string[];
}

const STAGE_LABELS: Record<BookStage, string> = {
  queued: "正在准备导出，等待现有预览任务释放演示软件…",
  resolve: "正在核对整册草稿与旧稿来源…",
  page: "正在逐页生成幻灯片",
  verify: "正在核对导出文件的页与对象…",
};

const PPTX_FILTERS = [{ name: "PowerPoint 演示文稿", extensions: ["pptx"] }];

function statusIs(value: unknown, status: string): boolean {
  return typeof value === "object" && value !== null && "status" in value && value.status === status;
}

function progressText(progress: BookProgress | null): string {
  if (!progress) {
    return "";
  }
  const label = STAGE_LABELS[progress.stage];
  if (progress.stage !== "page") {
    return label;
  }
  return `${label}（${progress.done + 1}/${progress.total}）`;
}

/** 导出整册草稿：一页一页按草稿坐标生成，旧稿素材仍走原生对象。 */
export function useDeckBookExport(workspace: string | null) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<BookProgress | null>(null);
  const [result, setResult] = useState<BookResult | null>(null);
  const [error, setError] = useState("");

  const start = async (deck: DeckDocument) => {
    if (!workspace || running.current) {
      return;
    }
    running.current = true;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const name = safeFileName(deck.title.trim() || "新汇报");
      const output = await save({
        title: "整册导出为新的 PPTX",
        filters: PPTX_FILTERS,
        defaultPath: joinPath(workspace, `${name}-整册.pptx`),
      });
      if (!output) {
        return;
      }
      // 草稿路径一并传给 docflow：图片版位的相对路径要按草稿所在目录还原。
      const deckPath = useDeckStore.getState().file?.path ?? "";
      setProgress({ status: "progress", stage: "queued", done: 0, total: deck.pages.length });
      const report = await queueDeckOfficeJob(() => {
        const job = docflowStream(["deck-export", "--output", output], (value) => {
          if (statusIs(value, "progress")) {
            setProgress(value as BookProgress);
          }
        }, { input: { deck, deckPath } });
        return job.done;
      });
      if (!statusIs(report, "ok")) {
        throw new Error("整册导出没有返回有效的 PPTX 文件。");
      }
      setResult(report as BookResult);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setProgress(null);
      setBusy(false);
      running.current = false;
    }
  };

  const showOutput = async () => {
    if (!result) {
      return;
    }
    try {
      await revealEntry(result.output);
    } catch (reason) {
      setError(errorText(reason));
    }
  };

  return { busy, result, error, progress: progressText(progress), start, showOutput };
}
