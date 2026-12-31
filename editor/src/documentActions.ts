/**
 * 打开工作区、切换文档、保存与批注读写。
 */

import { ask, message, open, save } from "@tauri-apps/plugin-dialog";
import { writeText as writeClipboard } from "@tauri-apps/plugin-clipboard-manager";
import {
  clipboardClear,
  clipboardReadFiles,
  clipboardWriteFiles,
  copyEntry,
  createFolder,
  createMarkdown,
  docflow,
  requestNotes,
  errorText,
  imageRenameDocuments,
  listDir,
  listTree,
  moveEntry,
  openPath,
  readOriginal,
  saveCopy,
  renameEntry,
  renameImageWithReferences,
  revealEntry,
  trashEntry,
  writeText,
  type ImageReferenceChange,
} from "./backend";
import { setDocumentDirectory, syncDocumentImages } from "./editor/assets";
import {
  baselineMarkdown,
  currentMarkdown,
  getEditor,
  loadMarkdown,
  markClean,
  restoreDocument,
  revealOccurrence,
  snapshotDocument,
  type DocumentReadingState,
  type DocumentSnapshot,
} from "./editor/editorHandle";
import { annotationKey, setAnnotationMeta, type Note, type NoteAnchor } from "./editor/annotations";
import { readEditorSession, writeEditorSession } from "./editorSession";
import { fileName, joinPath, parentDirectory } from "./paths";
import { imageReferenceTransaction, isManagedImage, registerImageRename, rewriteImageMarkdown } from "./editor/imageReferences";
import { MAX_RECENT_WORKSPACES } from "./settings/schema";
import { useSettings } from "./settings/settingsStore";
import { useAppStore, type SearchPreviewTarget } from "./store";

/** 关闭有未保存修改的页签前询问是否保存，返回 false 表示保存失败、操作中止。 */
async function confirmLeave(): Promise<boolean> {
  const { dirty, filePath } = useAppStore.getState();
  if (!dirty || !filePath) {
    return true;
  }
  const save = await ask(`「${fileName(filePath)}」有未保存的修改，是否先保存？`, {
    title: "DocumentCraft",
    kind: "warning",
    okLabel: "保存",
    cancelLabel: "不保存",
  });
  if (save) {
    return saveDocument();
  }
  return true;
}

function showAllFiles(): boolean {
  return useSettings.getState().settings.files.showAllFiles;
}

/** 在目录下新建 Markdown 并打开。名称缺少 .md 扩展名时自动补上。成功返回新文件路径，失败返回 null。 */
export async function createNote(directory: string, name: string): Promise<string | null> {
  const store = useAppStore.getState();
  const hasExtension = /\.(md|markdown)$/i.test(name.trim());
  const entryName = hasExtension ? name.trim() : `${name.trim()}.md`;
  try {
    const path = await createMarkdown(directory, entryName);
    await refreshTree();
    await openDocument(path);
    return path;
  } catch (error) {
    store.setStatus(errorText(error));
    return null;
  }
}

const importing = new Set<string>();

/** 在原目录生成独立副本，转换期间切换工作区后不再打开旧工作区的文件。 */
export async function importMarkdown(source: string): Promise<void> {
  const { workspace, setStatus } = useAppStore.getState();
  if (!workspace || importing.has(source)) return;
  importing.add(source);
  setStatus(`正在将「${fileName(source)}」转换为 Markdown…`);
  try {
    const { output } = await docflow<{ output: string }>(["to-markdown", "--source", source]);
    if (useAppStore.getState().workspace !== workspace) return;
    await refreshTree();
    if (useAppStore.getState().workspace === workspace && await openDocument(output)) {
      setStatus(`已生成「${fileName(output)}」`);
    }
  } catch (error) {
    setStatus(`转换「${fileName(source)}」失败：${errorText(error)}`);
  } finally {
    importing.delete(source);
  }
}

/** 在目录下新建文件夹。成功返回路径，失败返回 null。 */
export async function createFolderIn(directory: string, name: string): Promise<string | null> {
  const store = useAppStore.getState();
  try {
    const path = await createFolder(directory, name.trim());
    await refreshTree();
    return path;
  } catch (error) {
    store.setStatus(errorText(error));
    return null;
  }
}

export async function refreshTree(): Promise<void> {
  const store = useAppStore.getState();
  if (!store.workspace) {
    return;
  }
  try {
    const tree = await listTree(store.workspace, showAllFiles());
    store.setTree(tree);
  } catch (error) {
    store.setStatus(errorText(error));
  }
}

// 文件树暂时被大纲或搜索结果替换时，读取仍然有效。返回文件树后复用进行中的请求。
const pendingFolderReads = new Set<string>();

