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
  "回答必须以 { 开头、以 } 结尾；不要用「-」逐条罗列，也不要在 JSON 前后写任何说明。",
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

/** 常见的外层包装键，兼容不同模型对「列表」的命名习惯。 */
const ITEM_KEYS = ["items", "slots", "results", "data", "contents", "list"];

/**
 * 从解析结果里收集版位条目。
 * 模型不一定照着 {"items":[...]} 输出：可能直接给数组，也可能多包一层
 * （例如 {"result":{"items":[...]}}）。这里逐层找「对象数组」，找不到再放弃。
 */
function collectItems(value: unknown, depth = 0): DeckAiResponseItem[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is DeckAiResponseItem => typeof item === "object" && item !== null);
  }
  if (typeof value !== "object" || value === null || depth >= 3) {
    return [];
  }
  const record = value as Record<string, unknown>;
  for (const key of ITEM_KEYS) {
    const candidate = record[key];
    if (Array.isArray(candidate)) {
      const items = collectItems(candidate, depth + 1);
      if (items.length > 0) {
        return items;
      }
    }
  }
  for (const candidate of Object.values(record)) {
    const items = collectItems(candidate, depth + 1);
    if (items.length > 0) {
      return items;
    }
  }
  return [];
}

/** 截取一段可解析的 JSON：先按对象，再按数组，容忍外层多了代码块或客套话。 */
function sliceJson(text: string, open: string, close: string): unknown {
  const start = text.indexOf(open);
  const end = text.lastIndexOf(close);
  if (start < 0 || end <= start) {
    return undefined;
  }
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

/** 把纯文本回答拆成若干行，去掉列表符号、标题井号与强调星号。 */
function plainLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .map((line) => line.replace(/^#{1,6}\s*/, ""))
    .map((line) => line.replace(/^[-*·•]\s*/, ""))
    .map((line) => line.replace(/^\d+[.、)]\s*/, ""))
    .map((line) => line.replace(/^\*{1,3}|[*_]{1,2}$/g, "").trim())
    .map((line) => limitText(line))
    .filter((line) => line.length > 0);
}

/**
 * 模型没按 JSON 回答时的兜底：把整段文字当作该版位的内容。
 * 排版助手类模型经常直接写成条目列表，此时宁可收下文字，也不要整页失败。
 */
function contentFromPlainText(text: string, kind: DeckAiKind): DeckAiContent {
  const lines = plainLines(text);
  if (lines.length === 0) {
    return {};
  }
  if (kind === "title") {
    return { title: lines[0] };
  }
  if (kind === "bullets") {
    return { bullets: lines.slice(0, MAX_BULLETS) };
  }
  if (kind === "paragraph") {
    return { paragraphs: lines.slice(0, 4) };
  }
  if (kind === "callout") {
    return { callout: lines.join(" ").slice(0, MAX_TEXT) };
  }
  return {};
}

/** 模型有时按「版位 id → 内容」输出对象，而不是数组；这里把它转成条目。 */
function mapItems(value: unknown, depth = 0): DeckAiResponseItem[] {
  if (typeof value !== "object" || value === null || Array.isArray(value) || depth >= 3) {
    return [];
  }
  const record = value as Record<string, unknown>;
  const items: DeckAiResponseItem[] = [];
  for (const [key, candidate] of Object.entries(record)) {
    if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
      continue;
    }
    const content = candidate as Record<string, unknown>;
    const filled = ["kind", "title", "bullets", "paragraphs", "table", "callout"]
      .some((field) => field in content);
    if (filled) {
      items.push({ ...content, id: key } as DeckAiResponseItem);
    }
  }
  if (items.length > 0) {
    return items;
  }
  for (const candidate of Object.values(record)) {
    const nested = mapItems(candidate, depth + 1);
    if (nested.length > 0) {
      return nested;
    }
  }
  return [];
}

/** 从模型输出里取出条目；形状不标准时按常见包装逐层找。 */
function parseItems(text: string): DeckAiResponseItem[] {
  const parsed = sliceJson(text, "{", "}") ?? sliceJson(text, "[", "]");
  if (parsed === undefined) {
    throw new Error("AI 没有返回可用的 JSON，可重试一次。");
  }
  const items = collectItems(parsed);
  if (items.length > 0) {
    return items;
  }
  const mapped = mapItems(parsed);
  if (mapped.length > 0) {
    return mapped;
  }
  throw new Error("AI 返回的内容里没有可用的版位内容，可重试一次。");
}

/** 内容里是否真的有可写进页面的东西。 */
function hasContent(content: DeckAiContent): boolean {
  if (content.title || content.callout) {
    return true;
  }
  if (content.bullets && content.bullets.length > 0) {
    return true;
  }
  if (content.paragraphs && content.paragraphs.length > 0) {
    return true;
  }
  return content.table !== undefined;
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
  const answer = chunks.join("");
  let items: DeckAiResponseItem[];
  try {
    items = parseItems(answer);
  } catch (error) {
    // 回答本身像 JSON 却解析不出条目时不要硬塞进页面，交给用户重试。
    if (/^\s*[[{]/.test(answer)) {
      throw error;
    }
    // 只有一个版位时直接收下纯文本回答：模型不守 JSON 格式不该让整页失败。
    const only = slots.length === 1 ? slots[0] : undefined;
    const kind = only ? (only.expect[0] ?? "bullets") : "bullets";
    const content = only ? contentFromPlainText(answer, kind) : {};
    if (only === undefined || !hasContent(content)) {
      throw error;
    }
    return {
      elements: [{
        id: newDeckId(),
        origin: "ai",
        slotId: only.id,
        kind,
        content,
        accepted: true,
        frame: only.frame,
        locked: false,
      }],
      skipped: [],
    };
  }
  const byId = new Map(slots.map((slot) => [slot.id, slot]));
  const elements: DeckAiElement[] = [];
  const skipped: string[] = [];
  const used = new Set<string>();
  for (const item of items) {
    const id = typeof item.id === "string" ? item.id : "";
    let slot = byId.get(id);
    if (slot === undefined || used.has(slot.id)) {
      // 模型偶尔漏掉 id：按声明的类型退回到第一个还没填的版位，仍然只落在本页版位上。
      const kindHint = typeof item.kind === "string" ? item.kind : "";
      slot = slots.find((candidate) => !used.has(candidate.id) && candidate.expect.includes(kindHint as DeckAiKind))
        ?? slots.find((candidate) => !used.has(candidate.id));
    }
    if (slot === undefined) {
      continue;
    }
    const kind = typeof item.kind === "string" && slot.expect.includes(item.kind as DeckAiKind)
      ? item.kind as DeckAiKind
      : slot.expect[0] ?? "bullets";
    const content = readContent(kind, item);
    if (!hasContent(content)) {
      skipped.push(slot.instruction || slot.id);
      continue;
    }
    used.add(slot.id);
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
  if (elements.length === 0) {
    throw new Error("AI 没有返回可用的内容。");
  }
  return { elements, skipped };
}

