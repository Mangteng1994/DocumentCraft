import { ask } from "@tauri-apps/plugin-dialog";
import { docflow, docflowStream } from "../../backend";
import {
  defaultAiStyle,
  newDeckId,
  type DeckAiContent,
  type DeckAiElement,
  type DeckAiKind,
  type DeckAiStyle,
  type DeckDocument,
  type DeckFrame,
  type DeckPage,
  type DeckSlotElement,
  type SlideSize,
} from "./deckModel";
import { createAiImage } from "./deckModel";

/**
 * 请求体与返回体都是 docflow `deck-fill` 的契约。
 * 提示词、JSON 容错与文本清洗都在 Python 一侧（`deck_text`/`deck_fill`），
 * 这里只负责收集版位、把返回的分块落到本页元素上。
 */
export interface DeckAiSlotRequest {
  id: string;
  instruction: string;
  expect: DeckAiKind[];
}

interface DeckAiBlock {
  kind?: unknown;
  text?: unknown;
  items?: unknown;
  table?: unknown;
  /** 图片块的图注；图意放在 `text` 里。 */
  caption?: unknown;
  /** docflow 按版位算好的块矩形与字号，一个版位会返回多块。 */
  frame?: unknown;
  style?: unknown;
  part?: unknown;
  overflow?: unknown;
}

interface DeckAiSlotResult {
  id?: unknown;
  blocks?: unknown;
  reason?: unknown;
}

interface DeckAiAnswer {
  slots?: unknown;
}

/** 本页所有带说明的版位。 */
export function pageSlots(page: DeckPage): DeckSlotElement[] {
  return page.elements.filter((element): element is DeckSlotElement => element.origin === "slot");
}

/** 还没有 AI 结果的版位。 */
export function pendingSlots(page: DeckPage): DeckSlotElement[] {
  const filled = new Set(page.elements
    .filter((element) => element.origin === "ai")
    .map((element) => element.slotId));
  return pageSlots(page).filter((slot) => !filled.has(slot.id));
}

/** 把 docflow 返回的一个块转成页面使用的 AI 内容。 */
function contentFromBlock(kind: DeckAiKind, block: DeckAiBlock): DeckAiContent {
  if (kind === "image") {
    const intent = typeof block.text === "string" ? block.text.trim() : "";
    const caption = typeof block.caption === "string" ? block.caption.trim() : "";
    if (!intent && !caption) {
      return {};
    }
    return { image: createAiImage(intent, caption) };
  }
  const items = Array.isArray(block.items) ? block.items.map((item) => String(item)).filter((item) => item.trim()) : [];
  const text = typeof block.text === "string" ? block.text.trim() : "";
  if (kind === "table") {
    const table = block.table;
    if (typeof table !== "object" || table === null) {
      return {};
    }
    const header = (table as { header?: unknown }).header;
    const rows = (table as { rows?: unknown }).rows;
    if (!Array.isArray(header) || !Array.isArray(rows)) {
      return {};
    }
    return {
      table: {
        header: header.map((cell) => String(cell)),
        rows: rows.map((row) => (Array.isArray(row) ? row.map((cell) => String(cell)) : [])),
      },
    };
  }
  if (kind === "bullets") {
    return items.length > 0 ? { bullets: items } : {};
  }
  if (kind === "paragraph") {
    return items.length > 0 ? { paragraphs: items } : {};
  }
  if (text) {
    return kind === "title" ? { title: text } : { callout: text };
  }
  return {};
}

function hasContent(content: DeckAiContent): boolean {
  return Boolean(
    content.title ||
      content.callout ||
      content.bullets?.length ||
      content.paragraphs?.length ||
      content.table ||
      content.image,
  );
}

/** 读 docflow 算好的块矩形，缺字段时退回版位矩形。 */
function frameFromBlock(block: DeckAiBlock, fallback: DeckFrame | null): DeckFrame | null {
  const frame = block.frame;
  if (typeof frame !== "object" || frame === null) {
    return fallback;
  }
  const value = frame as Record<string, unknown>;
  const numbers = ["x", "y", "cx", "cy"].map((key) => value[key]);
  if (!numbers.every((item) => typeof item === "number" && Number.isFinite(item))) {
    return fallback;
  }
  return {
    x: Math.round(value.x as number),
    y: Math.round(value.y as number),
    cx: Math.round(value.cx as number),
    cy: Math.round(value.cy as number),
    rot: 0,
  };
}

