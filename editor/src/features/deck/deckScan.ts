import { useCallback, useEffect, useState } from "react";
import { docflow, docflowStream, errorText } from "../../backend";
import { rememberRevision } from "./deckCache";
import { queueDeckOfficeJob } from "./deckSource";

/** 结构层给出的一页概要：不需要演示软件，几百毫秒能读完几十页。 */
export interface DeckPageSummary {
  slide_id: number;
  number: number;
  part: string;
  title: string;
  texts: string[];
  counts: Record<string, number>;
}

export interface DeckScan {
  status: "ok";
  path: string;
  revision: string;
  width: number;
  height: number;
  pages: DeckPageSummary[];
}

export interface DeckScanState {
  scan: DeckScan | null;
  error: string;
  loading: boolean;
}

interface DeckRenderPage {
  slide_id: number;
  number: number;
  file: string | null;
  bytes: number;
  warning: string;
}

interface DeckRenderResult {
  status: "ok" | "partial" | "unavailable";
  message?: string;
  output?: string;
  pages?: DeckRenderPage[];
  missing?: number[];
}

/** 扫描整册结构：页序、标题与文字，用于页面清单和整册预览的第一层。 */
export function scanDeck(path: string): Promise<DeckScan> {
  return docflow<DeckScan>(["deck-scan", "--source", path]);
}

/** 读取整册结构；同一稿件的修订版本会记进缓存，供页图缓存判断是否过期。 */
export function useDeckScan(path: string | null): DeckScanState {
  const [state, setState] = useState<DeckScanState>({ scan: null, error: "", loading: Boolean(path) });
  useEffect(() => {
    if (!path) {
      setState({ scan: null, error: "", loading: false });
      return;
    }
    let current = true;
    setState({ scan: null, error: "", loading: true });
    const request = async () => {
      try {
        const scan = await scanDeck(path);
        if (!current) {
          return;
        }
        rememberRevision(path, scan.revision);
        setState({ scan, error: "", loading: false });
      } catch (reason) {
        if (current) {
          setState({ scan: null, error: errorText(reason), loading: false });
        }
      }
    };
    void request();
    return () => {
      current = false;
    };
  }, [path]);
  return state;
}

/** 批量导出整册页图到缓存目录，逐页回调以便界面边出边显示。 */
export async function renderDeckPages(
  path: string,
  output: string,
  slideIds: number[],
  onPage: (page: DeckRenderPage) => void,
  job?: string,
): Promise<DeckRenderResult> {
  const args = ["deck-render", "--source", path, "--output", output];
  if (slideIds.length > 0) {
    args.push("--slides", slideIds.join(","));
  }
  const handle = docflowStream(args, (event) => {
    if (typeof event === "object" && event !== null && "status" in event && event.status === "page") {
      onPage(event as unknown as DeckRenderPage);
    }
  }, job ? { job } : {});
  return (await handle.done) as DeckRenderResult;
}

/** 取一个可写目录作为整册页图输出位置，缺省放在工作区下的 .documentcraft 缓存里。 */
export function deckRenderOutput(workspace: string): string {
  return `${workspace}\\.documentcraft\\deck-render`;
}

/** 允许界面在需要时主动重新扫描（例如用户手动刷新）。 */
export function useReloadScan(): [number, () => void] {
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  return [attempt, reload];
}

/** 串行执行演示软件任务，避免整册导出与单页预览同时驱动同一个实例。 */
export function queueDeckRender<T>(task: () => Promise<T>): Promise<T> {
  return queueDeckOfficeJob(task);
}
