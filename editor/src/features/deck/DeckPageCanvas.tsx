import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { resolveImageSource } from "../../editor/assets";
import { deckCanvas } from "../../styles/tokens";
import { limitFrame, moveFrame, pictureHandles, resizeFrame, resizePicture, type PictureHandle } from "./deckDrag";
import {
  EMU_PER_CSS_PX,
  frameToCss,
  pageCssSize,
  pageSize,
  resolveFrame,
  type DeckAiElement,
  type DeckDocument,
  type DeckElement,
  type DeckAiImage,
  type DeckFrame,
  type DeckPage,
  type DeckSourceElement,
  type DeckTextElement,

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

/**
 * 舞台按容器宽高两个方向等比缩放，元素内部一律用页面 CSS px 定位。
 *
 * 只按宽度算会在矮窗口里把整页顶出可视区，所以要同时看高度。
 */
function useStageScale(stageWidth: number, stageHeight: number) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return undefined;
    }
    const apply = () => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      if (width <= 0) {
        return;
      }
      const byWidth = width / stageWidth;
      const byHeight = height > 0 ? height / stageHeight : byWidth;
      setScale(Math.min(1, byWidth, byHeight));
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(host);
    return () => observer.disconnect();
  }, [stageWidth, stageHeight]);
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
    // 页图已有源对象的旋转外观，绕源矩形中心反向旋转后再由外框应用当前角度。
    transformOrigin: `${((x + cx / 2) / slideCx) * 100}% ${((y + cy / 2) / slideCy) * 100}%`,
    transform: `rotate(${-element.sourceFrame.rot}deg)`,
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

interface DragState {
  elementId: string;
  mode: "move" | "resize";
  startX: number;
  startY: number;
  frame: DeckFrame;
  /** 位移还没超过阈值时按点击处理，不写回矩形。 */
  moved: boolean;
}