/** 按需加载：读取一个文件夹的子项并合并进目录树。失败时原因显示在状态栏，该文件夹保持未读取。 */
export async function loadFolder(path: string): Promise<void> {
  const { workspace } = useAppStore.getState();
  if (!workspace) {
    return;
  }
  const showAll = showAllFiles();
  const request = JSON.stringify([workspace, path, showAll]);
  if (pendingFolderReads.has(request)) {
    return;
  }
  pendingFolderReads.add(request);
  const isCurrent = () => useAppStore.getState().workspace === workspace && showAllFiles() === showAll;
  try {
    const node = await listDir(path, showAll);
    if (isCurrent()) {
      useAppStore.getState().mergeTreeNode(node);
    }
  } catch (error) {
    if (isCurrent()) {
      useAppStore.getState().setStatus(errorText(error));
    }
  } finally {
    pendingFolderReads.delete(request);
  }
}

export async function chooseWorkspace(): Promise<void> {
  const selected = await open({ directory: true, multiple: false, title: "打开工作区文件夹" });
  if (typeof selected !== "string") {
    return;
  }
  await openWorkspace(selected);
}

/** 把工作区移到最近列表最前面。 */
function rememberWorkspace(root: string): void {
  const settings = useSettings.getState();
  const previous = settings.settings.history.recentWorkspaces;
  const others = previous.filter((item) => item.toLowerCase() !== root.toLowerCase());
  const recentWorkspaces = [root, ...others].slice(0, MAX_RECENT_WORKSPACES);
  settings.update("history", { recentWorkspaces });
}

/** 从最近列表中移除一个工作区，不影响磁盘上的文件夹。 */
export function forgetWorkspace(root: string): void {
  const settings = useSettings.getState();
  const previous = settings.settings.history.recentWorkspaces;
  const recentWorkspaces = previous.filter((item) => item.toLowerCase() !== root.toLowerCase());
  settings.update("history", { recentWorkspaces });
}

let workspaceRequest = 0;

/** 打开工作区。恢复会话时保留已选中的侧栏视图，新选的工作区始终优先。 */
export async function openWorkspace(root: string, options: { restore?: boolean } = {}): Promise<void> {
  const request = ++workspaceRequest;
  const store = useAppStore.getState();
  try {
    const tree = await listTree(root, showAllFiles());
    if (request !== workspaceRequest) {
      return;
    }
    store.setWorkspace(root, tree);
    if (!options.restore) {
      store.setSidebarView("files");
      rememberWorkspace(root);
    }
  } catch (error) {
    if (request === workspaceRequest) {
      if (options.restore) {
        store.setWorkspace(null, null);
      }
      store.setStatus(errorText(error));
    }
  }
}

/** 用系统默认应用打开非 Markdown 文件。程序和脚本由后端拒绝，原因显示在状态栏。 */
export async function openWithSystem(path: string, name: string): Promise<void> {
  const store = useAppStore.getState();
  try {
    await openPath(path);
    store.setStatus(`已用默认应用打开 ${name}`);
  } catch (error) {
    store.setStatus(errorText(error));
  }
}

/** 打开文档并选中第 occurrence 处（从 0 起）与 query 相同的文字，供搜索结果跳转。 */
export async function openSearchResult(path: string, query: string, occurrence: number): Promise<void> {
  const opened = await openDocument(path);
  if (!opened) {
    return;
  }
  const found = revealOccurrence(query, occurrence);
  if (!found) {
    useAppStore.getState().setStatus("已打开文档，但搜索文字在排版后的正文中找不到（可能位于链接地址或代码标记中）。");
  }
}

export async function chooseFile(): Promise<void> {
  const selected = await open({
    multiple: false,
    title: "打开 Markdown",
    filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
  });
  if (typeof selected !== "string") {
    return;
  }
  const { workspace } = useAppStore.getState();
  const insideWorkspace = workspace !== null && selected.toLowerCase().startsWith(workspace.toLowerCase());
  if (!insideWorkspace) {
    await openWorkspace(parentDirectory(selected));
  }
  await openDocument(selected);
}

/** 各页签的编辑现场，键为文档路径。当前页签的现场在切走时才写入。 */
const originals = new Map<string, string>();
const snapshots = new Map<string, DocumentSnapshot>();
const pendingSaves = new Set<Promise<boolean>>();
let openRequest = 0;
let sessionRestoreStarted = false;
let restoredActivePath: string | null = null;
let restoredReading = new Map<string, DocumentReadingState>();

/** 恢复上次的工作区和页签。先读活动文档，其他页签在用户切过去时再读磁盘。 */
export async function restoreEditorSession(): Promise<void> {
  if (sessionRestoreStarted) {
    return;
  }
  sessionRestoreStarted = true;
  const session = readEditorSession();
  if (!session) {
    return;
  }

  const store = useAppStore.getState();
  useAppStore.setState({
    fileTreeExpanded: session.fileTreeExpanded,
    outlineCollapsedByPath: session.outlineCollapsedByPath,
    sidebarView: session.sidebarView,
  });
  if (session.workspace && workspaceRequest === 0) {
    store.setWorkspace(session.workspace, null);
    void openWorkspace(session.workspace, { restore: true });
  }
  if (openRequest > 0 || store.tabs.length > 0) {
    return;
  }

  restoredReading = session.readingByPath;
  restoredActivePath = session.activePath;
  useAppStore.setState({ tabs: session.tabs.map((path) => ({ path, dirty: false })) });
  const candidates = [restoredActivePath, ...session.tabs.filter((path) => path !== restoredActivePath)];
  for (const path of candidates) {
    if (!path || !useAppStore.getState().tabs.some((tab) => tab.path === path)) {
      continue;
    }
    const opening = openDocument(path);
    const request = openRequest;
    if (await opening || request !== openRequest) {
      break;
    }
    store.removeTab(path);
  }
  restoredActivePath = null;
}

