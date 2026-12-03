/**
 * 五彩标题大纲（DC-089）：左侧「大纲」视图按标题级别 H1～H6 着色。
 *
 * 交互与五彩文件大纲（DC-068）一致：设置页一个复选框，勾选后可用「配置」按钮打开配置窗口；
 * 配置窗口编辑草稿，点「保存」才写入设置，「取消」或 Esc 放弃修改。
 * 默认开启，因此勾选时不自动弹出配置，避免每次重新勾选都被打断。
 */

import { useState } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../../components/Dialog";
import { defaultHeadingLevelColors, HEX_COLOR } from "../../settings/schema";
import { useSettings } from "../../settings/settingsStore";
import { normalizeHex } from "./ColorfulOutlineSettings";
import { SettingItem } from "./SettingsModal";

/** 配置窗口里各级别的示例文字，让用户直接看到着色后的样子。 */
const LEVEL_SAMPLES = ["一级标题", "二级标题", "三级标题", "四级标题", "五级标题", "六级标题"];

function ColorfulHeadingDialog({ onClose }: { onClose: () => void }) {
  const savedColors = useSettings((state) => state.settings.colorfulHeadings.colors);
  const update = useSettings((state) => state.update);
  const [drafts, setDrafts] = useState<string[]>(() => [...savedColors]);
  const [error, setError] = useState("");
  const fallbackColors = defaultHeadingLevelColors();

  const changeDraft = (level: number, text: string) => {
    setDrafts((previous) => previous.map((value, index) => (index === level ? text : value)));
  };

  const resetDrafts = () => {
    setDrafts(defaultHeadingLevelColors());
    setError("");
  };

  const save = () => {
    const colors: string[] = [];
    for (const [level, text] of drafts.entries()) {
      const color = normalizeHex(text);
      if (!HEX_COLOR.test(color)) {
        setError(`H${level + 1} 的颜色「${text}」不是 #RRGGBB 格式的 HEX。`);
        return;
      }
      colors.push(color);
    }
    update("colorfulHeadings", { colors });
    onClose();
  };

  const footer = (
    <>
      <button type="button" className="dc-button" onClick={resetDrafts}>
        恢复默认
      </button>
      <button type="button" className="dc-button" onClick={onClose}>
        取消
      </button>
      <button type="button" className="dc-button is-primary" onClick={save}>
        保存
      </button>
    </>
  );

  // 渲染到 body 并加标记：设置窗口据此在 Esc 时只关闭这个配置窗口（见 SettingsModal）。
  return createPortal(
    <div data-settings-subdialog>
      <Dialog title="五彩标题大纲配置" onClose={onClose} footer={footer}>
        <p className="dc-dialog-text">每个标题级别一种颜色，用 HEX（#RRGGBB）表示，可直接输入或点色块选取。右侧为大纲中的显示效果。</p>
        <div className="dc-color-rules">
          {drafts.map((text, level) => {
            const hex = normalizeHex(text);
            const hexValid = HEX_COLOR.test(hex);
            // input[type=color] 只接受合法的 #rrggbb；HEX 还没输完时色块与预览暂用该级别的默认色。
            const previewHex = hexValid ? hex : fallbackColors[level];
            const previewStyle = { "--dc-outline-level-color": previewHex } as React.CSSProperties;
            const levelName = `H${level + 1}`;
            return (
              <div key={levelName} className="dc-heading-color-rule">
                <input
                  type="color"
                  className="dc-color-swatch"
                  aria-label={`选取 ${levelName} 的颜色`}
                  value={previewHex.toLowerCase()}
                  onChange={(event) => changeDraft(level, event.target.value.toUpperCase())}
                />
                <input
                  className={`dc-input${hexValid ? "" : " is-invalid"}`}
                  aria-label={`${levelName} 的 HEX 颜色`}
                  value={text}
                  placeholder="#RRGGBB"
                  onChange={(event) => changeDraft(level, event.target.value)}
                />
                <span className="dc-heading-color-preview" style={previewStyle}>
                  <span className="dc-outline-level">{levelName}</span>
                  <span className="dc-outline-text">{LEVEL_SAMPLES[level]}</span>
                </span>
              </div>
            );
          })}
        </div>
        {error && <p className="dc-status-line is-error">{error}</p>}
      </Dialog>
    </div>,
    document.body,
  );
}

export function ColorfulHeadingSettings() {
  const enabled = useSettings((state) => state.settings.colorfulHeadings.enabled);
  const update = useSettings((state) => state.update);
  const [configOpen, setConfigOpen] = useState(false);

  const handleCheck = (checked: boolean) => {
    // 取消勾选只关闭着色，保留已配置的颜色。
    update("colorfulHeadings", { enabled: checked });
  };

  return (
    <>
      <SettingItem
        name="五彩标题大纲"
        description="勾选后左侧「大纲」按标题级别着色：H1～H6 标记显示为彩色标签，子标题左侧有同色引导线，当前章节行带浅色底。默认配色与五彩文件大纲同属莫兰迪色系。"
      >
        {enabled && (
          <button type="button" className="dc-button" onClick={() => setConfigOpen(true)}>
            配置
          </button>
        )}
        <label className="dc-check">
          <input type="checkbox" checked={enabled} onChange={(event) => handleCheck(event.target.checked)} />
          启用
        </label>
      </SettingItem>
      {configOpen && <ColorfulHeadingDialog onClose={() => setConfigOpen(false)} />}
    </>
  );
}
