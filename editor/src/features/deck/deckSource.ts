import { useEffect, useState } from "react";
import { docflowStream, errorText } from "../../backend";
import { readCachedSlide, writeCachedSlide, type CachedSlide } from "./deckCache";

export type DeckAssetKind = "image" | "video" | "chart" | "table" | "group" | "shape" | "text";

export const DECK_ASSET_LABELS: Record<DeckAssetKind, string> = {
  image: "图片",
  video: "视频",
  chart: "图表",
  table: "表格",
  group: "组合",
  shape: "形状",
  text: "文字",
};

/** 源对象坐标是相对于原页的比例，属于文稿数据。 */
export interface SlideBounds {
  left: number;
  top: number;
  width: number;
  height: number;
  rotation: number;
}

export interface SourceAsset {
  shape_id: number;
  kind: DeckAssetKind;
  name: string;
  summary: string;
  text?: string;
  bounds: SlideBounds | null;
  fingerprint: string;
}

export interface SlideSource {
  status: "assets";
  path: string;
  slide_id: number;
  number: number;
  width: number;
  height: number;
  revision: string;
  assets: SourceAsset[];
}

interface SlideRender {
  status: "ok";
  png: string | null;
  warning: string;
}

interface SlidePreviewState {
  source: SlideSource | null;
  png: string | null;
  warning: string;
  error: string;
  loading: boolean;
}

const INITIAL: SlidePreviewState = {
  source: null,
  png: null,
  warning: "",
  error: "",
  loading: true,
};

function hasStatus(value: unknown, status: string): boolean {
  return typeof value === "object" && value !== null && "status" in value && value.status === status;
}

// 部分 COM 服务会复用同一进程，预览和导出串行使用演示软件。
let pendingOfficeJob: Promise<void> = Promise.resolve();

/** 在当前演示软件任务释放文稿后再运行下一项。 */
export function queueDeckOfficeJob<T>(task: () => Promise<T>): Promise<T> {
  const next = pendingOfficeJob.then(task);
  pendingOfficeJob = next.then(() => undefined, () => undefined);
  return next;
}

// 同一稿件同一页可能被多处同时请求（页列表缩略图、画布、素材清单），只启动一次 sidecar。
const sharedSlides = new Map<string, Promise<CachedSlide>>();

function sharedKey(path: string, slideId: number): string {
  return `${path.replaceAll("/", "\\").toLowerCase()}|${slideId}`;
}

/** 渲染一页旧稿，返回素材清单与页图。 */
async function requestSlide(path: string, slideId: number): Promise<CachedSlide> {
  let assets: SlideSource | null = null;
  const preview = docflowStream(["deck-preview", "--source", path, "--slide-id", String(slideId)], (event) => {
    if (hasStatus(event, "assets")) {
      assets = event as SlideSource;
    }
  });
  const result = await preview.done;
  if (!hasStatus(result, "ok")) {
    throw new Error("无法识别旧页预览结果。");
  }
  if (!assets) {
    throw new Error("没有收到这一页的素材清单。");
  }
  const { png, warning } = result as SlideRender;
  const slide: CachedSlide = { source: assets, png, warning };
  writeCachedSlide(path, (assets as SlideSource).revision, slideId, slide);
  return slide;
}

/** 共用同一页的渲染请求：并发调用排队复用同一个 sidecar 任务。 */
export function loadSlideShared(path: string, slideId: number): Promise<CachedSlide> {
  const key = sharedKey(path, slideId);
  const existing = sharedSlides.get(key);
  if (existing) {
    return existing;
  }
  const task = queueDeckOfficeJob(() => requestSlide(path, slideId));
  sharedSlides.set(key, task);
  const release = () => {
    if (sharedSlides.get(key) === task) {
      sharedSlides.delete(key);
    }
  };
  task.then(release, release);
  return task;
}

/** 读取当前页的素材清单和原页图像，丢弃已切走页面的结果。

    同一稿件同一修订的页会命中内存缓存，重看不再启动 sidecar；
    重试（attempt 递增）一律绕过缓存，确保拿到最新结果。
*/
export function useSlideSource(path: string, slideId: number, attempt: number, revision = ""): SlidePreviewState {
  const [state, setState] = useState(INITIAL);
  useEffect(() => {
    let current = true;
    const cached = attempt === 0 ? readCachedSlide(path, slideId, revision) : null;
    if (cached) {
      setState({ source: cached.source, png: cached.png, warning: cached.warning, error: "", loading: false });
      return () => {
        current = false;
      };
    }
    setState(INITIAL);
    const run = async () => {
      try {
        const slide = await loadSlideShared(path, slideId);
        if (!current) {
          return;
        }
        setState({ source: slide.source, png: slide.png, warning: slide.warning, error: "", loading: false });
      } catch (reason) {
        if (current) {
          setState({ ...INITIAL, error: errorText(reason), loading: false });
        }
      }
    };
    void run();
    return () => {
      current = false;
    };
  }, [path, slideId, attempt, revision]);
  return state;
}

/** 整册画布只要一张页图，用于原位素材的背景层。 */
export function useSourcePageImage(
  path: string | null,
  slideId: number | null,
  revision = "",
): { png: string | null; source: SlideSource | null; loading: boolean; error: string } {
  const [state, setState] = useState<{ png: string | null; source: SlideSource | null; loading: boolean; error: string }>(
    { png: null, source: null, loading: Boolean(path && slideId !== null), error: "" },
  );
  useEffect(() => {
    if (!path || slideId === null) {
      setState({ png: null, source: null, loading: false, error: "" });
      return undefined;
    }
    let current = true;
    const cached = readCachedSlide(path, slideId, revision);
    if (cached) {
      setState({ png: cached.png, source: cached.source, loading: false, error: "" });
      return () => {
        current = false;
      };
    }
    setState({ png: null, source: null, loading: true, error: "" });
    void loadSlideShared(path, slideId).then(
      (slide) => {
        if (current) {
          setState({ png: slide.png, source: slide.source, loading: false, error: "" });
        }
      },
      (reason: unknown) => {
        if (current) {
          setState({ png: null, source: null, loading: false, error: errorText(reason) });
        }
      },
    );
    return () => {
      current = false;
    };
  }, [path, slideId, revision]);
  return state;
}
