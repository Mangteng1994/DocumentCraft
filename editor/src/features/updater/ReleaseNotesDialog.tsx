/** 在应用内查看 GitHub 已发布的正式版本说明。 */

import { openUrl } from "@tauri-apps/plugin-opener";
import { X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { getSettings } from "../../settings/settingsStore";
import { iconSize } from "../../styles/tokens";
import { renderMarkdown } from "../copilot/markdownRender";

const RELEASES_URL = "https://github.com/Mangteng1994/DocumentCraft/releases";
const RELEASES_API = "https://api.github.com/repos/Mangteng1994/DocumentCraft/releases";
const REQUEST_TIMEOUT_MS = 12_000;
const RELEASE_DATE_FORMAT = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium" });

interface ReleaseNotes {
  tag: string;
  publishedAt: string;
  markdown: string;
}

type LoadState = { phase: "loading" | "error" } | { phase: "ready"; releases: ReleaseNotes[] };

/** 只读取公开正式版本的标签、发布时间和发布说明。 */
async function loadReleases(signal: AbortSignal): Promise<ReleaseNotes[]> {
  if (getSettings().update.offline) {
    throw new Error("本地模式已阻止联网。");
  }
  const response = await fetch(RELEASES_API, {
    headers: { Accept: "application/vnd.github+json" },
    credentials: "omit",
    signal,
  });
  if (!response.ok) {
    throw new Error(`GitHub 返回 HTTP ${response.status}。`);
  }
  const data: unknown = await response.json();
  if (!Array.isArray(data)) {
    throw new Error("GitHub 的版本列表格式异常。");
  }
  const releases: ReleaseNotes[] = [];
  for (const value of data as unknown[]) {
    if (!value || typeof value !== "object") {
      continue;
    }
    const item = value as Record<string, unknown>;
    if (item.draft !== false || item.prerelease !== false || typeof item.tag_name !== "string") {
      continue;
    }
    if (typeof item.published_at !== "string" || !Number.isFinite(Date.parse(item.published_at))) {
      continue;
    }
    releases.push({
      tag: item.tag_name,
      publishedAt: item.published_at,
      markdown: typeof item.body === "string" ? item.body : "",
    });
  }
  return releases.sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));
}

/** 显示发布说明，沿用编辑器的只读 Markdown 排版。 */
function NotesBody({ markdown }: { markdown: string }) {
  const target = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (target.current) {
      renderMarkdown(markdown, target.current, { allowImages: false });
    }
  }, [markdown]);
  return <div className="dc-release-notes-markdown dc-document" ref={target} />;
}

/** 打开更新日志窗口，可在已发布的版本之间切换。 */
export function ReleaseNotesDialog({ currentVersion, onClose }: { currentVersion: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<LoadState>({ phase: "loading" });
  const [selectedTag, setSelectedTag] = useState("");
  const [linkError, setLinkError] = useState("");

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    let disposed = false;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    void loadReleases(controller.signal)
      .then((releases) => {
        if (!disposed) {
          setLoad({ phase: "ready", releases });
        }
      })
      .catch(() => {
        if (!disposed) {
          setLoad({ phase: "error" });
        }
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      disposed = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);

  const releases = load.phase === "ready" ? load.releases : [];
  const installedTag = currentVersion.replace(/^v/i, "");
  const selected = releases.find((release) => release.tag === selectedTag)
    ?? releases.find((release) => release.tag.replace(/^v/i, "") === installedTag)
    ?? releases[0];

  const close = () => {
    dialog.current?.close();
    onClose();
  };

  const openInBrowser = (url: string) => {
    setLinkError("");
    void openUrl(url).catch(() => setLinkError("无法在默认浏览器中打开链接。"));
  };

  const openNotesLink = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!target) {
      return;
    }
    event.preventDefault();
    const href = target.getAttribute("href");
    if (!href || !selected || event.button > 1) {
      return;
    }
    const base = `${RELEASES_URL}/tag/${encodeURIComponent(selected.tag)}`;
    try {
      const url = new URL(href, base);
      if (url.protocol === "https:") {
        openInBrowser(url.href);
      }
    } catch {
      setLinkError("发布说明包含无法打开的链接。");
    }
  };

  return (
    <dialog
      ref={dialog}
      className="dc-dialog dc-release-notes"
      data-settings-subdialog
      aria-label="更新日志"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header className="dc-dialog-header">
        <h2 className="dc-dialog-title">更新日志</h2>
        <button type="button" className="dc-icon-button" aria-label="关闭更新日志" onClick={close}>
          <X size={iconSize.md} />
        </button>
      </header>
      <div className="dc-dialog-body" onClick={openNotesLink} onAuxClick={openNotesLink}>
        {load.phase === "loading" && <p className="dc-dialog-text" role="status">正在读取更新日志…</p>}
        {load.phase === "error" && (
          <div className="dc-release-notes-controls">
            <p className="dc-dialog-text" role="status">无法从 GitHub 读取更新日志。</p>
            <button type="button" className="dc-button" onClick={() => {
              setLoad({ phase: "loading" });
              setAttempt((previous) => previous + 1);
            }}>
              重试
            </button>
          </div>
        )}
        {load.phase === "ready" && !selected && <p className="dc-dialog-text">暂无正式版本的更新日志。</p>}
        {selected && (
          <>
            <div className="dc-release-notes-controls">
              <select
                className="dc-input dc-release-notes-version"
                aria-label="选择版本"
                value={selected.tag}
                onChange={(event) => setSelectedTag(event.target.value)}
              >
                {releases.map((release) => (
                  <option key={release.tag} value={release.tag}>
                    {release.tag}{release.tag.replace(/^v/i, "") === installedTag ? "（当前版本）" : ""}
                  </option>
                ))}
              </select>
              <time className="dc-dialog-text" dateTime={selected.publishedAt}>
                {RELEASE_DATE_FORMAT.format(new Date(selected.publishedAt))}
              </time>
            </div>
            {selected.markdown.trim() ? <NotesBody markdown={selected.markdown} /> : <p className="dc-dialog-text">此版本没有发布说明。</p>}
          </>
        )}
        {linkError && <p className="dc-status-line is-error" role="status">{linkError}</p>}
      </div>
      <footer className="dc-dialog-footer">
        <button type="button" className="dc-button" onClick={() => openInBrowser(RELEASES_URL)}>
          在 GitHub 查看全部版本
        </button>
      </footer>
    </dialog>
  );
}
