import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { resolveImageSource } from "../../editor/assets";
import { deckCanvas } from "../../styles/tokens";
import {
  EMU_PER_CSS_PX,
  elementGuides,
  frameToCss,
  pageCssSize,
  pageGuides,
  pageSize,
  resolveFrame,
  snapPosition,
  type DeckAiElement,
  type DeckDocument,
  type DeckElement,
  type DeckAiImage,
  type DeckFrame,
  type DeckPage,
  type DeckSourceElement,
  type DeckTextElement,
  type SlideSize,
} from "./deckModel";
import { useSourcePageImage } from "./deckSource";

interface DeckPageCanvasProps {
  deck: DeckDocument;
  page: DeckPage;
  /** 只读模式用于整册预览，不显示选择框与控制柄。 */
  readOnly?: boolean;
  selectedId?: string | null;
  onSelect?: (elementId: string | null) => void;
  /** 拖动或缩放结束后回写矩形，并把素材改成自由摆放。 */
  onFrameChange?: (elementId: string, frame: DeckFrame) => void;
  /** 页脚显示页码与标题。 */
  index?: number;
}

/** 舞台按容器宽度等比缩放，元素内部一律用页面 CSS px 定位。 */
function useStageScale(stageWidth: number) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return undefined;
    }
    const apply = () => {
      const width = host.clientWidth;
      if (width > 0) {
        setScale(Math.min(1, width / stageWidth));
      }
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(host);
    return () => observer.disconnect();
  }, [stageWidth]);
  return { hostRef, scale };
}

/** 原位素材用源页页图的对应区域渲染，保证「原味」；源页图未到位时给出占位说明。 */
function SourceVisual({ element }: { element: DeckSourceElement }) {
  const { png, loading, error } = useSourcePageImage(
    element.source.path,
    element.source.slideId,
    element.source.sourceRevision,
  );
  const frame = element.frame;
  if (!frame || !element.sourceFrame) {
    return (
      <div className="dc-deck-el-note">
        <span>自动排版：位置以导出为准</span>
        <span className="dc-deck-el-name">{element.source.name}</span>
      </div>
    );
  }
  if (!png) {
    return (
      <div className="dc-deck-el-note">
        <span>{error || (loading ? "正在取源页…" : "源页没有页图")}</span>
        <span className="dc-deck-el-name">{element.source.name}</span>
      </div>
    );
  }
  const { slideCx, slideCy, x, y, cx, cy } = element.sourceFrame;
  // 页图整页铺开后按源矩形裁掉其余部分：缩放与平移都相对「源矩形」算，
  // 不是相对元素矩形——用元素矩形会让不同页面尺寸下的裁切比例整体错位。
  const imageStyle: CSSProperties = {
    position: "absolute",
    width: `${(slideCx / cx) * 100}%`,
    height: `${(slideCy / cy) * 100}%`,
    left: `${(-x / cx) * 100}%`,
    top: `${(-y / cy) * 100}%`,
    maxWidth: "none",
    // 元素本身按 rot 旋转，页图已包含源页里的旋转外观，这里不再叠加一次。
    transform: "none",
  };
  return (
    <img
      className="dc-deck-el-image"
      src={`data:image/png;base64,${png}`}
      alt={`${element.source.name}（原样）`}
      style={imageStyle}
      draggable={false}
    />
  );
}

function TextVisual({ element }: { element: DeckTextElement }) {
  if (element.role === "title") {
    return <div className="dc-deck-text-title">{element.markdown || "（标题）"}</div>;
  }
  if (element.role === "caption") {
    return <div className="dc-deck-text-caption">{element.markdown || "（图注）"}</div>;
  }
  return <div className="dc-deck-text-body">{element.markdown || "（正文）"}</div>;
}

const POINT_TO_CSS_PX = 96 / 72;

/** 单倍行距的字面高度倍数：演示软件里 1 倍行距 = 字号 × 1.2，画布要同口径。 */
const LINE_BOX = 1.2;

/** 图片版位：有图就画图，没图给出「待选图片」的占位与图意。 */
function AiImageVisual({ image }: { image: DeckAiImage | undefined }) {
  const src = image?.path ? resolveImageSource(image.path) : "";
  if (src) {
    return (
      <img
        className="dc-deck-el-image"
        src={src}
        alt={image?.caption || image?.intent || "图片"}
        style={{ objectFit: image?.fit === "cover" ? "cover" : "contain" }}
        draggable={false}
      />
    );
  }
  return (
    <div className="dc-deck-el-note">
      <span>{image?.intent || "图片版位"}</span>
      <span className="dc-deck-el-name">还没选图片，导出时只写图注</span>
    </div>
  );
}