/** 记录打开的文件和侧栏状态，供窗口关闭或安装更新后重新启动时使用。 */
export function saveEditorSession(): void {
  if (!sessionRestoreStarted) {
    return;
  }
  const store = useAppStore.getState();
  rememberCurrent();
  const tabs = store.tabs.map((tab) => tab.path);
  const readingByPath = new Map<string, DocumentReadingState>();
  for (const path of tabs) {
    const snapshot = snapshots.get(path);
    const reading = snapshot ? { position: snapshot.state.selection.head, viewport: snapshot.viewport } : restoredReading.get(path);
    if (reading) {
      readingByPath.set(path, reading);
    }
  }
  const activePath = store.filePath ?? restoredActivePath;
  writeEditorSession({
    workspace: store.workspace,
    tabs,
    activePath: activePath && tabs.includes(activePath) ? activePath : null,
    sidebarView: store.sidebarView,
    fileTreeExpanded: store.fileTreeExpanded,
    outlineCollapsedByPath: store.outlineCollapsedByPath,
    readingByPath,
  });
}

/** 图片物理改名，同时更新工作区磁盘引用、所有页签现场，保留正文的未保存修改和撤销历史。 */
export async function renameDocumentImage(source: string, newStem: string): Promise<number> {
  const store = useAppStore.getState();
  if (store.imageRenameRunning) {
    throw new Error("已有图片正在改名，请稍候再试。");
  }
  store.setImageRenameRunning(true);
  try {
    // 先等此前发起的保存结束；期间新保存会被拦住，防止旧地址晚于改名回写。
    await Promise.all([...pendingSaves]);
    return await performImageRename(source, newStem);
  } finally {
    store.setImageRenameRunning(false);
  }
}

/** 在已暂停保存的窗口内检查引用、提交文件改名，再更新编辑器现场。 */
async function performImageRename(source: string, newStem: string): Promise<number> {
  const store = useAppStore.getState();
  const document = store.filePath;
  const editor = getEditor();
  if (!document || !editor) {
    throw new Error("请先打开包含这张图片的文档。");
  }
  if (!isManagedImage(document, source)) {
    throw new Error("仅支持重命名当前文档 assets 文件夹中的图片。");
  }
  const name = fileName(source);
  const dot = name.lastIndexOf(".");
  const stem = newStem.trim();
  if (!stem) {
    throw new Error("图片名称不能为空。");
  }
  const targetName = `${stem}${name.slice(dot)}`;
  if (targetName === name) {
    return 0;
  }
  const target = joinPath(parentDirectory(source), targetName);
  const root = store.workspace && isInside(document, store.workspace) ? store.workspace : parentDirectory(document);
  const documents = await imageRenameDocuments(root, store.tabs.map((tab) => tab.path));
  const changes: ImageReferenceChange[] = [];
  for (let index = 0; index < documents.length; index += 1) {
    const candidate = documents[index];
    const content = rewriteImageMarkdown(candidate.content, candidate.path, source, target);
    if (content !== candidate.content) {
      changes.push({ path: candidate.path, original: candidate.content, content });
    }
    if (index % 16 === 0) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    }
  }
  // 后端持有文件句柄完成版本核对与回写，出现外部修改、重名或写入失败时不会留下部分更新。
  const renamed = await renameImageWithReferences(document, source, stem, changes);
  for (const change of changes) {
    if (originals.get(change.path) === change.original) {
      originals.set(change.path, change.content);
    }
  }
  registerImageRename(source, renamed);
  // 扫描期间用户可能切换页签，因此在成功后读取最新的当前文档与现场。
  const current = useAppStore.getState();
  const activePath = current.filePath;
  const activeEditor = getEditor();
  const wasDirty = current.dirty;
  const needsSave: string[] = [];
  const wasScanned = (path: string) => documents.some((candidate) => isInside(path, candidate.path) && isInside(candidate.path, path));
  for (const [path, snapshot] of snapshots) {
    const transaction = imageReferenceTransaction(snapshot.state, path, source, renamed);
    if (transaction) {
      const baseline = baselineMarkdown(snapshot.clean, snapshot.options, snapshot.lineEnding);
      snapshots.set(path, {
        ...snapshot,
        state: snapshot.state.apply(transaction),
        clean: rewriteImageMarkdown(baseline, path, source, renamed),
      });
      if (!wasScanned(path)) {
        needsSave.push(path);
      }
    }
  }
  if (activePath && activeEditor) {
    const transaction = imageReferenceTransaction(activeEditor.state, activePath, source, renamed);
    if (transaction) {
      activeEditor.view.dispatch(transaction);
      if (!wasDirty && wasScanned(activePath)) {
        markClean();
        current.setDirty(false);
      } else if (!wasScanned(activePath)) {
        needsSave.push(activePath);
      }
    }
  }
  if (needsSave.length > 0) {
    store.markTabsDirty(needsSave);
  }
  store.setImagePopover(null);
  store.setStatus(`图片已重命名为「${fileName(renamed)}」，已同步 ${changes.length} 篇 Markdown 的引用。`);
  void refreshTree();
  return changes.length;
}

