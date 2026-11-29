import { fileProperties, readText, writeText } from "../../backend";
import { joinPath, fileName } from "../../paths";
import { DECK_SCHEMA_VERSION, serializeDeck, parseDeck, type DeckDocument } from "./deckModel";

/** 整册草稿的文件扩展名，入库为纯 JSON 文本。 */
export const DECK_EXTENSION = ".dcdeck";

/** 已打开整册的现场：路径、内容与外部修改判定用的修改时间。 */
export interface DeckFileState {
  path: string;
  deck: DeckDocument;
  /** 上次读写时文件的修改时间（Unix 毫秒），用于发现外部改动。 */
  modified: number | null;
}

/** 判断路径是否整册草稿。 */
export function isDeckPath(path: string): boolean {
  return path.toLowerCase().endsWith(DECK_EXTENSION);
}

/** 用整册标题推导文件名，去掉 Windows 不允许的字符并限制长度。 */
export function deckFileName(title: string): string {
  const trimmed = title.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
  const stem = trimmed.slice(0, 60) || "新汇报";
  return `${stem}${DECK_EXTENSION}`;
}

/** 目录内还没有同名文件时直接用建议名，否则依次编号，不覆盖已有草稿。 */
export async function uniqueDeckPath(directory: string, title: string): Promise<string> {
  const base = deckFileName(title).slice(0, -DECK_EXTENSION.length);
  for (let index = 1; index <= 99; index += 1) {
    const name = index === 1 ? `${base}${DECK_EXTENSION}` : `${base} ${index}${DECK_EXTENSION}`;
    const path = joinPath(directory, name);
    try {
      await fileProperties(path);
    } catch {
      return path;
    }
  }
  return joinPath(directory, `${base} ${Date.now()}${DECK_EXTENSION}`);
}

/** 新建整册草稿文件并返回打开现场。 */
export async function createDeckFile(directory: string, deck: DeckDocument): Promise<DeckFileState> {
  const path = await uniqueDeckPath(directory, deck.title);
  const content = serializeDeck(deck);
  await writeText(path, content);
  const properties = await fileProperties(path);
  return { path, deck, modified: properties.modified };
}

/** 读取整册草稿；解析失败时错误信息可以直接展示给用户。 */
export async function readDeckFile(path: string): Promise<DeckFileState> {
  const text = await readText(path);
  const deck = parseDeck(text);
  const properties = await fileProperties(path);
  return { path, deck, modified: properties.modified };
}

/** 保存整册草稿。写前比对修改时间，被外部改过就拒绝覆盖。 */
export async function writeDeckFile(state: DeckFileState, deck: DeckDocument): Promise<DeckFileState> {
  let current: number | null = null;
  try {
    current = (await fileProperties(state.path)).modified;
  } catch {
    current = null;
  }
  if (state.modified !== null && current !== null && current !== state.modified) {
    throw new Error(`${fileName(state.path)} 已被其他程序修改，请重新打开后再保存。`);
  }
  await writeText(state.path, serializeDeck(deck));
  const properties = await fileProperties(state.path);
  return { path: state.path, deck, modified: properties.modified };
}

/** 整册当前版本号，界面上用于提示「由新版本创建」。 */
export const CURRENT_DECK_VERSION = DECK_SCHEMA_VERSION;
