/**
 * 所见即所得 Markdown 编辑区。
 */

import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import { Selection } from "@tiptap/pm/state";
import { EditorContent, useEditor } from "@tiptap/react";
import { createExtensions } from "./extensions";
import { differsFromClean, extractDocumentHeadings, getEditor, setEditor } from "./editorHandle";
import { restoreEditorSession, selectNote } from "../documentActions";
import { captureEditorSelection } from "../features/copilot/actions";
import { useAppStore } from "../store";
import { useSettings } from "../settings/settingsStore";
import { syncWordCounts } from "./wordCount";
import { DocumentSearchBar } from "./DocumentSearchBar";

// 大纲在输入停顿后再刷新，长文档连续输入时不逐键重建。
const OUTLINE_DELAY_MS = 150;
// 拖选过程中不逐次更新 Copilot 的选区徽标。
const SELECTION_DELAY_MS = 250;

export function MarkdownEditor() {
  const [extensions] = useState(createExtensions);
  const filePath = useAppStore((state) => state.filePath);
  const documentLoadVersion = useAppStore((state) => state.documentLoadVersion);
  const settingsLoaded = useSettings((state) => state.loaded);
  const outlineTimer = useRef<number | undefined>(undefined);
  const outlinedDocument = useRef<Editor["state"]["doc"] | null>(null);
  const selectionTimer = useRef<number | undefined>(undefined);

  /** 用当前文档内容和同一份选区刷新大纲，避免用旧标题位置判断新正文。 */
  function refreshOutline(editor: Editor, position = editor.state.selection.head): void {
    window.clearTimeout(outlineTimer.current);
    outlineTimer.current = undefined;
    outlinedDocument.current = editor.state.doc;
    const store = useAppStore.getState();
    store.setHeadings(extractDocumentHeadings(editor), position);
    store.bumpDocVersion();
  }

  const editor = useEditor({
    extensions,
    editorProps: {
      attributes: {
        class: "dc-document",
        spellcheck: "false",
      },
      handleDOMEvents: {
        click: (view, event) => {
          if (event.button === 0) {
            const clickedPosition = view.posAtCoords({ left: event.clientX, top: event.clientY });
            const position = clickedPosition?.pos ?? view.state.selection.head;
            if (outlinedDocument.current !== view.state.doc) {
              const current = getEditor();
              if (current?.view === view) {
                refreshOutline(current, position);
              }
            }
            // 再次点击同一节时，也允许把手动滚离的标题带回可见范围。
            useAppStore.getState().setOutlinePosition(position, true);
          }
          const target = event.target as HTMLElement | null;
          // 点击图片：在图片下方显示路径浮窗（DC-079）。路径取自 data-src，即 Markdown 中的原始写法。
          if (target instanceof HTMLImageElement) {
            const rect = target.getBoundingClientRect();
            const source = target.dataset.src ?? "";
            useAppStore.getState().setImagePopover({
              src: source,
              missing: target.classList.contains("is-missing"),
              left: rect.left,
              top: rect.top,
              bottom: rect.bottom,
            });
            return false;
          }
          const highlight = target?.closest<HTMLElement>("[data-note-id]");
          if (!highlight) {
            return false;
          }
          const store = useAppStore.getState();
          selectNote(highlight.dataset.noteId ?? null);
          store.setRightPanel("comments");
          return false;
        },
        // 右键弹出编辑区菜单（插入表格、表格行列、批注、Copilot）。
        contextmenu: (view, event) => {
          event.preventDefault();
          // WebView2 右键不会自动移动编辑器光标。表格命令必须作用于命中的单元格，
          // 但在已有选区内右键要保留选中文字和跨单元格选区。
          const cell = event.target instanceof Element ? event.target.closest("td, th") : null;
          const { selection, doc } = view.state;
          const origin = view.domAtPos(selection.head).node;
          const originElement = origin instanceof Element ? origin : origin.parentElement;
          const previousCell = originElement?.closest("td, th");
          if (cell || previousCell) {
            const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
            if (hit && !selection.ranges.some(({ $from, $to }) => hit.pos >= $from.pos && hit.pos <= $to.pos)) {
              const next = Selection.near(doc.resolve(hit.pos));
              view.dispatch(view.state.tr.setSelection(next));
            }
          }
          useAppStore.getState().setContextMenu({ x: event.clientX, y: event.clientY });
          return true;
        },
      },
    },
    onSelectionUpdate: () => {
      // 选中文字后自动作为 Copilot 的选区上下文，与 Obsidian Copilot 一致。
      window.clearTimeout(selectionTimer.current);
      selectionTimer.current = window.setTimeout(captureEditorSelection, SELECTION_DELAY_MS);
    },
    onTransaction: ({ editor: changed, transaction }) => {
      if (transaction.docChanged || transaction.selectionSet) {
        syncWordCounts(changed);
      }
      if (!transaction.docChanged) {
        // 拖选时让大纲保持稳定，普通光标移动或跳转则跟随。
        if (transaction.selectionSet && changed.state.selection.empty && outlinedDocument.current === changed.state.doc) {
          useAppStore.getState().setOutlinePosition(changed.state.selection.head);
        }
        return;
      }
      window.clearTimeout(outlineTimer.current);
      outlineTimer.current = window.setTimeout(() => {
        refreshOutline(changed);
      }, OUTLINE_DELAY_MS);
    },
    onUpdate: ({ transaction }) => {
      const store = useAppStore.getState();
      // 撤销和重做均可能回到已保存版本。连续输入仍跳过全文序列化。
      if (store.dirty && !isHistoryTransaction(transaction)) {
        return;
      }
      const dirty = differsFromClean();
      if (dirty !== store.dirty) {
        store.setDirty(dirty);
      }
    },
  });

  // StrictMode 下旧实例的销毁可能晚于新实例创建，只清除仍指向自身的登记。
  useEffect(() => {
    if (!editor) {
      return;
    }
    setEditor(editor);
    return () => {
      if (getEditor() === editor) {
        setEditor(null);
      }
    };
  }, [editor]);

  useEffect(() => {
    if (editor && settingsLoaded) {
      void restoreEditorSession();
    }
  }, [editor, settingsLoaded]);

  // 切换文档或从磁盘刷新时整体替换 EditorState，需要在这里重建大纲。
  useEffect(() => {
    if (!editor) {
      return;
    }
    syncWordCounts(editor);
    refreshOutline(editor);
  }, [editor, filePath, documentLoadVersion]);

  useEffect(() => {
    return () => {
      window.clearTimeout(outlineTimer.current);
      window.clearTimeout(selectionTimer.current);
    };
  }, []);

  return (
    <>
      <DocumentSearchBar editor={editor} />
      <div className="dc-editor-scroll">
        <EditorContent editor={editor} className="dc-editor-host" />
      </div>
    </>
  );
}
