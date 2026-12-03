/**
 * 应用状态。编辑器实例本身不进 store，见 editor/editorHandle.ts；设置见 settings/settingsStore.ts；
 * Copilot 对话见 features/copilot/copilotStore.ts。
 */

import { create } from "zustand";
import type { IndexProgress, TreeNode } from "./backend";
import type { Note, NoteAnchor } from "./editor/annotations";
import type { HeadingItem } from "@vmark/utils/markdownOutline";
import type { SearchMode } from "./settings/schema";

export type SidebarView = "files" | "outline";
export type FileTreeExpansionUpdate = (expanded: Set<string>) => Set<string>;
export const EMPTY_FILE_TREE_EXPANSION = new Set<string>();
export const EMPTY_OUTLINE_COLLAPSE = new Set<string>();
export type RightPanel = "comments" | "copilot" | null;
export type SettingsTab = "appearance" | "editor" | "files" | "hotkeys" | "copilot" | "ai" | "word" | "figure" | "update";

/**
 * 文件树里复制或剪切的条目。用来给剪切的条目置灰；system 为 true 表示已经写入系统剪贴板（粘贴时以系统剪贴板为准），
 * 为 false 表示系统剪贴板不可用，只能在本应用内粘贴（DC-069）。
 */
export interface FileClipboard {
  path: string;
  mode: "copy" | "cut";
  system: boolean;
}

/** 搜索结果预览页要显示的文件和搜索条件（DC-066）。 */
export interface SearchPreviewTarget {
  path: string;
  name: string;
  query: string;
  mode: SearchMode;
  /** 点击的是哪一处匹配（位置说明，如「第 3 页」），预览页据此滚动到对应命中；点击文件行时为空。 */
  focusLocator: string;
}

/** 浮层：设置、插入表格、Quick Ask、文件属性、媒体压缩。同一时刻只显示一个。 */
export type Overlay =
  | { kind: "settings"; tab: SettingsTab }
  | { kind: "properties"; path: string }
  | { kind: "insertTable" }
  | { kind: "quickAsk"; commandName?: string }
  | { kind: "compress" }
  | null;

export interface ContextMenuState {
  x: number;
  y: number;
}

/** 点击编辑区图片后的路径浮窗（DC-079）：src 为 Markdown 中的原始路径，矩形为图片在窗口中的位置。 */
export interface ImagePopoverState {
  src: string;
  /** 图片加载失败（找不到文件）时为 true，此时不提供「打开所在文件夹」。 */
  missing: boolean;
  left: number;
  top: number;
  bottom: number;
}

/** 编辑区顶部的一个页签。内容和撤销历史保存在 documentActions 的页签现场中。 */
export interface DocumentTab {
  path: string;
  dirty: boolean;
}

/** 用读到的文件夹替换树中同路径的节点，只沿着路径前缀向下找，其余节点原样复用。 */
function replaceTreeNode(node: TreeNode, loaded: TreeNode): TreeNode {
  if (node.path === loaded.path) {
    return loaded;
  }
  const lower = loaded.path.toLowerCase();
  let changed = false;
  const children = node.children.map((child) => {
    if (!child.is_dir || !lower.startsWith(child.path.toLowerCase())) {
      return child;
    }
    const replaced = replaceTreeNode(child, loaded);
    changed = changed || replaced !== child;
    return replaced;
  });
  return changed ? { ...node, children } : node;
}

export interface AppState {
  workspace: string | null;
  tree: TreeNode | null;
  /** 按工作区保存已展开的目录，文件树被大纲或搜索结果替换时继续保留。 */
  fileTreeExpanded: Map<string, Set<string>>;
  filePath: string | null;
  dirty: boolean;
  /** 打开的页签，顺序即显示顺序；filePath 为当前页签。 */
  tabs: DocumentTab[];
  headings: HeadingItem[];
  /** 正文当前位置所属的标题。重复点击同节时可以再次定位侧栏。 */
  outlineLocation: { index: number } | null;
  /** 按文档保存大纲中已折叠的标题键（见 sidebar/outlineFold.ts）。 */
  outlineCollapsedByPath: Map<string, Set<string>>;
  /** 文档内容每次变化后递增，供批注面板刷新定位状态。 */
  docVersion: number;
  /** 当前页签从磁盘替换正文后递增，供大纲和文档内搜索同步。 */
  documentLoadVersion: number;
  /** 当前正文及选区中的非空白字符数（DC-083）。 */
  documentCharCount: number;
  selectionCharCount: number;
  notes: Note[];
  activeNoteId: string | null;
  notesLoading: boolean;
  sidebarView: SidebarView;
  rightPanel: RightPanel;
  overlay: Overlay;
  contextMenu: ContextMenuState | null;
  imagePopover: ImagePopoverState | null;
  /** 右键「添加批注」时捕获的选区，供批注面板打开后使用一次。 */
  commentRequest: NoteAnchor | null;
  /** 侧栏顶部的搜索框是否打开（Ctrl+F）。 */
  searchOpen: boolean;
  /** 搜索关键词，搜索框关闭时清空。 */
  searchQuery: string;
  /** 按快捷键打开搜索时递增，搜索框据此获得焦点。 */
  searchFocusRequest: number;
  /** 当前工作区的文档索引进度；未开始建立时为 null。 */
  indexProgress: IndexProgress | null;
  /** 索引进度变化时按节流递增，搜索结果据此刷新。 */
  indexVersion: number;
  /** 兼容 API 的 Key 只保存在本次会话内存中。 */
  apiKey: string;
  status: string;
  /** 图片改名会同步多个文档，期间暂停保存与关闭窗口，避免旧引用回写或操作中断。 */
  imageRenameRunning: boolean;
  /** 正在从磁盘刷新的 Markdown 页签。 */
  refreshingPath: string | null;
  /** 文件树里复制或剪切的条目。 */
  fileClipboard: FileClipboard | null;
  /** 搜索结果预览页，null 表示没有打开。 */
  preview: SearchPreviewTarget | null;

