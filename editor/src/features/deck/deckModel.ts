import type { DeckAssetKind } from "./deckSource";
import type { DeckAssetReference, DeckDraft } from "./deckDraft";

/** 整册草稿文件格式标识，写进每份 `.dcdeck` 便于拒绝不认识的 JSON。 */
export const DECK_FORMAT = "documentcraft.deck";

/** 当前数据模型版本。读取时逐级升级，写回一律写这个版本。 */
export const DECK_SCHEMA_VERSION = 3;

/** 1 CSS px 等于 9525 EMU（96 DPI 的 CSS 参考像素），画布与文稿坐标换算用。 */
export const EMU_PER_CSS_PX = 9525;

/** 未选模板时的页面尺寸：16:9，与 PowerPoint 默认宽屏一致。 */
export const DEFAULT_SLIDE_SIZE: SlideSize = { cx: 12192000, cy: 6858000 };

export interface SlideSize {
  cx: number;
  cy: number;
}

/** 元素矩形，单位为目标页 EMU；`rot` 为角度。 */
export interface DeckFrame {
  x: number;
  y: number;
  cx: number;
  cy: number;
  rot: number;
}

/** 源对象在原页上的位置，用于原位换算；带原页尺寸。 */
export interface DeckSourceFrame extends DeckFrame {
  slideCx: number;
  slideCy: number;
}

export interface DeckSourceRef {
  path: string;
  /** 工作区外的稿件存绝对路径，标记为外部引用。 */
  external: boolean;
  slideId: number;
  /** 整页沿用时为 null。 */
  shapeId: number | null;
  kind: DeckAssetKind | "page";
  fingerprint: string;
  sourceRevision: string;
  pageNumberHint: number;
  pageTitleHint: string | null;
  name: string;
  summary: string;
}

/** 素材在导出时的处理方式：沿用槽位自动排版、原位、用户自由摆放。 */
export type DeckPlacement = "auto" | "inplace" | "free";

interface DeckElementBase {
  id: string;
  frame: DeckFrame | null;
  locked: boolean;
}

/** 旧稿素材：从搜索命中的页面里点选的对象。 */
export interface DeckSourceElement extends DeckElementBase {
  origin: "source";
  placement: DeckPlacement;
  /** `native` 导出成原生对象，`snapshot` 导出成页图裁切。 */
  render: "native" | "snapshot";
  source: DeckSourceRef;
  sourceFrame: DeckSourceFrame | null;
}

/** 新写文字。`markdown` 为空时是待填的空白文字框。 */
export interface DeckTextElement extends DeckElementBase {
  origin: "text";
  role: "title" | "body" | "caption";
  markdown: string;
}

/** 用户先定版位、写说明，留待 AI 补全。 */
export interface DeckSlotElement extends DeckElementBase {
  origin: "slot";
  instruction: string;
  expect: DeckSlotExpect[];
}

/** AI 按槽位说明生成的内容，保留来源槽位以便重做。 */
export interface DeckAiElement extends DeckElementBase {
  origin: "ai";
  slotId: string;
  /** 一个版位可以写多块内容：块序号从 0 起，配合 `slotId` 保持同版位的顺序。 */
  part: number;
  kind: DeckAiKind;
  content: DeckAiContent;
  /** 字号与行距由 docflow 按版位算好，画布与导出共用同一份，避免两边不一致。 */
  style: DeckAiStyle;
  /** 生成即写入页面并参与导出；预留给后续「否决/重做」流程，目前恒为 true。 */
  accepted: boolean;
}

/** AI 块的字号与行距，单位是排版点，画布按 1 pt = 96/72 CSS px 换算。 */
export interface DeckAiStyle {
  fontPt: number;
  bold: boolean;
  lineSpacing: number;
}

export type DeckAiKind = "title" | "bullets" | "paragraph" | "table" | "callout" | "image";
export type DeckSlotExpect = DeckAiKind;

export interface DeckAiImage {
  provider?: "codex" | "api" | "chatgpt";
  /** 一句话说清这张图要表达什么；AI 只给意图，图片文件由用户在本机挑。 */
  intent: string;
  /** 图注，排在图片下方。 */
  caption: string;
  /** 相对草稿文件的图片路径；为空表示还没选图。 */
  path: string;
  pixelWidth: number;
  pixelHeight: number;
  fit: "contain" | "cover";
  /** 图片来自用户挑选，还是 AI 生成。 */
  origin?: "user" | "generated";
}

