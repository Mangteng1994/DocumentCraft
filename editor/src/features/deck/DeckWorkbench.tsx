import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Plus, RotateCcw, RotateCw, Save, Trash2, X } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { StatusLine } from "../../components/Dialog";
import { fileName, parentDirectory } from "../../paths";
import { iconSize } from "../../styles/tokens";
import { create } from "zustand";
import { cancelDocflow } from "../../backend";
import { checkCodex, loadAiStatus, type AiStatus, type Provider } from "../settings/aiStatus";
import { DeckBookPreview } from "./DeckBookPreview";
import { DeckSourceDialog } from "./DeckSourceDialog";
import { confirmDeckAi, fillPageSlots, generateSlotImage, pendingSlots, type DeckImageResult } from "./deckAi";
import { useDeckDraft } from "./deckDraft";
import { DECK_EXTENSION, isDeckPath } from "./deckFile";
import {
  DEFAULT_SLIDE_SIZE,
  EMU_PER_CSS_PX,
  clampFrame,
  inplaceFrame,
  limitFrame,
  createSlotElement,
  createTextElement,
  deckFromLegacyDraft,
  deckSummary,
  elementLabel,
  pageCssSize,
  pageSize,
  createAiImage,
  refitFrame,
  type DeckAiElement,
  type DeckAiImage,
  type DeckAiKind,
  type DeckDocument,
  type DeckElement,
  type DeckFrame,
  type DeckPage,
  type DeckSlotElement,
  type DeckSourceElement,
  type DeckTextElement,
  type SlideSize,
} from "./deckModel";
import { DeckPageCanvas } from "./DeckPageCanvas";
import { importImage } from "../../backend";
import { resolveImageSource } from "../../editor/assets";
import { scanDeck } from "./deckScan";
import { DECK_ASSET_LABELS } from "./deckSource";
import { findPage, useDeckStore } from "./deckStore";
import { useDeckBookExport } from "./useDeckBookExport";

interface DeckWorkbenchProps {
  workspace: string | null;
  onClose: () => void;
  /** 旧版单页草稿入口，回滚用。 */
  onOpenLegacy: () => void;
}

const SLOT_KINDS: Array<{ value: DeckAiKind; label: string }> = [
  { value: "title", label: "标题" },
  { value: "bullets", label: "要点" },
  { value: "paragraph", label: "段落" },
  { value: "table", label: "表格" },
  { value: "callout", label: "提示框" },
  { value: "image", label: "图片" },
];

type PlaceBand = { top: number; height: number; width: number };

/**
 * 各类新元素的默认竖向带：标题在上、正文居中偏上、AI 版位在下、署名最下。
 * 这些比例只决定「刚加进来时的落点」，用户随后可以随意拖到任意位置。
 */
const PLACE_BANDS: Record<DeckTextElement["role"] | "slot", PlaceBand> = {
  title: { top: 0.06, height: 0.14, width: 0.72 },
  body: { top: 0.26, height: 0.24, width: 0.66 },
  caption: { top: 0.82, height: 0.1, width: 0.56 },
  slot: { top: 0.56, height: 0.22, width: 0.6 },
};

const PLACE_STEP = 0.06;
const PLACE_ATTEMPTS = 6;

function overlaps(left: DeckFrame, right: DeckFrame): boolean {
  const horizontal = left.x < right.x + right.cx && right.x < left.x + left.cx;
  const vertical = left.y < right.y + right.cy && right.y < left.y + left.cy;
  return horizontal && vertical;
}

/**
 * 新元素的默认落位：按内容类型取一条竖向带，撞上已有元素就往下挪一档，
 * 避免连续点三次「加标题 / 加正文 / 加 AI 版位」时三个框叠在一起。
 */
function defaultFrame(size: SlideSize, band: PlaceBand, occupied: readonly DeckFrame[] = []): DeckFrame {
  const cx = Math.round(size.cx * band.width);
  const cy = Math.round(size.cy * band.height);
  const x = Math.round((size.cx - cx) / 2);
  let top = band.top;
  for (let attempt = 0; attempt < PLACE_ATTEMPTS; attempt += 1) {
    const candidate: DeckFrame = { x, y: Math.round(size.cy * top), cx, cy, rot: 0 };
    const taken = occupied.some((frame) => overlaps(candidate, frame));
    if (!taken) {
      return clampFrame(candidate, size);
    }
    top += PLACE_STEP;
  }
  return clampFrame({ x, y: Math.round(size.cy * top), cx, cy, rot: 0 }, size);
}

const AI_STATUS_LABELS: Record<DeckPage["ai"]["status"], string> = {
  none: "",
  pending: "AI 正在补全本页",
  done: "AI 已补全本页",
  failed: "AI 补全失败",
};

function frameField(frame: DeckFrame, key: "x" | "y" | "cx" | "cy"): string {
  return String(Math.round(frame[key] / EMU_PER_CSS_PX));
}

