/** 保存 WebView 本机的会话路径和视图状态。正文重新从磁盘读取，未保存的内容留在当前运行中。 */

import type { DocumentReadingState } from "./editor/editorHandle";
import type { SidebarView } from "./store";

const SESSION_KEY = "documentcraft.editor-session.v1";

export interface EditorSession {
  workspace: string | null;
  tabs: string[];
  activePath: string | null;
  sidebarView: SidebarView;
  fileTreeExpanded: Map<string, Set<string>>;
  outlineCollapsedByPath: Map<string, Set<string>>;
  readingByPath: Map<string, DocumentReadingState>;
}

function pathOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function savedEntries(value: unknown): Array<[string, unknown]> {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((entry): entry is [string, unknown] => Array.isArray(entry) && typeof entry[0] === "string");
}

function savedSets(value: unknown): Map<string, Set<string>> {
  return new Map(savedEntries(value).map(([path, items]) => [path, new Set(strings(items))]));
}

function savedReadingState(value: unknown): DocumentReadingState | null {
  const reading = value as Partial<DocumentReadingState> | null;
  const position = reading?.position;
  if (typeof position !== "number" || !Number.isSafeInteger(position) || !reading?.viewport) {
    return null;
  }
  const { scrollTop, anchor } = reading.viewport;
  if (!Number.isFinite(scrollTop)) {
    return null;
  }
  const validAnchor = anchor && Number.isSafeInteger(anchor.position) && anchor.position >= 0 && Number.isFinite(anchor.offset);
  return {
    position: Math.max(0, position),
    viewport: { scrollTop: Math.max(0, scrollTop), anchor: validAnchor ? anchor : null },
  };
}

/** 读取最近一次结束时的会话。首次启动或存储不可用时沿用应用默认状态。 */
export function readEditorSession(): EditorSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) {
      return null;
    }
    const data = JSON.parse(raw) as Record<string, unknown> | null;
    if (!data) {
      return null;
    }
    const tabs = [...new Set(strings(data.tabs).filter((path) => /\.(md|markdown)$/i.test(path)))];
    const readingByPath = new Map<string, DocumentReadingState>();
    for (const [path, value] of savedEntries(data.readingByPath)) {
      const reading = savedReadingState(value);
      if (reading) {
        readingByPath.set(path, reading);
      }
    }
    return {
      workspace: pathOrNull(data.workspace),
      tabs,
      activePath: pathOrNull(data.activePath),
      sidebarView: data.sidebarView === "outline" ? "outline" : "files",
      fileTreeExpanded: savedSets(data.fileTreeExpanded),
      outlineCollapsedByPath: savedSets(data.outlineCollapsedByPath),
      readingByPath,
    };
  } catch (error) {
    console.warn("无法读取编辑会话。", error);
    return null;
  }
}

/** 在窗口关闭前同步写入，避免退出时尚有待执行的持久化任务。 */
export function writeEditorSession(session: EditorSession): void {
  try {
    window.localStorage.setItem(SESSION_KEY, JSON.stringify({
      ...session,
      fileTreeExpanded: Array.from(session.fileTreeExpanded, ([path, expanded]) => [path, [...expanded]]),
      outlineCollapsedByPath: Array.from(session.outlineCollapsedByPath, ([path, collapsed]) => [path, [...collapsed]]),
      readingByPath: [...session.readingByPath],
    }));
  } catch (error) {
    console.warn("无法保存编辑会话。", error);
  }
}