export interface DeckAiContent {
  title?: string;
  bullets?: string[];
  paragraphs?: string[];
  table?: { header: string[]; rows: string[][] };
  callout?: string;
  image?: DeckAiImage;
}

/** 图片元素的默认内容：只带图意与图注，路径待用户选定。 */
export function createAiImage(intent: string, caption: string): DeckAiImage {
  return { intent, caption, path: "", pixelWidth: 0, pixelHeight: 0, fit: "contain" };
}

export type DeckElement = DeckSourceElement | DeckTextElement | DeckSlotElement | DeckAiElement;

export type DeckPageAiStatus = "none" | "pending" | "done" | "failed";

export interface DeckPage {
  id: string;
  title: string;
  /** 页说明：给自己和 AI 看，不进 PPTX 正文。 */
  note: string;
  speakerNotes: string;
  /** 版式在选模板时确定，导出只按名称和序号定位，避免导出与预览选到不同版式。 */
  layout: { name: string; index: number } | null;
  elements: DeckElement[];
  ai: { status: DeckPageAiStatus; model: string; error: string; requestedAt: string | null };
}

export interface DeckTemplateRef {
  path: string;
  external: boolean;
  revision: string;
  slideSize: SlideSize;
}

export interface DeckDocument {
  format: typeof DECK_FORMAT;
  schemaVersion: number;
  id: string;
  title: string;
  updatedAt: string;
  template: DeckTemplateRef | null;
  pages: DeckPage[];
}