export function DeckWorkbench({ workspace, onClose, onOpenLegacy }: DeckWorkbenchProps) {
  const file = useDeckStore((state) => state.file);
  const loading = useDeckStore((state) => state.loading);
  const saving = useDeckStore((state) => state.saving);
  const dirty = useDeckStore((state) => state.dirty);
  const error = useDeckStore((state) => state.error);
  const activePageId = useDeckStore((state) => state.activePageId);
  const past = useDeckStore((state) => state.past);
  const future = useDeckStore((state) => state.future);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const { draft } = useDeckDraft(workspace);
  const bookExport = useDeckBookExport(workspace);

  const deck = file?.deck ?? null;
  const page = findPage(deck, activePageId);
  const size = deck ? pageSize(deck) : DEFAULT_SLIDE_SIZE;
  const selected = page?.elements.find((element) => element.id === selectedId) ?? null;
  const summary = useMemo(() => (deck ? deckSummary(deck) : null), [deck]);

  // 切页时清掉选中，避免选中态落到别的页的元素上。
  useEffect(() => {
    setSelectedId(null);
    setNotice("");
  }, [activePageId]);

  const beginNew = async () => {
    if (!workspace) {
      return;
    }
    await useDeckStore.getState().create(workspace, "新汇报");
  };

  const openExisting = async () => {
    const picked = await openDialog({
      multiple: false,
      directory: false,
      filters: [{ name: "整册草稿", extensions: [DECK_EXTENSION.slice(1)] }],
    });
    if (typeof picked !== "string") {
      return;
    }
    if (!isDeckPath(picked)) {
      setNotice("请选择 .dcdeck 整册草稿。");
      return;
    }
    await useDeckStore.getState().open(picked);
  };

  /** 把旧版单页草稿导入成一份整册，旧数据保留不删。 */
  const importLegacyDraft = async () => {
    if (!workspace) {
      return;
    }
    const legacy = deckFromLegacyDraft(draft, size);
    legacy.title = draft.title.trim() || "旧稿导入";
    await useDeckStore.getState().create(workspace, legacy.title);
    useDeckStore.getState().update((value) => {
      value.pages = legacy.pages;
      value.template = legacy.template;
    });
    setNotice(`已把旧版单页草稿导入为整册，共 ${legacy.pages.length} 页。旧草稿数据仍留在本机。`);
  };

  const chooseTemplate = async () => {
    const picked = await openDialog({
      multiple: false,
      directory: false,
      filters: [{ name: "PPTX", extensions: ["pptx"] }],
    });
    if (typeof picked !== "string") {
      return;
    }
    setNotice("正在读取模板页面尺寸…");
    try {
      const scan = await scanDeck(picked);
      const slideSize: SlideSize = { cx: scan.width, cy: scan.height };
      // 换成同尺寸模板只换母版，不动已排好的元素；换到别的尺寸时按两轴比例
      // 一起换算。注意必须在同一次 update 里先算 from＝旧尺寸再改 template，
      // 否则先写 template 会让 resizePages 看到的「旧尺寸」已经是新尺寸而跳过。
      const current = useDeckStore.getState().file?.deck;
      if (!current) {
        return;
      }
      const before = pageSize(current);
      useDeckStore.getState().update((value) => {
        value.template = { path: picked, external: false, revision: scan.revision, slideSize };
        if (before.cx === slideSize.cx && before.cy === slideSize.cy) {
          return;
        }
        for (const page of value.pages) {
          for (const element of page.elements) {
            if (element.frame) {
              element.frame = refitFrame(element.frame, before, slideSize);
            }
          }
        }
      });
      setNotice(`已选择模板 ${fileName(picked)}，页面尺寸 ${slideSize.cx} × ${slideSize.cy} EMU。`);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setNotice(`读取模板失败：${message}`);
    }
  };

  const occupiedFrames = (target: DeckPage) =>
    target.elements
      .map((item) => item.frame)
      .filter((frame): frame is DeckFrame => frame !== null);

  const addText = (role: DeckTextElement["role"]) => {
    if (!page) {
      return;
    }
    const frame = defaultFrame(size, PLACE_BANDS[role], occupiedFrames(page));
    const element = createTextElement(frame, role, "");
    useDeckStore.getState().addElement(page.id, element);
    setSelectedId(element.id);
  };

  const addSlot = () => {
    if (!page) {
      return;
    }
    const frame = defaultFrame(size, PLACE_BANDS.slot, occupiedFrames(page));
    const element = createSlotElement(frame);
    useDeckStore.getState().addElement(page.id, element);
    setSelectedId(element.id);
  };

  const changeFrame = (elementId: string, frame: DeckFrame) => {
    if (!page) {
      return;
    }
    const element = page.elements.find((item) => item.id === elementId);
    if (!element) {
      return;
    }
    const patch: Record<string, unknown> = { frame };
    if (element.origin === "source") {
      patch.placement = "free";
    }
    useDeckStore.getState().updateElement(page.id, elementId, patch as Partial<DeckElement>);
  };

  const patchElement = (elementId: string, patch: Partial<DeckElement>) => {
    if (!page) {
      return;
    }
    useDeckStore.getState().updateElement(page.id, elementId, patch);
  };

  /**
   * 把自动排版的素材放到画布上。
   *
   * 只写 placement 的话，元素仍然没有矩形，画布上依旧拖不动，导出也还是按自动
   * 排版走。这里同时给出矩形：有源矩形就按原位换算，否则落在正文带里。
   */
  const freePlace = (element: DeckElement) => {
    if (!page) {
      return;
    }
    let frame = element.frame;
    if (!frame) {
      if (element.origin === "source" && element.sourceFrame) {
        frame = inplaceFrame(element.sourceFrame, size);
      } else {
        frame = defaultFrame(size, PLACE_BANDS.body, occupiedFrames(page));
      }
    }
    const patch: Record<string, unknown> = { frame: limitFrame(frame, size) };
    if (element.origin === "source") {
      patch.placement = "free";
    }
    useDeckStore.getState().updateElement(page.id, element.id, patch as Partial<DeckElement>);
  };

  const removeElement = (elementId: string) => {
    if (!page) {
      return;
    }
    useDeckStore.getState().removeElement(page.id, elementId);
    setSelectedId(null);
  };

  /** 把本页待补版位交给已配置的 AI。外发前先确认，返回结果写回页元素并标记状态。 */
  const runAi = async () => {
    if (!page || !deck) {
      return;
    }
    const slots = pendingSlots(page);
    if (slots.length === 0) {
      setNotice("本页没有待补的版位。先加 AI 版位并写下这里的说明。");
      return;
    }
    const confirmed = await confirmDeckAi(page, slots);
    if (!confirmed) {
      return;
    }
    setAiBusy(true);
    setNotice("正在请 AI 补全本页…");
    useDeckStore.getState().updatePage(page.id, {
      ai: { ...page.ai, status: "pending", error: "", requestedAt: new Date().toISOString() },
    });
    try {
      const result = await fillPageSlots(deck, page, size, slots);
      useDeckStore.getState().update((value) => {
        const target = value.pages.find((item) => item.id === page.id);
        if (!target) {
          return;
        }
        const filled = new Set(result.elements.map((element) => element.slotId));
        target.elements = target.elements.filter((element) => (
          element.origin === "ai" ? !(element.slotId && filled.has(element.slotId)) : true
        ));
        target.elements.push(...structuredClone(result.elements));
        target.ai = {
          ...target.ai,
          status: "done",
          error: result.skipped.length > 0 ? `未补全的版位：${result.skipped.join("、")}` : "",
        };
      });
      const skipped = result.skipped.length > 0 ? `，${result.skipped.length} 个版位没有可用内容` : "";
      const crowded = result.overflow.length > 0
        ? `，${result.overflow.length} 个版位内容偏多（导出时请核对是否压到下一块）`
        : "";
      setNotice(`AI 写入了 ${result.elements.length} 块内容${skipped}${crowded}。确认无误后记得保存。`);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      useDeckStore.getState().updatePage(page.id, {
        ai: { ...page.ai, status: "failed", error: message },
      });
      setNotice(`AI 补全失败：${message}`);
    } finally {
      setAiBusy(false);
    }
  };

  if (!file || !deck) {
    return (
      <div className="dc-deck-workbench is-start" role="dialog" aria-label="组汇报">
        <header className="dc-deck-workbench-bar">
          <h2 className="dc-deck-workbench-title">组汇报</h2>
          <button type="button" className="dc-icon-button" aria-label="关闭" onClick={onClose}>
            <X size={iconSize.sm} />
          </button>
        </header>
        <div className="dc-deck-start">
          <p className="dc-deck-start-text">
            一册汇报由多页组成：每页可以是旧稿里的原样素材、新写的文字，或者先留出版位与说明交给 AI 补全。
            整册存成工作区里的一份 <code>.dcdeck</code> 草稿，随时可以继续改。
          </p>
          {workspace ? (
            <div className="dc-deck-start-actions">
              <button type="button" className="dc-button is-primary" onClick={() => void beginNew()} disabled={loading}>
                新建整册
              </button>
              <button type="button" className="dc-button" onClick={() => void openExisting()} disabled={loading}>
                打开整册文件
              </button>
              {draft.assets.length > 0 && (
                <button type="button" className="dc-button" onClick={() => void importLegacyDraft()} disabled={loading}>
                  导入旧版单页草稿（{draft.assets.length} 个素材）
                </button>
              )}
              <button type="button" className="dc-button" onClick={onOpenLegacy}>
                旧版单页草稿
              </button>
            </div>
          ) : (
            <StatusLine text="打开一个工作区后可以新建整册草稿。" />
          )}
          {loading && <StatusLine text="正在处理…" />}
          {error && <div role="alert"><StatusLine text={error} tone="error" /></div>}
        </div>
      </div>
    );
  }

  const css = pageCssSize(size);

  return (
    <div className="dc-deck-workbench" role="dialog" aria-label="组汇报整册">
      <header className="dc-deck-workbench-bar">
        <input
          className="dc-input dc-deck-title-input"
          value={deck.title}
          aria-label="整册标题"
          onChange={(event) => useDeckStore.getState().update((value) => {
            value.title = event.target.value;
          })}
        />
        <span className="dc-deck-workbench-path" title={file.path}>{fileName(file.path)}{dirty ? " · 未保存" : ""}</span>
        {summary && (
          <span className="dc-deck-workbench-meta">
            {summary.pages} 页 · 旧稿 {summary.sources} · 新写 {summary.text} · 待补 {summary.slots}
            {summary.ai > 0 ? ` · AI ${summary.ai}` : ""}
          </span>
        )}
        <span className="dc-ribbon-spacer" />
        <button
          type="button"
          className="dc-icon-button"
          aria-label="撤销"
          title="撤销"
          disabled={past.length === 0}
          onClick={() => useDeckStore.getState().undo()}
        >
          <RotateCcw size={iconSize.sm} />
        </button>
        <button
          type="button"
          className="dc-icon-button"
          aria-label="重做"
          title="重做"
          disabled={future.length === 0}
          onClick={() => useDeckStore.getState().redo()}
        >
          <RotateCw size={iconSize.sm} />
        </button>
        <button type="button" className="dc-button" onClick={() => setPreviewing(true)}>整册预览</button>
        <button
          type="button"
          className="dc-button"
          disabled={bookExport.busy}
          title="按草稿坐标逐页生成 PPTX：旧稿素材仍是原生对象，文字与 AI 内容是可编辑文本"
          onClick={() => void bookExport.start(deck)}
        >
          {bookExport.busy ? "导出中…" : "导出 PPTX"}
        </button>
        <button
          type="button"
          className="dc-button is-primary"
          disabled={saving}
          onClick={() => void useDeckStore.getState().save()}
        >
          <Save size={iconSize.sm} /> {saving ? "保存中…" : "保存"}
        </button>
        <button type="button" className="dc-icon-button" aria-label="关闭" onClick={onClose}>
          <X size={iconSize.sm} />
        </button>
      </header>

      <div className="dc-deck-workbench-body">
        <aside className="dc-deck-pages" aria-label="页列表">
          <div className="dc-deck-pages-head">
            <span>页</span>
            <button
              type="button"
              className="dc-icon-button"
              aria-label="新增一页"
              title="新增一页"
              onClick={() => useDeckStore.getState().addPage(activePageId ?? undefined)}
            >
              <Plus size={iconSize.sm} />
            </button>
          </div>
          <ol className="dc-deck-page-list">
            {deck.pages.map((item, index) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={`dc-deck-page-item${item.id === activePageId ? " is-active" : ""}`}
                  onClick={() => useDeckStore.getState().setActivePage(item.id)}
                >
                  <span className="dc-deck-page-index">{index + 1}</span>
                  <span className="dc-deck-page-title">{item.title || "未命名页"}</span>
                  <span className="dc-deck-page-count">{item.elements.length}</span>
                </button>
              </li>
            ))}
          </ol>
          <div className="dc-deck-pages-actions">
            <button
              type="button"
              className="dc-link-button"
              onClick={() => useDeckStore.getState().duplicatePage(activePageId ?? "")}
            >
              复制本页
            </button>
            <button
              type="button"
              className="dc-link-button"
              disabled={deck.pages.length <= 1}
              onClick={() => useDeckStore.getState().deletePage(activePageId ?? "")}
            >
              删除本页
            </button>
            <button
              type="button"
              className="dc-icon-button"
              aria-label="上移本页"
              disabled={!activePageId || deck.pages[0]?.id === activePageId}
              onClick={() => {
                const index = deck.pages.findIndex((item) => item.id === activePageId);
                useDeckStore.getState().movePage(activePageId ?? "", index - 1);
              }}
            >
              <ChevronUp size={iconSize.sm} />
            </button>
            <button
              type="button"
              className="dc-icon-button"
              aria-label="下移本页"
              disabled={!activePageId || deck.pages[deck.pages.length - 1]?.id === activePageId}
              onClick={() => {
                const index = deck.pages.findIndex((item) => item.id === activePageId);
                useDeckStore.getState().movePage(activePageId ?? "", index + 1);
              }}
            >
              <ChevronDown size={iconSize.sm} />
            </button>
          </div>
        </aside>

        <section className="dc-deck-canvas-area" aria-label="画布">
          <div className="dc-deck-canvas-toolbar">
            <button type="button" className="dc-button" onClick={() => addText("title")}>加标题</button>
            <button type="button" className="dc-button" onClick={() => addText("body")}>加正文</button>
            <button type="button" className="dc-button" onClick={addSlot}>加 AI 版位</button>
            <button type="button" className="dc-button" onClick={() => setSourceOpen(true)}>
              从旧稿加入
            </button>
            <button
              type="button"
              className="dc-button"
              disabled={aiBusy || !page || pendingSlots(page).length === 0}
              title="把本页版位的说明交给「设置 → AI 连接」里配置的 AI，结果写入对应版位"
              onClick={() => void runAi()}
            >
              {aiBusy ? "AI 补全中…" : "AI 补全本页"}
            </button>
            <button type="button" className="dc-button" onClick={() => void chooseTemplate()}>选择单位模板</button>
            <span className="dc-deck-canvas-hint">
              {Math.round(css.width)} × {Math.round(css.height)} px
              {deck.template ? ` · ${fileName(deck.template.path)}` : " · 未选模板"}
            </span>
          </div>
          {page ? (
            <DeckPageCanvas
              key={page.id}
              deck={deck}
              page={page}
              selectedId={selectedId}
              index={deck.pages.findIndex((item) => item.id === page.id)}
              onSelect={setSelectedId}
              onFrameChange={changeFrame}
            />
          ) : (
            <StatusLine text="还没有选中页。" />
          )}
          {notice && <div role="status"><StatusLine text={notice} /></div>}
          {bookExport.progress && <div role="status"><StatusLine text={bookExport.progress} /></div>}
          {bookExport.result && (
            <div role="status">
              <StatusLine
                text={`已导出 ${bookExport.result.pages} 页、${bookExport.result.elements} 个对象（${bookExport.result.engine}）。`}
              />
              <button type="button" className="dc-link-button" onClick={() => void bookExport.showOutput()}>
                打开所在文件夹
              </button>
              {bookExport.result.warnings.length > 0 && (
                <ul className="dc-deck-warnings">
                  {bookExport.result.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {bookExport.error && <div role="alert"><StatusLine text={bookExport.error} tone="error" /></div>}
          {error && <div role="alert"><StatusLine text={error} tone="error" /></div>}
        </section>

        <aside className="dc-deck-inspector" aria-label="本页与选中素材">
          {page && (
            <PageField page={page} onChange={(patch) => useDeckStore.getState().updatePage(page.id, patch)} />
          )}
          <div className="dc-deck-inspector-section">
            <h3 className="dc-deck-inspector-title">本页素材</h3>
            {page && page.elements.length > 0 ? (
              <ul className="dc-deck-element-list">
                {page.elements.map((element) => (
                  <li key={element.id}>
                    <button
                      type="button"
                      className={`dc-deck-element-item${element.id === selectedId ? " is-active" : ""}`}
                      onClick={() => setSelectedId(element.id)}
                    >
                      <span className="dc-deck-element-origin">{originLabel(element)}</span>
                      <span className="dc-deck-element-name">{elementLabel(element)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <StatusLine text="这一页还是空的。可从搜索结果里加入旧稿素材，或加文字与 AI 版位。" />
            )}
          </div>
          {selected && page && (
            <ElementInspector
              element={selected}
              onChange={(patch) => patchElement(selected.id, patch)}
              onRemove={() => removeElement(selected.id)}
              onFreePlace={() => freePlace(selected)}
            />
          )}
        </aside>
      </div>

      {previewing && (
        <DeckBookPreview deck={deck} onClose={() => setPreviewing(false)} />
      )}

      {sourceOpen && <DeckSourceDialog onClose={() => setSourceOpen(false)} />}
    </div>
  );
}

function originLabel(element: DeckElement): string {
  if (element.origin === "source") {
    return DECK_ASSET_LABELS[element.source.kind as keyof typeof DECK_ASSET_LABELS] ?? "旧稿";
  }
  if (element.origin === "text") {
    return "新写";
  }
  if (element.origin === "slot") {
    return "待补";
  }
  return "AI";
}

function PageField({ page, onChange }: { page: DeckPage; onChange: (patch: Partial<DeckPage>) => void }) {
  return (
    <div className="dc-deck-inspector-section">
      <h3 className="dc-deck-inspector-title">本页</h3>
      <label className="dc-deck-field">
        <span>页标题</span>
        <input
          className="dc-input"
          value={page.title}
          onChange={(event) => onChange({ title: event.target.value })}
        />
      </label>
      <label className="dc-deck-field">
        <span>页说明（给自己和 AI 看）</span>
        <textarea
          className="dc-input dc-textarea is-short"
          value={page.note}
          onChange={(event) => onChange({ note: event.target.value })}
        />
      </label>
      <label className="dc-deck-field">
        <span>演讲者备注</span>
        <textarea
          className="dc-input dc-textarea is-short"
          value={page.speakerNotes}
          onChange={(event) => onChange({ speakerNotes: event.target.value })}
        />
      </label>
      {page.ai.status !== "none" && (
        <p className="dc-deck-inspector-note">
          {AI_STATUS_LABELS[page.ai.status]}
          {page.ai.error ? `：${page.ai.error}` : ""}
        </p>
      )}
    </div>
  );
}

interface ElementInspectorProps {
  element: DeckElement;
  onChange: (patch: Partial<DeckElement>) => void;
  onRemove: () => void;
  /** 把自动排版的素材真正放到画布上（同时写 placement 与矩形）。 */
  onFreePlace: () => void;
}

function ElementInspector({ element, onChange, onRemove, onFreePlace }: ElementInspectorProps) {
  const frame = element.frame;
  const setFrameKey = (key: "x" | "y" | "cx" | "cy", raw: string) => {
    const value = Number.parseInt(raw, 10);
    if (!Number.isFinite(value) || !frame) {
      return;
    }
    onChange({ frame: { ...frame, [key]: Math.round(value * EMU_PER_CSS_PX) } } as Partial<DeckElement>);
  };
  return (
    <div className="dc-deck-inspector-section">
      <h3 className="dc-deck-inspector-title">选中：{originLabel(element)}</h3>
      {frame ? (
        <div className="dc-deck-frame-grid">
          {(["x", "y", "cx", "cy"] as const).map((key) => (
            <label key={key} className="dc-deck-field is-compact">
              <span>{key === "cx" ? "宽" : key === "cy" ? "高" : key.toUpperCase()}</span>
              <input
                className="dc-input"
                type="number"
                value={frameField(frame, key)}
                onChange={(event) => setFrameKey(key, event.target.value)}
              />
            </label>
          ))}
        </div>
      ) : (
        <StatusLine text="这一项按目标页自动排版，位置由导出时的版式决定。" />
      )}
      {element.origin === "source" && (
        <SourceInspector element={element} onChange={onChange} onFreePlace={onFreePlace} />
      )}
      {element.origin === "text" && (
        <label className="dc-deck-field">
          <span>内容（Markdown）</span>
          <textarea
            className="dc-input dc-textarea"
            value={element.markdown}
            onChange={(event) => onChange({ markdown: event.target.value } as Partial<DeckElement>)}
          />
        </label>
      )}
      {element.origin === "slot" && (
        <SlotInspector element={element} onChange={onChange} />
      )}
      {element.origin === "ai" && (
        <AiInspector key={element.id} element={element} onChange={onChange} />
      )}
      <button type="button" className="dc-button is-danger" onClick={onRemove}>
        <Trash2 size={iconSize.sm} /> 移除这一项
      </button>
    </div>
  );
}

/** 量一下导入图片的像素尺寸，导出时按它算等比摆放。 */
function measureImage(source: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const probe = new Image();
    probe.onload = () => resolve({ width: probe.naturalWidth, height: probe.naturalHeight });
    probe.onerror = () => resolve({ width: 0, height: 0 });
    probe.src = resolveImageSource(source);
  });
}

interface ImageTask {
  job?: string;
  message: string;
  failed?: boolean;
  cancelled?: boolean;
}

// 按文稿、页和版位保留进度，切换选区后仍可回到原位取消或查看结果。
type ImageProvider = Provider | "codex";
const providerNames = { api: "兼容 API", codex: "本机 Codex", chatgpt: "套餐示意图" };

const useImageTasks = create<Record<string, ImageTask>>(() => ({}));

interface AiInspectorProps {
  element: DeckAiElement;
  onChange: (patch: Partial<DeckElement>) => void;
}

/**
 * AI 结果的检查栏。图片块在这里选图与写图注——AI 只负责说清「要什么图」，
 * 图片文件必须是本机真实文件，导出时才能作为原生图片插进 PPTX。
 */
function AiInspector({ element, onChange }: AiInspectorProps) {
  const [importing, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [connection, setConnection] = useState<AiStatus | null>(null);
  const provider = element.content.image?.provider;
  const [codexReady, setCodexReady] = useState<boolean | null>(null);
  useEffect(() => {
    if (element.kind !== "image") return;
    let active = true;
    const refresh = () => {
      void loadAiStatus().then(
        (status) => { if (active) setConnection(status); },
        (reason) => { if (active) setError(String(reason)); },
      );
    };
    refresh();
    window.addEventListener("dc-ai-settings-saved", refresh);
    return () => {
      active = false;
      window.removeEventListener("dc-ai-settings-saved", refresh);
    };
  }, [element.kind]);
  const defaultProvider = connection?.deck_image_provider;
  const requestedProvider = provider || defaultProvider;
  useEffect(() => {
    if (!connection || (requestedProvider !== "codex" && defaultProvider !== "codex")) return;
    let active = true;
    setCodexReady(null);
    void checkCodex(connection.codex_path).then(
      (check) => { if (active) setCodexReady(check.loggedIn && check.imageEnabled); },
      () => { if (active) setCodexReady(false); },
    );
    return () => { active = false; };
  }, [connection, requestedProvider, defaultProvider]);
  const unavailable = (value?: ImageProvider) => {
    if (value === "codex") return codexReady === false;
    if (value === "chatgpt") return !connection?.account || !connection.chatgpt_model;
    if (value === "api") return !connection?.env_key && !connection?.saved_key;
    return true;
  };
  const fallback = Boolean(connection && provider && defaultProvider && provider !== defaultProvider
    && unavailable(provider) && !unavailable(defaultProvider));
  const imageProvider = fallback ? defaultProvider : requestedProvider;
  const deckPath = useDeckStore((state) => state.file?.path);
  const pageId = useDeckStore((state) => state.activePageId);
  const taskKey = JSON.stringify([deckPath, pageId, element.id]);
  const task = useImageTasks((tasks) => tasks[taskKey]);
  const busy = importing || Boolean(task?.job);
  const diagramOnly = imageProvider === "chatgpt";
  const image = element.content.image;
  const missingDiagramModel = diagramOnly && (!connection?.account || !connection.chatgpt_model);
  const missingBrief = imageProvider === "codex" && !image?.intent.trim() && !image?.caption.trim();
  const cannotGenerate = busy || !connection || !imageProvider || unavailable(imageProvider) || (imageProvider === "codex" && codexReady === null) || missingDiagramModel || missingBrief;
  const setImage = (patch: Partial<DeckAiImage>) => {
    const next: DeckAiImage = { ...(image ?? createAiImage("", "")), ...patch };
    onChange({ content: { ...element.content, image: next } } as Partial<DeckElement>);
  };
  const choosePicture = async () => {
    const deckPath = useDeckStore.getState().file?.path;
    if (!deckPath) {
      return;
    }
    const picked = await openDialog({
      multiple: false,
      directory: false,
      filters: [{ name: "图片", extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"] }],
    });
    if (typeof picked !== "string") {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const relative = await importImage(deckPath, picked);
      const size = await measureImage(relative);
      setImage({ path: relative, pixelWidth: size.width, pixelHeight: size.height });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  /** 让 AI 直接画一张：提示词由 docflow 拼，图片落进草稿目录的 assets/。 */
  const generatePicture = async () => {
    if (!image || !deckPath || !pageId || !imageProvider || useImageTasks.getState()[taskKey]?.job) {
      return;
    }
    const page = findPage(useDeckStore.getState().file?.deck ?? null, pageId);
    setError("");
    const originalImage = { ...image };
    const run = generateSlotImage({
      provider: imageProvider,
      mode: diagramOnly ? "diagram" : "image",
      elementId: element.id,
      directory: parentDirectory(deckPath),
      pageTitle: page?.title ?? "",
      instruction: image.intent,
      caption: image.caption,
    }, (message) => {
      const current = useImageTasks.getState()[taskKey];
      if (current?.job === run.job && !current.cancelled) {
        useImageTasks.setState({ [taskKey]: { ...current, message } });
      }
    });
    useImageTasks.setState({ [taskKey]: { job: run.job, message: "正在启动…" } });
    try {
      const result = await run.done as DeckImageResult;
      const active = useImageTasks.getState()[taskKey];
      if (active?.job !== run.job) {
        return;
      }
      if (active.cancelled) {
        throw new Error("已取消。");
      }
      if (!result.assets || !result.width || !result.height) {
        throw new Error("生成任务未返回有效图片。");
      }
      const state = useDeckStore.getState();
      const current = findPage(state.file?.deck ?? null, pageId)?.elements.find((item) => item.id === element.id);
      if (state.file?.path === deckPath && current?.origin === "ai" && current.content.image) {
        const liveImage = current.content.image;
        if (liveImage.intent !== originalImage.intent || liveImage.caption !== originalImage.caption
            || liveImage.path !== originalImage.path) {
          throw new Error("版位的图意、图注或原图已更改，本次结果未应用。");
        }
        const updated = {
          ...current.content.image, origin: "generated" as const, path: result.assets,
          pixelWidth: result.width, pixelHeight: result.height,
        };
        state.updateElement(pageId, element.id, { content: { ...current.content, image: updated } });
      }
      useImageTasks.setState({ [taskKey]: { message: "" } });
    } catch (reason) {
      const active = useImageTasks.getState()[taskKey];
      if (active?.job !== run.job) {
        return;
      }
      const cancelled = active.cancelled;
      useImageTasks.setState({
        [taskKey]: { message: cancelled ? "已取消。" : String(reason), failed: !cancelled },
      });
    }
  };

  if (element.kind !== "image" || !image) {
    return (
      <div className="dc-deck-inspector-block">
        <h4 className="dc-deck-inspector-title">AI 内容（{element.kind}）</h4>
        <p className="dc-deck-inspector-note">文字内容按 docflow 算好的字号与位置导出，可直接在画布上拖动。</p>
      </div>
    );
  }
  return (
    <div className="dc-deck-inspector-block">
      <h4 className="dc-deck-inspector-title">图片版位</h4>
      <label className="dc-deck-field">
        <span>图意（AI 给的）</span>
        <textarea
          className="dc-input dc-textarea is-short"
          disabled={busy}
          value={image.intent}
          onChange={(event) => setImage({ intent: event.target.value })}
        />
      </label>
      <label className="dc-deck-field">
        <span>图注</span>
        <input
          className="dc-input"
          disabled={busy}
          value={image.caption}
          onChange={(event) => setImage({ caption: event.target.value })}
        />
      </label>
      <label className="dc-deck-field">
        <span>摆放方式</span>
        <select
          className="dc-input"
          value={image.fit}
          onChange={(event) => setImage({ fit: event.target.value === "cover" ? "cover" : "contain" })}
        >
          <option value="contain">完整显示（可能留白）</option>
          <option value="cover">铺满（裁掉多余部分）</option>
        </select>
      </label>
      <label className="dc-deck-field">
        <span>生图连接</span>
        <select className="dc-input" value={provider || ""} disabled={busy || !connection}
          onChange={(event) => setImage({ provider: (event.target.value || undefined) as ImageProvider | undefined })}>
          <option value="">跟随设置{defaultProvider ? `（${providerNames[defaultProvider]}）` : ""}</option>
          <option value="codex">本机 Codex · 文生图</option>
          <option value="api">兼容 API · {connection?.image_model || "gpt-image-1"}</option>
          <option value="chatgpt" disabled={!connection?.account || !connection.chatgpt_model}>
            ChatGPT 套餐（仅示意图）· {connection?.account ? connection.chatgpt_model || "请先选择模型" : "请先登录"}
          </option>
        </select>
      </label>
      {fallback && provider && defaultProvider && (
        <StatusLine text={`${providerNames[provider]} 不可用，本次生成使用默认连接：${providerNames[defaultProvider]}。`} />
      )}
      {connection && unavailable(imageProvider) && (
        <StatusLine text="当前连接不可用，请在「设置 → AI 连接」检查配置，或更换生图连接。" />
      )}
      {imageProvider === "codex" && (
        <p className="dc-deck-inspector-note">使用本机 Codex 登录，仅发送图意和图注。</p>
      )}
      <div className="dc-row-actions is-start">
        <button type="button" className="dc-button is-primary" onClick={() => void choosePicture()} disabled={busy}>
          {importing ? "正在导入…" : image.path ? "换一张图片" : "选择图片"}
        </button>
        {task?.job ? (
          <button type="button" className="dc-button" disabled={task.cancelled} onClick={() => {
            if (!task.job) return;
            useImageTasks.setState({ [taskKey]: { ...task, message: "正在取消…", cancelled: true } });
            void cancelDocflow(task.job).catch((reason) => setError(String(reason)));
          }}>取消生成</button>
        ) : (
          <button type="button" className="dc-button" onClick={() => void generatePicture()} disabled={cannotGenerate}>
            {diagramOnly ? "生成本地示意图" : "AI 生成图片"}
          </button>
        )}
        {image.path && (
          <button
            type="button"
            className="dc-button"
            disabled={busy}
            onClick={() => setImage({ path: "", pixelWidth: 0, pixelHeight: 0 })}
          >
            移除图片
          </button>
        )}
      </div>
      {image.path ? (
        <p className="dc-deck-inspector-note">
          {image.path}
          {image.pixelWidth > 0 && ` · ${image.pixelWidth} × ${image.pixelHeight} px`}
        </p>
      ) : (
        <p className="dc-deck-inspector-note">还没选图片，导出时只写图注。</p>
      )}
      {task?.message && <div role="status"><StatusLine text={task.message} tone={task.failed ? "error" : undefined} /></div>}
      {error && <StatusLine text={error} tone="error" />}
    </div>
  );
}

function SourceInspector({
  element,
  onChange,
  onFreePlace,
}: {
  element: DeckSourceElement;
  onChange: (patch: Partial<DeckElement>) => void;
  /** 把自动排版的素材放到画布上：同时给出 placement 与矩形，只改标记会让它继续按自动排版导出。 */
  onFreePlace: () => void;
}) {
  return (
    <div className="dc-deck-inspector-block">
      <p className="dc-deck-inspector-note" title={element.source.path}>
        {fileName(element.source.path)} · 第 {element.source.pageNumberHint} 页
        {element.source.pageTitleHint ? ` · ${element.source.pageTitleHint}` : ""}
      </p>
      <label className="dc-deck-field">
        <span>摆放方式</span>
        <select
          className="dc-input"
          value={element.placement}
          onChange={(event) => onChange({ placement: event.target.value } as Partial<DeckElement>)}
        >
          <option value="inplace">原位（保持源页中的相对位置）</option>
          <option value="free">自由摆放（按当前矩形）</option>
          <option value="auto">自动排版（交给导出时的版式）</option>
        </select>
      </label>
      <label className="dc-deck-field">
        <span>导出方式</span>
        <select
          className="dc-input"
          value={element.render}
          onChange={(event) => onChange({ render: event.target.value } as Partial<DeckElement>)}
        >
          <option value="native">原生对象（可编辑）</option>
          <option value="snapshot">页图裁切（保真优先）</option>
        </select>
      </label>
      {!element.frame && (
        <button
          type="button"
          className="dc-link-button"
          onClick={onFreePlace}
        >
          当前按自动排版，改为自由摆放到画布上
        </button>
      )}
    </div>
  );
}

function SlotInspector({
  element,
  onChange,
}: {
  element: DeckSlotElement;
  onChange: (patch: Partial<DeckElement>) => void;
}) {
  const toggle = (kind: DeckAiKind) => {
    const next = element.expect.includes(kind)
      ? element.expect.filter((item) => item !== kind)
      : [...element.expect, kind];
    onChange({ expect: next } as Partial<DeckElement>);
  };
  return (
    <div className="dc-deck-inspector-block">
      <label className="dc-deck-field">
        <span>这里要写什么</span>
        <textarea
          className="dc-input dc-textarea"
          value={element.instruction}
          placeholder="例如：用三句话说明本项目的创新点，面向高速公路改扩建的施工组织"
          onChange={(event) => onChange({ instruction: event.target.value } as Partial<DeckElement>)}
        />
      </label>
      <div className="dc-deck-field">
        <span>期望内容</span>
        <div className="dc-deck-kind-row">
          {SLOT_KINDS.map((kind) => (
            <label key={kind.value} className="dc-deck-kind">
              <input
                type="checkbox"
                checked={element.expect.includes(kind.value)}
                onChange={() => toggle(kind.value)}
              />
              {kind.label}
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 供其他模块复用的整册打开入口：把路径交给 store。 */
export async function openDeckInWorkbench(path: string): Promise<void> {
  await useDeckStore.getState().open(path);
}

export type { DeckDocument, DeckPage };
