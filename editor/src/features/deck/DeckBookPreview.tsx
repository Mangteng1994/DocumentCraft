import { X } from "lucide-react";
import { iconSize } from "../../styles/tokens";
import { DeckPageCanvas } from "./DeckPageCanvas";
import { deckSummary, pageCssSize, pageSize, type DeckDocument } from "./deckModel";

interface DeckBookPreviewProps {
  deck: DeckDocument;
  onClose: () => void;
}

/**
 * 整册 HTML 预览：把每一页按画布模型连续排成一份可滚动的汇报。
 * 原位素材用源页页图裁切，AI 版位在这里显示为待补说明。
 */
export function DeckBookPreview({ deck, onClose }: DeckBookPreviewProps) {
  const size = pageSize(deck);
  const css = pageCssSize(size);
  const summary = deckSummary(deck);

  return (
    <div className="dc-deck-book" role="dialog" aria-label="整册预览">
      <header className="dc-deck-workbench-bar">
        <h2 className="dc-deck-workbench-title">{deck.title || "未命名汇报"}</h2>
        <span className="dc-deck-workbench-meta">
          {summary.pages} 页 · 旧稿 {summary.sources} · 新写 {summary.text} · 待补 {summary.slots + summary.aiPending}
        </span>
        <span className="dc-ribbon-spacer" />
        <span className="dc-deck-canvas-hint">{Math.round(css.width)} × {Math.round(css.height)} px</span>
        <button type="button" className="dc-button" onClick={onClose}>
          <X size={iconSize.sm} /> 关闭预览
        </button>
      </header>
      <div className="dc-deck-book-pages">
        {deck.pages.map((page, index) => (
          <section key={page.id} className="dc-deck-book-page" aria-label={`第 ${index + 1} 页`}>
            <DeckPageCanvas deck={deck} page={page} readOnly index={index} />
            {page.note.trim() && <p className="dc-deck-book-note">{page.note}</p>}
          </section>
        ))}
      </div>
    </div>
  );
}
