import type { SlideSource } from "./deckSource";

/** 一次预览的完整结果：素材清单与页图一起缓存，重看同一页时不必再启动 sidecar。 */
export interface CachedSlide {
  source: SlideSource;
  png: string | null;
  warning: string;
}

/** 记忆每个稿件的修订版本；源稿改动后 revision 变化，旧缓存自然不再命中。 */
const revisions = new Map<string, string>();

const slides = new Map<string, CachedSlide>();

// 一页原图约 0.3–1 MB（base64），上限按页数控制即可，超出后淘汰最早使用的页。
const SLIDE_LIMIT = 80;

/** 统一键的大小写，Windows 路径大小写不敏感。 */
function pathKey(path: string): string {
  return path.replace(/\//g, "\\").toLowerCase();
}

function slideKey(path: string, revision: string, slideId: number): string {
  return `${pathKey(path)}|${revision}|${slideId}`;
}

/** 记录稿件当前的修订版本，供后续预览判断缓存是否仍然有效。 */
export function rememberRevision(path: string, revision: string): void {
  if (revision) {
    revisions.set(pathKey(path), revision);
  }
}

/** 取稿件当前已知的修订版本；尚未预览过时为空。 */
export function knownRevision(path: string): string {
  return revisions.get(pathKey(path)) ?? "";
}

/** 读取缓存的页预览；没有修订版本或修订已变时视为未命中。 */
export function readCachedSlide(path: string, slideId: number, revision = ""): CachedSlide | null {
  const effective = revision || knownRevision(path);
  if (!effective) {
    return null;
  }
  const key = slideKey(path, effective, slideId);
  const hit = slides.get(key);
  if (!hit) {
    return null;
  }
  // 触碰一次，维持最近使用顺序。
  slides.delete(key);
  slides.set(key, hit);
  return hit;
}

/** 写入页预览缓存，超出上限时淘汰最早写入的页。 */
export function writeCachedSlide(path: string, revision: string, slideId: number, value: CachedSlide): void {
  if (!revision) {
    return;
  }
  rememberRevision(path, revision);
  const key = slideKey(path, revision, slideId);
  slides.delete(key);
  slides.set(key, value);
  while (slides.size > SLIDE_LIMIT) {
    const oldest = slides.keys().next();
    if (oldest.done) {
      break;
    }
    slides.delete(oldest.value);
  }
}

/** 清空全部页缓存，稿件修订变化或用户主动刷新时使用。 */
export function clearDeckCache(): void {
  slides.clear();
  revisions.clear();
}