/** 读 docflow 算好的字号与行距，缺字段时按内容类型给默认值。 */
function styleFromBlock(block: DeckAiBlock, kind: DeckAiKind): DeckAiStyle {
  const style = block.style;
  const fallback = defaultAiStyle(kind);
  if (typeof style !== "object" || style === null) {
    return fallback;
  }
  const value = style as Record<string, unknown>;
  const fontPt = typeof value.fontPt === "number" && value.fontPt > 0 ? value.fontPt : fallback.fontPt;
  const lineSpacing = typeof value.lineSpacing === "number" && value.lineSpacing > 0
    ? value.lineSpacing
    : fallback.lineSpacing;
  return { fontPt, bold: typeof value.bold === "boolean" ? value.bold : fallback.bold, lineSpacing };
}

/** 外发前让用户确认：说明会把哪些页面信息送到已配置的 AI。 */
export async function confirmDeckAi(page: DeckPage, slots: DeckSlotElement[]): Promise<boolean> {
  const lines = slots.map((slot, index) => `${index + 1}. ${slot.instruction || "（未写说明）"}`);
  return ask(
    `将把本页标题「${page.title || "未命名页"}」、页说明与 ${slots.length} 条版位说明发送到「设置 → AI 连接」里配置的 AI，`
    + `用于补全这些版位的内容。\n\n${lines.join("\n")}`,
    { title: "交给 AI 补全", okLabel: "发送并补全", cancelLabel: "取消" },
  );
}

export interface DeckAiFillResult {
  elements: DeckAiElement[];
  skipped: string[];
  /** 内容超出块矩形的版位说明，界面据此提示可以删减或调大版位。 */
  overflow: string[];
}

/**
 * 请求 AI 补全一页的版位。
 * 只接受来自本页版位的 id；某个版位没拿到可用内容时记进 `skipped` 而不是整页失败。
 */
export async function fillPageSlots(
  deck: DeckDocument,
  page: DeckPage,
  size: SlideSize,
  slots: DeckSlotElement[],
): Promise<DeckAiFillResult> {
  const payload = {
    deckTitle: deck.title,
    pageTitle: page.title,
    pageNote: page.note,
    pageSize: { cx: size.cx, cy: size.cy },
    slots: slots.map((slot) => ({
      id: slot.id,
      instruction: slot.instruction,
      expect: slot.expect,
      frame: slot.frame,
    })),
  };
  const answer = await docflow<DeckAiAnswer>(["deck-fill"], { input: payload });
  const results = Array.isArray(answer.slots) ? (answer.slots as DeckAiSlotResult[]) : [];
  const byId = new Map(slots.map((slot) => [slot.id, slot]));
  const elements: DeckAiElement[] = [];
  const skipped: string[] = [];
  const overflow: string[] = [];
  for (const result of results) {
    const id = typeof result.id === "string" ? result.id : "";
    const slot = byId.get(id);
    if (slot === undefined) {
      continue;
    }
    const blocks = Array.isArray(result.blocks) ? (result.blocks as DeckAiBlock[]) : [];
    let filled = false;
    let part = 0;
    for (const block of blocks) {
      const kind = typeof block.kind === "string" && slot.expect.includes(block.kind as DeckAiKind)
        ? block.kind as DeckAiKind
        : undefined;
      if (kind === undefined) {
        continue;
      }
      const content = contentFromBlock(kind, block);
      if (!hasContent(content)) {
        continue;
      }
      filled = true;
      if (block.overflow === true) {
        overflow.push(slot.instruction || slot.id);
      }
      elements.push({
        id: newDeckId(),
        origin: "ai",
        slotId: slot.id,
        part,
        kind,
        content,
        style: styleFromBlock(block, kind),
        accepted: true,
        frame: frameFromBlock(block, slot.frame),
        locked: false,
      });
      part += 1;
    }
    if (!filled) {
      skipped.push(slot.instruction || slot.id);
    }
  }
  if (elements.length === 0) {
    throw new Error("AI 没有返回可用的内容，可重试一次。");
  }
  return { elements, skipped, overflow };
}


/** 生图请求体与返回体是 docflow `deck-image` 的契约。 */
export interface DeckImageRequest {
  mode?: "image" | "diagram";
  provider?: "api" | "chatgpt" | "codex";
  elementId: string;
  /** 整册草稿所在目录：生成的图片写进它的 assets/。 */
  directory: string;
  pageTitle: string;
  instruction: string;
  caption: string;
}

export interface DeckImageResult {
  assets: string;
  width: number;
  height: number;
  model: string;
  prompt: string;
  revisedPrompt: string;
}

/**
 * 请求 AI 为图片版位绘制一张配图。
 *
 * 提示词在 docflow 一侧拼，只带页标题、版位说明与图注；这里只把画面要求送出去，
 * 不外发旧稿内容、页图与其他页。
 */
export function generateSlotImage(request: DeckImageRequest, progress: (message: string) => void) {
  return docflowStream(["deck-image"], (value) => {
    const event = value as { status?: string; message?: string };
    if (event?.status === "progress" && event.message) {
      progress(event.message);
    }
  }, { input: request });
}
