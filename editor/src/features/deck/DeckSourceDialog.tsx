import { useCallback, useEffect, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { makeAssetReference } from "./deckDraft";
import { pageSize, sourceElementFromAsset, type DeckSourceElement } from "./deckModel";
import { DeckSlideView } from "./DeckSlideView";
import { DECK_ASSET_LABELS, loadSlideShared, type SlideSource } from "./deckSource";
import { scanDeck, type DeckPageSummary } from "./deckScan";
import { useDeckStore } from "./deckStore";
import type { SlideAssetChoice } from "./useDeckSourcePicker";
import "./deck.css";

interface DeckSourceDialogProps {
  onClose: () => void;
}

/** 这一页可取的素材数量：文字、图片、视频、表格、图表、组合都算。 */
function pageObjectCount(page: DeckPageSummary): number {
  return page.counts.text + page.counts.image + page.counts.video
    + page.counts.table + page.counts.chart + page.counts.group;
}

interface Preview {
  png: string | null;
  source: SlideSource;
}

/**
 * 从旧稿里挑素材、原位放进当前整册。
 *
 * 工作台自己要有这个入口：搜索面板那条路要求先搜到旧稿，用户在做整册时
 * 更常是「我记得那份稿子里有这张图，直接去取」。
 */
export function DeckSourceDialog({ onClose }: DeckSourceDialogProps) {
  const [deckPath, setDeckPath] = useState("");
  const [pages, setPages] = useState<DeckPageSummary[]>([]);
  const [pageId, setPageId] = useState<number | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selection, setSelection] = useState<Set<number>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const chooseDeck = async () => {
    setError("");
    const picked = await openDialog({
      multiple: false,
      directory: false,
      filters: [{ name: "演示文稿", extensions: ["pptx", "pptm", "ppt"] }],
    });
    if (typeof picked !== "string") {
      return;
    }
    setBusy(true);
    setNotice("");
    setPreview(null);
    setSelection(new Set());
    try {
      const scan = await scanDeck(picked);
      setDeckPath(picked);
      setPages(scan.pages);
      setPageId(scan.pages[0]?.slide_id ?? null);
      setNotice(`旧稿共 ${scan.pages.length} 页，先选一页再看这页有哪些对象。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setDeckPath("");
      setPages([]);
      setPageId(null);
    } finally {
      setBusy(false);
    }
  };

  const loadPage = useCallback(async (path: string, target: number) => {
    setBusy(true);
    setError("");
    try {
      const cached = await loadSlideShared(path, target);
      setPreview({ png: cached.png, source: cached.source });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setPreview(null);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!deckPath || pageId === null) {
      return;
    }
    void loadPage(deckPath, pageId);
  }, [deckPath, pageId, loadPage]);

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

  const choices: SlideAssetChoice[] = (preview?.source.assets ?? []).map((asset) => ({
    asset,
    state: "available",
    selected: selection.has(asset.shape_id),
  }));
  const picked = choices.filter((choice) => choice.selected);

  /** 把选中对象按源页里的相对位置放进目标页，和搜索面板那条路同一套换算。 */
  const addToDeck = (target: "active" | "new") => {
    const store = useDeckStore.getState();
    const deck = store.file?.deck;
    if (!preview || !deck || picked.length === 0) {
      return;
    }
    if (target === "new" || !store.activePageId) {
      store.addPage(store.activePageId ?? undefined);
    }
    const pageIdNow = useDeckStore.getState().activePageId;
    if (!pageIdNow) {
      setNotice("整册还没有可用的页。");
      return;
    }
    const slideSize = { cx: preview.source.width, cy: preview.source.height };
    const size = pageSize(deck);
    const title = pages.find((item) => item.slide_id === preview.source.slide_id)?.title ?? null;
    const elements: DeckSourceElement[] = picked.map(({ asset }) => sourceElementFromAsset(
      makeAssetReference(preview.source, title, asset),
      slideSize,
      size,
      asset.bounds,
    ));
    useDeckStore.getState().update((document) => {
      const page = document.pages.find((item) => item.id === pageIdNow);
      if (page) {
        page.elements.push(...structuredClone(elements));
      }
    });
    setSelection(new Set());
    setNotice(`已把 ${elements.length} 个素材原位放进${target === "new" ? "新页" : "当前页"}。`);
  };

  return (
    <div className="dc-deck-source" role="dialog" aria-label="从旧稿加入素材">
      <div className="dc-deck-workbench-bar">
        <span className="dc-deck-workbench-title">从旧稿加入素材</span>
        <span className="dc-deck-workbench-path">
          {deckPath || "还没选旧稿"}
          {pages.length > 0 ? ` · ${pages.length} 页` : ""}
        </span>
        <button type="button" className="dc-link-button" onClick={onClose}>
          关闭
        </button>
      </div>
      <div className="dc-deck-source-body">
        <aside className="dc-deck-source-pages" aria-label="旧稿页">
          {pages.length === 0 ? (
            <p className="dc-deck-hint">选一份旧稿，这里会列出它的每一页。</p>
          ) : (
            <ul className="dc-deck-source-page-list">
              {pages.map((page) => (
                <li key={page.slide_id}>
                  <button
                    type="button"
                    className={`dc-deck-source-page${page.slide_id === pageId ? " is-active" : ""}`}
                    aria-pressed={page.slide_id === pageId}
                    onClick={() => setPageId(page.slide_id)}
                  >
                    <span className="dc-deck-source-page-number">第 {page.number} 页</span>
                    <span className="dc-deck-source-page-title">{page.title || "没有标题"}</span>
                    <span className="dc-deck-source-page-count">{pageObjectCount(page)} 个对象</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
        <section className="dc-deck-source-main">
          <div className="dc-preview-actions">
            <button
              type="button"
              className="dc-button is-primary"
              onClick={() => void chooseDeck()}
              disabled={busy}
            >
              {deckPath ? "换一份旧稿" : "选择旧稿 PPTX"}
            </button>
            <button
              type="button"
              className="dc-button"
              onClick={() => addToDeck("active")}
              disabled={busy || picked.length === 0}
            >
              原位加入当前页
            </button>
            <button
              type="button"
              className="dc-button"
              onClick={() => addToDeck("new")}
              disabled={busy || picked.length === 0}
            >
              原位加入新页
            </button>
          </div>
          {notice && <p className="dc-status-line">{notice}</p>}
          {error && <p className="dc-status-line is-error">{error}</p>}
          {busy && <p className="dc-status-line">正在读这一页…</p>}
          {preview && (
            <div className="dc-deck-source-preview">
              <DeckSlideView
                pageTitle={pages.find((item) => item.slide_id === preview.source.slide_id)?.title ?? ""}
                png={preview.png}
                choices={choices}
                onToggle={toggle}
              />
            </div>
          )}
          {preview && (
            <ul className="dc-deck-source-assets" aria-label="这页的对象">
              {choices.map(({ asset, selected }) => (
                <li key={asset.shape_id}>
                  <label className="dc-deck-source-asset">
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => toggle(asset.shape_id)}
                    />
                    <span className="dc-deck-source-asset-name">{asset.name || DECK_ASSET_LABELS[asset.kind]}</span>
                    <span className="dc-deck-source-asset-kind">{DECK_ASSET_LABELS[asset.kind]}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>    </div>
  );
}
