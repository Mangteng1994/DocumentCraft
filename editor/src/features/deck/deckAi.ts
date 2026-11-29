import { ask } from "@tauri-apps/plugin-dialog";
import { docflow } from "../../backend";
import {
  newDeckId,
  type DeckAiContent,
  type DeckAiElement,
  type DeckAiKind,
  type DeckDocument,
  type DeckPage,
  type DeckSlotElement,
  type SlideSize,
} from "./deckModel";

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
  return Boolean(content.title || content.callout || content.bullets?.length || content.paragraphs?.length || content.table);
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
  for (const result of results) {
    const id = typeof result.id === "string" ? result.id : "";
    const slot = byId.get(id);
    if (slot === undefined) {
      continue;
    }
    const blocks = Array.isArray(result.blocks) ? (result.blocks as DeckAiBlock[]) : [];
    let filled = false;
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
      elements.push({
        id: newDeckId(),
        origin: "ai",
        slotId: slot.id,
        kind,
        content,
        accepted: true,
        frame: slot.frame,
        locked: false,
      });
    }
    if (!filled) {
      skipped.push(slot.instruction || slot.id);
    }
  }
  if (elements.length === 0) {
    throw new Error("AI 没有返回可用的内容，可重试一次。");
  }
  return { elements, skipped };
}