/** 拖动阈值（屏幕像素）。低于它视为点击，避免按下就重排整页。 */
const DRAG_THRESHOLD_PX = 3;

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
  const { hostRef, scale } = useStageScale(stage.width, stage.height);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  /** 拖动结束时紧跟一个 click，用它吞掉，避免舞台的 onClick 清掉选中。 */
  const suppressClickRef = useRef(false);
  const [preview, setPreview] = useState<{ elementId: string; frame: DeckFrame } | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });

  const toEmu = useCallback((pixels: number) => Math.round(pixels / scale * EMU_PER_CSS_PX), [scale]);

  /**
   * 没有矩形的元素（自动排版素材、旧版导入的正文）第一次按下时，
   * 用它在屏幕上的位置反推一个矩形，这样它也能被拖动。
   */
  const domFrame = useCallback(
    (elementId: string): DeckFrame | null => {
      const stageElement = stageRef.current;
      const target = stageElement?.querySelector<HTMLElement>(`[data-element-id="${elementId}"]`);
      if (!stageElement || !target) {
        return null;
      }
      const stageRect = stageElement.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      return {
        x: Math.round((rect.left - stageRect.left) / scale * EMU_PER_CSS_PX),
        y: Math.round((rect.top - stageRect.top) / scale * EMU_PER_CSS_PX),
        cx: Math.max(EMU_PER_CSS_PX, Math.round(rect.width / scale * EMU_PER_CSS_PX)),
        cy: Math.max(EMU_PER_CSS_PX, Math.round(rect.height / scale * EMU_PER_CSS_PX)),
        rot: 0,
      };
    },
    [scale],
  );

  /**
   * 开始拖动。
   *
   * 指针事件用原生 addEventListener 挂在同一个 DOM 元素上：React 的处理函数每次
   * 重渲染都会换新闭包，拖动途中的预览更新会让旧闭包读不到最新矩形；原生监听
   * 拿到的始终是同一份状态。同时 preventDefault，阻止文字选择与原生拖放——
   * 否则在文字元素上第二次按下会触发浏览器拖放，随后事件变成 pointercancel。
   */
  const beginDrag = (event: ReactPointerEvent<HTMLElement>, element: DeckElement, mode: DragState["mode"], handle?: PictureHandle) => {
    if (readOnly || element.locked || event.button !== 0) {
      return;
    }
    const frame = resolveFrame(element, deck) ?? domFrame(element.id);
    if (!frame) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const pointerId = event.pointerId;
    const target = event.currentTarget;
    const drag: DragState = {
      elementId: element.id,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      frame,
      moved: false,
    };
    dragRef.current = drag;
    try {
      target.setPointerCapture(pointerId);
    } catch {
      // 捕获失败不影响后续判断：事件同时挂在 window 上。
    }

    const others = page.elements.filter((item) => item.id !== element.id);
    const threshold = Math.max(1, Math.round(deckCanvas.snapThreshold / scale * EMU_PER_CSS_PX));
    /** 旧稿素材缩放时默认锁定宽高比，按住 Shift 解锁。 */
    const keepAspect = element.origin === "source";
    let latest: DeckFrame | null = null;
    let latestGuides: { x: number | null; y: number | null } = { x: null, y: null };
    let request = 0;

    const handleMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) {
        return;
      }
      const offsetX = moveEvent.clientX - drag.startX;
      const offsetY = moveEvent.clientY - drag.startY;
      if (!drag.moved && Math.hypot(offsetX, offsetY) < DRAG_THRESHOLD_PX) {
        return;
      }
      drag.moved = true;
      const dx = toEmu(offsetX);
      const dy = toEmu(offsetY);
      if (drag.mode === "move") {
        const result = moveFrame(drag.frame, dx, dy, size, others, threshold);
        latest = result.frame;
        latestGuides = { x: result.guideX, y: result.guideY };
      } else {
        latest = handle
          ? resizePicture(drag.frame, handle, dx, dy, !moveEvent.shiftKey)
          : resizeFrame(drag.frame, dx, dy, size, keepAspect && !moveEvent.shiftKey);
        latestGuides = { x: null, y: null };
      }
      if (request) {
        return;
      }
      request = requestAnimationFrame(() => {
        request = 0;
        if (!latest) {
          return;
        }
        setPreview({ elementId: drag.elementId, frame: latest });
        setGuides(latestGuides);
      });
    };

    const detach = () => {
      window.removeEventListener("pointermove", handleMove, true);
      window.removeEventListener("pointerup", handleUp, true);
      window.removeEventListener("pointercancel", handleCancel, true);
      target.removeEventListener("lostpointercapture", handleCancel as unknown as EventListener, true);
      if (request) {
        cancelAnimationFrame(request);
        request = 0;
      }
    };

    const handleUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) {
        return;
      }
      const moved = drag.moved;
      const frame = latest;
      detach();
      dragRef.current = null;
      setGuides({ x: null, y: null });
      setPreview(null);
      if (moved && frame) {
        suppressClickRef.current = true;
        onFrameChange?.(drag.elementId, frame);
        return;
      }
      if (!moved && mode === "move") {
        onSelect?.(element.id);
      }
    };

    /** 捕获丢失或指针被取消（例如系统手势）时放弃这次拖动，元素回到原位。 */
    const handleCancel = (cancelEvent: Event) => {
      const eventPointer = (cancelEvent as PointerEvent).pointerId;
      if (typeof eventPointer === "number" && eventPointer !== pointerId) {
        return;
      }
      detach();
      dragRef.current = null;
      setGuides({ x: null, y: null });
      setPreview(null);
    };

    window.addEventListener("pointermove", handleMove, true);
    window.addEventListener("pointerup", handleUp, true);
    window.addEventListener("pointercancel", handleCancel, true);
    target.addEventListener("lostpointercapture", handleCancel as unknown as EventListener, true);
  };

  /** 键盘微调：方向键移动 1 px，按住 Shift 移动 10 px，每次一个撤销步。 */
  const nudge = (event: ReactKeyboardEvent<HTMLElement>, element: DeckElement) => {
    const frame = resolveFrame(element, deck) ?? domFrame(element.id);
    if (readOnly || !frame || element.locked) {
      return;
    }
    const step = (event.shiftKey ? 10 : 1) * EMU_PER_CSS_PX;
    let dx = 0;
    let dy = 0;
    if (event.key === "ArrowLeft") {
      dx = -step;
    } else if (event.key === "ArrowRight") {
      dx = step;
    } else if (event.key === "ArrowUp") {
      dy = -step;
    } else if (event.key === "ArrowDown") {
      dy = step;
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onFrameChange?.(element.id, limitFrame({ ...frame, x: frame.x + dx, y: frame.y + dy }, size));
  };

  return (
    <div className="dc-deck-stage-host" ref={hostRef}>
      <div
        className="dc-deck-stage-frame"
        style={{
          width: Math.round(stage.width * scale),
          height: Math.round(stage.height * scale),
          ["--dc-deck-stage-scale" as string]: String(scale),
        }}
        onClick={() => {
          if (suppressClickRef.current) {
            suppressClickRef.current = false;
            return;
          }
          onSelect?.(null);
        }}
      >
        <div
          className="dc-deck-stage"
          ref={stageRef}
          style={{ width: stage.width, height: stage.height, transform: `scale(${scale})` }}
          role="presentation"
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
          const picture = element.origin === "ai" && element.kind === "image" && Boolean(element.content.image?.path);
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
              data-element-id={element.id}
              role={readOnly ? undefined : "button"}
              tabIndex={readOnly ? undefined : 0}
              aria-label={readOnly ? undefined : `选中${element.origin}`}
              onPointerDown={(event) => beginDrag(event, element, "move")}
              onKeyDown={(event) => nudge(event, element)}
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
              {selected && !readOnly && !element.locked && css && picture && pictureHandles.map((handle) => (
                <span
                  key={handle}
                  className="dc-deck-handle dc-picture-handle"
                  data-handle={handle}
                  title="拖角等比缩放；按住 Shift 自由调整。拖边中点调整宽或高。"
                  onPointerDown={(event) => beginDrag(event, element, "resize", handle)}
                />
              ))}
              {selected && !readOnly && !element.locked && css && !picture && (
                <span
                  className="dc-deck-handle"
                  role="presentation"
                  onPointerDown={(event) => beginDrag(event, element, "resize")}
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
      </div>
      {index !== undefined && (
        <p className="dc-deck-stage-caption">第 {index + 1} 页{page.title ? ` · ${page.title}` : ""}</p>
      )}
    </div>
  );
}