function AiVisual({ element }: { element: DeckAiElement }) {
  const { content } = element;
  // 字号由 docflow 按版位算好，画布与导出共用同一份；这里只做点转 px 的换算，
  // 保证预览与导出的字号、行距一致，不再由样式表按块类型硬编码。
  const style: CSSProperties = {
    fontSize: `${element.style.fontPt * POINT_TO_CSS_PX}px`,
    lineHeight: element.style.lineSpacing * LINE_BOX,
    fontWeight: element.style.bold ? 600 : 400,
  };
  if (element.kind === "image") {
    return <AiImageVisual image={content.image} />;
  }
  if (element.kind === "title" && content.title) {
    return <div className="dc-deck-text-title" style={style}>{content.title}</div>;
  }
  if (element.kind === "table" && content.table) {
    return (
      <table className="dc-deck-table" style={style}>
        <thead>
          <tr>{content.table.header.map((cell) => <th key={cell}>{cell}</th>)}</tr>
        </thead>
        <tbody>
          {content.table.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (element.kind === "callout" && content.callout) {
    return <div className="dc-deck-callout" style={style}>{content.callout}</div>;
  }
  const bullets = content.bullets ?? [];
  const paragraphs = content.paragraphs ?? [];
  if (bullets.length > 0) {
    return (
      <ul className="dc-deck-bullets" style={style}>
        {bullets.map((item) => <li key={item}>{item}</li>)}
      </ul>
    );
  }
  if (paragraphs.length > 0) {
    return <div className="dc-deck-text-body" style={style}>{paragraphs.join("\n\n")}</div>;
  }
  return <div className="dc-deck-el-note"><span>AI 尚未给出内容</span></div>;
}

interface SnapResult {
  frame: DeckFrame;
  guideX: number | null;
  guideY: number | null;
}

/** 把元素矩形夹在页面内，并吸附到页面与其他元素的边缘、中线。 */
function snapFrame(frame: DeckFrame, size: SlideSize, others: DeckElement[], threshold: number): SnapResult {
  const page = pageGuides(size);
  const extra = elementGuides(others);
  const vertical = [...page.vertical, ...extra.vertical];
  const horizontal = [...page.horizontal, ...extra.horizontal];
  const left = snapPosition(frame.x, vertical, threshold);
  const centerX = snapPosition(Math.round(frame.x + frame.cx / 2), vertical, threshold);
  const right = snapPosition(frame.x + frame.cx, vertical, threshold);
  const top = snapPosition(frame.y, horizontal, threshold);
  const centerY = snapPosition(Math.round(frame.y + frame.cy / 2), horizontal, threshold);
  const bottom = snapPosition(frame.y + frame.cy, horizontal, threshold);
  let x = frame.x;
  let guideX: number | null = null;
  if (left.guide !== null) {
    x = left.value;
    guideX = left.guide;
  } else if (centerX.guide !== null) {
    x = centerX.value - Math.round(frame.cx / 2);
    guideX = centerX.guide;
  } else if (right.guide !== null) {
    x = right.value - frame.cx;
    guideX = right.guide;
  }
  let y = frame.y;
  let guideY: number | null = null;
  if (top.guide !== null) {
    y = top.value;
    guideY = top.guide;
  } else if (centerY.guide !== null) {
    y = centerY.value - Math.round(frame.cy / 2);
    guideY = centerY.guide;
  } else if (bottom.guide !== null) {
    y = bottom.value - frame.cy;
    guideY = bottom.guide;
  }
  return {
    frame: {
      x: Math.max(0, Math.min(x, size.cx - frame.cx)),
      y: Math.max(0, Math.min(y, size.cy - frame.cy)),
      cx: frame.cx,
      cy: frame.cy,
      rot: frame.rot,
    },
    guideX,
    guideY,
  };
}

interface DragState {
  elementId: string;
  mode: "move" | "resize";
  startX: number;
  startY: number;
  frame: DeckFrame;
}

/** 整册画布：一页文稿画成 HTML，可选中、拖动、缩放。 */
export function DeckPageCanvas({
  deck,
  page,
  readOnly = false,
  selectedId = null,
  onSelect,
  onFrameChange,
  index,
}: DeckPageCanvasProps) {
  const size = pageSize(deck);
  const stage = pageCssSize(size);
  const { hostRef, scale } = useStageScale(stage.width);
  const dragRef = useRef<DragState | null>(null);
  const [preview, setPreview] = useState<{ elementId: string; frame: DeckFrame } | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });

  const toEmu = useCallback((pixels: number) => Math.round(pixels / scale * EMU_PER_CSS_PX), [scale]);

  const beginDrag = (event: ReactPointerEvent<HTMLElement>, element: DeckElement, mode: DragState["mode"]) => {
    const frame = resolveFrame(element, deck);
    if (readOnly || !frame || element.locked) {
      return;
    }
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { elementId: element.id, mode, startX: event.clientX, startY: event.clientY, frame };
    onSelect?.(element.id);
  };

  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    const dx = toEmu(event.clientX - drag.startX);
    const dy = toEmu(event.clientY - drag.startY);
    const others = page.elements.filter((item) => item.id !== drag.elementId);
    const threshold = Math.round(deckCanvas.snapThreshold / scale * EMU_PER_CSS_PX);
    let frame = drag.frame;
    let guideX: number | null = null;
    let guideY: number | null = null;
    if (drag.mode === "move") {
      const snapped = snapFrame({ ...drag.frame, x: drag.frame.x + dx, y: drag.frame.y + dy }, size, others, threshold);
      frame = snapped.frame;
      guideX = snapped.guideX;
      guideY = snapped.guideY;
    } else {
      frame = {
        ...drag.frame,
        cx: Math.max(EMU_PER_CSS_PX, Math.min(drag.frame.cx + dx, size.cx - drag.frame.x)),
        cy: Math.max(EMU_PER_CSS_PX, Math.min(drag.frame.cy + dy, size.cy - drag.frame.y)),
      };
    }
    setPreview({ elementId: drag.elementId, frame });
    setGuides({ x: guideX, y: guideY });
  };

  const endDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag) {
      return;
    }
    dragRef.current = null;
    setGuides({ x: null, y: null });
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const frame = preview?.elementId === drag.elementId ? preview.frame : null;
    setPreview(null);
    if (frame) {
      onFrameChange?.(drag.elementId, frame);
    }
  };

  return (
    <div className="dc-deck-stage-host" ref={hostRef}>
      <div
        className="dc-deck-stage"
        style={{ width: stage.width, height: stage.height, transform: `scale(${scale})` }}
        role="presentation"
        onClick={() => onSelect?.(null)}
      >
        {page.elements.map((element) => {
          const resolved = resolveFrame(element, deck);
          const frame = preview?.elementId === element.id ? preview.frame : resolved;
          const selected = element.id === selectedId;
          let className = "dc-deck-el";
          if (element.origin === "slot") {
            className += " is-slot";
          }
          if (element.origin === "ai") {
            className += " is-ai";
          }
          if (element.origin === "source" && !resolved) {
            className += " is-auto";
          }
          if (selected && !readOnly) {
            className += " is-selected";
          }
          const css = frame ? frameToCss(frame) : null;
          const style: CSSProperties = css
            ? {
              left: css.left,
              top: css.top,
              width: css.width,
              height: css.height,
              transform: css.rotate ? `rotate(${css.rotate}deg)` : undefined,
            }
            : { left: 0, bottom: 0, maxWidth: "60%", height: "auto" };
          return (
            <div
              key={element.id}
              className={className}
              style={style}
              role={readOnly ? undefined : "button"}
              tabIndex={readOnly ? undefined : 0}
              aria-label={readOnly ? undefined : `选中${element.origin}`}
              onPointerDown={(event) => beginDrag(event, element, "move")}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onClick={(event) => {
                event.stopPropagation();
                onSelect?.(element.id);
              }}
            >
              {element.origin === "source" && <SourceVisual element={element} />}
              {element.origin === "text" && <TextVisual element={element} />}
              {element.origin === "ai" && <AiVisual element={element} />}
              {element.origin === "slot" && (
                <div className="dc-deck-slot-body">
                  <span className="dc-deck-slot-tag">待 AI 补全</span>
                  <span className="dc-deck-slot-text">{element.instruction || "写下这里要写什么"}</span>
                </div>
              )}
              {selected && !readOnly && css && (
                <span
                  className="dc-deck-handle"
                  role="presentation"
                  onPointerDown={(event) => beginDrag(event, element, "resize")}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                />
              )}
            </div>
          );
        })}
        {guides.x !== null && (
          <span className="dc-deck-guide is-vertical" style={{ left: guides.x / EMU_PER_CSS_PX }} />
        )}
        {guides.y !== null && (
          <span className="dc-deck-guide is-horizontal" style={{ top: guides.y / EMU_PER_CSS_PX }} />
        )}
      </div>
      {index !== undefined && (
        <p className="dc-deck-stage-caption">第 {index + 1} 页{page.title ? ` · ${page.title}` : ""}</p>
      )}
    </div>
  );
}