/** 切走前保存当前页签的编辑现场。 */
function rememberCurrent(): void {
  const { filePath } = useAppStore.getState();
  if (!filePath) {
    return;
  }
  const snapshot = snapshotDocument();
  if (snapshot) {
    snapshots.set(filePath, snapshot);
  }
}

/** 编辑器已显示 path 的内容后，同步当前文档、未保存状态和批注。 */
function activate(path: string, dirty: boolean): void {
  const store = useAppStore.getState();
  store.setFilePath(path);
  store.setDirty(dirty);
  const editor = getEditor();
  if (editor) {
    syncDocumentImages(editor.view.dom);
  }
  const saved = editor && annotationKey.getState(editor.state);
  useAppStore.setState({ notes: saved?.notes ?? [], activeNoteId: saved?.activeId ?? null });
  store.setStatus("");
  // 搜索结果预览页盖在编辑区上，切换或打开文档后必须收起，否则看不到文档。
  store.setPreview(null);
  store.setImagePopover(null);
  void refreshNotes(path);
}

/**
 * 打开文档：已在页签中时切换过去，保留其内容、撤销历史和未保存修改；否则读取文件并在当前页签右侧新开页签。
 */
export async function openDocument(path: string): Promise<boolean> {
  const request = ++openRequest;
  const store = useAppStore.getState();
  if (path === store.filePath) {
    return true;
  }
  const existing = store.tabs.find((tab) => tab.path === path);
  const snapshot = snapshots.get(path);
  if (existing && snapshot) {
    rememberCurrent();
    // 图片相对路径在渲染时解析，需先切换基准目录再替换内容。
    setDocumentDirectory(parentDirectory(path));
    restoreDocument(snapshot);
    activate(path, existing.dirty);
    return true;
  }
  try {
    const original = await readOriginal(path);
    const markdown = original.replace(/^\uFEFF/, "");
    // 网络共享上的较早读取可能最后完成，不能覆盖用户最后选择的页签。
    const current = useAppStore.getState();
    if (request !== openRequest || (existing && !current.tabs.some((tab) => tab.path === path))) {
      return false;
    }
    rememberCurrent();
    setDocumentDirectory(parentDirectory(path));
    loadMarkdown(markdown, { reading: restoredReading.get(path) });
    originals.set(path, original);
    restoredReading.delete(path);
    if (!existing) {
      store.openTab(path);
    }
    activate(path, false);
    return true;
  } catch (error) {
    if (request === openRequest) {
      const activePath = useAppStore.getState().filePath;
      setDocumentDirectory(activePath ? parentDirectory(activePath) : "");
      store.setStatus(errorText(error));
    }
    return false;
  }
}

/** 重新读取活动的 Markdown 页签，并绕过本地图片的 WebView 缓存。 */
export async function refreshDocument(path: string): Promise<void> {
  const store = useAppStore.getState();
  const editor = getEditor();
  if (!editor || store.filePath !== path || store.refreshingPath) {
    return;
  }
  if (store.imageRenameRunning || pendingSaves.size > 0) {
    store.setStatus("文件正在保存或更新图片引用，请完成后再刷新。");
    return;
  }

  const request = openRequest;
  const originalState = editor.state.doc;
  const isCurrent = () => request === openRequest && getEditor() === editor && useAppStore.getState().filePath === path;
  useAppStore.setState({ refreshingPath: path });
  try {
    if (store.dirty) {
      const discard = await ask(`刷新「${fileName(path)}」会丢弃当前未保存的修改。是否从磁盘重新读取？`, {
        title: "DocumentCraft",
        kind: "warning",
        okLabel: "丢弃并刷新",
        cancelLabel: "返回编辑",
      });
      if (!discard || !isCurrent()) {
        return;
      }
    }
    const original = await readOriginal(path);
    const markdown = original.replace(/^\uFEFF/, "");
    if (!isCurrent()) {
      return;
    }
    if (editor.state.doc !== originalState || editor.view.composing || useAppStore.getState().imageRenameRunning) {
      await message("刷新期间文档发生变化，已保留当前内容。请重新刷新。", { title: "DocumentCraft", kind: "warning" });
      return;
    }
    const snapshot = snapshotDocument();
    const reading = snapshot ? { position: snapshot.state.selection.head, viewport: snapshot.viewport } : undefined;
    loadMarkdown(markdown, { reading, keepUnchanged: true });
    originals.set(path, original);
    if (editor.state.doc !== originalState) {
      const { notes, activeNoteId } = useAppStore.getState();
      editor.view.dispatch(setAnnotationMeta(editor.state, { notes, activeId: activeNoteId }));
      useAppStore.setState((state) => ({ documentLoadVersion: state.documentLoadVersion + 1, commentRequest: null }));
    }
    syncDocumentImages(editor.view.dom, true);
    store.setImagePopover(null);
    store.setDirty(false);
    store.setStatus("已从磁盘刷新正文与本地图片。");
    void refreshNotes(path);
  } catch (error) {
    if (isCurrent()) {
      await message(`刷新失败，已保留当前内容。\n${errorText(error)}`, { title: "DocumentCraft", kind: "error" });
    }
  } finally {
    useAppStore.setState({ refreshingPath: null });
  }
}

