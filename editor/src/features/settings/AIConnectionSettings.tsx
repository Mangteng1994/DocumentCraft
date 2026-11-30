/**
 * 设置 → AI 连接：兼容 API 或 ChatGPT 套餐。Copilot、科研流程图都使用这里保存的连接。
 *
 * API Key 写进本机设置文件时由 docflow 加密（Windows 用 DPAPI），下次启动自动沿用；
 * 已保存的 Key 不再回显，输入框留空即保持原值。也可由 OPENAI_API_KEY 提供。
 * ChatGPT 登录在系统浏览器完成，等待期间可取消（结束 docflow 进程）。
 */

import { useEffect, useMemo, useState } from "react";
import { open as choosePath } from "@tauri-apps/plugin-dialog";
import { cancelDocflow, docflow, errorText, newJobId } from "../../backend";
import { useAppStore } from "../../store";
import { Field, StatusLine } from "../../components/Dialog";
import { checkCodex, type CodexCheck, EFFORT_LABELS, loadAiStatus, type AiStatus, type ChatGPTModel, type Provider } from "./aiStatus";

export function AIConnectionSettings() {
  const setApiKey = useAppStore((state) => state.setApiKey);

  const [status, setStatus] = useState<AiStatus | null>(null);
  const [provider, setProvider] = useState<Provider>("api");
  const [endpoint, setEndpoint] = useState("");
  const [model, setModel] = useState("");
  const [keyDraft, setKeyDraft] = useState("");
  const [imageModel, setImageModel] = useState("");
  const [codexPath, setCodexPath] = useState("");
  const [codexModel, setCodexModel] = useState("");
  const [check, setCheck] = useState<CodexCheck | null>(null);
  const [imageDefault, setImageDefault] = useState<"api" | "codex">("api");
  const [imageSize, setImageSize] = useState("");
  const [models, setModels] = useState<ChatGPTModel[]>([]);
  const [chatgptModel, setChatgptModel] = useState("");
  const [effort, setEffort] = useState("");
  const [loginJob, setLoginJob] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState<"normal" | "error">("normal");

  const report = (text: string, nextTone: "normal" | "error" = "normal") => {
    setMessage(text);
    setTone(nextTone);
  };

  const refreshModels = async () => {
    setBusy(true);
    report("正在读取账号可用的模型…");
    try {
      const result = await docflow<{ models: ChatGPTModel[] }>(["ai", "models"]);
      setModels(result.models);
      // 按 slug 恢复已保存的模型，账号目录里没有时回退到第一个可用模型。
      setChatgptModel((previous) => {
        const known = result.models.some((item) => item.slug === previous);
        if (known) {
          return previous;
        }
        return result.models[0]?.slug ?? "";
      });
      report(result.models.length > 0 ? "分析使用当前账号的 ChatGPT 套餐额度。" : "当前账号暂无可用模型。");
    } catch (error) {
      report(errorText(error), "error");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    loadAiStatus()
      .then((loaded) => {
        if (cancelled) {
          return;
        }
        setStatus(loaded);
        setProvider(loaded.provider);
        setEndpoint(loaded.endpoint);
        setModel(loaded.model);
        setChatgptModel(loaded.chatgpt_model);
        setEffort(loaded.chatgpt_effort);
        setImageModel(loaded.image_model);
        setImageSize(loaded.image_size);
        setCodexPath(loaded.codex_path);
        setCodexModel(loaded.codex_model);
        setImageDefault(loaded.deck_image_provider);
      })
      .catch((error) => report(errorText(error), "error"));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (provider === "chatgpt" && status?.account && models.length === 0) {
      void refreshModels();
    }
    // 仅在切换到 ChatGPT 或登录状态变化时自动读取模型。
  }, [provider, status?.account]);

  const selectedModel = useMemo(() => models.find((item) => item.slug === chatgptModel), [models, chatgptModel]);
  const effortChoices = selectedModel ? ["", ...selectedModel.efforts] : [""];

  const handleLogin = async () => {
    const job = newJobId("login");
    setLoginJob(job);
    report("请在浏览器完成授权，再返回 DocumentCraft。");
    try {
      const result = await docflow<{ account: string }>(["ai", "login"], { job });
      setStatus((previous) => (previous ? { ...previous, account: result.account } : previous));
      report(`已登录 ${result.account}。`);
    } catch (error) {
      report(errorText(error), "error");
    } finally {
      setLoginJob(null);
    }
  };

  const handleCancelLogin = async () => {
    if (loginJob) {
      await cancelDocflow(loginJob);
    }
  };

  const handleLogout = async () => {
    setBusy(true);
    try {
      await docflow(["ai", "logout"]);
      setStatus((previous) => (previous ? { ...previous, account: null } : previous));
      setModels([]);
      report("已退出 DocumentCraft 的 ChatGPT 会话。");
    } catch (error) {
      report(errorText(error), "error");
    } finally {
      setBusy(false);
    }
  };

  /**
   * 保存连接设置。apiKey 传字符串表示要写入或清除（空串）本机保存的 Key，
   * 不传表示沿用已保存的那份；已保存的 Key 回显在界面上没有意义，只在需要时替换。
   */
  const saveConnection = async (apiKey?: string, doneText = "设置已保存。") => {
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        provider,
        endpoint,
        model,
        chatgpt_model: chatgptModel,
        chatgpt_effort: selectedModel && !effortChoices.includes(effort) ? "" : effort,
        codex_path: codexPath,
        codex_model: codexModel,
        deck_image_provider: imageDefault,
        image_model: imageModel,
        image_size: imageSize,
        image_quality: "",
      };
      if (apiKey !== undefined) {
        payload.api_key = apiKey;
      }
      await docflow(["ai", "save"], { input: payload });
      setApiKey(apiKey ?? "");
      setKeyDraft("");
      setStatus(await loadAiStatus());
      window.dispatchEvent(new Event("dc-ai-settings-saved"));
      report(doneText);
    } catch (error) {
      report(errorText(error), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleSave = () => saveConnection(keyDraft.trim() ? keyDraft.trim() : undefined);
  const handleClearKey = () => saveConnection("", "已删除本机保存的 API Key。");

  const waiting = loginJob !== null;
  return (
    <div className="dc-form">
      <h3>文本分析连接</h3>
      <div className="dc-segmented" role="radiogroup" aria-label="连接方式">
        <button type="button" role="radio" aria-checked={provider === "api"} className={`dc-segment${provider === "api" ? " is-selected" : ""}`} onClick={() => setProvider("api")}>
          兼容 API
        </button>
        <button type="button" role="radio" aria-checked={provider === "chatgpt"} className={`dc-segment${provider === "chatgpt" ? " is-selected" : ""}`} onClick={() => setProvider("chatgpt")}>
          ChatGPT 套餐
        </button>
      </div>

      {provider === "api" ? (
        <>
          <Field label="接口地址" hint="兼容 /chat/completions 且支持 JSON 输出的服务。须为 HTTPS 或本机 HTTP。">
            <input className="dc-input" value={endpoint} onChange={(event) => setEndpoint(event.target.value)} />
          </Field>
          <Field label="模型">
            <input className="dc-input" value={model} onChange={(event) => setModel(event.target.value)} />
          </Field>
          <Field
            label="生图模型"
            hint="整册版位里的「AI 生成图片」用它。留空按 gpt-image-1 请求；端点须提供 /images/generations。"
          >
            <input
              className="dc-input"
              value={imageModel}
              placeholder="gpt-image-1"
              onChange={(event) => setImageModel(event.target.value)}
            />
          </Field>
          <Field label="生图尺寸">
            <select className="dc-input" value={imageSize} onChange={(event) => setImageSize(event.target.value)}>
              <option value="">1024×1024</option>
              <option value="1536x1024">1536×1024（横向）</option>
              <option value="1024x1536">1024×1536（竖向）</option>
            </select>
          </Field>
          <Field
            label="API Key"
            hint={
              status?.env_key
                ? "留空时使用环境变量 OPENAI_API_KEY。"
                : status?.saved_key
                  ? "已加密保存在本机设置里，下次启动自动沿用；留空保持原值，填入新值则替换。"
                  : "保存后加密写在本机设置里，下次启动自动沿用。"
            }
          >
            <input
              className="dc-input"
              type="password"
              autoComplete="off"
              placeholder={status?.saved_key ? "已保存（留空保持原值）" : ""}
              value={keyDraft}
              onChange={(event) => setKeyDraft(event.target.value)}
            />
          </Field>
        </>
      ) : (
        <>
          <div className="dc-connection">
            <span>{status?.account ? `已登录 · ${status.account}` : waiting ? "等待浏览器授权" : "登录以使用 ChatGPT 套餐"}</span>
            <div className="dc-row-actions">
              {!status?.account && !waiting && (
                <button type="button" className="dc-button is-primary" onClick={() => void handleLogin()} disabled={busy}>
                  Continue with ChatGPT
                </button>
              )}
              {waiting && (
                <button type="button" className="dc-button" onClick={() => void handleCancelLogin()}>
                  取消登录
                </button>
              )}
              {status?.account && (
                <>
                  <button type="button" className="dc-button" onClick={() => void refreshModels()} disabled={busy}>
                    刷新模型
                  </button>
                  <button type="button" className="dc-button" onClick={() => void handleLogout()} disabled={busy}>
                    退出
                  </button>
                </>
              )}
            </div>
          </div>
          <Field label="模型">
            <select className="dc-input" value={chatgptModel} disabled={models.length === 0} onChange={(event) => setChatgptModel(event.target.value)}>
              {models.length === 0 && <option value={chatgptModel}>{chatgptModel || "登录并加载模型后选择"}</option>}
              {models.map((item) => (
                <option key={item.slug} value={item.slug}>
                  {item.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="推理强度" hint={selectedModel && selectedModel.efforts.length > 0 ? "推理强度越高，分析通常越慢，使用的额度也可能更多。" : "当前模型使用默认推理设置。"}>
            <select className="dc-input" value={effortChoices.includes(effort) ? effort : ""} disabled={effortChoices.length <= 1} onChange={(event) => setEffort(event.target.value)}>
              {effortChoices.map((value) => (
                <option key={value || "default"} value={value}>
                  {EFFORT_LABELS[value] ?? value}
                </option>
              ))}
            </select>
          </Field>
        </>
      )}
      <h3>本机 Codex 生图</h3>
      <Field label="Codex 程序" hint="使用 Codex 自身的登录状态。留空时自动查找。">
        <input className="dc-input" value={codexPath} placeholder="自动查找 codex.exe"
          onChange={(event) => { setCodexPath(event.target.value); setCheck(null); }} />
      </Field>
      <div className="dc-row-actions">
        <button className="dc-button" disabled={busy} onClick={async () => {
          const file = await choosePath({ filters: [{ name: "Codex CLI", extensions: ["exe"] }] });
          if (typeof file === "string") { setCodexPath(file); setCheck(null); }
        }}>选择程序</button>
        <button className="dc-button" disabled={busy} onClick={async () => {
          setBusy(true);
          setCheck(null);
          try { setCheck(await checkCodex(codexPath)); report("已完成本机检测，尚未生成图片。"); }
          catch (error) { report(errorText(error), "error"); }
          finally { setBusy(false); }
        }}>检测连接</button>
      </div>
      {check && <div role="status">
        <p>{check.version} · {check.path}</p>
        <p>{check.loggedIn ? "Codex 已登录" : "请运行 codex login 登录"} · {check.imageEnabled ? "生图功能已启用" : "生图功能未启用，请检查 Codex 版本与设置"}</p>
      </div>}
      <details><summary>高级设置 · {codexModel || "gpt-6.1-sol"}</summary>
        <Field label="Codex 模型" hint="留空使用已验证的 gpt-6.1-sol。自定义模型的生图能力需实际生成确认。">
          <input className="dc-input" value={codexModel} placeholder="gpt-6.1-sol" onChange={(event) => setCodexModel(event.target.value)} />
        </Field>
        <button className="dc-button" disabled={!codexModel} onClick={() => setCodexModel("")}>恢复推荐模型</button>
      </details>
      <button className="dc-button" disabled={busy} onClick={async () => {
        const directory = await choosePath({ directory: true, title: "选择测试图片保存目录" });
        if (typeof directory !== "string") return;
        setBusy(true);
        report("正在生成海景测试图…");
        try {
          const result = await docflow<{ assets: string }>(["ai", "codex-sample"], {
            input: { directory, codex_path: codexPath, codex_model: codexModel },
          });
          report(`测试图片已保存：${directory}/${result.assets}`);
        } catch (error) { report(errorText(error), "error"); }
        finally { setBusy(false); }
      }}>生成测试图（使用 Codex 额度）</button>
      <Field label="Deck 默认生图方式" hint="用于所有选择「跟随设置」的图片版位。">
        <select className="dc-input" value={imageDefault} onChange={(event) => setImageDefault(event.target.value as "api" | "codex")}>
          <option value="codex">本机 Codex</option><option value="api">兼容 API</option>
        </select>
      </Field>
      <StatusLine text={message} tone={tone} />
      <div className="dc-row-actions">
        <button type="button" className="dc-button is-primary" onClick={() => void handleSave()} disabled={busy || waiting || !status}>
          保存设置
        </button>
        {provider === "api" && status?.saved_key && (
          <button type="button" className="dc-button" onClick={() => void handleClearKey()} disabled={busy || waiting}>
            删除已保存的 Key
          </button>
        )}
      </div>
    </div>
  );
}
