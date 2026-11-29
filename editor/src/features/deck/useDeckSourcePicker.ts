import { useState } from "react";
import type { SearchSlide } from "../../backend";
import { assetKey, makeAssetReference, refersToSourcePage, toMarkdownText, useDeckDraft } from "./deckDraft";
import {
  createTextElement,
  pageSize,
  sourceElementFromAsset,
  type DeckElement,
} from "./deckModel";
import { useSlideSource, type SourceAsset } from "./deckSource";
import { useDeckStore } from "./deckStore";

export interface SlideAssetChoice {
  asset: SourceAsset;
  state: "available" | "added" | "changed";
  selected: boolean;
}

/** 选中对象要放进整册的哪一页。 */
export type DeckTarget = "active" | "new";

/** 文字对象放进整册时的纵向累加位置，避免多个文字框完全重叠。 */
const TEXT_STACK_GAP_RATIO = 0.02;

/** 管理同一张源页的点选和版本比对。展示层只需渲染选项并回传形状 ID。 */
export function useDeckSourcePicker(path: string, slide: SearchSlide, workspace: string | null) {
  const [attempt, setAttempt] = useState(0);
  const [selection, setSelection] = useState<Set<number>>(() => new Set());
  const [notice, setNotice] = useState("");
  const preview = useSlideSource(path, slide.id, attempt);
  const { source, loading } = preview;
  const { draft, addAssets, appendMarkdown } = useDeckDraft(workspace);
  const deck = useDeckStore((state) => state.file?.deck ?? null);
  const activePageId = useDeckStore((state) => state.activePageId);
  const activePage = deck?.pages.find((page) => page.id === activePageId) ?? null;
  const added = new Map(draft.assets.map((asset) => [assetKey(asset), asset]));
  const choices: SlideAssetChoice[] = (source?.assets ?? []).map((asset) => {
    const key = assetKey({ path: source?.path ?? path, slideId: slide.id, shapeId: asset.shape_id });
    const prior = added.get(key);
    const state = prior ? (prior.fingerprint === asset.fingerprint ? "added" : "changed") : "available";
    return { asset, state, selected: selection.has(asset.shape_id) };
  });
  const selected = choices.filter((item) => item.selected && item.state !== "added");
  const textSelection = choices.filter((item) => item.selected && item.asset.kind === "text" && item.asset.text);
  const liveIds = new Set(source?.assets.map((asset) => asset.shape_id));
  const missing = source
    ? draft.assets.filter((asset) => refersToSourcePage(asset, source) && !liveIds.has(asset.shapeId))
    : [];

  const toggle = (id: number) => {
    setNotice("");
    setSelection((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const canAdd = Boolean(workspace && source && !loading && selected.length > 0);
  const addSelection = () => {
    if (!canAdd || !workspace || !source) {
      return;
    }
    const references = selected.map(({ asset }) => makeAssetReference(source, slide.title, asset));
    addAssets(workspace, references);
    setSelection(new Set());
    setNotice(`已将 ${references.length} 个素材加入当前新页。`);
  };

  const copyTextToMarkdown = () => {
    if (!workspace || !source || loading || textSelection.length === 0) {
      return;
    }
    const text = textSelection.map(({ asset }) => toMarkdownText(asset.text ?? "")).join("\n\n");
    appendMarkdown(workspace, text);
    const textIds = new Set(textSelection.map(({ asset }) => asset.shape_id));
    setSelection((current) => new Set([...current].filter((id) => !textIds.has(id))));
    setNotice(`已将 ${textSelection.length} 个文字对象的内容加入当前新页的 Markdown。`);
  };

  /** 取一个可写入元素的目标页；`new` 时先新增一页。 */
  const targetPageId = (target: DeckTarget): string | null => {
    const store = useDeckStore.getState();
    if (target === "new" || !store.activePageId) {
      store.addPage(store.activePageId ?? undefined);
      return useDeckStore.getState().activePageId;
    }
    return store.activePageId;
  };

  const writeElements = (pageId: string, elements: DeckElement[]) => {
    useDeckStore.getState().update((document) => {
      const page = document.pages.find((item) => item.id === pageId);
      if (page) {
        page.elements.push(...structuredClone(elements));
      }
    });
  };

  const canAddToDeck = Boolean(deck && source && !loading && selected.length > 0);

  /** 把选中对象原位加入整册：保留源页中的相对位置，交给画布继续微调。 */
  const addSelectionToDeck = (target: DeckTarget) => {
    if (!canAddToDeck || !source || !deck) {
      return;
    }
    const pageId = targetPageId(target);
    if (!pageId) {
      setNotice("整册还没有可用的页。");
      return;
    }
    const slideSize = { cx: source.width, cy: source.height };
    const size = pageSize(deck);
    const elements = selected.map(({ asset }) => sourceElementFromAsset(
      makeAssetReference(source, slide.title, asset),
      slideSize,
      size,
      asset.bounds,
    ));
    writeElements(pageId, elements);
    setSelection(new Set());
    const index = (useDeckStore.getState().file?.deck.pages ?? []).findIndex((page) => page.id === pageId);
    setNotice(`已将 ${elements.length} 个对象原位加入第 ${index + 1} 页，可在画布上继续调整位置。`);
  };

  const canCopyTextToDeck = Boolean(deck && source && !loading && textSelection.length > 0);

  /** 把选中文字对象写成整册里的文字元素，位置按段落顺序往下排。 */
  const copyTextToDeck = (target: DeckTarget) => {
    if (!canCopyTextToDeck || !deck) {
      return;
    }
    const pageId = targetPageId(target);
    if (!pageId) {
      setNotice("整册还没有可用的页。");
      return;
    }
    const size = pageSize(deck);
    const gap = Math.round(size.cy * TEXT_STACK_GAP_RATIO);
    const width = Math.round(size.cx * 0.72);
    const height = Math.round(size.cy * 0.2);
    const elements = textSelection.map(({ asset }, index) => createTextElement(
      {
        x: Math.round(size.cx * 0.1),
        y: Math.round(size.cy * 0.12) + index * (height + gap),
        cx: width,
        cy: height,
        rot: 0,
      },
      "body",
      // 幻灯片不渲染 Markdown，这里直接写纯文本：转义会让「3.5」变成「3\.5」。
      asset.text ?? "",
    ));
    writeElements(pageId, elements);
    const textIds = new Set(textSelection.map(({ asset }) => asset.shape_id));
    setSelection((current) => new Set([...current].filter((id) => !textIds.has(id))));
    const index = (useDeckStore.getState().file?.deck.pages ?? []).findIndex((page) => page.id === pageId);
    setNotice(`已将 ${elements.length} 段文字写入第 ${index + 1} 页。`);
  };

  const retry = () => {
    setSelection(new Set());
    setNotice("");
    setAttempt((current) => current + 1);
  };

  return {
    ...preview,
    choices,
    missingCount: missing.length,
    notice,
    canAdd,
    canCopyText: Boolean(workspace && source && !loading && textSelection.length > 0),
    hasNativeText: selected.some(({ asset }) => asset.kind === "text"),
    copyTextToMarkdown,
    newPageAssetCount: draft.assets.length,
    selectedCount: selected.length,
    replacing: selected.some((item) => item.state === "changed"),
    toggle,
    addSelection,
    retry,
    /** 整册状态：有整册打开时才显示「加入整册」入口。 */
    deckOpen: Boolean(deck),
    deckPageLabel: activePage
      ? `第 ${(deck?.pages.findIndex((page) => page.id === activePage.id) ?? 0) + 1} 页${activePage.title ? ` · ${activePage.title}` : ""}`
      : "整册尚未选页",
    canAddToDeck,
    canCopyTextToDeck,
    addSelectionToDeck,
    copyTextToDeck,
  };
}
