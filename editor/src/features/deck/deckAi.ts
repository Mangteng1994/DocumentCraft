import { ask } from "@tauri-apps/plugin-dialog";
import { streamChat } from "../copilot/chatClient";
import {
  newDeckId,
  type DeckAiContent,
  type DeckAiElement,
  type DeckAiKind,
  type DeckDocument,
  type DeckFrame,
  type DeckPage,
  type DeckSlotElement,
  type SlideSize,
} from "./deckModel";

/** 单个版位允许返回的最大字数，避免模型一次写满整页。 */
const MAX_TEXT = 400;
const MAX_BULLETS = 8;
const MAX_TABLE_ROWS = 8;
const MAX_TABLE_COLUMNS = 6;

const SYSTEM_PROMPT = [
  "你是汇报页面的排版助手。用户会给出整册标题、当前页的标题与说明，以及若干「版位」：",
  "每个版位有唯一 id、一句说明（这里要写什么）和允许的内容类型。",
  "请只使用给定页面的信息与常识补全这些版位，不要编造具体数据、单位、人名或时间。",
  "严格输出 JSON，不要输出解释或 Markdown 代码块，格式为：",
  '{"items":[{"id":"版位 id","kind":"title|bullets|paragraph|table|callout",'
  + '"title":"标题文字","bullets":["要点"],"paragraphs":["段落"],'
  + '"table":{"header":["列名"],"rows":[["单元格"]]},"callout":"提示框文字"}]}',
  `要求：每个 id 只出现一次且必须来自给定版位；kind 必须在版位允许的类型里；bullets 不超过 ${MAX_BULLETS} 条；`,
  `table 不超过 ${MAX_TABLE_ROWS} 行、${MAX_TABLE_COLUMNS} 列；单段文字不超过 ${MAX_TEXT} 字。`,
  "只填与 kind 对应的字段，其他字段省略。",
].join("\n");

export interface DeckAiSlotRequest {
  id: string;
  instruction: string;
  expect: DeckAiKind[];
}

interface DeckAiResponseItem {
  id?: unknown;
  kind?: unknown;
  title?: unknown;
  bullets?: unknown;
  paragraphs?: unknown;
  table?: unknown;
  callout?: unknown;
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

function frameRatio(frame: DeckFrame | null, size: SlideSize): string {
  if (!frame) {
    return "自动排版";
  }
  const left = Math.round((frame.x / size.cx) * 100);
  const top = Math.round((frame.y / size.cy) * 100);
  const width = Math.round((frame.cx / size.cx) * 100);
  const height = Math.round((frame.cy / size.cy) * 100);
  return `左上 ${left}% / ${top}%，宽 ${width}%，高 ${height}%`;
}

function limitText(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim().slice(0, MAX_TEXT);
}

function limitList(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const items = value
    .map((item) => limitText(item))
    .filter((item) => item.length > 0)
    .slice(0, max);
  return items;
}

function readTable(value: unknown): DeckAiContent["table"] | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const table = value as { header?: unknown; rows?: unknown };
  const header = limitList(table.header, MAX_TABLE_COLUMNS);
  if (header.length === 0 || !Array.isArray(table.rows)) {
    return null;
  }
  const rows = table.rows
    .slice(0, MAX_TABLE_ROWS)
    .map((row) => limitList(row, header.length))
    .filter((row) => row.length > 0);
  if (rows.length === 0) {
    return null;
  }
  return { header, rows };
}

/** 按 kind 取出对应字段，其余字段一律忽略。 */
function readContent(kind: DeckAiKind, item: DeckAiResponseItem): DeckAiContent {
  if (kind === "title") {
    return { title: limitText(item.title ?? item.callout) };
  }
  if (kind === "bullets") {
    return { bullets: limitList(item.bullets, MAX_BULLETS) };
  }
  if (kind === "paragraph") {
    const paragraphs = limitList(item.paragraphs, 4);
    return paragraphs.length > 0 ? { paragraphs } : { paragraphs: [limitText(item.callout)].filter(Boolean) };
  }
  if (kind === "table") {
    const table = readTable(item.table);
    return table ? { table } : {};
  }
  return { callout: limitText(item.callout ?? item.title) };
}

/** 从模型输出里取出 JSON；容忍外面包了代码块或多说了几句。 */
function parseItems(text: string): DeckAiResponseItem[] {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error("AI 没有返回可用的 JSON。");
  }
  const raw = text.slice(start, end + 1);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("AI 返回的内容不是有效 JSON，可重试一次。");
  }
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("AI 返回的内容为空。");
  }
  const items = (parsed as { items?: unknown }).items;
  if (!Array.isArray(items)) {
    throw new Error("AI 返回的内容缺少 items 列表。");
  }
  return items as DeckAiResponseItem[];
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
 * 只接受来自本页版位的 id，并按版位声明的类型截断内容；不合法项跳过而不是整页失败。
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
    pageSize: { width: size.cx, height: size.cy, aspect: size.cx >= size.cy ? "宽屏" : "竖版" },
    slots: slots.map((slot) => ({
      id: slot.id,
      instruction: slot.instruction,
      expect: slot.expect,
      position: frameRatio(slot.frame, size),
    })),
  };
  const chunks: string[] = [];
  const request = streamChat(SYSTEM_PROMPT, [{ role: "user", content: JSON.stringify(payload, null, 2) }], (text) => {
    chunks.push(text);
  });
  await request.done;
  const items = parseItems(chunks.join(""));
  const byId = new Map(slots.map((slot) => [slot.id, slot]));
  const elements: DeckAiElement[] = [];
  const skipped: string[] = [];
  const used = new Set<string>();
  for (const item of items) {
    const id = typeof item.id === "string" ? item.id : "";
    const slot = byId.get(id);
    if (!slot || used.has(id)) {
      continue;
    }
    const kind = typeof item.kind === "string" && slot.expect.includes(item.kind as DeckAiKind)
      ? item.kind as DeckAiKind
      : slot.expect[0] ?? "bullets";
    const content = readContent(kind, item);
    const filled = content.title || content.callout
      || (content.bullets && content.bullets.length > 0)
      || (content.paragraphs && content.paragraphs.length > 0)
      || content.table;
    if (!filled) {
      skipped.push(slot.instruction || slot.id);
      continue;
    }
    used.add(id);
    elements.push({
      id: newDeckId(),
      origin: "ai",
      slotId: slot.id,
      kind,
      content,
      accepted: false,
      frame: slot.frame,
      locked: false,
    });
  }
  if (elements.length === 0) {
    throw new Error("AI 没有返回可用的内容。");
  }
  return { elements, skipped };
}