/** 关闭页签。有未保存修改时先切到该页签并询问是否保存。返回 false 表示未关闭。 */
export async function closeTab(path: string): Promise<boolean> {
  const tab = useAppStore.getState().tabs.find((item) => item.path === path);
  if (!tab) {
    return true;
  }
  if (tab.dirty) {
    const shown = await openDocument(path);
    if (!shown) {
      return false;
    }
    const proceed = await confirmLeave();
    if (!proceed) {
      return false;
    }
  }
  const store = useAppStore.getState();
  const index = store.tabs.findIndex((item) => item.path === path);
  const wasActive = store.filePath === path;
  originals.delete(path);
  snapshots.delete(path);
  restoredReading.delete(path);
  store.removeTab(path);
  if (!wasActive) {
    return true;
  }
  const remaining = useAppStore.getState().tabs;
  const neighbor = remaining[Math.min(index, remaining.length - 1)];
  if (neighbor) {
    // 当前页签已移除，不再保存它的现场；直接显示相邻页签。
    store.setFilePath(null);
    store.setDirty(false);
    await openDocument(neighbor.path);
    return true;
  }
  loadMarkdown("");
  store.setFilePath(null);
  store.setDirty(false);
  useAppStore.setState({ notes: [], activeNoteId: null, notesLoading: false });
  store.setHeadings([]);
  return true;
}

/** 按页签顺序切换到相邻页签，step 为 1 时向右、-1 时向左，首尾循环。 */
export async function switchTab(step: number): Promise<void> {
  const { tabs, filePath } = useAppStore.getState();
  if (tabs.length < 2) {
    return;
  }
  const index = tabs.findIndex((tab) => tab.path === filePath);
  const next = tabs[(index + step + tabs.length) % tabs.length];
  await openDocument(next.path);
}

/** 保存当前文档，返回是否成功。 */
export async function saveDocument(): Promise<boolean> {
  const store = useAppStore.getState();
  if (store.imageRenameRunning) {
    store.setStatus("图片正在改名并更新引用，请完成后再保存。");
    return false;
  }
  if (store.refreshingPath && store.refreshingPath === store.filePath) {
    store.setStatus("正在从磁盘刷新，请完成后再保存。");
    return false;
  }
  const saving = saveCurrentDocument();
  pendingSaves.add(saving);
  try {
    return await saving;
  } finally {
    pendingSaves.delete(saving);
  }
}

/** 写入当前内容并更新保存基线，进行中的请求由图片改名流程统一等待。 */
async function saveCurrentDocument(): Promise<boolean> {
  const store = useAppStore.getState();
  if (!store.filePath) {
    return false;
  }
  const path = store.filePath;
  const savedDocument = getEditor()?.state.doc;
  try {
    const markdown = currentMarkdown();
    const expected = originals.get(path);
    if (expected === undefined) {
      throw new Error("缺少读取版本，请保留副本后重新打开。");
    }
    const content = expected.startsWith("\uFEFF") ? "\uFEFF" + markdown : markdown;
    try {
      await writeText(path, content, expected);
    } catch (error) {
      const copy = await ask(errorText(error) + "\n要将当前编辑内容另存为新文件吗？", {
        title: "原稿未保存", okLabel: "另存副本", cancelLabel: "继续编辑",
      });
      if (copy) {
        const destination = await save({ filters: [{ name: "Markdown", extensions: ["md"] }] });
        if (destination) {
          await saveCopy(destination, content);
          store.setStatus("已另存副本，原页签仍保留未保存状态。");
          return false;
        }
      }
      throw error;
    }
    if (originals.get(path) === expected) {
      originals.set(path, content);
    }
    const current = useAppStore.getState();
    // 保存期间可能继续输入或切换页签，只将确实写入的那个版本标为已保存。
    if (current.filePath === path && getEditor()?.state.doc === savedDocument) {
      markClean(markdown);
      store.setDirty(false);
    } else if (current.filePath !== path) {
      const snapshot = snapshots.get(path);
      if (snapshot) {
        snapshots.set(path, { ...snapshot, clean: markdown });
      }
    }
    store.setStatus("已保存");
    return true;
  } catch (error) {
    store.setStatus(errorText(error));
    return false;
  }
}

/** 导出、配图等读取磁盘文件的操作之前，先保存未保存的修改。 */
export async function ensureSaved(): Promise<boolean> {
  if (useAppStore.getState().imageRenameRunning) {
    useAppStore.getState().setStatus("图片正在改名并更新引用，请稍后再操作。");
    return false;
  }
  const { dirty } = useAppStore.getState();
  if (!dirty) {
    return true;
  }
  return saveDocument();
}

