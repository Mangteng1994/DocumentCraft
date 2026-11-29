/**
 * 画布拖拽与缩放的纯几何计算。
 *
 * 与 DOM 事件分开，好处是这些规则可以被直接核对：拖动、缩放、吸附、越界策略
 * 一旦写进组件里，就只能靠手点验证；放在这里，Node 脚本与单测都能跑。
 */
import {
  EMU_PER_CSS_PX,
  elementGuides,
  limitFrame,
  pageGuides,
  snapPosition,
  visibleLimit,
  type DeckElement,
  type DeckFrame,
  type SlideSize,
} from "./deckModel";


export interface SnapResult {
  frame: DeckFrame;
  guideX: number | null;
  guideY: number | null;
}

export { MIN_VISIBLE_CSS_PX, limitFrame } from "./deckModel";

/** 把元素矩形吸附到页面与其他元素的边缘、中线，最后按越界策略收边。 */
export function snapFrame(frame: DeckFrame, size: SlideSize, others: DeckElement[], threshold: number): SnapResult {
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
    frame: limitFrame({ x, y, cx: frame.cx, cy: frame.cy, rot: frame.rot }, size),
    guideX,
    guideY,
  };
}

/** 移动：按指针位移平移后吸附。 */
export function moveFrame(
  start: DeckFrame,
  dx: number,
  dy: number,
  size: SlideSize,
  others: DeckElement[],
  threshold: number,
): SnapResult {
  return snapFrame({ ...start, x: start.x + dx, y: start.y + dy }, size, others, threshold);
}

/**
 * 缩放：只改宽高，左上角不动。
 *
 * keepAspect 为真时按两次位移里较大的比例等比缩放，对应「旧稿图片默认锁定宽高比」。
 */
export function resizeFrame(start: DeckFrame, dx: number, dy: number, size: SlideSize, keepAspect: boolean): DeckFrame {
  const limitX = visibleLimit(size.cx);
  const limitY = visibleLimit(size.cy);
  const maxCx = Math.max(EMU_PER_CSS_PX, size.cx - start.x + limitX);
  const maxCy = Math.max(EMU_PER_CSS_PX, size.cy - start.y + limitY);
  const rawCx = Math.max(EMU_PER_CSS_PX, start.cx + dx);
  const rawCy = Math.max(EMU_PER_CSS_PX, start.cy + dy);
  let cx = Math.min(rawCx, maxCx);
  let cy = Math.min(rawCy, maxCy);
  if (keepAspect) {
    const ratio = Math.max(rawCx / start.cx, rawCy / start.cy);
    cx = Math.min(Math.round(start.cx * ratio), maxCx);
    cy = Math.min(Math.round(start.cy * ratio), maxCy);
  }
  return { x: start.x, y: start.y, cx, cy, rot: start.rot };
}