  setWorkspace: (workspace: string | null, tree: TreeNode | null) => void;
  setTree: (tree: TreeNode | null) => void;
  setFileTreeExpanded: (workspace: string | null, update: FileTreeExpansionUpdate) => void;
  /** 把按需加载读到的一个文件夹合并进当前目录树。 */
  mergeTreeNode: (loaded: TreeNode) => void;
  setFilePath: (path: string | null) => void;
  setDirty: (dirty: boolean) => void;
  markTabsDirty: (paths: string[]) => void;
  setImageRenameRunning: (running: boolean) => void;
  /** 在当前页签右侧加入页签；已存在时不变。 */
  openTab: (path: string) => void;
  removeTab: (path: string) => void;
  setHeadings: (headings: HeadingItem[], position?: number) => void;
  setOutlinePosition: (position: number, revealAgain?: boolean) => void;
  setOutlineCollapsed: (collapsed: Set<string>) => void;
  bumpDocVersion: () => void;
  setWordCounts: (total: number, selected: number) => void;
  setSidebarView: (view: SidebarView) => void;
  setRightPanel: (panel: RightPanel) => void;
  setOverlay: (overlay: Overlay) => void;
  openSettings: (tab?: SettingsTab) => void;
  setContextMenu: (menu: ContextMenuState | null) => void;
  setImagePopover: (popover: ImagePopoverState | null) => void;
  requestComment: (anchor: NoteAnchor) => void;
  clearCommentRequest: () => void;
  setSearchQuery: (query: string) => void;
  openSearch: () => void;
  closeSearch: () => void;
  setIndexProgress: (progress: IndexProgress | null, refresh: boolean) => void;
  setApiKey: (key: string) => void;
  setStatus: (status: string) => void;
  setFileClipboard: (clipboard: FileClipboard | null) => void;
  setPreview: (preview: SearchPreviewTarget | null) => void;
}

/** 在按正文位置排列的标题中二分查找，取当前位置前的最后一个标题。 */
function locateOutlineHeading(
  headings: HeadingItem[],
  position: number | undefined,
  previous: AppState["outlineLocation"],
): AppState["outlineLocation"] {
  if (position === undefined) {
    return null;
  }
  let first = 0;
  let last = headings.length;
  while (first < last) {
    const middle = Math.floor((first + last) / 2);
    if (headings[middle].line <= position) {
      first = middle + 1;
    } else {
      last = middle;
    }
  }
  const index = first - 1;
  if (index < 0) {
    return null;
  }
  return previous?.index === index ? previous : { index };
}