/** 生成整册内唯一的元素或页面标识。 */
export function newDeckId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `dc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

export function emptyPageAi(): DeckPage["ai"] {
  return { status: "none", model: "", error: "", requestedAt: null };
}

/** 新建一页。标题留空时用页码兜底由界面决定，模型层保持空字符串。 */
export function createDeckPage(title = ""): DeckPage {
  return {
    id: newDeckId(),
    title,
    note: "",
    speakerNotes: "",
    layout: null,
    elements: [],
    ai: emptyPageAi(),
  };
}

/** 新建一份整册，默认带一页，避免打开就是空白工作台。 */
export function createDeck(title = ""): DeckDocument {
  return {
    format: DECK_FORMAT,
    schemaVersion: DECK_SCHEMA_VERSION,
    id: newDeckId(),
    title,
    updatedAt: nowIso(),
    template: null,
    pages: [createDeckPage()],
  };
}

export function pageSize(deck: DeckDocument): SlideSize {
  return deck.template?.slideSize ?? DEFAULT_SLIDE_SIZE;
}

/** 页面 CSS px 尺寸，画布舞台的固有尺寸。 */
export function pageCssSize(size: SlideSize): { width: number; height: number } {
  return {
    width: size.cx / EMU_PER_CSS_PX,
    height: size.cy / EMU_PER_CSS_PX,
  };
}

/** EMU 矩形转成页面 CSS px，供画布与 HTML 预览直接写样式。 */
export function frameToCss(frame: DeckFrame): { left: number; top: number; width: number; height: number; rotate: number } {
  return {
    left: frame.x / EMU_PER_CSS_PX,
    top: frame.y / EMU_PER_CSS_PX,
    width: frame.cx / EMU_PER_CSS_PX,
    height: frame.cy / EMU_PER_CSS_PX,
    rotate: frame.rot,
  };
}

/** 指针坐标换算成 EMU；`scale` 是舞台当前的缩放倍数。 */
export function pointerToEmu(offsetCssPx: number, scale: number): number {
  return Math.round(offsetCssPx / scale * EMU_PER_CSS_PX);
}

/** 等比居中留边换算，用于原页尺寸与目标页尺寸不一致时的原位摆放。 */
export function inplaceFrame(source: DeckSourceFrame, target: SlideSize): DeckFrame {
  const scale = Math.min(target.cx / source.slideCx, target.cy / source.slideCy);
  return {
    x: Math.round((target.cx - source.slideCx * scale) / 2 + source.x * scale),
    y: Math.round((target.cy - source.slideCy * scale) / 2 + source.y * scale),
    cx: Math.round(source.cx * scale),
    cy: Math.round(source.cy * scale),
    rot: source.rot,
  };
}

/** 页面尺寸变化时整体等比换算一个元素矩形。 */
/**
 * 页面尺寸变化时换算已落位的元素：坐标与宽高按两轴各自的比例伸缩。
 *
 * 这里不能复用 `inplaceFrame` 的等比留边算法。留边会把元素从页边推开一段
 * 偏移，换回原尺寸时这段偏移不会消失，元素会越换越偏；按轴伸缩则是可逆的，
 * 与演示软件「缩放以适应新的页面尺寸」的行为一致。
 */
export function refitFrame(frame: DeckFrame, from: SlideSize, to: SlideSize): DeckFrame {
  const scaleX = to.cx / from.cx;
  const scaleY = to.cy / from.cy;
  return {
    x: Math.round(frame.x * scaleX),
    y: Math.round(frame.y * scaleY),
    cx: Math.max(1, Math.round(frame.cx * scaleX)),
    cy: Math.max(1, Math.round(frame.cy * scaleY)),
    rot: frame.rot,
  };
}

/** 把矩形夹在页面内，拖动和缩放后保证元素不会跑到页外。 */
export function clampFrame(frame: DeckFrame, size: SlideSize): DeckFrame {
  const cx = Math.max(1, Math.min(frame.cx, size.cx));
  const cy = Math.max(1, Math.min(frame.cy, size.cy));
  return {
    x: Math.max(0, Math.min(frame.x, size.cx - cx)),
    y: Math.max(0, Math.min(frame.y, size.cy - cy)),
    cx,
    cy,
    rot: frame.rot,
  };
}

/** 吸附用的一组候选坐标（EMU）。 */
export interface DeckGuides {
  vertical: number[];
  horizontal: number[];
}

/** 页面边缘与中线的吸附参考。 */
export function pageGuides(size: SlideSize): DeckGuides {
  return {
    vertical: [0, Math.round(size.cx / 2), size.cx],
    horizontal: [0, Math.round(size.cy / 2), size.cy],
  };
}

/** 收集其他元素的边缘与中线，作为吸附参考。 */
export function elementGuides(elements: DeckElement[]): DeckGuides {
  const vertical: number[] = [];
  const horizontal: number[] = [];
  for (const element of elements) {
    if (!element.frame) {
      continue;
    }
    const { x, y, cx, cy } = element.frame;
    vertical.push(x, Math.round(x + cx / 2), x + cx);
    horizontal.push(y, Math.round(y + cy / 2), y + cy);
  }
  return { vertical, horizontal };
}

/** 在阈值内吸附到最近的参考线，返回吸附后的位置与命中的参考线（用于画对齐线）。 */
export function snapPosition(
  value: number,
  guides: number[],
  threshold: number,
): { value: number; guide: number | null } {
  let best: number | null = null;
  let bestDistance = threshold + 1;
  for (const guide of guides) {
    const distance = Math.abs(guide - value);
    if (distance <= threshold && distance < bestDistance) {
      best = guide;
      bestDistance = distance;
    }
  }
  if (best === null) {
    return { value, guide: null };
  }
  return { value: best, guide: best };
}

/** 从草稿素材引用生成原位素材元素。 */
export function sourceElementFromAsset(
  asset: DeckAssetReference,
  slideSize: SlideSize,
  target: SlideSize,
  bounds: { left: number; top: number; width: number; height: number; rotation: number } | null,
): DeckSourceElement {
  // 水平或竖直连接符的短边为零，画布裁切页图时为线宽留出一个源页像素。
  const lineWidth = bounds?.width === 0 ? EMU_PER_CSS_PX : 0;
  const lineHeight = bounds?.height === 0 ? EMU_PER_CSS_PX : 0;
  const sourceFrame: DeckSourceFrame | null = bounds
    ? {
        x: Math.round(bounds.left * slideSize.cx - lineWidth / 2),
        y: Math.round(bounds.top * slideSize.cy - lineHeight / 2),
        cx: Math.round(bounds.width * slideSize.cx + lineWidth),
        cy: Math.round(bounds.height * slideSize.cy + lineHeight),
        rot: bounds.rotation,
        slideCx: slideSize.cx,
        slideCy: slideSize.cy,
      }
    : null;
  return {
    id: newDeckId(),
    origin: "source",
    placement: sourceFrame ? "inplace" : "auto",
    render: "native",
    locked: false,
    frame: sourceFrame ? inplaceFrame(sourceFrame, target) : null,
    sourceFrame,
    source: {
      path: asset.path,
      external: false,
      slideId: asset.slideId,
      shapeId: asset.shapeId,
      kind: asset.kind,
      fingerprint: asset.fingerprint,
      sourceRevision: asset.sourceRevision,
      pageNumberHint: asset.pageNumber,
      pageTitleHint: asset.pageTitle,
      name: asset.name,
      summary: asset.summary,
    },
  };
}

/** 新建空白文字框；题目给定时直接写入内容。 */
export function createTextElement(
  frame: DeckFrame | null,
  role: DeckTextElement["role"] = "body",
  markdown = "",
): DeckTextElement {
  return { id: newDeckId(), origin: "text", role, markdown, frame, locked: false };
}

/** 新建等待 AI 补全的版位。 */
export function createSlotElement(frame: DeckFrame | null, instruction = ""): DeckSlotElement {
  return { id: newDeckId(), origin: "slot", instruction, expect: ["bullets"], frame, locked: false };
}

/** 由槽位生成 AI 元素占位，等结果回填。 */
export function createAiElement(slot: DeckSlotElement, part = 0): DeckAiElement {
  const kind = slot.expect[0] ?? "bullets";
  return {
    id: newDeckId(),
    origin: "ai",
    slotId: slot.id,
    part,
    kind,
    content: {},
    style: defaultAiStyle(kind),
    accepted: false,
    frame: slot.frame,
    locked: false,
  };
}

/** 新生成内容时的默认字号：标题按大字号、正文按 16 pt，随后由 docflow 排版覆盖。 */
export function defaultAiStyle(kind: DeckAiKind): DeckAiStyle {
  return { fontPt: kind === "title" ? 28 : 16, bold: kind === "title", lineSpacing: 1.35 };
}

/** 元素实际使用的矩形：`frame` 为空时，原位素材按源页位置算出，其余返回 null（自动排版）。 */
export function resolveFrame(element: DeckElement, deck: DeckDocument): DeckFrame | null {
  if (element.frame) {
    return element.frame;
  }
  if (element.origin === "source" && element.sourceFrame) {
    return inplaceFrame(element.sourceFrame, pageSize(deck));
  }
  return null;
}

/** 元素在界面上显示的一句话摘要。 */
export function elementLabel(element: DeckElement): string {
  switch (element.origin) {
    case "source":
      return element.source.name;
    case "text":
      return element.markdown.trim().split(/\r?\n/)[0]?.slice(0, 40) || "空白文字框";
    case "slot":
      return element.instruction.trim().slice(0, 40) || "待 AI 补全的版位";
    case "ai":
      return `${element.kind} 结果`;
  }
}

/** 校验整册结构，返回给人看的问题清单；空数组表示通过。 */
/** 校验结果分两类：errors 挡住打开，warnings 只提示。 */
export interface DeckProblems {
  errors: string[];
  warnings: string[];
}

/** 元素至少要留在页内的最小可见量（CSS px）。 */
export const MIN_VISIBLE_CSS_PX = 24;

/** 最小可见量的 EMU 表达：取边长的 10% 与 24 CSS px 中较小者。 */
export function visibleLimit(length: number): number {
  return Math.min(Math.round(length * 0.1), MIN_VISIBLE_CSS_PX * EMU_PER_CSS_PX);
}

/**
 * 把矩形限制在「至少露出一部分」的范围内。
 *
 * 旧稿里本来就有伸出页边的对象（出血），原位复用要保留原样，所以这里不把坐标
 * 夹到页内，只保证元素不会整块跑到页外找不到。宽或高等于页面时也能自由移动。
 */
export function limitFrame(frame: DeckFrame, size: SlideSize): DeckFrame {
  const limitX = visibleLimit(size.cx);
  const limitY = visibleLimit(size.cy);
  return {
    x: Math.max(limitX - frame.cx, Math.min(frame.x, size.cx - limitX)),
    y: Math.max(limitY - frame.cy, Math.min(frame.y, size.cy - limitY)),
    cx: frame.cx,
    cy: frame.cy,
    rot: frame.rot,
  };
}

/** 元素是否整块落在页面之外（与页面没有交集）。 */
export function outsidePage(frame: DeckFrame, size: SlideSize): boolean {
  return frame.x + frame.cx <= 0 || frame.y + frame.cy <= 0 || frame.x >= size.cx || frame.y >= size.cy;
}

export function validateDeck(deck: DeckDocument): DeckProblems {
  const problems: string[] = [];
  const warnings: string[] = [];
  if (deck.format !== DECK_FORMAT) {
    problems.push("文件不是 DocumentCraft 整册草稿。");
  }
  if (!Number.isInteger(deck.schemaVersion) || deck.schemaVersion < 1) {
    problems.push("缺少有效的 schemaVersion。");
  }
  if (deck.pages.length === 0) {
    problems.push("整册至少需要一页。");
  }
  const ids = new Set<string>();
  const size = pageSize(deck);
  for (const [index, page] of deck.pages.entries()) {
    if (ids.has(page.id)) {
      problems.push(`第 ${index + 1} 页的标识重复。`);
    }
    ids.add(page.id);
    for (const element of page.elements) {
      if (ids.has(element.id)) {
        problems.push(`第 ${index + 1} 页的素材标识重复：${elementLabel(element)}。`);
      }
      ids.add(element.id);
      if (!element.frame) {
        continue;
      }
      if (element.frame.cx <= 0 || element.frame.cy <= 0) {
        problems.push(`第 ${index + 1} 页的「${elementLabel(element)}」宽高必须大于 0。`);
      }
      // 伸出页边是允许的（旧稿里本来就有出血对象）；只有整块跑到页外才提示。
      if (outsidePage(element.frame, size)) {
        warnings.push(`第 ${index + 1} 页的「${elementLabel(element)}」完全在页面之外。`);
      }
    }
  }
  return { errors: problems, warnings };
}

/** 把 JSON 文本读成整册；格式或版本不认识时抛出可直接展示的错误。 */
export function parseDeck(text: string): DeckDocument {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("整册文件不是有效的 JSON。");
  }
  if (typeof raw !== "object" || raw === null) {
    throw new Error("整册文件内容为空。");
  }
  const candidate = raw as Partial<DeckDocument>;
  if (candidate.format !== DECK_FORMAT) {
    throw new Error("整册文件缺少 DocumentCraft 整册标识，可能不是本程序生成的草稿。");
  }
  const version = candidate.schemaVersion ?? 0;
  if (!Number.isInteger(version) || version < 1) {
    throw new Error("整册文件缺少有效的 schemaVersion。");
  }
  if (version > DECK_SCHEMA_VERSION) {
    throw new Error(`整册文件由更新版本创建（schemaVersion ${version}），请升级后再打开。`);
  }
  const migrated = migrateDeck(candidate as DeckDocument, version);
  const problems = validateDeck(migrated);
  if (problems.errors.length > 0) {
    throw new Error(problems.errors[0]);
  }
  pullOutsideFrames(migrated);
  return migrated;
}

/**
 * 把整块跑到页外的元素拉回页内。
 *
 * 早前版本允许元素随意越界，打开这类文件时静默拉回，避免元素消失在画布外；
 * 只动坐标，不改宽高，所以出血对象的位置关系不受影响。
 */
function pullOutsideFrames(deck: DeckDocument): void {
  const size = pageSize(deck);
  for (const page of deck.pages) {
    for (const element of page.elements) {
      if (element.frame && outsidePage(element.frame, size)) {
        element.frame = limitFrame(element.frame, size);
      }
    }
  }
}

/**
 * v2 → v3：旧文件的 AI 块没有块序号与字号。
 * 按同版位出现的顺序补 `part`，字号按内容类型给默认值，随后由 docflow 排版覆盖。
 */
function upgradeAiBlocks(deck: DeckDocument): DeckDocument {
  const pages = deck.pages.map((page) => {
    const counters = new Map<string, number>();
    const elements = page.elements.map((element) => {
      if (element.origin !== "ai") {
        return element;
      }
      const used = counters.get(element.slotId) ?? 0;
      counters.set(element.slotId, used + 1);
      return {
        ...element,
        part: typeof element.part === "number" ? element.part : used,
        style: element.style ?? defaultAiStyle(element.kind),
      };
    });
    return { ...page, elements };
  });
  return { ...deck, pages };
}

/** 迁移链：逐级升级到当前版本。 */
function migrateDeck(deck: DeckDocument, version: number): DeckDocument {
  let current = deck;
  const steps: Record<number, (value: DeckDocument) => DeckDocument> = {
    2: upgradeAiBlocks,
  };
  for (let index = version; index < DECK_SCHEMA_VERSION; index += 1) {
    const step = steps[index];
    if (!step) {
      throw new Error(`缺少 schemaVersion ${index} 到 ${index + 1} 的迁移步骤。`);
    }
    current = step(current);
  }
  return current;
}

/** 序列化整册，键顺序固定，便于在文本编辑器里对比差异。 */
export function serializeDeck(deck: DeckDocument): string {
  return `${JSON.stringify({ ...deck, schemaVersion: DECK_SCHEMA_VERSION, updatedAt: nowIso() }, null, 2)}\n`;
}

/** 把旧版单页草稿（localStorage）转成整册的一页，保留原素材顺序。 */
/** 旧版草稿正文的默认矩形：占页面中上部，左右留 6% 边。 */
function legacyBodyFrame(size: SlideSize): DeckFrame {
  return {
    x: Math.round(size.cx * 0.06),
    y: Math.round(size.cy * 0.26),
    cx: Math.round(size.cx * 0.66),
    cy: Math.round(size.cy * 0.3),
    rot: 0,
  };
}

export function deckFromLegacyDraft(draft: DeckDraft, size: SlideSize = DEFAULT_SLIDE_SIZE): DeckDocument {
  const page = createDeckPage(draft.title);
  page.elements = draft.assets.map((asset) => ({
    id: newDeckId(),
    origin: "source",
    placement: "auto",
    render: "native",
    locked: false,
    frame: null,
    sourceFrame: null,
    source: {
      path: asset.path,
      external: false,
      slideId: asset.slideId,
      shapeId: asset.shapeId,
      kind: asset.kind,
      fingerprint: asset.fingerprint,
      sourceRevision: asset.sourceRevision,
      pageNumberHint: asset.pageNumber,
      pageTitleHint: asset.pageTitle,
      name: asset.name,
      summary: asset.summary,
    },
  }));
  if (draft.markdown.trim()) {
    // 旧版草稿的正文没有矩形，导入时落到正文带，否则它在画布上拖不动。
    page.elements.push(createTextElement(legacyBodyFrame(size), "body", draft.markdown));
  }
  const deck = createDeck(draft.title || "新汇报");
  deck.pages = [page];
  if (draft.template) {
    deck.template = { path: draft.template, external: false, revision: "", slideSize: size };
  }
  return deck;
}

/** 统计整册状态，界面顶部的检查清单用。 */
export function deckSummary(deck: DeckDocument): {
  pages: number;
  sources: number;
  slots: number;
  ai: number;
  text: number;
} {
  let sources = 0;
  let slots = 0;
  let ai = 0;
  let text = 0;
  for (const page of deck.pages) {
    // 已有 AI 结果的版位不再算「待补」，否则同一个位置会被数两遍。
    const filled = new Set(page.elements
      .filter((element) => element.origin === "ai")
      .map((element) => (element as DeckAiElement).slotId));
    for (const element of page.elements) {
      if (element.origin === "source") {
        sources += 1;
      } else if (element.origin === "slot") {
        if (!filled.has(element.id)) {
          slots += 1;
        }
      } else if (element.origin === "ai") {
        ai += 1;
      } else {
        text += 1;
      }
    }
  }
  return { pages: deck.pages.length, sources, slots, ai, text };
}