// 同一文档的读写按发起顺序完成，避免旧列表覆盖刚保存的修改。
const noteTasks = new Map<string, Promise<void>>();
const pendingNoteReads = new Set<string>();
const pendingNoteWrites = new Set<Promise<void>>();

async function queueNoteTask(path: string, task: () => Promise<void>): Promise<void> {
  const previous = noteTasks.get(path) ?? Promise.resolve();
  const next = previous.then(task, task);
  noteTasks.set(path, next);
  try {
    await next;
  } finally {
    if (noteTasks.get(path) === next) {
      noteTasks.delete(path);
    }
  }
}

/** 记录已提交的写入，包括还在等首次读取完成的批注。 */
async function writeNote(task: (path: string) => Promise<void>): Promise<void> {
  const path = useAppStore.getState().filePath;
  if (!path) {
    return;
  }
  const saving = queueNoteTask(path, () => task(path));
  pendingNoteWrites.add(saving);
  try {
    await saving;
  } catch (error) {
    useAppStore.getState().setStatus(`「${fileName(path)}」批注写入失败：${errorText(error)}`);
    throw error;
  } finally {
    pendingNoteWrites.delete(saving);
  }
}

/** 关闭窗口或替换 sidecar 前等候已发起的写入，失败时保留窗口和错误提示。 */
export async function finishNoteWrites(): Promise<boolean> {
  try {
    while (pendingNoteWrites.size > 0) {
      await Promise.all(pendingNoteWrites);
    }
    return true;
  } catch {
    return false;
  }
}

/** 只更新请求所属的编辑现场，后台页签的批注随快照恢复。 */
function changeNotes(path: string, update: (notes: Note[]) => Note[], selected?: string | null): void {
  const active = useAppStore.getState().filePath === path;
  const editor = active ? getEditor() : null;
  const snapshot = snapshots.get(path);
  const state = editor?.state ?? snapshot?.state;
  const previous = state && annotationKey.getState(state);
  if (!previous || !state) {
    return;
  }
  const notes = update(previous.notes);
  const requested = selected === undefined ? previous.activeId : selected;
  const activeId = notes.some((note) => note.id === requested) ? requested : null;
  if (previous.notes === notes && previous.activeId === activeId) {
    return;
  }
  const transaction = setAnnotationMeta(state, { notes, activeId });
  if (editor) {
    editor.view.dispatch(transaction);
    useAppStore.setState({ notes, activeNoteId: activeId });
  } else if (snapshot) {
    snapshots.set(path, { ...snapshot, state: state.apply(transaction) });
  }
}

/** 后台刷新共享批注库；内容相同时保留页签的锚点和装饰。 */
async function refreshNotes(path: string): Promise<void> {
  useAppStore.setState({ notesLoading: true });
  if (pendingNoteReads.has(path)) {
    return;
  }
  pendingNoteReads.add(path);
  try {
    await queueNoteTask(path, async () => {
      const { notes } = await requestNotes<{ notes: Note[] }>("list", path);
      changeNotes(path, (previous) => {
        const unchanged = previous.length === notes.length && previous.every((note, index) => {
          const other = notes[index];
          return note.id === other.id && note.body === other.body && note.quote === other.quote
            && JSON.stringify(note.continuation) === JSON.stringify(other.continuation)
            && note.prefix === other.prefix && note.suffix === other.suffix;
        });
        return unchanged ? previous : notes;
      });
    });
  } catch (error) {
    if (useAppStore.getState().filePath === path) {
      useAppStore.getState().setStatus(`批注读取失败：${errorText(error)}`);
    }
  } finally {
    pendingNoteReads.delete(path);
    if (useAppStore.getState().filePath === path) {
      useAppStore.setState({ notesLoading: false });
    }
  }
}

/** 把选区批注写入发起操作的文档，收到提交结果后才显示为已保存。 */
export async function addNote(anchor: NoteAnchor, body: string): Promise<void> {
  await writeNote(async (path) => {
    const { note } = await requestNotes<{ note: Note }>("add", path, { ...anchor, body });
    changeNotes(path, (notes) => [...notes, note], note.id);
  });
}

/** 修改指定批注的内容，保留原有文本锚点。 */
export async function updateNote(id: string, body: string): Promise<void> {
  await writeNote(async (path) => {
    await requestNotes("update", path, { body }, id);
    changeNotes(path, (notes) => notes.map((note) => note.id === id ? { ...note, body } : note));
  });
}

/** 从所属文档删除批注并移除对应的高亮。 */
export async function deleteNote(id: string): Promise<void> {
  await writeNote(async (path) => {
    await requestNotes("delete", path, undefined, id);
    changeNotes(path, (notes) => notes.filter((note) => note.id !== id));
  });
}

/** 同步正文高亮与侧栏选中的批注。 */
export function selectNote(id: string | null): void {
  const path = useAppStore.getState().filePath;
  if (path) {
    changeNotes(path, (notes) => notes, id);
  }
}

// ---------------------------------------------------------------------------
// 文件树右键菜单（DC-064）与搜索结果预览（DC-066）
// ---------------------------------------------------------------------------

