/**
 * 把 Markdown 中的本地图片路径转换成 WebView 可加载的地址。
 *
 * 相对路径以当前文档所在目录为基准，与 docflow 转换 Word 时的规则一致。`file:///` 地址
 * （WPS、Typora 复制粘贴时常见）按本地绝对路径处理。网络地址与 data URI 原样返回。
 * 节点属性中保存的仍是原始路径，保存时写回 Markdown 的也是原值。
 */

import { convertFileSrc } from "@tauri-apps/api/core";

let documentDirectory = "";
let imageRevision = 0;
const localImageRevisions = new Map<string, string>();

/** 切换文档时更新图片的相对路径基准。 */
export function setDocumentDirectory(directory: string): void {
  documentDirectory = directory;
}

/** 编辑器插件在载入文档的首个事务中也需要正确的图片目录，此时页签状态可能尚未切换。 */
export function getDocumentDirectory(): string {
  return documentDirectory;
}

function isAbsoluteWindowsPath(value: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith("\\\\");
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * `file:` 地址转成 Windows 路径：`file:///C:/a.png` → `C:\a.png`，`file://server/share/a.png` → `\\server\share\a.png`。
 * 不是 `file:` 地址时返回 null。
 */
function fileUrlToPath(source: string): string | null {
  const match = /^file:(\/\/)?(.*)$/i.exec(source);
  if (!match) {
    return null;
  }
  const rest = decoded(match[2]).replaceAll("/", "\\");
  // file:///C:\...：三斜杠后是盘符，去掉开头的分隔符。
  const withoutLeading = rest.replace(/^\\+(?=[a-zA-Z]:)/, "");
  if (isAbsoluteWindowsPath(withoutLeading)) {
    return withoutLeading;
  }
  // file://server/share：双斜杠后是主机名。
  return `\\\\${withoutLeading.replace(/^\\+/, "")}`;
}

/** 图片引用指向的本地绝对路径（`file:` 地址或盘符路径）；相对路径、网络地址返回 null。 */
export function absoluteLocalPath(source: string): string | null {
  const fromUrl = fileUrlToPath(source);
  if (fromUrl) {
    return fromUrl;
  }
  const path = decoded(source);
  if (isAbsoluteWindowsPath(path)) {
    return path;
  }
  return null;
}

/** 图片引用的位置说明（DC-079）：本地图片带绝对路径，网络地址与 data URI 不是本地文件。 */
export interface ImageLocation {
  kind: "local" | "remote";
  /** 本地图片的绝对路径；相对路径但还没有打开文档时为 null。 */
  absolute: string | null;
}

/** 解析图片引用指向的位置，规则与 resolveImageSource 一致：相对路径以当前文档所在目录为基准。 */
export function describeImageSource(source: string, directory = documentDirectory): ImageLocation {
  if (/^(https?:|data:|blob:|asset:)/i.test(source)) {
    return { kind: "remote", absolute: null };
  }
  const absolute = absoluteLocalPath(source);
  if (absolute) {
    return { kind: "local", absolute };
  }
  if (!directory) {
    return { kind: "local", absolute: null };
  }
  const separator = directory.endsWith("\\") ? "" : "\\";
  return { kind: "local", absolute: `${directory}${separator}${decoded(source).replaceAll("/", "\\")}` };
}

/** 转换显示地址。刷新用的查询参数只影响 WebView 缓存，Tauri 仍按原路径读取图片。 */
export function resolveImageSource(source: unknown): string {
  if (typeof source !== "string" || !source) {
    return "";
  }
  const { absolute } = describeImageSource(source);
  if (!absolute) {
    return source;
  }
  return localAssetUrl(absolute);
}

function localAssetUrl(path: string): string {
  const url = convertFileSrc(path);
  const revision = localImageRevisions.get(path.toLowerCase());
  return revision ? `${url}?dc-refresh=${revision}` : url;
}

/** 同步编辑器已复用的图片节点。主动刷新时为本地图片生成新地址，原始 Markdown 引用保留在 data-src。 */
export function syncDocumentImages(root: HTMLElement, refresh = false): void {
  const revision = refresh ? `${Date.now()}-${++imageRevision}` : null;
  for (const image of root.querySelectorAll<HTMLImageElement>("img[data-src]")) {
    const source = image.dataset.src;
    if (!source) {
      continue;
    }
    const { absolute } = describeImageSource(source);
    if (!absolute) {
      continue;
    }
    if (revision) {
      localImageRevisions.set(absolute.toLowerCase(), revision);
    }
    const url = localAssetUrl(absolute);
    if (image.getAttribute("src") !== url) {
      image.setAttribute("src", url);
    }
  }
}