export const useAppStore = create<AppState>((set) => ({
  workspace: null,
  tree: null,
  fileTreeExpanded: new Map<string, Set<string>>(),
  filePath: null,
  dirty: false,
  tabs: [],
  headings: [],
  outlineLocation: null,
  outlineCollapsedByPath: new Map<string, Set<string>>(),
  docVersion: 0,
  documentLoadVersion: 0,
  documentCharCount: 0,
  selectionCharCount: 0,
  notes: [],
  activeNoteId: null,
  notesLoading: false,
  sidebarView: "files",
  rightPanel: null,
  overlay: null,
  contextMenu: null,
  imagePopover: null,
  commentRequest: null,
  searchOpen: false,
  searchQuery: "",
  searchFocusRequest: 0,
  indexProgress: null,
  indexVersion: 0,
  apiKey: "",
  status: "",
  imageRenameRunning: false,
  refreshingPath: null,
  fileClipboard: null,
  preview: null,

  // 换工作区后旧的索引进度不再适用。
  setWorkspace: (workspace, tree) => set((state) => ({ workspace, tree, indexProgress: workspace === state.workspace ? state.indexProgress : null })),
  setTree: (tree) => set({ tree }),
  setFileTreeExpanded: (workspace, update) => set((state) => {
    if (!workspace) {
      return state;
    }
    // 异步文件操作只更新发起时所在的工作区。
    const previous = state.fileTreeExpanded.get(workspace) ?? EMPTY_FILE_TREE_EXPANSION;
    const fileTreeExpanded = new Map(state.fileTreeExpanded);
    fileTreeExpanded.set(workspace, update(previous));
    return { fileTreeExpanded };
  }),
  mergeTreeNode: (loaded) => set((state) => ({ tree: state.tree ? replaceTreeNode(state.tree, loaded) : state.tree })),
  // 大纲当前定位依赖正文位置，换文档时重新计算。
  setFilePath: (filePath) => set((state) => {
    if (state.filePath === filePath) {
      return state;
    }
    return { filePath, outlineLocation: null, commentRequest: null };
  }),
  // 未保存状态同时记在当前页签上，切换页签后据此恢复。
  setDirty: (dirty) =>
    set((state) => ({
      dirty,
      tabs: state.tabs.map((tab) => (tab.path === state.filePath ? { ...tab, dirty } : tab)),
    })),
  markTabsDirty: (paths) => set((state) => ({
    dirty: state.dirty || (state.filePath !== null && paths.includes(state.filePath)),
    tabs: state.tabs.map((tab) => paths.includes(tab.path) ? { ...tab, dirty: true } : tab),
  })),
  setImageRenameRunning: (imageRenameRunning) => set({ imageRenameRunning }),
  openTab: (path) =>
    set((state) => {
      if (state.tabs.some((tab) => tab.path === path)) {
        return {};
      }
      const index = state.tabs.findIndex((tab) => tab.path === state.filePath);
      const tabs = [...state.tabs];
      tabs.splice(index + 1, 0, { path, dirty: false });
      return { tabs };
    }),
  removeTab: (path) => set((state) => ({ tabs: state.tabs.filter((tab) => tab.path !== path) })),
  setHeadings: (headings, position) => set((state) => ({
    headings,
    outlineLocation: locateOutlineHeading(headings, position, state.outlineLocation),
  })),
  setOutlinePosition: (position, revealAgain = false) => set((state) => {
    const previous = revealAgain ? null : state.outlineLocation;
    const outlineLocation = locateOutlineHeading(state.headings, position, previous);
    return outlineLocation === state.outlineLocation ? state : { outlineLocation };
  }),
  setOutlineCollapsed: (collapsed) => set((state) => {
    if (!state.filePath) {
      return state;
    }
    const outlineCollapsedByPath = new Map(state.outlineCollapsedByPath);
    if (collapsed.size > 0) {
      outlineCollapsedByPath.set(state.filePath, collapsed);
    } else {
      outlineCollapsedByPath.delete(state.filePath);
    }
    return { outlineCollapsedByPath };
  }),
  bumpDocVersion: () => set((state) => ({ docVersion: state.docVersion + 1 })),
  setWordCounts: (documentCharCount, selectionCharCount) =>
    set((state) => {
      if (state.documentCharCount === documentCharCount && state.selectionCharCount === selectionCharCount) {
        return state;
      }
      return { documentCharCount, selectionCharCount };
    }),
  setSidebarView: (sidebarView) => set({ sidebarView }),
  setRightPanel: (rightPanel) => set({ rightPanel, commentRequest: null }),
  setOverlay: (overlay) => set({ overlay, contextMenu: null }),
  openSettings: (tab = "appearance") => set({ overlay: { kind: "settings", tab }, contextMenu: null }),
  setContextMenu: (contextMenu) => set({ contextMenu }),
  setImagePopover: (imagePopover) => set({ imagePopover }),
  requestComment: (anchor) => set({ rightPanel: "comments", commentRequest: anchor }),
  clearCommentRequest: () => set({ commentRequest: null }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  // 搜索的是整个工作区，结果替换目录树，所以打开搜索时切到「文件」视图。
  openSearch: () => set((state) => ({ searchOpen: true, sidebarView: "files", searchFocusRequest: state.searchFocusRequest + 1 })),
  closeSearch: () => set({ searchOpen: false, searchQuery: "" }),
  setIndexProgress: (indexProgress, refresh) =>
    set((state) => ({ indexProgress, indexVersion: refresh ? state.indexVersion + 1 : state.indexVersion })),
  setApiKey: (apiKey) => set({ apiKey }),
  setStatus: (status) => set({ status }),
  setFileClipboard: (fileClipboard) => set({ fileClipboard }),
  setPreview: (preview) => set({ preview }),
}));

/** 工作区内全部 Markdown 文件的绝对路径，供 [[ 提及与命令模板解析笔记。 */
export function workspaceFiles(tree: TreeNode | null): string[] {
  if (!tree) {
    return [];
  }
  const files: string[] = [];
  const walk = (node: TreeNode) => {
    for (const child of node.children) {
      if (child.is_dir) {
        walk(child);
      } else if (/\.(md|markdown)$/i.test(child.name)) {
        files.push(child.path);
      }
    }
  };
  walk(tree);
  return files;
}