/** path 是否等于 folder，或位于 folder 之内（不区分大小写，兼容两种分隔符）。 */
export function isInside(path: string, folder: string): boolean {
  const lower = path.toLowerCase();
  const base = folder.toLowerCase().replace(/[\\/]+$/, "");
  return lower === base || lower.startsWith(`${base}\\`) || lower.startsWith(`${base}/`);
}

/** 当前打开的页签中，位于 path（文件或文件夹）之内的文档路径。 */
function openTabsInside(path: string): string[] {
  return useAppStore
    .getState()
    .tabs.map((tab) => tab.path)
    .filter((tabPath) => isInside(tabPath, path));
}

/** path 位于 from（文件或文件夹）之内时，把前缀 from 换成 to，得到搬家后的路径；不在其内则原样返回。 */
export function remapPath(path: string, from: string, to: string): string {
  if (!isInside(path, from)) {
    return path;
  }
  const base = from.replace(/[\\/]+$/, "");
  return to.replace(/[\\/]+$/, "") + path.slice(base.length);
}

/**
 * 移动、重命名之前先关闭受影响的页签：页签仍指向旧路径时，保存会把文件写回旧位置。有未保存修改时由 closeTab 询问。
 * ok 为 false 表示用户取消；activePath 是关闭前正在显示、且受影响的文件，事后据此重新打开。
 */
async function closeTabsInside(path: string): Promise<{ ok: boolean; activePath: string }> {
  const current = useAppStore.getState().filePath;
  const activePath = current && isInside(current, path) ? current : "";
  for (const tabPath of openTabsInside(path)) {
    const closed = await closeTab(tabPath);
    if (!closed) {
      return { ok: false, activePath: "" };
    }
  }
  return { ok: true, activePath };
}

/** 条目搬家后，剪贴板记录和搜索预览页里指向旧路径的部分已经失效，清掉。 */
function forgetRelocated(path: string): void {
  const store = useAppStore.getState();
  const clipboard = store.fileClipboard;
  if (clipboard && isInside(clipboard.path, path)) {
    store.setFileClipboard(null);
  }
  const preview = store.preview;
  if (preview && isInside(preview.path, path)) {
    store.setPreview(null);
  }
}

/** 把文件树中的条目复制或剪切到系统剪贴板（DC-069）：资源管理器、桌面和其他程序都能粘贴。 */
export async function copyEntryToClipboard(path: string, mode: "copy" | "cut"): Promise<void> {
  const store = useAppStore.getState();
  const verb = mode === "copy" ? "已复制" : "已剪切";
  const name = fileName(path);
  try {
    await clipboardWriteFiles([path], mode === "cut");
    store.setFileClipboard({ path, mode, system: true });
    store.setStatus(`${verb}「${name}」，可粘贴到文件树、资源管理器或其他程序`);
  } catch (error) {
    // 系统剪贴板不可用（被别的程序占用，或不是 Windows）时退回应用内记录，至少能在本应用内粘贴。
    store.setFileClipboard({ path, mode, system: false });
    store.setStatus(`${verb}「${name}」，但系统剪贴板不可用，只能在本应用内粘贴：${errorText(error)}`);
  }
}

/** 粘贴的来源：优先系统剪贴板里的文件（含资源管理器复制的），其次是系统剪贴板写入失败时的应用内记录。 */
export interface PasteSource {
  paths: string[];
  cut: boolean;
}

export async function readPasteSource(): Promise<PasteSource | null> {
  try {
    const files = await clipboardReadFiles();
    if (files.paths.length > 0) {
      return { paths: files.paths, cut: files.cut };
    }
  } catch {
    // 读取失败按没有文件处理，再看应用内记录。
  }
  const fallback = useAppStore.getState().fileClipboard;
  // 系统剪贴板写入成功的记录以系统剪贴板为准：它已经被别的内容（如一段文字）替换时，不能再粘贴旧的文件。
  if (fallback && !fallback.system) {
    return { paths: [fallback.path], cut: fallback.mode === "cut" };
  }
  return null;
}

/** 一次复制或移动的结果：成功搬家的条目（旧路径与新路径），以及失败原因。用户取消的不算失败。 */
export interface TransferResult {
  done: { from: string; to: string }[];
  failed: string[];
}

/**
 * 把一批条目复制或移动到 targetDir，逐项处理，一项失败不影响其他项。重名自动改名，不覆盖。
 * 移动前先关闭受影响的页签，移动后把原来正在显示的文件在新位置重新打开。
 */
async function transferEntries(paths: string[], targetDir: string, mode: "copy" | "move"): Promise<TransferResult> {
  const result: TransferResult = { done: [], failed: [] };
  for (const source of paths) {
    const name = fileName(source);
    let reopen = "";
    try {
      if (mode === "move") {
        const closed = await closeTabsInside(source);
        if (!closed.ok) {
          continue;
        }
        reopen = closed.activePath;
      }
      const target = mode === "move" ? await moveEntry(source, targetDir) : await copyEntry(source, targetDir);
      result.done.push({ from: source, to: target });
      if (mode === "move") {
        forgetRelocated(source);
        if (reopen) {
          await openDocument(remapPath(reopen, source, target));
        }
      }
    } catch (error) {
      result.failed.push(`「${name}」：${errorText(error)}`);
      if (reopen) {
        await openDocument(reopen);
      }
    }
  }
  return result;
}

/** 执行复制或移动、刷新文件树，并在状态栏汇报结果。verb 是成功时的动词，如「已粘贴」「已移动」。 */
export async function transferAndReport(paths: string[], targetDir: string, mode: "copy" | "move", verb: string): Promise<TransferResult> {
  const store = useAppStore.getState();
  const result = await transferEntries(paths, targetDir, mode);
  if (result.done.length > 0) {
    await refreshTree();
  }
  const first = result.done[0];
  const success = result.done.length === 1 && first ? `${verb}「${fileName(first.to)}」` : `${verb} ${result.done.length} 项`;
  if (result.failed.length === 0) {
    if (result.done.length > 0) {
      store.setStatus(success);
    }
  } else if (result.done.length === 0) {
    store.setStatus(result.failed.join("；"));
  } else {
    store.setStatus(`${success}；失败：${result.failed.join("；")}`);
  }
  return result;
}

/**
 * 把剪贴板中的文件粘贴到 targetDir。来源可以是本应用复制的，也可以是资源管理器等其他程序复制或剪切的。
 * 复制保留剪贴板，可重复粘贴；剪切成功后清空剪贴板，避免同一批文件被重复移动。
 */
export async function pasteEntry(targetDir: string): Promise<TransferResult | null> {
  const store = useAppStore.getState();
  const source = await readPasteSource();
  if (!source) {
    store.setStatus("剪贴板中没有文件，请先复制或剪切文件。");
    return null;
  }
  const result = await transferAndReport(source.paths, targetDir, source.cut ? "move" : "copy", source.cut ? "已移动" : "已粘贴");
  if (source.cut && result.done.length > 0) {
    store.setFileClipboard(null);
    try {
      await clipboardClear();
    } catch {
      // 清不掉也不影响已完成的移动；再次粘贴时原路径已不存在，会提示失败。
    }
  }
  return result;
}

/** 重命名文件或文件夹，成功返回新路径，失败（名称不合法、重名、用户取消）返回 null，原因显示在状态栏。 */
export async function renamePath(path: string, newName: string): Promise<string | null> {
  const store = useAppStore.getState();
  const name = newName.trim();
  if (!name || name === fileName(path)) {
    return path;
  }
  const closed = await closeTabsInside(path);
  if (!closed.ok) {
    return null;
  }
  try {
    const target = await renameEntry(path, name);
    forgetRelocated(path);
    if (closed.activePath) {
      await openDocument(remapPath(closed.activePath, path, target));
    }
    store.setStatus(`已重命名为「${fileName(target)}」`);
    await refreshTree();
    return target;
  } catch (error) {
    store.setStatus(errorText(error));
    if (closed.activePath) {
      await openDocument(closed.activePath);
    }
    return null;
  }
}

/** 在文件资源管理器中打开：文件夹直接打开，文件打开所在文件夹并选中它。 */
export async function revealInExplorer(path: string): Promise<void> {
  try {
    await revealEntry(path);
  } catch (error) {
    useAppStore.getState().setStatus(errorText(error));
  }
}

/** 删除文件或文件夹：确认后移入回收站，可在回收站还原。已打开的页签先关闭，有未保存修改时询问。 */
export async function deleteEntry(path: string, isDir: boolean): Promise<void> {
  const store = useAppStore.getState();
  const name = fileName(path);
  const message = isDir ? `将文件夹「${name}」及其中的全部内容移到回收站吗？` : `将「${name}」移到回收站吗？`;
  const confirmed = await ask(message, { title: "DocumentCraft", kind: "warning", okLabel: "移到回收站", cancelLabel: "取消" });
  if (!confirmed) {
    return;
  }
  for (const tabPath of openTabsInside(path)) {
    const closed = await closeTab(tabPath);
    if (!closed) {
      return;
    }
  }
  try {
    await trashEntry(path);
    const clipboard = useAppStore.getState().fileClipboard;
    if (clipboard && isInside(clipboard.path, path)) {
      store.setFileClipboard(null);
    }
    const preview = useAppStore.getState().preview;
    if (preview && isInside(preview.path, path)) {
      store.setPreview(null);
    }
    store.setStatus(`已将「${name}」移到回收站`);
    await refreshTree();
  } catch (error) {
    store.setStatus(errorText(error));
  }
}

/** 把完整路径写入系统剪贴板。 */
export async function copyPathText(path: string): Promise<void> {
  const store = useAppStore.getState();
  try {
    await writeClipboard(path);
    store.setStatus("已复制完整文件地址");
  } catch (error) {
    store.setStatus(`无法写入剪贴板：${errorText(error)}`);
  }
}

/** 打开属性窗口。 */
export function showProperties(path: string): void {
  useAppStore.getState().setOverlay({ kind: "properties", path });
}

/** 在中间文档区打开搜索结果预览页。 */
export function showSearchPreview(target: SearchPreviewTarget): void {
  useAppStore.getState().setPreview(target);
}

export function closeSearchPreview(): void {
  useAppStore.getState().setPreview(null);
}
