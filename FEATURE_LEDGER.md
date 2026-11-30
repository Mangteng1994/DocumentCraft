# Feature Ledger

需求基线来自[共享设计对话](https://chatgpt.com/share/6af1985c-7af8-83ea-83f3-4cb3d453c294)。DocumentCraft 面向 Windows 与 WPS 的本地科研文档工作流。两条主线共用 Python 文档处理核心。CLI 面向用户和 Codex Skill，后续桌面入口通过本地 API 调用同一核心。AI 负责配图判断与规划，确定性引擎负责文件转换、资源校验和回插。

本轮切片为 Markdown 阅读编辑器：以 [VMark](https://github.com/xiaolai/vmark)（ISC）的编辑核心为基础重组精简的 Tauri 2 应用，侧栏保留文件树、文档大纲和工作区搜索三个视图，编辑区为多文档页签。MD 转 Word、科研配图、Copilot（工作区整理）和批注都作为编辑器功能接入，Python 核心以 `docflow` sidecar 形式提供 JSON 接口。MoSCoW 优先级相对于本轮。已实现表示已落代码，验收状态单独记录。

## Must

| ID | 功能 | 验收条件 | 状态与实现 |
| --- | --- | --- | --- |
| DC-001 | Markdown 解析与 DOCX 输出 | 标题、段落、列表、表格、代码、公式和本地图按正文顺序写入可编辑 DOCX | 已实现 · Pandoc JSON AST → DOCX |
| DC-002 | 样式模板 | 输出采用参考文件的样式、页面设置与页眉页脚 | 已实现 · Pandoc `--reference-doc` |
| DC-003 | 完整模板 | 在唯一正文锚点处插入内容，保留前后固定正文、封面和分节 | 已实现 · OOXML 模板为主文档，合并生成内容 |
| DC-004 | CLI 和文件保护 | 支持明确输入、模板、输出和模式，失败时返回非零状态，默认保护已有输出 | 已实现 · `docflow md-to-word` |
| DC-010 | 科研报告配图 | 自动配图区分缺图、新增、实图和待确认；按实际标题层级盘点总览、场景和细图；插入位置独立于取证范围；逐节记录未单独出图的理由，区分规划遗漏、候选校验和绘制失败。蓝图重建支持分层架构、三栏路线和时间轴 | 已实现 · `illustration.py`、`ai.py`。前一版去图稿实跑识别 32 处引用，13 个候选均回插，已对照旧版 19 图；本轮补强未测试 |
| DC-011 | 界面 100% tokenized | 界面自定义设计值全部通过语义 design tokens 引用，规则见 AGENTS.md | 已实现 · 阅读编辑器的令牌定义在 `editor/src/styles/tokens.css`、`tokens.ts`，组件样式只引用 token；断点因 CSS 媒体查询限制在注释中对应 `--dc-breakpoint-narrow` |
| DC-012 | Windows x64 单文件 EXE | 仅复制 EXE 即可在 PATH 无 Python 和 Pandoc 的环境中运行转换 | 样例已验收（旧版） · 桌面单文件 EXE 已由阅读编辑器取代；`scripts/build-sidecar.ps1` 只打包 `out/sidecar/DocumentCraft-cli.exe`，作为编辑器 sidecar |
| DC-014 | 「我的文档模板」样式转换 | 中文语言标签可转换，模板的题目、图名、表名、图片及表格文字样式生效，保留标题编号定义并生成目录域；各节的普通正文统一使用模板的「正文」样式 | 正文样式修复已实现并打包 · `core/src/documentcraft/templates.py`；本次修复未测试 |
| DC-015 | 转换桌面界面 | 双击同一 EXE 可选择源文件、模板和输出，并在界面完成转换 | 已被 DC-029 取代 · tkinter 桌面界面已移除，转换入口见 DC-032 |
| DC-016 | 整表居中 | Markdown 表格按版心居中，优先保留模板明确指定的表格对齐 | 已验收 · WPS 对齐属性检查和页面渲染通过 |
| DC-017 | AI 连接 | 配置兼容 API 或通过官方 Sign in with ChatGPT 授权。ChatGPT 模型和推理强度可分别选择、保存和恢复，分析请求分别发送 `model` 和所选的 `reasoning.effort` | 已实现 · `gui.py`、`ai.py`、`siwc.py`；本轮未测试 |
| DC-018 | 桌面功能导航 | 转换、配图和 AI 设置分区。AI 设置按连接方式显示对应表单，登录状态、账号操作和分析参数分区，设计值引用语义令牌 | 已被 DC-029、DC-036 取代 · `gui.py` 已移除 |
| DC-020 | 双击无控制台 | 桌面单文件 EXE 使用 Windows GUI 子系统，命令行构建保留标准输入输出 | 已被 DC-029 取代 · 编辑器发布版使用 Windows GUI 子系统，sidecar 以 CREATE_NO_WINDOW 启动 |
| DC-021 | 图表题注识别 | 图片替代文字不充当图名，图名在图下，表名在表上并采用模板题注样式；识别紧邻表格的无编号独立短标题，包括列表末项因缩进产生的独立续段 | 已实现并打包 · `captions.py`、`templates.py`；本次修复未测试 |
| DC-022 | 登录等待可取消 | 明确显示等待授权，可取消，后台登录不阻塞 Word 转换 | 已迁移至 DC-036 · 登录在独立 docflow 进程中等待，取消时结束该进程；未测试 |
| DC-023 | Markdown 批注导出 WPS Spike | 两种模板模式只批注第二处重复句；完整模板保留已有批注；WPS 编辑保存重开后批注和锚点仍在；源 Markdown 哈希一致 | 已验收 · `spikes/wps_comments.py`，Pandoc 3.10 + 本机 WPS。两种模板模式均通过编辑、保存、重开和选区核对 |
| DC-024 | Markdown 阅读批注 Spike | WebView2 中可选择正文并保存批注；重开恢复；前插内容后重新定位；重复匹配时标记为待定位；批注操作保持 Markdown 哈希一致 | 已验收（历史 Spike） · pywebview 阅读器与验收脚本已移除，批注能力由 DC-033 承接 |
| DC-025 | 阅读器批注导出 DOCX | 阅读器保存的批注经样式和完整模板导出；WPS 可编辑保存重开；待定位批注默认阻止导出，可明确跳过；源文件哈希一致 | 已验收（历史 Spike） · 导出入口迁移至 DC-032，批注改为导出时由 `editor_api.locate_notes` 在 Pandoc AST 中定位 |
| DC-026 | 单篇 Markdown 批注分享包 | 从阅读器生成 ZIP，解压后打开其中的 Markdown 可读到该文档批注；包内仅含源文档与该文档的批注数据库；已有 ZIP 受保护 | 已迁移 · 批注面板「分享包」→ `docflow share`（`editor_api.share_package`）；未测试 |
| DC-027 | Markdown 阅读器工作区 | 从桌面版启动，在目录和文件之间切换，查看章节大纲，保留已有批注数据，资源随 EXE 打包 | 已被 DC-029、DC-030、DC-031 取代 · `reader.py`、`reader_ui/` 已移除 |
| DC-028 | 工作区 AI 整理 | 本地检索工作区 Markdown，查看摘录后提交给已配置 AI，整理稿可跳回来源文件 | 已被 DC-034 取代 · 检索与整理逻辑保留在 `reader_assistant.py` |
| DC-029 | VMark 精简编辑器外壳 | Tauri 2 + React + TipTap 窗口，打开工作区和 Markdown，所见即所得编辑并保存；Markdown 往返沿用 VMark 管线；VMark 的终端、MCP、浏览器、多格式、多窗口等功能不进入应用 | 部分验收 · `editor/`。`tauri dev` 编译并启动窗口；Markdown 往返、保存与未保存提示经浏览器模拟验收；原生窗口内未逐项点击 |
| DC-030 | 文件树 | 侧栏显示工作区目录树，跳过隐藏目录与链接，点击 Markdown 打开，可刷新 | 已验收（模拟 IPC + Rust 测试） · `FileTree.tsx`、`workspace.rs` |
| DC-031 | 文档大纲 | 侧栏按标题层级显示可折叠大纲，支持过滤，点击跳到对应标题。点击正文时高亮所属标题；子标题折叠时定位到可见上级；目标已可见时不滚动，越界时只滚动到最近的可见位置 | 层级、过滤与点击跳转此前已验收（模拟 IPC）；正文联动已实现于 `MarkdownEditor.tsx`、`store.ts`、`OutlineView.tsx`、`app.css`。TypeScript 静态检查通过，未测试 |
| DC-032 | 编辑器内导出 Word | 从「设置 → MD 转 Word」把当前文档按样式或完整模板导出 DOCX，默认模板与模式可保存，可选包含批注；已有输出受保护 | 已实现 · 入口移至设置 · `editor/src/features/settings/WordExportSettings.tsx` → `docflow md-to-word --with-notes`；设置页经模拟 IPC 验收，导出逻辑沿用此前实跑结果 |
| DC-033 | 编辑器批注 | 选中正文添加批注，侧栏列出并定位；批注按原文与前后文锚定，编辑后重新定位，无法定位的标记为待定位；本地和 Windows 网络共享上的批注均可保存、重开读取；首次右键添加即打开草稿，面板保持在窗口范围内，窄窗口以悬浮方式显示；数据沿用 `.documentcraft/reader-spike.sqlite3` | 基础功能此前已验收（CLI 实跑 + 模拟 IPC）。网络共享读取及侧栏修复已实现并重新打包 0.4.5 · `editor_api.py`、`cli.py`、`EditorContextMenu.tsx`、`CommentsPanel.tsx`、`app.css`；构建通过，网络共享和原生界面未测试 |
| DC-034 | Copilot 工作区整理 | 交互对应 Obsidian Copilot 的 Quick Chat：流式回答与停止；当前笔记、选区、[[笔记]] 与 + / @ 添加的上下文；/ 命令；对话与工作区检索两种模式；消息复制、编辑、插入或替换、重新生成、删除；对话自动保存与历史；AI 连接沿用已有配置 | 已验收（模拟 IPC） · `editor/src/features/copilot/`、`docflow chat`；流式对话经本地假 API 实跑，真实 AI 服务未请求 |
| DC-035 | 编辑器内科研配图 | 从「设置 → 科研流程图」对当前文档或选定报告发起配图分析，可保存绘图风格，确认外发后预览并选择回插 | 已实现 · `editor/src/features/settings/FigureSettings.tsx` → `docflow illustrate --stage`；已核对原生设置、选报告和发送确认窗口，见 DC-061 |
| DC-036 | 编辑器 AI 设置 | 兼容 API 与 ChatGPT 套餐两种连接；登录、取消、退出、模型和推理强度选择并保存；API Key 加密保存在本机设置里（Windows 用 DPAPI），下次启动自动沿用，可单独删除 | 已实现 · 移入「设置 → AI 连接」`editor/src/features/settings/AIConnectionSettings.tsx`；docflow 侧见 `core/src/documentcraft/ai.py` 的 `protect_secret`/`unprotect_secret` 与 `editor_api.py` 的 `ai_status`/`save_ai_settings`；ChatGPT 套餐登录、取消与模型读取未执行 |
| DC-037 | Python sidecar JSON 接口 | `docflow` 为编辑器提供 notes、share、illustrate、assistant、ai 子命令，统一 JSON 输出与非零失败码 | 已验收 · `editor_api.py`、`cli.py`；notes、share、md-to-word、assistant search、ai status 实跑 |
| DC-040 | 目录约定 | 按 AGENTS.md「目录约定」划分 editor/、core/、scripts/、out/、local/；构建产物只写入 out/，私有资料在 local/ | 已实现 · AGENTS.md；Python 与 Rust 测试在新路径下通过 |
| DC-041 | Obsidian 配色与布局 | 浅色、深色两套 Obsidian 默认主题配色，可跟随系统；Ribbon、左右侧栏、视图标题和状态栏布局参照 Obsidian | 已验收（模拟 IPC） · `editor/src/styles/tokens.css`、`settings/theme.ts` |
| DC-042 | 设置入口 | 左侧导航分组的设置窗口：外观、快捷键、Copilot、AI 连接、MD 转 Word、科研流程图；设置持久化 | 已验收（模拟 IPC） · `editor/src/features/settings/`、`src-tauri/src/settings.rs` |
| DC-043 | 编辑快捷键 | 默认 Ctrl+1～6 为 1～6 级标题、Ctrl+0 为正文段落、Ctrl+T 插入表格；全部快捷键可录制、清除、恢复默认，冲突时提示并移除原绑定 | 已验收（模拟 IPC，真实按键） · `editor/src/settings/` |
| DC-044 | 编辑区右键菜单与插入表格 | 右键菜单含剪切、复制、粘贴、全选、插入表格、表格增删行列、添加批注和 Copilot 子菜单；插入表格可在网格中选择行列数，首行为表头；右键粘贴支持富文本与图片，纯文本仍按 Markdown 解析 | 此前已验收（模拟 IPC） · `EditorContextMenu.tsx`、`InsertTablePicker.tsx`；右键粘贴修订已实现于 `imageSupport.ts`、`clipboard.rs`，未测试 |
| DC-045 | Copilot 命令与 Quick Ask | 命令以 Markdown 保存在 copilot-custom-prompts/，格式与 Obsidian Copilot 相同，可生成默认命令；右键或快捷键打开 Quick Ask，结果可复制、插入、替换选区或追问 | 已验收（模拟 IPC） · `editor/src/features/copilot/` |
| DC-046 | 显示所有文件 | 「设置 → 文件」可开启显示所有文件：目录树列出工作区内全部文件和空文件夹（隐藏目录仍不显示），非 Markdown 文件置灰、点击用系统默认应用打开（DC-052）；默认关闭，保持只显示 Markdown | 已验收（模拟 IPC）· `editor/src/features/settings/FilesSettings.tsx`、`src-tauri/src/workspace.rs` 的 `list_tree(show_all)`；Rust 测试覆盖 |
| DC-047 | 目录树新建 Markdown 与文件夹 | 文件栏头部有「新建 Markdown」「新建文件夹」按钮，在最近点击的文件夹（默认工作区根目录）下输入名称创建；Markdown 缺扩展名时补 .md 并打开；同名、含非法字符的名称被拒绝且不覆盖；默认视图中完全空的文件夹也保留 | 已验收（模拟 IPC）· `editor/src/sidebar/FileTree.tsx`、`documentActions.ts`、`workspace.rs` 的 `create_markdown`/`create_folder`；Rust 测试覆盖 |
| DC-048 | 内置 Word 模板 | 「我的文档模板」随安装包内置，MD 转 Word 默认使用；「设置 → MD 转 Word」可更换为自定义 .docx，也可恢复内置模板 | 已实现 · `editor/resources/builtin-template.docx`、`src-tauri/src/lib.rs` 的 `builtin_template`、`WordExportSettings.tsx`；用内置模板经 docflow 导出成功（样式模式），界面与安装包未测试 |
| DC-049 | 最近打开的文件夹 | 欢迎页列出最近打开的工作区（最多 10 个，最新在前），点击直接打开，× 只从列表移除；记录保存在编辑器设置中 | 已验收（模拟 IPC）· `editor/src/components/RecentWorkspaces.tsx`、`documentActions.ts`、`settings/schema.ts` 的 `history` |
| DC-050 | 标题级别显示 | 编辑区每个标题左侧显示 H1～H6，大纲每行显示级别；h4～h6 字号区分，h6 用次要文字色 | 已验收（模拟 IPC）· `editor/src/styles/app.css`、`tokens.css`、`sidebar/OutlineView.tsx` |
| DC-051 | 工作区文档搜索 | 焦点在侧栏等非编辑区域时，`Ctrl+F` 在侧栏顶部（标签栏下方）出现搜索框，在当前工作区所有 Markdown 中按文件名和正文搜索（不区分大小写）；有关键词时结果替换目录树，按文件分组，显示行号与带高亮的上下文；点击结果打开文档并选中对应文字；Esc 或 × 关闭搜索并恢复目录树；侧栏只有「文件」「大纲」两个标签；隐藏目录不搜索，结果数量有上限并提示 | 此前已验收（模拟 IPC + Rust 测试）；本轮焦点分发调整已实现，未测试 · `editor/src/sidebar/SearchView.tsx`（`SearchBar`、`SearchResults`）、`Sidebar.tsx`、`store.ts` 的 `searchOpen`；默认快捷键由 `Ctrl+Shift+F` 改为 `Ctrl+F`，设置读取时迁移旧默认值 |
| DC-053 | 图片插入与显示 | `file:///` 与本地绝对路径的图片正常显示；找不到的图片显示「找不到图片」占位和原路径；粘贴截图或图片、右键「插入图片」时把图片保存到文档旁的 `assets/` 并以相对路径插入；Word/WPS 图文混合粘贴时保留可读取的图片及原位置，识别剪贴板 HTML 中的 Office 图片标签并导入临时图片；不覆盖已有文件；插入或粘贴引用当前文档旁 `assets/` 及子目录的图片时复用原文件、保留名称，不生成副本；其他位置的图片继续复制，含空格与括号的路径可正常插入 | 此前已验收（模拟 IPC + Rust 测试）；assets 复用已实现并打包 0.4.5，未测试；本轮混合粘贴已实现于 `imageSupport.ts`、`clipboardHtml.ts`、`clipboard.rs`，未测试；仅在剪贴板 HTML 含可读取的图片数据或本地文件地址时恢复图文位置 |
| DC-054 | 多文档页签 | 编辑区顶部为页签栏，打开文档时新增或切换页签；每个页签保留各自内容、撤销历史与未保存状态；页签可关闭（未保存时询问），Ctrl+W 关闭、Ctrl+Tab / Ctrl+Shift+Tab 切换；关闭窗口时检查所有页签 | 已验收（模拟 IPC）· `editor/src/components/DocumentTabs.tsx`、`documentActions.ts` 的页签现场、`editorHandle.ts` 的 `snapshotDocument`/`restoreDocument` |
| DC-055 | 侧栏宽度拖动 | 左侧栏与右侧栏边缘可拖动调整宽度，有最小和最大宽度，双击恢复默认；宽度保存在设置中，重启后保留 | 已验收（模拟 IPC）· `editor/src/components/PaneResizer.tsx`、`settings/schema.ts` 的 `layout`、`tokens.ts` 的 `paneWidth` |
| DC-056 | 状态栏工作区切换 | 状态栏左侧只显示当前工作区文件夹名，悬停显示完整路径；点击弹出最近打开的工作区列表，选择后切换，也可打开其他文件夹 | 已验收（模拟 IPC）· `editor/src/components/WorkspaceSwitcher.tsx` |
| DC-057 | 全部折叠与全部展开 | 文件树头部和大纲头部各有「全部折叠」「全部展开」按钮，一键折叠或展开所有文件夹、所有带子标题的标题 | 已验收（模拟 IPC）· `editor/src/sidebar/FileTree.tsx`、`OutlineView.tsx` |
| DC-058 | 搜索范围模式 | 搜索框左侧的范围按钮提供三种模式：「所有」（所有文件的文件名 + 正文，正文含纯文本和 DC-059 的 Word、Excel、PowerPoint、PDF）、「所有文件名」（只匹配文件名，含非 Markdown 文件）、「所有正文」（只匹配正文，含纯文本与 DC-059 的文档）；模式保存在设置中；点击 Markdown 结果在编辑器打开，其他文件用系统默认应用打开（程序和脚本拒绝运行）；隐藏文件夹不搜，文本文件自动识别 UTF-8、GBK、GB18030、Big5 等编码（DC-066 采用的 chardetng + encoding_rs），无法识别编码或含二进制内容的只按文件名匹配 | 已验收（模拟 IPC + Rust 测试）· `editor/src/sidebar/SearchView.tsx`、`settings/schema.ts` 的 `files.searchMode`、`src-tauri/src/workspace.rs` 的 `SearchMode` |
| DC-059 | Word、Excel、PowerPoint、PDF 正文搜索 | 侧栏搜索的「所有」「所有纯文本正文」两种模式同时检索 docx、xlsx、pptx、pdf 的正文：首次搜索后台解析并建立文本缓存（保存在应用数据目录，按文件修改时间与大小判断是否过期，增量更新，不写入工作区），索引期间显示进度、完成后自动刷新结果；结果显示所在页、段或行，点击用系统默认应用打开；加密、损坏和扫描件（无文字层）跳过并计数提示；旧版 doc、xls、ppt 暂不解析 | 已验收（Rust 测试 + 真实工作区 + 模拟 IPC）· `src-tauri/src/extract.rs`、`textindex.rs`、`workspace.rs` 的 `index_workspace`/`search_workspace`，`editor/src/sidebar/searchIndex.ts`、`SearchView.tsx` |
| DC-060 | 大工作区（网络共享、数万文件）可打开与搜索 | 打开文件夹时目录树有读取预算（条目数与时间），预算内读完保持原有行为（只显示含 Markdown 的文件夹）；超出预算自动改为按需加载：只读顶层，展开哪个文件夹才读哪个，并说明；逐项读取不再为每个文件额外访问网络；搜索遇到大工作区时在后台扫描文件列表并显示进度，之后搜索使用缓存列表而不是每次重新遍历；大工作区不自动对 Word、Excel、PowerPoint、PDF 和 Markdown 建立正文索引，提供手动建立的按钮；大工作区里 txt、csv、代码等其他纯文本只能按文件名搜索 | 已验收（Rust 测试 + 真实网络共享 + 模拟 IPC）· `src-tauri/src/workspace.rs` 的 `list_tree`/`list_dir`/`walk_files`/`ensure_scan`、`textindex.rs` 的 `FileRec`/`ScanResult`，`editor/src/sidebar/FileTree.tsx`、`SearchView.tsx`、`searchIndex.ts` |
| DC-061 | 科研配图重做 | 设置入口读取报告并生成带锚点和取证范围的图位计划，按图并行生成和校验组件树；浏览器按版心和印刷字号排版、检查版面并输出高分辨率 PNG；用户逐张预览、改字、调整版式、重生成和选择回插，审核清单记录失败或跳过项；七张参考图的分区、流向和版式在样张、生成提示词和版式选项中一一对应，六阶段保留单排及局部判断回线 | 已实现 · `core/src/documentcraft/figure_workflow.py`、`figure_skill.md`、`illustration.py`、`editor/src/features/figures/`、`FigureSettings.tsx`；上一版真实报告回插 23 张，WPS 图题同页；本轮七种版式修订未测试 |
| DC-064 | 文件树右键菜单 | 在文件树的文件和文件夹上右键，菜单含复制、剪切、粘贴（文件夹或空白处）、删除、复制完整文件地址、属性。复制与剪切粘贴到目标文件夹，重名时自动加「- 副本」，不覆盖；剪切的条目置灰；删除前确认并移入回收站，已在页签中打开的文件先关闭（有未保存修改时询问）；复制完整文件地址写入系统剪贴板；（原先「复制与剪切只在应用内记录」「已打开的文件不可剪切移动」两条限制已由 DC-069 解除）属性窗口显示名称、类型、完整路径、大小（文件夹统计内容，条目太多时标注为部分统计）、创建、修改、访问时间和只读状态 | 已验收（模拟 IPC + Rust 单元测试）· `editor/src/sidebar/FileTree.tsx`、`TreeContextMenu.tsx`、`FileProperties.tsx`、`components/PopupMenu.tsx`、`documentActions.ts`、`src-tauri/src/fileops.rs`；浏览器中经模拟 IPC 验证：右键菜单六项（无内容时粘贴置灰）、剪切后条目置灰、粘贴到文件夹时 `move_entry` 的源与目标正确、删除确认框与 `trash_entry` 调用、复制完整文件地址写入剪贴板、属性窗口各项；`fileops.rs` 的 4 个单元测试在 Linux 下独立编译运行通过；未测试：Tauri 完整编译（新增依赖 `trash`）、Windows 回收站与真实文件的复制和移动 |
| DC-065 | 移除最近文件夹 | 状态栏工作区切换菜单的「最近打开」每一项右侧有移除按钮，只把该文件夹从最近列表移除，不动磁盘上的文件夹，不关闭当前已打开的工作区；欢迎页的移除按钮行为一致 | 已验收（模拟 IPC）· `editor/src/components/WorkspaceSwitcher.tsx`、`documentActions.ts` 的 `forgetWorkspace`；浏览器中点移除按钮后，保存的最近列表只剩其余项，且没有触发任何删除、移动、复制命令；未测试：Windows 原生窗口中的实际操作 |
| DC-066 | 搜索结果预览页 | 在搜索结果中左键点击文件，中间文档区弹出预览页，显示识别到了什么：文件名命中显示文件名并高亮，Markdown 标题命中标注标题级别，正文命中显示所在页、段或行及上下文并高亮命中文字；点击某处匹配时定位到对应命中；预览页提供在编辑器或默认应用中打开、关闭（Esc）；双击结果文件仍直接打开。正文由现有提取模块读取（Markdown、txt 等纯文本，Word、Excel、PowerPoint、PDF），扫描件和加密文件说明原因 | 已验收（模拟 IPC + Rust 单元测试）· `editor/src/features/preview/SearchPreview.tsx`、`sidebar/SearchView.tsx`、`src-tauri/src/preview.rs`；浏览器中验证：Markdown 标题命中标注 H2 并加粗、正文多处命中同行高亮、PDF 显示页码、文件名命中显示「文件名」块、点击某处匹配时强调对应块、Esc 只关闭预览保留搜索；`preview.rs` 的 3 个单元测试在 Linux 下独立编译运行通过；调研结论：AnyTXT Searcher 本身是闭源免费软件，没有可采用的源码；GitHub 上的开源替代品 alrece/pivotsearch（Apache-2.0，同为 Tauri 2 + Rust）已分析并采用其做法：①用 chardetng + encoding_rs 识别 GBK、GB18030、Big5、UTF-16 等文本编码（`extract.rs` 的 `decode_text_bytes`，搜索、索引、预览共用，旧版缓存的「不是 UTF-8」错误项自动作废重读），②预览里自动滚动到首个命中并可在命中之间逐个切换；未采用的：Tantivy 倒排索引、jieba 分词、PDFium（现有索引与 `pdf-extract` 能满足当前需求，换引擎改动面过大）；未测试：真实 Word、Excel、PowerPoint、PDF 文件的预览，Tauri 完整编译 |
| DC-067 | Markdown 编辑区排版重做 | 编辑区排版参照思源笔记轻量 Markdown 编辑器所用 Vditor 的 `vditor-reset`：正文 16px、行高 1.625；块元素只留下边距并统一为 16px，标题上方 24px，首块顶格；标题 600 字重、行高 1.25、字号按正文比例 1.75/1.55/1.38/1.25/1.13/1em；列表缩进 2em、嵌套符号依次变化、项间 0.25em，列表项内段落不撑开；引用与提示块为左侧圆角竖条，提示块标题用类型颜色；行内代码与代码块 85% 字号、浅底无边框；表格按内容宽度、过宽横向滚动、表头浅底、隔行浅底；分隔线 2px；已完成任务项置灰划线；Copilot 对话中的 Markdown 块间距收紧为 8px；所有新增设计值为 token，浅色与深色主题各有取值 | 已验收（浏览器样张）· `editor/src/styles/app.css` 的「文档排版」段与 `.dc-chat-markdown` 段、`editor/src/styles/tokens.css` 的 `--dc-font-scale-*`、`--dc-space-block` 等；用真实 `MarkdownEditor` 与 schema 渲染含各级标题、三层嵌套列表、任务项、引用、提示块、代码块、表格、分隔线的样张，在 1280×900 下核对浅色与深色主题：段落行高 26px、段距 16px，列表项内段落无边距，表格按内容宽度且隔行浅底，深色下表头、隔行、代码底色可分。验收中修复两处：标题左侧级别标记「H1」被折成两行（加 `white-space: nowrap`），表头默认居中改为左对齐。未测试：Tauri 窗口、Copilot 对话中的显示、超宽表格横向滚动 |
| DC-068 | 五彩文档大纲 | 「设置 → 文件」新增「五彩文档大纲」复选框，默认不勾选；勾选后立即弹出配置窗口，启用期间旁边有「配置」按钮可再次打开；配置窗口每行一条规则：色块、HEX（#RRGGBB）、扩展名（逗号分隔，自动补点、转小写），可添加、删除、恢复默认，保存时校验 HEX 与扩展名，取消或 Esc 放弃修改且不关闭设置窗口；默认规则为莫兰迪色：.docx 蓝 `#7B93AC`、.xlsx 绿 `#87A28A`、.pdf 红 `#B97C7C`、.pptx 与 .ppt 橙 `#C89A73`；启用后目录树中命中规则的文件图标和名称按颜色显示（多条命中取最长扩展名），着色的非 Markdown 文件不再置灰；取消勾选只停用着色、保留规则 | 已验收（模拟 IPC）· `editor/src/settings/schema.ts` 的 `colorfulOutline`、`parseExtensions`、`normalizeColorfulOutline`，`styles/tokens.ts` 的 `fileTypeColorDefaults`，`features/settings/ColorfulOutlineSettings.tsx`、`FilesSettings.tsx`、`SettingsModal.tsx`（子窗口 Esc），`sidebar/FileTree.tsx` 的 `fileColorFor`，`styles/app.css`、`tokens.css` 的 `--dc-size-hex-input`；已验收（模拟 IPC）：浏览器加载真实 `App`（vite 6，本机 CPU 不支持 vite 8 的 rolldown 原生模块），勾选后立即弹出含 4 条默认规则的配置窗口；Esc 只关闭配置窗口；HEX 填 `zz` 保存时提示第 5 条规则格式错误并标红；改为不带 # 的 `a58fb5`、扩展名 `PNG` 后保存为 `#A58FB5`、`.png`；目录树中 `报告.DOCX`（大写）、xlsx、pdf、pptx、ppt、png 按 HEX 着色且不再置灰，`笔记.md` 不变；取消勾选后恢复置灰、5 条规则保留；深色主题下着色清晰可读。未测试：Windows 原生窗口与 WebView2 中的取色器 |
| DC-069 | 文件树系统剪贴板、拖放、重命名、打开本地目录 | ①复制、剪切（右键菜单与 Ctrl+C、Ctrl+X）写入系统剪贴板的文件列表（CF_HDROP + Preferred DropEffect），资源管理器、桌面等其他程序可粘贴，剪切对方按移动处理；资源管理器里复制或剪切的文件，在文件树的文件夹、文件或空白处粘贴（右键菜单或 Ctrl+V）即可放进来，剪切粘贴后清空剪贴板；系统剪贴板不可用时退回应用内粘贴并在状态栏说明；②从资源管理器等外部把文件或文件夹拖进文件树：放到哪个文件夹上就复制到哪个文件夹，放在空白处复制到工作区根目录，拖动经过时高亮目标；③树内左键按住文件或文件夹拖动（移动超过 5 像素开始），放到文件夹上移动，按住 Ctrl 放下为复制，放进自己或子文件夹、移回原文件夹显示「不能放在这里」，Esc 取消，拖动结束不会误触发打开或展开；④右键菜单新增「重命名」（行内输入框，也可按 F2；默认选中不含扩展名的部分，Enter 提交、Esc 取消，名称非法或重名时保持编辑并在状态栏说明，不覆盖）和「打开本地目录」（文件夹直接在资源管理器打开，文件打开所在文件夹并选中，空白处对象是工作区根目录）；⑤移动、重命名涉及已打开的页签时先关闭（有未保存修改时询问），完成后原来显示的文件在新位置重新打开；文件夹改名或移动后其中已展开的子文件夹保持展开；Delete 键删除 | 已实现；已验证：浏览器中经模拟 IPC 验证——菜单八项（粘贴无文件时置灰）、复制写入剪贴板、粘贴外部来源的文件到文件夹并自动展开、真实鼠标拖动移动文件、Ctrl 拖动复制、拖进自己的子文件夹被拒绝且无改动、外部拖入到文件夹与空白处（含高 DPI 坐标换算）及拖到树外被忽略、Ctrl+X 与 Ctrl+V 剪切粘贴并清空剪贴板、剪切条目置灰、F2 重命名与非法名称保持编辑和 Esc 取消、系统剪贴板不可用时的应用内退路、拖动提示条与目标高亮；`fileops.rs` 的重命名与名称校验、`clipboard.rs` 的 DROPFILES 编解码共 8 个新增单元测试在 Linux 下独立编译运行通过，`clipboard.rs` 的 Windows 部分（`clipboard-win` 5.4）已用 `x86_64-pc-windows-gnu` 目标编译检查通过；未测试：Tauri 完整编译、Windows 原生窗口中的真实剪贴板互通（粘贴到资源管理器、从资源管理器粘贴进来）、真实的外部拖入与 Windows 上的 `reveal_item_in_dir`；未做：从文件树拖出到资源管理器或其他程序 · `editor/src/sidebar/FileTree.tsx`、`TreeContextMenu.tsx`、`documentActions.ts`、`backend.ts`、`src-tauri/src/clipboard.rs`、`fileops.rs`、`lib.rs`、`Cargo.toml` |
| DC-070 | 非 Markdown 文件双击打开 | 文件树中 Markdown 仍单击打开、文件夹单击展开；其他文件（docx、xlsx、pdf 等）改为左键双击才用系统默认程序打开，单击只选中；键盘 Enter 与空格行为不变；「设置 → 文件 → 五彩文档大纲」的说明文字去掉默认配色列举，只保留着色与「显示所有文件」的提示；右键菜单打开期间，被右键的文件或文件夹显示与当前文件相同的选中底色，菜单关闭后消失 | 已实现，未测试 · `editor/src/sidebar/FileTree.tsx`、`editor/src/styles/app.css`、`editor/src/features/settings/ColorfulOutlineSettings.tsx` |
| DC-071 | 编辑区排版设置与目录树排序 | ①「设置 → 编辑器」：字体大小（14–22 像素滑块，默认 16）、页面宽度（窄 720 / 标准 920 / 宽 1120 / 铺满，默认标准，原先固定 760）、页边距（小 24 / 中 40 / 大 64，默认中，原先 24；左侧需容纳 H1～H6 标记）、行高（紧凑 / 标准 / 宽松）、字体（无衬线 / 衬线），修改立即生效并保存，设置文件中范围外的取值回退默认；②目录树头部「排序方式」按钮：按名称、修改时间、文件类型（扩展名）排序，可选升序或降序（修改时间显示为「最早在前 / 最近在前」），文件夹始终排在文件前面，设置保存后下次启动沿用，排序只在前端渲染时进行；后端目录节点新增 `modified`（毫秒时间戳）。未做：目录树头部的「着色」快速开关（评估后不单独加侧栏按钮） | 已实现，未测试（TypeScript 类型检查通过；Rust 改动未编译） · `editor/src/features/settings/EditorSettings.tsx`、`SettingsModal.tsx`、`editor/src/settings/schema.ts`、`theme.ts`、`editor/src/styles/tokens.css`、`app.css`、`editor/src/sidebar/sortTree.ts`、`FileTree.tsx`、`editor/src-tauri/src/workspace.rs` |
| DC-072 | 虚拟标题编号 | 左侧栏「大纲」视图过滤栏新增「标题编号」按钮（高亮表示开启）：开启后编辑区 H1～H4 标题前显示 1、1.1、1.1.1、1.1.1.1，编号与标题文字之间空一个字符；H5、H6 不编号；跳级时缺失级别按 1 计；左侧大纲树中每个标题的文字前同步显示同一编号（过滤后编号不变）；编号只是装饰，不写入 Markdown、不进入复制与导出；开关保存在设置 `editor.headingNumbers`，默认关闭，切换立即生效 | 已实现，未测试（本环境无 node_modules，未做类型检查） · `editor/src/editor/headingNumbers.ts`（`computeHeadingLabels` 为编辑区与大纲共用）、`extensions.ts`、`editor/src/sidebar/OutlineView.tsx`（大纲编号 `.dc-outline-number`）、`editor/src/settings/schema.ts`、`editor/src/styles/app.css` |
| DC-073 | 历史 PPT/Word/Excel 媒体压缩 | 左侧功能区新增「压缩文档媒体」按钮，弹出窗口：选择 pptx、docx、xlsx 文件，勾选压缩类型「视频」「图片」（默认全选），点「压缩」后在后台处理，窗口可关闭而任务继续，可取消，显示总进度与逐文件进度。结果写入原文件同目录的「原名_压缩版.后缀」，已存在时自动编号，不覆盖原文件。压缩后图片像素尺寸、视频显示尺寸、旋转、帧数、时长和音轨不变，保留 EXIF、ICC、DPI；压缩不到 5% 的媒体、奇数宽高视频、动画 PNG 和不认识的格式保持原样；除媒体外所有包内条目内容与顺序不变，因此页面内位置、裁剪和动画不受影响 | 已实现 · 命令行已验收（真实 PPT），界面等未测试。实现：`core/src/documentcraft/media_compress.py`（zip 层同名替换：ffmpeg libx264 保持分辨率，Pillow 重编码 JPEG，oxipng 无损优化 PNG，MozJPEG 无损优化）、`docflow compress`、`editor/src/features/compress/`、`src-tauri/src/docflow.rs`（取消时结束整棵进程树）、`scripts/build-sidecar.ps1`（内置 ffmpeg）、核对脚本 `core/tools/verify_office_media.py`。验收：用《高速公路改扩建数智建管关键技术研究-汇报版0730.pptx》（1550 MB，23 个视频、243 张 PNG、16 张 JPEG）在 Linux 沙箱经命令行压缩，用时 12 分钟，输出 741 MB；视频 1064 → 329 MB，PNG 440 → 381 MB，JPEG 38 → 24 MB。核对脚本通过：条目名与顺序一致，非媒体条目哈希一致，python-pptx 形状位置一致；236 张图片像素尺寸、DPI 不变，228 张 PNG 解码像素逐字节相同；20 个视频显示尺寸、旋转、音轨不变，时长偏差不超过 0.05 秒，解码帧数一致。过程中真实文档暴露两个问题并已修复：手机多图 JPEG（MPO）导致整个任务中断，改为显式采样并让单个媒体出错只保留原样；旧版 MPEG-4 视频的空包使按包计数的帧数核对误报，改为按解码帧计数。单元测试 5 项通过（`core/tests/test_media_compress.py`）。未测试：左侧按钮与对话框的实际点击（仅通过 tsc 类型检查）、Rust 取消改动（没有 cargo，未编译）、PyInstaller 打包（oxipng、mozjpeg 与 ffmpeg 的收集）、Windows 路径与随包 ffmpeg、WPS 打开压缩版，以及 PowerPoint 中除第 40 页外的其余页面与视频。人工抽查：用户在 PowerPoint 中打开压缩版，第 40 页（旋转 180° 的 `media5.mov`）播放正常，画面方向与原文件一致。沙箱使用 imageio-ffmpeg 的 GPL 构建，Windows 构建需自备带 libx264 的 ffmpeg.exe。PNG 仅无损优化；有损 PNG 选项在核心中存在，界面未开放 |
| DC-074 | 搜索结果右键菜单 | 在搜索结果的文件行、匹配行上右键，弹出与文件树里右键该文件完全相同的菜单（复制、剪切、粘贴、重命名、删除、复制完整文件地址、打开本地目录、属性），不再出现浏览器默认菜单；结果列表空白处右键对象是工作区根目录；重命名在结果行内用输入框完成，重命名、删除、粘贴后目录树刷新并自动重新搜索；右键的文件行高亮 | 已实现；未测试（本机无 node_modules，未执行类型检查与界面验证） · `editor/src/sidebar/SearchView.tsx`、`FileTree.tsx`（导出 `RenameInput`）、`TreeContextMenu.tsx`、`styles/app.css` |
| DC-075 | 科研配图版面与黑白版优化（DC-061 的版面修订） | 依据 2026-11-22 实跑：规划 26 张、回插 10 张，丢失的 16 张里连线找不到走线空间约 6、文字折行过多约 8、服务返回无效 JSON 2、chain 字段不符 2、引文非原文 1；成图高宽比 1.0–1.3，参考图 0.45–0.65（按参考图 220dpi 折算，标题约 6.5pt、说明约 5.3pt，我们为 9pt 与 8.5pt）。修正：①黑白版用 tokens 的黑白调色盘（白底卡片、浅灰标题栏、近黑边框），不再对彩色做灰度滤镜；②判断仍为菱形，按文字实际高度撑开，文字不再溢出，折行超过 3 行只给版面建议；③标签一行放不下时逐行堆叠；④`fill` 容器默认仍等高撑满，卡片被拉到自然高度 4 倍以上（空盒）时改为自然高度、空隙均匀分配；⑤连线不交叉、不穿卡片，也不做直连兜底：先试把端点提到所在面板边缘，走不通就换走线次序（先走失败的、再反序），再放开指定的出入边（只作建议），仍失败则视为排版失败，让模型重新排列，最多两轮，提示词说明保留关系并把两端放到相邻分区；过短折线段不再出现，连线标签遮挡仍算排版失败；⑥版面建议（高宽比超 0.95、同栏叠超 5 个卡片、卡片留白过大、连线未按指定边出入、判断折行）不阻止出图，在预览里显示并写入审核清单备注，且带建议重排一次（多一次模型调用），新稿更优才替换；失败重排时一并带上建议；⑦没写 `weights` 的行按各面板内并排的组数分配宽度；⑧生成端提示词要求横向 0.45–0.65 版面、卡片只写关键词、判断尽量 10 字内、阶段最多 5 栏，硬性字数上限不变（曾收紧后撤回，因校验失败会丢整张图）；⑨`request_json` 在模型带说明文字时截取首尾大括号再解析，无效 JSON 的提示区分为空、被截断和其他；规格字段不符时指出缺少和多余的字段；⑩回插时在资源目录写出 `figure-N.json`（规格），便于复现，未通过的候选不保存规格；箭头尺寸和线宽与参考图量得一致，保持原值；⑪箭头小钩（用户截图，旧版输出）：根因是面板之间只有 5pt 间距，容不下箭头；现在有连线跨越其子块的纵向容器，子块间距加宽到 `linkGap`（9pt），走线上，相对两边间距放不下一次折线时即使指定了出入点位置也走直线，折线最后一段短于 `linkTail` 时视为不可用，两端只差几像素时画直线；⑫导出 PNG 前量出图在栅格化时重新排版的高度，比页面测得的高 2 像素以上（底部会被裁，连线也会错位，2026-11-22 实跑 figure-7 底部卡片被切）就视为排版失败，错误带进两轮重排；⑬卡片自然高度改为取文字本身的高度（带标签的卡片原先把被拉高的文字容器当成自然高度，从未被判为空盒），并新增空白超过 150pt 且达自然高度 2 倍也视为空盒，单卡阶段栏不再被邻栏拉成大空盒；⑭用 `links` 连接同一行相邻栏（阶段栏之间的流程箭头）时该行间距加宽到 `linkGap`，连线标签落在整条折线中心在最长一段上的投影，不再偏向一端压到相邻面板边框；⑮生成稿里的半句文字（以「的/经/及/和/并/与/由/对」等结尾，或以「的/及/和/等/并/后方」等开头，如「属于外部服务的」「后方可外发」）首次校验时退回重写，重试后仍有则接受，用户手工修改和回插不检查；提示词同步要求摘完整短语；⑯模型返回的 JSON 整段解析失败后，除截取首尾大括号外再修复两类常见错误（字符串里未转义的英文双引号、末尾多余逗号），仍失败时报错带出错位置和附近文字（原先只有字数，看不出错在哪），该文字也进入模型重试的 `validation_error` 反馈；⑰视觉复核的修订稿校验不过（文字不是原文逐字、字段不符、JSON 无效）时带着原因让复核模型改一次，再失败才放弃并保留当前预览（原先 16 张里 13 张直接放弃），每张图最坏多一次复核调用；提示词说明 `validation_error` 的含义 | 已实现 · `editor/src/styles/tokens.ts`、`figures/FigureView.tsx`、`figureStyle.ts`、`links.ts`、`workflow.tsx`、`settings/FigureSettings.tsx`、`core/src/documentcraft/figure_workflow.py`、`ai.py`、`illustration.py`、`figure_skill.md`。已在浏览器里用仿实跑的规格复现（含强制出入边的连线放开后走通）并与改动前的 7 张样张对照（`06-stages` 第 3 阶段因卡片被拉得过高改为自然高度，`05-progress` 因栏宽按内容分配更宽松）；JSON 截取与字段提示用脚本核对；未接真实模型，以上修正能挽回多少张图未测试，换次序走线只有逻辑核对、没有构造出次序决定成败的样例，模型重新排列未测试，每张图最坏多两次生成调用；字号是否新增更小一档待定；视觉复核失败的 5 次多为服务返回无效 JSON，原因未查清；⑪ 用截图（来自旧版输出）转写成的规格复现并核对，7 张样张高度不变，未在新版真实运行中核对；⑫–⑮ 在浏览器里用 2026-11-22 实跑留下的 16 份 figure JSON 复现：⑫ 在 Linux 字体下复现不出被裁，用强制页面测高偏低的办法验证检测会报错、正常图不误报，Windows 上的真实效果未测试；⑬⑭ 对照改动前，样张报告不变，9 份真实规格中 figure-3 单卡栏缩为自然高度，figure-14 高度 251→265pt，figure-7 等其余不变；⑮ 判断函数对 16 份规格约 800 条文字命中 10 条，均为半句，Python 侧完整校验流程因环境缺 `docx` 未运行；以上均未接真实模型；⑯⑰ 在隔离环境里用桩模型验证：英文引号、末尾逗号、前后说明文字、字符串内换行的 JSON 均能解析，复核先错后对能恢复并把原因带给模型，连错两次抛出、一次通过只调用一次；真实模型返回的无效 JSON 是否属于这两类未验证（运行里没有保存原始返回，原因只是推测） |
| DC-076 | 科研配图后台处理 | 沿用 DC-035、DC-061 的流程，把分析、排版和视觉复核改为后台任务（做法同 DC-073 的压缩）：①确认外发并保存文档后开始，关闭设置窗口不会中断；②重新打开「设置 → 科研流程图」能看到当前进度和已完成的预览；③窗口关闭时，ribbon 的「设置」按钮显示「科研配图进行中 已完成/总数」，规划阶段只显示「规划中」；④「取消」会结束所有进行中的 sidecar 进程并停止排版队列，显示「已取消」且不写任何文件；⑤完成后状态栏提示可回插的图数，并说明在「设置 → 科研流程图」查看；⑥已有任务时不能再启动新的分析；⑦开始时固定风格、复核开关、模型和连接，运行中改设置不影响本次任务；外发确认和文档保存仍在前台完成 | 已实现 · `editor/src/features/figures/figureStore.ts`、`figures/workflow.tsx`、`settings/FigureSettings.tsx`、`App.tsx`；用模拟后端核对了卸载组件不中断、进度递增、取消传给所有任务、取消后不再写入；规划阶段是一次 sidecar 请求，没有进度事件，只能显示「规划中」；未在 Windows 应用里测试，未接真实模型 |
| DC-077 | 大纲按级折叠（DC-057 的扩展） | 大纲头部新增「折叠到级别」菜单，列出「只留一级标题」「只留到二级标题」「只留到三级标题」并标出快捷键；对应快捷键默认 `Ctrl+Alt+1`、`Ctrl+Alt+2`、`Ctrl+Alt+3`，可在「设置 → 快捷键」修改，全局生效，触发时侧栏自动切到大纲视图；快捷键在捕获阶段分发，因此 `Ctrl+Alt+1～3` 会盖掉 TipTap 自带的 `Mod-Alt-1～3` 设标题（`Ctrl+1～6` 不受影响）。「只留到 N 级」指级别不小于 N 且带子标题的标题收起，其余展开；跳级文档（如 H1 下直接是 H3）中被跳过的深层标题仍会显示，因为大纲是树形、不能只隐藏部分子节点。折叠状态由大纲组件移到应用状态（`outlineCollapsed`），切换文档时清空 | 已实现；浏览器（模拟 IPC）手动检查通过：`Ctrl+Alt+2` 后大纲只剩一、二级且二级带 ▸，侧栏自动切到大纲，未做原生窗口验收 · `editor/src/sidebar/OutlineView.tsx`、`editor/src/store.ts`、`editor/src/settings/schema.ts`、`editor/src/settings/useHotkeys.ts` |
| DC-078 | 正文标题收拢 | 编辑区每个顶层标题文字末尾有收拢按钮（引用、列表里的标题不提供），悬停显示，已收拢时常显；点击后该标题下直到下一个同级或更高级标题之前的内容隐藏，标题自身与其编号变浅灰；再点展开。收拢只是视图状态：不改文档、不进撤销栈、不写入 Markdown；编辑时位置随文档映射，标题被删除则丢弃。光标或选区进入被隐藏区域时（大纲点击、搜索定位、批注定位、方向键）自动展开对应标题；收拢时若光标在范围内则移到标题末尾。收拢状态随各页签的编辑状态保存和恢复；关闭页签后重新打开则不保留 | 已实现；浏览器（模拟 IPC）手动检查通过：收拢整节隐藏、标题与按钮变灰、点大纲里被收拢的标题自动展开、收拢不使文档变为未保存，未做原生窗口验收 · `editor/src/editor/headingFold.ts`、`extensions.ts`、`editor/src/styles/app.css`、`tokens.css`（`--dc-color-heading-folded`） |
| DC-079 | 图片路径浮窗 | 在编辑区点击图片，图片下方弹出浮窗，显示 Markdown 中的原路径与解析后的绝对路径（网络地址只显示地址）；提供「复制路径」「打开所在文件夹」（网络地址不提供后者）；找不到的图片同样显示路径便于排查；按 Esc、点击浮窗外、编辑区滚动、文档内容变化或切换文档时关闭，不影响图片拖拽。图片文件重命名与引用同步见 DC-085；任意编辑图片地址留待后续 | 已实现；浏览器（模拟 IPC）手动检查通过：缺图显示相对路径、本地位置和提示且「打开所在文件夹」置灰，内嵌图只显示复制，Esc 关闭，未做原生窗口验收（复制到剪贴板与资源管理器定位依赖 Tauri 原生接口，未试） · `editor/src/editor/ImagePathPopover.tsx`、`MarkdownEditor.tsx`、`assets.ts`、`editor/src/store.ts` |
| DC-080 | 编辑区表格横向滚动 | 列多或内容长的表格不再被压成窄列逐字折行，而是保持列的最小宽度并在表格内出现横向滚动条；列最小宽度为令牌 `--dc-size-table-col-min`。原因：此前 `word-break: break-word` 把单元格最小宽度压到一个字符，表格永远不会超出版心，滚动条不出现 | 已实现；浏览器手动检查通过：9 列长文本表格在 697 像素版心内 scrollWidth 995 出现横向滚动条，旧样式下 scrollWidth 等于 clientWidth（697）无法滚动 · `editor/src/styles/app.css`、`tokens.css` |
| DC-082 | 定位当前文档 | 文件树头部新增「定位当前文件」按钮；点击展开当前活跃文档的各级父文件夹并滚动到文件行，支持按需加载；文档位于其他工作区时切换到其所在目录；无文档时按钮置灰 | 已实现，未测试（用户未要求） · Must；`editor/src/sidebar/FileTree.tsx`、`editor/src/styles/app.css`、`tokens.css`；按路径逐级读取，切换文档或工作区后停止旧定位；隐藏目录、文件已不存在或目录列表被截断而未包含目标时提示原因，窄侧栏工具栏可换行 |
| DC-083 | 当前文档与选区字数 | 整个窗口右下角显示活跃 Markdown 正文与选区字数；编辑、撤销、选区变化、切换页签后同步更新；统计文本中的非空白 Unicode 字符（含标点），不计 Markdown 格式标记、图片和只读原子节点；全文和选区达到 1 万字时按「万＋余数」显示（如 254032 → 25万4032、10000 → 1万），不足 1 万直接显示整数；未打开文档时隐藏 | 已实现，未测试（用户未要求） · Must；`editor/src/editor/wordCount.ts`、`MarkdownEditor.tsx`、`editorHandle.ts`、`editor/src/store.ts`、`components/WordCountStatus.tsx`、`App.tsx`、`styles/app.css`；缓存未改变节点的字数，表格多单元格选区逐段统计，使用已有设计令牌 |
| DC-084 | Markdown 转 Word 表格所有框线 | 样式模板与完整模板模式导出的 Markdown 表格均显示全部外框及内部横竖线，采用黑色 0.5 磅单实线；覆盖生成表格及单元格的无边框设置，完整模板原有表格保持原样 | 已实现并打包 0.4.5，未测试（用户未要求） · Must；`core/src/documentcraft/templates.py` 的 `apply_generated_table_borders`，在 `apply_template_styles` 中对生成内容统一处理；表格级和单元格级显式边框覆盖无框线，保存分支同步生效 |
| DC-085 | 图片重命名并保持工作区引用 | 点击图片后的路径浮窗提供重命名，保留图片扩展名，重名与非法名称拒绝；实际修改 assets 内图片文件名，并同步整个工作区 Markdown 中的行内与引用式图片地址，以及已打开页签中的引用；保留其他未保存修改；涉及回写的文件发生外部变更时中止；写入失败时恢复并报告恢复异常；界面设计值统一引用设计令牌 | 已实现并打包 0.4.5，未测试（用户未要求） · Must；`editor/src/editor/ImagePathPopover.tsx`、`imageReferences.ts`、`documentActions.ts`、`src-tauri/src/image_rename.rs`；支持行内图片、引用定义及链接的局部改写，保留其他原文；更新页签现场并保留未保存修改，撤销/重做时纠正旧地址；同名拒绝覆盖，独占句柄核对原文，失败时恢复并列出恢复异常 |
| DC-086 | 当前 Markdown 文档内搜索与定位 | 焦点在编辑区时 Ctrl+F 打开文档顶部搜索栏，按正文纯文本不区分大小写搜索；覆盖标题、段落、列表、表格、代码块及跨格式边界的文字；显示当前/总命中数，高亮并定位命中，Enter/F3 下一处、Shift+Enter/Shift+F3 上一处，首尾循环，Esc 或关闭按钮收起并返回编辑；定位被收拢章节时展开；切换页签后按当前文档更新，搜索不改内容或未保存状态；焦点在侧栏等区域时保留工作区搜索 | 已实现并打包 0.4.5，未测试（用户未要求） · Must；`editor/src/editor/documentSearch.ts`、`DocumentSearchBar.tsx`、`MarkdownEditor.tsx`、`extensions.ts`、`editor/src/settings/useHotkeys.ts`、`schema.ts`、`styles/tokens.css`、`app.css`；按编辑器文本位置搜索，跨加粗等格式匹配，选区定位触发章节展开；使用装饰而非修改正文，全部命中均可定位，同时高亮当前附近最多 2000 处以控制长文档 DOM 数量 |
| DC-087 | 旧稿单页预览提速（单页迷你稿 + 缓存） | 搜索历史 PPTX 后预览某一页时，不再要求演示软件打开整份旧稿：先把目标页及其关系闭包（版式、母版、主题、媒体、图表、嵌入数据）复制成只含一页的迷你稿，再渲染该迷你稿；迷你稿按源文件路径与修订（修改时间:大小）缓存在应用数据目录，上限 256 MB，超限按最近使用淘汰；源稿变动、抽页失败或迷你稿渲染失败时自动回退整份打开；预览引擎可切回旧路径用于对比与回滚。不修改源文件，不向工作区写入任何内容 | 已实现并命令行实测，前端已接页图缓存但搜索结果预览未在界面点验 · `core/src/documentcraft/deck_minideck.py`、`deck_preview.py` 的 `cached_minideck`/`_render_slide_via_minideck`/`preview_deck_slide(engine)`、`cli.py` 的 `deck-preview --engine`、`core/tests/test_deck_minideck.py`、`core/tools/compare_minideck_render.py`、`core/tools/measure_deck_preview.py`、`editor/src/features/deck/deckCache.ts`、`deckSource.ts`；实测见下方 2026-11-29 小节 |
| DC-088 | 旧稿整册结构扫描 | 不启动演示软件即可读出一份 PPTX 的整册结构：页序、稳定页 ID、每页标题、正文摘要（每页最多 4000 字）与文字/图片/表格/图表/组合对象计数；缺部件的页记为空页而不中断整册扫描；返回源文件修订，供前端判断缓存是否失效 | 已实现并命令行实测 · `core/src/documentcraft/deck_scan.py`、`cli.py` 的 `deck-scan`、`core/tests/test_deck_scan.py`、`editor/src/features/deck/deckScan.ts` |
| DC-089 | 旧稿整册页图批量导出 | 一个进程、一次打开稿件连续导出整册或指定页的页面图，逐页推送进度事件；只尝试自身创建的演示软件实例；源稿在导出期间变动则中止并报告；缺页在结果中列出 | 已实现并命令行实测 · `core/src/documentcraft/deck_render.py`、`cli.py` 的 `deck-render --slides --engine`、`editor/src/features/deck/deckScan.ts` 的 `renderDeckPages` |
| DC-090 | 整册草稿与组汇报工作台 | 一册汇报存成工作区里的单个 `.dcdeck` 文本文件（UTF-8 JSON，`schemaVersion: 2`），记录整册标题、页序、每页标题/说明/演讲者备注与元素；元素分四类来源：旧稿素材（记录来源文件、页 ID、对象 ID、指纹与在源页中的位置）、新写文字、待补版位（版位说明 + 期望内容）、AI 结果。工作台提供页列表（新增、复制、删除、上下移动）、画布编辑（拖动、拖动缩放、吸附参考线、方向键微调）、本页与元素检查栏、撤销重做与保存；旧版 localStorage 单页草稿可一次性导入为整册并保留原数据；`.dcdeck` 在文件树与打开动作里直接进工作台，不占 Markdown 页签 | 已实现并界面实测（新建整册、加标题/正文/版位、保存、撤销栏、整册预览）；2026-11-29 追加：工作台挂进文档主区（不再遮挡左侧文件树与大纲），画布拖拽改为窗口级指针监听、整页大小与自动排版元素可拖动、方向键微调、控制柄命中区按屏幕像素补偿 · `editor/src/features/deck/deckModel.ts`、`deckFile.ts`、`deckStore.ts`、`DeckWorkbench.tsx`、`DeckPageCanvas.tsx`、`DeckDraftDialog.tsx`（保留为旧版回滚入口）、`editor/src/App.tsx`、`documentActions.ts`、`styles/tokens.css`、`deck.css` |
| DC-091 | 旧稿内容三种使用方式 | 从搜索结果预览页取用旧稿对象时：①原位加入——按对象在源页中的相对位置等比居中落到目标页，之后可在画布上继续微调；②画布式排版——画布上直接拖到指定位置并缩放吸附，坐标以 EMU 落在草稿里，导出时按该坐标写入；③版位 + 说明交 AI——先在画布上留出版位并写一句「这里要写什么」与期望内容，再由「设置 → AI 连接」里配置的 AI 补全，结果按版位坐标写成可编辑对象。三种方式可在一册内混用；外发前弹确认框说明会发送哪些页面信息 | 已实现（①②界面与导出均已实测；③已用真实 AI 账号跑通并分块落位）；2026-11-29 追加：旧稿入口常显并升为主按钮，工作台内可直接「从旧稿加入」，弹层改为左侧页大纲 + 右侧预览与对象清单 · `editor/src/features/deck/useDeckSourcePicker.ts`、`DeckSourcePreview.tsx`、`deckModel.ts` 的 `sourceElementFromAsset`/`inplaceFrame`、`DeckPageCanvas.tsx`、`deckAi.ts`、`DeckWorkbench.tsx` |
| DC-092 | 整册 PPTX 导出与整册 HTML 预览 | 整册草稿按每页元素坐标导出成一份多页 PPTX：旧稿素材经迷你稿从源稿复制原生对象，新写文字与 AI 内容写成可编辑文本框/真表格，待补而未补的版位不导出，演讲者备注写入备注页；只用模板副本的母版与主题，源文件不被修改，拒绝覆盖已有文件，导出后核对页数与每页对象。同时提供应用内整册预览：按页序渲染全部页面，旧稿页用源页图裁切显示，新写与 AI 页直接渲染 DOM | 已实现并界面实测（GUI 导出 5 页成功、WPS 引擎；应用内整册预览已目视核对） · `core/src/documentcraft/deck_book.py`、`cli.py` 的 `deck-export`（整册载荷）、`core/tests/test_deck_book.py`、`editor/src/features/deck/useDeckBookExport.ts`、`DeckBookPreview.tsx` |
| DC-093 | AI 文本清洗与版位补全接口 | AI 写进幻灯片的文字必须是可直接上版的内容：Markdown 记号（`**`、`#`、`-` 等）、代码围栏、HTML、Markdown 表格、链接语法与 `\\.` 转义一律去掉；模型自称「根据您提供的指令」「以下是示例框架」「我为您整理了」「版式建议」「如需调整请告知」这类说明性句子整句删除，整块都是这类句子时丢弃该块并记下原因；占位词（`XX`、`某某`、【…】）不删，但要在界面与导出时告警；要点按句截断预算内、去句尾标点。提示词、JSON 容错与清洗只在 docflow 一侧实现（`docflow deck-fill`），前端不再各写一份 | 已实现并命令行实测 · `core/src/documentcraft/deck_text.py`、`deck_fill.py`、`cli.py` 的 `deck-fill`、`core/tests/test_deck_text.py`（夹具 `fixtures/deck_text_cases.json`）、`core/tests/test_deck_fill.py`、`editor/src/features/deck/deckAi.ts` |
| DC-094 | AI 版位分块落位与字号一致 | 一个版位不再等于一个文本框：AI 返回的内容按块（标题 / 要点 / 段落 / 表格 / 提示框）拆成多个元素，每块的字号、行距、矩形都在 `docflow deck-fill` 里算好并写进草稿（schemaVersion 3 的 `part` 与 `style{fontPt,bold,lineSpacing}`），画布按同一套字号渲染，导出只用 `_fit_text` 守门（低于 14 pt 才缩，容差 2%）。排版口径：单倍行距 = 字号 × 1.2，行距倍数 1.35，块间距为页高 2%，最宽字宽按 CJK 1 em / 拉丁 0.55 em 估算；放不下时不静默截断，标 `overflow` 并在界面提示。验收：单页三块导出后字号与草稿计划完全一致（2800/2000/2000），块矩形与计划差 ≤127 EMU（1/100 pt），要点 4 条为真项目符号（`a:buChar`）而非自动编号，页面无重叠、无裁切。 | Must · 已实现并实测，详见下方 2026-11-29 小节 |
| DC-095 | 图片版位与旧稿入口修正 | 版位的期望内容增加「图片」：AI 只给一句图意与图注，图片文件由用户在本机挑选（`importImage` 复制进草稿同目录的 `assets/`，路径以相对路径记在草稿里）。导出时按图片像素比例等比摆放（`contain` 完整显示、`cover` 铺满裁切），底层是原生 `AddPicture`，图注以 12 pt 文本框排在图片下方；没选图时只写图注并在结果里告警。同时修正旧稿入口：整册没打开时，搜索结果预览页也常显「打开或新建整册」主按钮；画布裁切改按源矩形计算（换页面尺寸不再错位）；换模板时先取旧尺寸再按两轴比例换算已排好的元素；粘贴对象先解 `LockAspectRatio` 再按草稿宽高摆放。验收：一页含标题 + AI 图片（相对路径）+ 图注的草稿导出成功，`ppt/media/image1.png` 与 `p:pic` 一一对应，`a:off/a:ext` 按 contain 居中，图注 1200 字号；渲染成 PNG 目视无裁切、无错位。 | Must · 已实现并命令行实测，详见下方 2026-11-29 小节 |
| DC-097 | 旧稿视频素材原位复用 | 旧稿里的视频对象（`p:pic` 内含 `<a:videoFile>` 与 `<p14:media>`）此前被 `_shape_kind` 判为未知种类而完全不进素材清单。现在按封面形状识别为「视频」：出现在搜索结果预览的元素清单、`deck-scan` 的逐页计数与「从旧稿加入」的对象清单里，并可与其他对象一样按原位或画布式加入整册；导出仍是 COM 原生复制粘贴，视频与媒体部件一并带进目标稿。验收：样例稿第 266 页清单出现「视频 5 视频3_3-18s」，单页导出后 `ppt/media/media1.mp4` 存在、`slide1.xml` 里 `videoFile` 与 `p14:media` 各 1 处；迷你稿体积 2.05 MB（第 288 页 16.3 MB），远小于 195 MB 源稿 | Must · 已实现并命令行实测 · `core/src/documentcraft/deck_preview.py` 的 `_shape_kind`/`SHAPE_LABELS`、`deck_scan.py` 的 `counts`、`core/tests/test_deck_office.py` 的 `DeckMediaAssetTest`、`editor/src/features/deck/deckSource.ts` 的 `DECK_ASSET_LABELS` |
| DC-098 | 版位配图生成 | 版位期望内容含「图片」时，除自行挑选图片外，可点「AI 生成图片」由配置的模型出图：`docflow deck-image` 用 `设置 → AI 连接` 里的生图模型与尺寸 POST `{端点}/images/generations`，提示词只含页标题、画面要求、图注与固定风格（不外发旧稿内容、页图、其他页与备注），返回的 `b64_json` 或 `https` 链接按文件头校验格式后写到草稿同目录的 `assets/ai-<元素>-<时间戳>-<哈希>.png`（不覆盖），失败保留图注并告警。端点没有生图接口时（404/405）退回本地示意图：先请对话模型给出节点与连线，模型答不出就按版位说明的分句画成链式示意图，仍在本地用 Pillow 渲染，不外发图片请求。设置页新增「生图模型」「生图尺寸」，`docflow deck-image-probe` 可检测端点是否支持生图 | Must · 已实现；生图接口本机端点不支持，本地示意图兜底已实测出图（1576×160、三节点链） · `core/src/documentcraft/ai_image.py`、`cli.py` 的 `deck-image`/`deck-image-probe`、`editor_api.py` 的 `ai_status`/`save_ai_settings`、`core/tests/test_ai_image.py`、`editor/src/features/settings/AIConnectionSettings.tsx`、`editor/src/features/deck/deckAi.ts`、`DeckWorkbench.tsx` 的 `AiInspector`、`deckModel.ts` 的 `DeckAiImage.origin` |
| DC-019 | 按页组汇报（Markdown 与历史 PPT 素材 → PPTX） | 搜索历史 PPTX，结果显示文件名、第 N 页、页标题及命中片段；按需预览当前页并点选素材，可将多份旧稿的图片、文字、表格或标明为图片的区域快照与新写的内容放入同一张单位模板页；也可整页沿用，或以旧页为底替换单个素材并沿用其位置；可调整页序，显示引用待确认与导出进度。引用保存来源文件、幻灯片 ID、形状 ID（适用时）和内容指纹，旧稿变动后复核，歧义交由用户确认。生成独立 PPTX，保护已有定稿；WPS 打开无需修复，新页文字与表格可编辑，备注进入演讲者备注区，旧页的背景、母版和复杂对象按所选复用方式验收 | Must · 单页导出已用真实单位模板在 WPS 实机验收；多页与整页复用开发中，详见下方 DC-019 交接记录 |

## Should

| ID | 功能 | 验收条件 | 状态与实现 |
| --- | --- | --- | --- |
| DC-062 | 科研配图分阶段模型与视觉复核 | 规划、单图和视觉复核可使用同一连接下的不同模型；视觉复核默认关闭，开启后最多两轮，修订失败可保留原预览 | 已实现 · `figure_workflow.py`、`ai.py`、`siwc.py`、`editor/src/features/figures/workflow.tsx`、`FigureSettings.tsx`；模拟接口核对了视觉复核的图片和取证载荷，真实模型未测试 |
| DC-063 | 自动检查与更新 | 启动时与之后每 6 小时检查本仓库 GitHub 最新正式 Release（预发布不拉取），间隔以上次检查时间计算，重启不重复请求；发现新版本后默认自动下载，状态栏右侧提示，由用户点击「重启并安装」，不自动关闭程序；「设置 → 关于与更新」显示当前版本、上次检查时间，可手动检查，可分别关闭自动检查与自动下载，显示新版本说明与下载进度；安装包经 minisign 签名校验；有未保存页签时先询问，有 docflow 任务时拒绝安装；网络失败只在设置页显示，下个周期重试；开发模式不自动检查 | 已实现并已发布 0.3.0（待 0.3.1 验证完整更新流程）· `editor/src/features/updater/`、`settings/schema.ts` 的 `update`、`src-tauri/src/docflow.rs` 的 `docflow_active`、`tauri.conf.json` 的 `plugins.updater`、`scripts/publish-release.ps1`、`scripts/build-release.ps1`；已核对：仓库已公开；MSVC 工具链编译通过并生成签名安装包；`v0.3.0` Release 已发布，匿名访问 `releases/latest/download/latest.json` 返回 200 且内容与本地一致，签名密钥 ID 与配置的公钥一致（4A7445FF4D67F92A）。未验证：在已安装的 0.3.0 上检查、下载并安装更新的完整流程（需要发布更高版本 0.3.1 后实测）；0.2.9 及更早的安装没有更新功能，必须手动安装一次 |
| DC-005 | 预检查和机器可读结果 | 报告模板锚点异常、缺失图片和转换错误，提供 JSON 输出 | 已实现 · `--check`、`--json`；图像支持本地文件 |
| DC-006 | 完整模板目录更新 | 请求编辑器在打开时更新域 | 已实现 · 写入 `w:updateFields`，实际更新取决于 Word/WPS |
| DC-013 | 脚注资源保真 | 两种模板模式保留脚注、外部链接和本地图像，脚注引用指向输出包内正确的资源 | 样例已验收 · `core/src/documentcraft/templates.py` |
| DC-052 | 非 Markdown 文件用默认应用打开 | 开启「显示所有文件」后，点击置灰的非 Markdown 文件用系统默认应用打开；可执行文件和脚本不直接运行，只提示 | 已验收（模拟 IPC + Rust 测试）· `sidebar/FileTree.tsx` → `documentActions.ts` 的 `openWithSystem` → `lib.rs` 的 `open_path`（`BLOCKED_OPEN_EXTENSIONS`） |

## Could

| ID | 功能 | 验收条件 | 状态与实现 |
| --- | --- | --- | --- |
| DC-007 | 模板样式诊断与布局质检 | 报告缺失的语义样式和特殊对象，提供版式保真记录 | 待排期 |
| DC-039 | 编辑器源码模式 | 在所见即所得与 Markdown 源码之间切换 | 待排期 |

## Won’t

| ID | 功能 | 验收条件 | 状态与实现 |
| --- | --- | --- | --- |
| DC-038 | 编辑器安装包 | Tauri 打包含 `docflow` sidecar 的 Windows 安装包 | 已实现 · 部分验收。`scripts/build-sidecar.ps1` → `out/sidecar/`，`npm run bundle`（`scripts/bundle-editor.ps1`，MSVC 工具链）生成 `DocumentCraft_0.2.8_x64-setup.exe`；见 2026-11-12 打包验收记录 |
| DC-008 | 旧版 DOC 与 WPS COM | 可通过 WPS 对 DOC 模板和输出进行兼容转换 | 后续文档引擎切片 |
| DC-009 | 本地工作台与模板管理 | Vue 3 / Tauri 2 经 FastAPI 调用核心，SQLite 保存任务和模板元数据 | 后续产品切片 |

## DC-019 范围与界面交接

### 范围与优先级

- Must 的验收场景：从旧稿 A 选一张保留裁剪的装置图，从旧稿 B 取一张表，加上 Markdown 新结论，按单位模板导出。WPS 中可以改表格和结论。另用旧页验证替换一张图并保留其余排版，整页沿用则核对背景、母版、备注和动画。
- 旧文字复用属于 Must。当前页可点选原文本框，取内容到 Markdown 时保留文字和段落，带格式加入时保留为可在 WPS 编辑的原生文本对象。新页可混排两种文字和既有素材。入口位于 `DeckSourcePreview.tsx`，文本选择及追加由 `useDeckSourcePicker.ts`、`deckDraft.ts` 处理。`deck_preview.py` 提取文字并定位源版式占位符，`deck_parts.py` 将原生文字对象带到新页，保留显式文字格式并解析可继承的源样式。代码已接入，待实机试用。
- Should：历史库缩略图浏览、预览缓存与导出时可选 DC-073 媒体压缩。当前选中页的预览与素材点选属于 Must。
- Could：保存手调坐标、保留手调结果的增量生成、溢出检查和少量画布操作。首版在 WPS 精修交付稿。

### 界面与实现位置

- 界面入口：左侧功能区「组汇报」打开当前新页草稿；工作区 SearchView 的 PPTX 正文命中直接打开旧页预览，显示文件名、页码、页标题和命中片段。可预览、点选素材、加入当前新页、查看来源页及移除素材。草稿窗口新增单位 PPTX 模板选择与「导出 PPTX」入口，显示核对来源、套模板、逐项复制、保存与检查的进度。
- UI 交接：`editor/src/features/deck/DeckSourcePreview.tsx` 承载旧页预览，`DeckSlideView.tsx` 渲染选区和可键盘操作的素材清单，`DeckDraftDialog.tsx` 复用 Dialog 和 PopupMenu。局部样式在 `deck.css`，设计值复用现有令牌。搜索入口沿用 `editor/src/sidebar/SearchView.tsx`，`editor/src/App.tsx` 连接功能区和预览入口。展示通过 props 或 hooks 取数据，新增设计值仍统一在 `tokens.css` 与 `tokens.ts` 定义。
- 逐页搜索基础：`editor/src-tauri/src/extract.rs` 按主文稿页序读取幻灯片 XML，提取页 ID、标题和正文。`textindex.rs` 使旧 PPTX 缓存按新格式重建，并允许超过 200 MB 的 PPTX 参与索引。`workspace.rs` 与 `editor/src/backend.ts` 为搜索结果提供结构化的页码、ID 和标题。
- 选材逻辑：`docflow deck-preview` 调用 `core/src/documentcraft/deck_preview.py` 按源页 ID 读取对象与指纹，再只读调用 WPS 或 PowerPoint 的单页 PNG 导出。没有原页图像时仍可选取清单对象。首次渲染可能需要演示软件后台打开大稿，时耗和内存待实测。
- 草稿数据由 `editor/src/features/deck/deckDraft.ts` 按工作区保存，包括选定的模板；`deckSource.ts` 负责预览与演示软件任务排队，`useDeckSourcePicker.ts` 负责选中、去重及引用变动提示。`useDeckExport.ts` 负责文件对话框、sidecar 调用和导出状态，`DeckDraftDialog.tsx` 通过该 hook 展示。
- 单页导出：`docflow deck-export` → `core/src/documentcraft/deck_export.py`。按源页 ID、形状 ID 和指纹复核引用，用 WPS 或 PowerPoint 在单位模板副本上生成单页。Pandoc 将 Markdown 正文转换为可编辑的文本。兼容缺少占位符的版式，在当前版式内补原生文本框。仅清理副本母版中与新标题冲突的示例标题，宽表格占用整行，按位置缩放表格网格、单元格文字和图表文字。
- 素材封装：`core/src/documentcraft/deck_parts.py` 按关系流式迁移原生图片、图表、内嵌工作簿、表格及兼容组合，生成独立对象 ID 和包内关系。WPS 生成模板页，无须通过系统剪贴板复制旧表，也无须用 WPS 打开旧素材文件。`deck_chart.py` 仅在数据唯一匹配时把固定数值系列绑定至同值的内嵌工作簿区域。导出核对版式、原生对象和工作簿，保护已有文件。

### 验收与待验证

- 2026-11-26 实机验收通过。用指定的《高速公路改扩建数智建管关键技术研究-汇报版0730.pptx》（1.55 GB）作单位模板，也从该旧稿第 56 页取图片、第 37 页取 5×8 表格，从《招商积余(001914)投资分析课件.pptx》第 4 页取原生图表，加入两行 Markdown 正文。WPS 演示 12.1.0.29670 打开仅一页，版式为「标题和内容」。在 WPS 中修改内嵌工作簿 B2 和表格左上角，保存并关闭重开，确认图表缓存随工作簿更新、表格保持 5×8 且单元格内容持久化，图片及新页文本均在。对重开页导出 1280×720 PNG，核对标题、图片、图表和整张表格均在页面内。成果在本机 `out/deck-wps-acceptance/`。
- 实测修复：`deck_preview.py` 处理 WPS 按幻灯片 ID 返回空对象，按当前页码回取并核对 ID；原系统剪贴板流程在本机触发 WPS 表格复制及 OLE 崩溃，已由原生对象封装替代。修复自定义版式缺占位符、示例标题重叠和宽表溢出，以及图表固定序列在修改工作簿后不刷新。针对性回归见 `core/tests/test_deck_office.py`，通过 7 项。实机验收覆盖导出 sidecar 和 WPS 编辑重开；桌面入口点击、多页页序、整页复用和以旧页为底替换待后续验收。
- 0730 第 2 页目录回归：同页选取的编号、文字等对象应保留相对位置和比例，跨页素材另行分区；导出页清理未使用的正文与标题占位符。已实现并打包至独立测试版 0.4.5-deck.3。已核对用户导出文件中的散排及残留占位符，修复后未在 WPS 实测。
- 2026-11-28 演示软件进程清理：`deck_preview.py` 的 `is_owned_office_app`、`quit_owned_office_app` 只退出本次新建的隐藏实例（取得时不可见且无打开文稿，退出前再次确认无文稿），用户已打开的 WPS 或 PowerPoint 窗口不退出。单页预览在 WPS 失败转用 PowerPoint 时逐轮清理；`deck_export.py` 生成模板页后同样退出自建实例，释放源稿与模板的文件句柄。已实现，未测试。
- 兼容性验证：用真实大稿中的视频页、图表或 SmartArt 页及多组合形状页比较直接插页与单页缓存。分别记录首次选页、首次导出和再次导出的耗时、峰值内存、缓存占用和最终文件大小，在最终 PPTX 核对文字和图表编辑、动画和视频播放以及版式。另验证对象复制；采用快照时向用户标明以图片插入。用真实单位模板确认适用版式和占位符。

### 本地试用包

- 2026-11-26 Windows x64 本地试用包：DocumentCraft PPT Test 0.4.5-deck.1，独立安装标识 app.documentcraft.editor.ppttest，使用独立应用设置，关闭正式更新端点与更新签名产物。安装包位于 `out/deck-test-build/DocumentCraft-PPT-Test_0.4.5-deck.1_x64-setup.exe`（130.17 MiB）。生产前端、MSVC Release、PyInstaller 和 NSIS 构建通过。解包确认编辑器、内置 Word 模板及最新 sidecar 均在，sidecar 的 SHA-256 与构建产物一致。仅提供本地安装包，本轮未安装或运行功能测试。
- 旧文字复用已打进 Windows x64 本地试用包 0.4.5-deck.2，沿用 PPT 测试版的独立安装标识。安装包位于 `out/deck-test-build/DocumentCraft-PPT-Test_0.4.5-deck.2_x64-setup.exe`（130.50 MiB）。前端类型检查、生产构建、MSVC Release、PyInstaller 和 NSIS 构建通过。解包确认 sidecar 与当前构建副本的 SHA-256 一致，本轮未运行 WPS 或桌面功能测试。

## DC-023 Spike 验收

- 从 worktree 根目录执行以下命令。使用已安装的 Pandoc、本机 WPS 和含 python-docx 1.2.0、pywin32 的 Python 环境。

  ~~~powershell
  $env:PYTHONPATH = (Join-Path (Get-Location) 'src')
  & ../DocumentCraft/.venv/Scripts/python.exe -m spikes.wps_comments --wps
  ~~~

- 样例在 dist/wps-comments-2rsb5hk7。style-review.docx 和 full-review.docx 是直接导出的文件，带 wps-resaved 后缀的是 WPS 编辑后的副本。
- 两种模板都准确批注第二处重复句，选区包含粗体文字。完整模板原有批注保留。WPS 原生批注集合可读可编辑，保存并重开后，两种文件的批注正文、作者和选区经 OOXML 核对。源 Markdown 的 SHA-256 在导出前后相同。
- 本机 WPS 保存完整模板副本时写入空的 docProps/thumbnail.，其内容类型缺失，python-docx 1.2.0 重新读取整个包会报错。WPS 可重开该副本，批注的正文和选区改用直接读取包内 XML 核对。后续若要导入 WPS 编辑后的 DOCX，需要单独处理这个兼容问题。
- 本轮用脚本模拟阅读器提交的选区，覆盖同段普通文字和粗体。交互选区、跨段批注与批注重新定位留待后续验证。

## DC-024 Spike 验收

- 在 Windows WebView2 中打开样例，用 DOM 选区跨过粗体节点，通过阅读页表单保存批注。退出后由另一个进程打开同一文件，SQLite 批注恢复，点击批注可定位到第二处重复句。
- 外部前插段落后，重新读取可定位到原句。复制出两处相同上下文后，批注标记为待重新定位，正文高亮清空。源 Markdown 的 SHA-256 核对通过。
- 本轮覆盖单个 Markdown 文件内的同段选区。目录树和单文件 EXE 打包待后续验证。阅读器到 DOCX 的接线见 DC-025。预览保留基础排版，链接和媒体资源按本轮范围过滤。

以下 Spike 命令依赖已移除的 `reader.py` 与 `spikes/reader_annotations.py`，仅作历史记录，需检出提交 `7688159` 复现。

从 worktree 根目录启动已有批注的验收样例：

~~~powershell
& ../DocumentCraft/.venv/Scripts/python.exe -m pip install --target .venv/reader-deps pywebview==6.2.1
$env:PYTHONPATH = 'src;.venv/reader-deps'
& ../DocumentCraft/.venv/Scripts/python.exe -m spikes.reader_annotations 'dist/reader-spike-ac0cae55/流量试验.md'
~~~

用一个尚不存在的样例目录重跑两阶段验证：

~~~powershell
$sample = 'dist/reader-spike-' + [Guid]::NewGuid().ToString('N')
& ../DocumentCraft/.venv/Scripts/python.exe -m spikes.verify_reader_annotations $sample save
& ../DocumentCraft/.venv/Scripts/python.exe -m spikes.verify_reader_annotations $sample reopen
~~~

## DC-025 阅读器到 WPS 验收

- 样例 dist/reader-export-0f0f4f80。阅读器保存的 SQLite 批注经 WebView2 导出按钮进入 convert()，使用实际模板完成 DOCX 导出。自动验证使用预设模板和输出路径。
- 样式与完整模板都在本机 WPS 实际编辑、保存并重开。核对第二处重复句的精确选区、批注正文、作者，以及完整模板原有批注。源 Markdown 的 SHA-256 一致。
- 两处相同上下文导致批注待定位时，首次导出不生成文件。显式跳过后生成无该批注的文件。取消「包含批注」也可导出正文。
- 第一版支持顶层普通段落及可投影为同一文本的基础行内格式，其他选区会提示暂不支持导出。应用使用现有 Spike worktree 的源码运行。

复现时沿用 DC-024 的 Python 和 WebView2 环境，使用新样例目录依次运行：

~~~powershell
$env:PYTHONPATH = 'src;.venv/reader-deps'
$sample = 'dist/reader-export-' + [Guid]::NewGuid().ToString('N')
foreach ($step in 'save','reopen','style','full','skip','plain') {
    & ../DocumentCraft/.venv/Scripts/python.exe -m spikes.verify_reader_annotations $sample $step
    if ($LASTEXITCODE -ne 0) { break }
}
~~~

## DC-026 单篇批注分享包

阅读编辑器批注面板的「分享包」将当前 Markdown 和仅含这篇文档批注的独立 SQLite 打成 ZIP。收件人解压到单独的文件夹后，用阅读编辑器打开其中的 Markdown。批注文件和 Markdown 保持在解压后的相对位置即可。

分享包包含 Markdown 文件本身及批注，链接指向的图片和附件需另行提供。

## DC-010 图位复核

- 前一版试跑用同一去图稿生成 13 张图，32 处图题和引用均有对应结果。与旧稿 19 张对照：11 张主题对应，1 张部分覆盖，7 张未单独出图。初始只生成 7 张的审核记录显示，多个有明确引用的图位在规划阶段被误判为疑似已有图。
- 本轮按真实标题树盘点，要求对无显式引用的关键关系同样逐节检查。审核清单保留插入锚点、取证范围、引用去向及未单独出图的理由；并入其他图的结论只在目标图成功生成后成立。新规则已实现，未再次对原稿执行自动配图。

## 2026-11-12 科研配图离线试跑

- 用历史去图版 DOCX 的副本，串联 Python sidecar、本机模拟兼容 API、Chrome 排版和 DOCX 回插。读取 735 个文档块，识别 32 处图题或引用。模拟规划给出 3 个图位，分图请求只包含相应取证段落。
- 验证一张图在取证校验失败后重试成功，另一张图因过于扁长自动重排成功。3 张候选均完成栅格化和模拟视觉复核请求。对其中一张替换原文短语并重新出图，选 2 张回插。核对 DOCX 新增 2 个内嵌图片、PNG 均约 384 dpi、审核清单记录另 1 张未回插，源文件哈希一致。
- Python 8 项通过，Rust 25 项通过、4 项按原设置跳过，前端生产构建通过。修复 PyInstaller 从 spec 目录解析相对路径导致配图规范漏打的问题。重新打包后，用只含 System32 的 PATH 运行打包版 sidecar，重复通过离线试跑。
- NSIS 安装包解包后可以启动原生编辑器，打开科研流程图设置、选择 DOCX 并查看发送前确认。WPS 以只读方式打开离线配图稿，确认两张图分别在第 10 页和第 22 页且与图题同页。
- 七个样张通过浏览器版面检查并输出 PNG。三个样张经标题分行、泳道折行、缩短标签或增加箭头标签留白后重新验收。七张原始参考图逐一对照、NSIS 安装与卸载流程未执行。

## 2026-11-12 科研配图真实模型验收

- 用配置中的 ChatGPT 文本模型分析 54 页去图稿，视觉复核关闭。首次规划 23 个候选并覆盖 32 处引用和图题。首轮约 16 分钟，回插 21 张，另两张分别因引文未逐字匹配和箭头标签遮挡被拦下。
- 顺序链标签改为在布局中占位，窄列内可换行。对取证失败图单独重生成，沿用原图位计划重新排版和回插。最终 23 张均通过版面检查，覆盖 32 处引用和图题，审核清单保留 5 项待确认。PNG 均约 384 dpi，逐一核对了插入锚点，源稿与测试副本哈希一致。
- WPS 只读重排后共 74 页，23 张图全部与图题同页。修正后七个样张再次导出成功，重新构建的 Windows x64 NSIS 安装包通过完整性检查。真实视觉复核与微软 Word 未验证。

## 界面开发约束

按项目根目录 [AGENTS.md](AGENTS.md) 执行 Feature Ledger、MoSCoW 与界面 design tokens 约定。

## 2026-11-09 验收记录

- DC-001 至 DC-006、DC-013 和 DC-014 的样例集成测试通过。源码 CLI 和隔离目录中的单文件 EXE 各通过 8 项。用例覆盖中文路径和语言标签、标题、列表、表格、图片、公式、代码、两种锚点、模板结构、脚注资源、目录、预检查、JSON 错误与已有文件保护。
- DC-002 和 DC-003 的 EXE 输出经编辑器导出后逐页查看。样式模板一页，完整模板两页。核对了图文位置、标题、表格、页边距、页眉页脚、封面、分节和固定附录。
- DC-012 的发布目录仅含 `DocumentCraft.exe`。EXE 测试从独立目录调用，清空 PATH 并移除 `PYTHONPATH` 和 `PYTHONHOME`。
- DC-013 在两种模式中验证脚注指向正确的链接目标和嵌入图片。完整模板样例还逐页核对了封面、正文引用、固定附录与页底图片。
- DC-014 使用用户提供的《我的文档模板.docx》和自建 Markdown 验收样例。用隔离目录中的同一 EXE 清空 PATH 后转换，发布文件与测试副本哈希一致，模板文件哈希转换前后一致。用编辑器更新目录并导出后，逐页核对了中文目录、标题编号、正文缩进、图表题注、表格文字和图片布局。验收稿为 `验收/我的文档模板-验收.docx`。输出图表题注使用 Markdown 原文，模板示例中的图表编号域属于参考正文。
- DC-015 确认隔离目录中的单文件 EXE 可直接打开桌面窗口。通过界面按钮调用转换核心并验证可打开输出的状态。
- DC-016 使用同一用户模板生成 `验收/我的文档模板-居中验收.docx`。通过 WPS 检查表格对齐属性，并查看了居中后的页面。

科研配图需求见 [完善 Skill 需求限定](https://chatgpt.com/share/6af1a17e-0708-83ea-b492-c9c046a85502)。ChatGPT 连接采用本地应用的 OAuth 动态注册和公开 Responses API，Client ID 由 OpenAI 在首次授权时发放。API 与 ChatGPT 的真实报告分析、旧版 DOC 回插和全流程验收尚未执行。[OpenAI 桌面应用接入文档](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)

## 2026-11-09 阅读编辑器验收

- 环境：Windows 11、Node 24、Rust 1.96（`x86_64-pc-windows-gnullvm`）、Pandoc 3.10、仓库 `.venv`。
- 构建：`tsc --noEmit`、`vite build`、`cargo test --lib`（4 项）通过。`npx tauri dev` 编译后窗口正常启动。gnullvm 目标链接 `cdylib` 时导出符号超过 65535 个，已将 crate-type 改为仅 `rlib`。
- sidecar（DC-037）：样例工作区实跑 `notes add/update/delete/list`，空选区、不存在的编号和越级编号返回 JSON 错误与非零退出码，源 Markdown 哈希不变。`md-to-word --with-notes` 对含公式段落的批注返回 `unresolved`，加 `--skip-unresolved` 后写入 2 条批注，`comments.xml` 正文与批注选区逐条核对。已有输出受保护，`--overwrite` 可替换。`share` 包内仅含源文档和批注库，重名时拒绝。`assistant search` 跳过隐藏目录，工作区外的摘录来源被拒绝。现有 8 项 Python 测试通过。
- Markdown 往返（DC-029）：用编辑器同一 schema 在 Node 中验证。CRLF 文件保存后保持 CRLF，二次保存无变化。frontmatter、脚注、公式、引用式链接、任务项、图片和代码块原样保留；表格列宽对齐和提示块标记后的空引用行按 VMark 规范写法改写，与 VMark 自身的往返基准一致。验收中补上了 VMark 的换行符与硬换行写法保留逻辑（`linebreakDetection.ts`）。
- 界面（DC-030 至 DC-036）：在浏览器中加载真实 `App`，用 Tauri 官方 `mockIPC` 模拟 IPC。验证了打开工作区与文件树、大纲层级/过滤/跳转、选区批注的锚点（与 Python 端一致）、高亮与选中、编辑后原文消失时显示「待定位」、撤销后恢复、导出对话框的待定位提示与跳过、Copilot 仅发送勾选摘录且来源可跳回、编辑后 `Ctrl+S` 写回的 Markdown、切换文档时的保存提示，以及 AI 设置和科研配图对话框。修复了 frontmatter 换行被 TipTap 样式覆盖、任务项勾选与提示块类型不显示、脚注编号单独占行、绝对图片路径判断缺少反斜杠四处问题。
- 未执行：原生窗口内的逐项点击、真实 AI 请求（Copilot 整理、科研配图、ChatGPT 登录）、WPS 打开导出文件。

## 2026-11-09 安装包

- `scripts/build-sidecar.ps1` 打包 sidecar 时显式加入 `sqlite3.dll`。conda 版 Python 把它放在 `Library\bin`，此前漏打，EXE 一启动就报 DLL load failed。脚本改回纯 ASCII 注释：Windows PowerShell 5.1 按 ANSI 代码页读取无 BOM 的 UTF-8，中文注释会吞掉下一行。
- sidecar 复制到只含 `System32` 的 PATH 环境中运行，`notes list` 与带批注的 `md-to-word` 均成功。
- `npm run bundle` 使用 `tauri.bundle.conf.json`，只在安装包中带上 sidecar，开发模式仍运行 `core/src/` 源码。NSIS 脚本把 `DocumentCraft-cli.exe` 安装到编辑器同目录。release 版直接启动，窗口正常加载。安装、卸载流程未在本机执行。

## 2026-11-10 Obsidian 风格界面、设置与 Copilot

- 目录重组：`app/` → `editor/`；Python 核心（含 tests、tools、spikes）→ `core/`；构建产物 → `out/`；验收文档 → `local/`。约定写入 AGENTS.md。`core/` 以 `pip install -e core` 重新安装后，8 项 Python 测试与 4 项 Rust 测试（含开发模式下从 `core/src` 启动 docflow）通过。
- `docflow chat`：用本地假的兼容 API 验证 SSE 解析，输出逐段 `delta` 与 `done`；空对话、最后一条非用户消息返回 JSON 错误与非零退出码。ChatGPT 套餐复用原 Responses 流式读取。
- 新模块逻辑检查 21 项通过：快捷键规范写法与匹配、冲突查找、设置合并与类型校验、对话记录的保存与解析往返（含 CRLF）、路径工具。
- 浏览器中加载真实 `App` 并模拟 Tauri IPC：真实按键 Ctrl+2、Ctrl+5、Ctrl+0 切换标题与正文；Ctrl+T 打开插入表格并插入 2×4 表格；右键菜单在表格内显示行列操作并插入行；设置中录制 Ctrl+Alt+B、与 Ctrl+1 冲突时移除原绑定、恢复默认并写入设置文件；深色主题生效。Copilot 生成 11 个默认命令，发送消息时附带当前笔记与 [[笔记]] 内容，流式回答渲染表格并自动保存对话；/ 与 [[ 补全、新对话、从历史重新打开；右键运行命令与 Ctrl+Shift+K 的 Quick Ask 均能替换原选区。
- 验收中修复：对话记录文件名去掉 Obsidian 笔记名不允许的 `[ ] # ^`；单段回答替换句中选区时按行内内容插入，不再拆开原段落。
- 未执行：原生窗口内逐项点击、真实 AI 请求、ChatGPT 登录。

## 2026-11-10 新目录下重新打包

- `scripts/build-sidecar.ps1` 从 `core/` 打包到 `out/sidecar/DocumentCraft-cli.exe`。复制到 PATH 只含 System32 的临时目录运行：`chat` 对本地假 API 逐段输出并以 `done` 结束，文字为正确的 UTF-8；带批注的 `md-to-word` 写入 1 条批注并生成中文文件名的 DOCX。
- `npm run bundle`（先由 `scripts/stage-runtime.ps1` 把 WebView2Loader.dll、libunwind.dll 放入 `out/runtime/` 并随安装包安装）生成 77 MB 的安装包，NSIS 脚本从 `out/sidecar/` 取 sidecar 并安装到编辑器同目录。release 版直接启动，窗口正常响应。安装、卸载流程未在本机执行。

## 2026-11-10 修复安装包缺少运行库

- 现象：安装后启动报「找不到 WebView2Loader.dll」。原因：gnullvm 构建动态链接 WebView2Loader.dll 与 libunwind.dll，安装包未携带；开发机 PATH 里恰好有 libunwind 所以未暴露。
- 修复：`scripts/stage-runtime.ps1` 暂存两个 DLL 到 `out/runtime/`，`tauri.bundle.conf.json` 作为资源安装到 exe 同目录，`npm run bundle` 自动先执行。
- 验收：按安装布局复制到临时目录，PATH 仅含 System32 启动，进程正常运行；未实际运行安装程序。

## 2026-11-10 显示所有文件与新建按钮

- Rust 测试 6 项通过（含显示所有文件、空文件夹、新建不覆盖、非法名称）；tsc 与 vite build 通过。
- 浏览器加载真实 `App` 并模拟 IPC：新建文件夹、在新文件夹内新建笔记并打开、重名时状态栏提示且输入框保留、Esc 取消；设置中开关「显示所有文件」后目录树出现置灰的 .csv。
- 顺带修复：打开空的 Markdown 会被标为「未保存」（编辑器载入后自行规范文档触发更新），现与载入基线比较，只有内容真的变化才标记。
- 未执行：原生窗口内点击；新安装包尚未重新打包。


## 2026-11-10 版本 0.2.1

- 编辑器版本升为 0.2.1：包含运行库修复、显示所有文件与目录树新建按钮。安装包 `DocumentCraft_0.2.1_x64-setup.exe`，未实际运行安装程序。

## 2026-11-10 内置 Word 模板

- 模板来自用户提供的「我的文档模板.docx」，无 {{DOCFLOW_CONTENT}} 锚点，自动识别为样式模式。
- `docflow md-to-word` 使用该模板导出含标题、正文、表格的样例，生成成功；tsc 与 cargo check 通过。未在界面或安装包中验证。

## 2026-11-10 改用 MSVC 工具链打包（0.2.2）

- 现象：gnullvm 构建的编辑器 exe 被火绒判为恶意文件并隔离（编译产物与安装位置都会触发），打包时还出现「文件被占用」。
- 处理：`scripts/bundle-editor.ps1` 固定用 rustup 的 `stable-x86_64-pc-windows-msvc` 编译并打包。WebView2 加载器静态链接，安装包不再携带 WebView2Loader.dll、libunwind.dll，删除 `scripts/stage-runtime.ps1`。
- 验收：0.2.2 安装包与编辑器 exe 复制到未加信任的 `%LOCALAPPDATA%\Temp` 子目录，PATH 只含 System32 启动，进程正常运行，文件未被隔离；同一位置的 gnullvm 构建此前在运行时被隔离。安装程序未实际运行；未做代码签名，其他杀毒软件和 SmartScreen 仍可能提示。

## 2026-11-10 最近文件夹与标题级别

- 浏览器加载真实 `App` 并模拟 IPC：设置中预置含非法项的最近列表，欢迎页只列出有效路径；从列表打开工作区后目录树正常，并被移到列表最前写回设置。编辑区 H1～H3 标题左侧出现对应级别标记，位于标题左侧留白内；大纲行显示 H1、H2、H3。tsc 通过。
- 未执行：原生窗口内查看（截图因窗口隐藏未取得）；h4～h6 的显示未用样例确认。

## 2026-11-10 工作区搜索与默认应用打开

- 搜索（DC-051）：Rust 测试覆盖文件名匹配、多行与同行多处匹配、大小写不敏感、序号与上下文截取，隐藏目录和非 Markdown 文件不参与。浏览器模拟 IPC：Ctrl+Shift+F 切到「搜索」视图并聚焦输入框；搜「重复句」列出 1 个文档 2 处匹配，点击第 2 条后打开文档并选中第二段中的「重复句」；按文件名搜「笔记」时文件名高亮；无结果时提示；切换视图后关键词保留。tsc 通过。
- 默认应用打开（DC-052）：模拟 IPC 中点击 `数据.csv` 调用 `open_path` 并在状态栏提示已打开；点击 `安装.exe` 被拒绝并显示原因。Rust 测试覆盖拦截的扩展名（大小写不敏感）与放行的普通文件。
- 未执行：原生窗口中的实际打开效果（系统默认应用是否启动）、大型工作区的搜索耗时；截图因窗口隐藏未取得，界面样式未目视检查。

## 2026-11-10 页签、侧栏调宽、工作区切换与图片

- 图片（DC-053）：用户文档中的 123 处图片均为 `![img](file:///C:\Users\…\Temp\ksohtml31332\wpsN.png)`，即从 WPS 粘贴时留下的临时文件引用，该目录已被清理，图片无法找回；编辑器此前也不识别 `file:///` 地址。现在 `file:///` 与盘符路径按本地文件显示，缺失图片显示「找不到图片：文件名」占位；粘贴截图保存到 `assets/`；粘贴 WPS 内容时把仍存在的临时图片复制到 `assets/` 并改写为相对路径，已不存在的保留原地址并提示；右键「插入图片…」。Rust 测试覆盖写入 `assets/`、重名加序号不覆盖、拒绝非图片扩展名和空数据。模拟 IPC：连续粘贴两张截图与一段含临时图片的 HTML，图片按顺序插入、不替换相邻图片，可复制的改写为 `assets/wps1.png`。
- 修复：以图片或表格结尾的文档打开后被误标为「未保存」。原因是 TipTap TrailingNode 在打开后的第一个事务（载入批注）中补空段落；`loadMarkdown` 现在先应用插件的补全再记录未修改基线。
- 页签（DC-054）：模拟 IPC 中打开两篇文档，在第二篇输入后切回第一篇，内容与未保存标记正确；Ctrl+Tab / Ctrl+Shift+Tab 切换；切回后撤销只影响本页签；Ctrl+W 关闭未保存页签时询问并保存；关闭最后一个页签回到欢迎页。
- 侧栏调宽（DC-055）：模拟拖动左侧栏 +100px 后宽度 360 并写入设置，拖过上限夹到 560，双击恢复 260；右侧栏向左拖 80px 后 440。
- 工作区切换（DC-056）：状态栏左侧显示文件夹名，title 为完整路径；菜单列出最近工作区和「打开其他文件夹…」，选择后切换并关闭菜单。
- tsc 通过，Rust 9 项测试通过。未执行：原生窗口内目视检查（窗口隐藏，截图未取得）、真实 WPS 剪贴板粘贴；从资源管理器拖放图片文件未实现。

## 2026-11-10 侧栏搜索框与全部折叠、展开

- 搜索（DC-051 调整）：去掉「搜索」标签，`Ctrl+F` 在标签栏下方出现搜索框并聚焦；输入关键词后结果替换目录树，Esc 或 × 关闭并恢复目录树；在大纲视图按 `Ctrl+F` 会切回文件视图。模拟 IPC：「流量」命中 2 个文档 5 处，点击「重复句」的第 2 条后选中第二段中的文字，结果列表保持显示。设置里保存的旧默认 `Ctrl+Shift+F` 读取时迁移为 `Ctrl+F`；若有人刻意把搜索绑成 `Ctrl+Shift+F`，也会被迁移，需重新录制。
- 全部折叠、全部展开（DC-057）：文件树头部和大纲头部各两个按钮。模拟 IPC：展开后列出所有层级的文件夹与文件，折叠后只剩顶层；大纲折叠后只剩 H1，展开后恢复 4 行；头部在默认宽度下不溢出。tsc 通过。
- 未执行：原生窗口内目视检查（窗口隐藏，截图未取得）。

## 2026-11-10 搜索范围模式

- 搜索框左侧的放大镜改为范围按钮，菜单三项：所有、所有文件名、所有纯文本正文；选择保存在设置 `files.searchMode`，未知值读取时回退为「所有」。后端 `search_workspace(root, query, mode)` 的纯文本按扩展名白名单（md、txt、csv、json、yaml、代码与日志等 44 种）判断，Word、PDF、Excel 等不读取正文。
- Rust 测试：「所有」列出文件名匹配的 docx 与 txt 正文匹配，xlsx 正文不读；「所有文件名」不读正文；「所有纯文本正文」文件名不参与、非 UTF-8 的 txt 被跳过；隐藏目录不搜；未知模式报错。共 10 项通过。
- 模拟 IPC：三种模式切换后结果与提示语正确；点击 Markdown 结果在编辑器打开，点击 docx 或 txt 结果调用系统默认应用；菜单打开时 Esc 只关菜单，再按一次才关闭搜索。tsc 通过。
- 限制：单文件超过 4 MB 不读正文；最多收集 2 万个文件。（原先「非 UTF-8 的 txt 只能按文件名匹配」的限制已由 DC-066 的编码识别解除。）未执行：原生窗口目视检查。

## 2026-11-10 文件树头部固定

- 文件树头部（文件夹名与新建、折叠、展开、刷新按钮）和新建输入框固定在侧栏顶部，只有文件列表滚动（`.dc-tree` 改为纵向 flex，`.dc-tree-root` 自身滚动）。模拟 IPC 在 260px 高的视口中验证：列表滚动 150px 后头部位置不变，侧栏容器本身不再滚动；滚动后新建输入框仍可见。未执行：原生窗口目视检查。

## 2026-11-10 Word、Excel、PowerPoint、PDF 正文搜索

- 做法：Rust 端解析文档（docx、xlsx、pptx 读 zip 内的 XML，pdf 用 pdf-extract），提取的文本按「文件修改时间 + 大小」缓存到应用数据目录 `search-cache`（不写入工作区），内存中保留一份索引供搜索；首次后台并行建立（最多 4 线程），之后增量更新；进度经 `search-index` 事件显示，索引期间搜索仍可用，结果按节流（3 秒）与完成时刷新。Word 的脚注、尾注、批注一并索引；PDF 中文跨行被切开的词在提取时重新连起；Office 的 `~$` 锁文件、超过 200 MB 的文件、加密或损坏的文件不索引，扫描件没有文字层，两者在结果上方提示数量。
- Rust 测试：xml 实体与数字引用、docx 段落与批注、pptx 幻灯片按数字排序与换页、xlsx 共享字符串与内联文本与工作表名、损坏与不支持文件不 panic、PDF 中文换行重排、折叠大小写保持字节长度、索引增量更新（缓存命中、过期重解析、删除后清理缓存、锁文件与 txt 不入索引）、文档搜索定位到页、段、行且大小写不敏感、覆盖统计；共 20 项通过。
- 真实工作区（只读）：446 个文档（docx、xlsx、pptx、pdf），首次建立索引 31 秒，重启后从缓存恢复 0.45 秒，无变化时更新 11 毫秒；内存中文本约 44 MB；搜索「流量」248 毫秒，53 个文件 500 处匹配，其中 49 个文件的命中来自文档，位置如「第 36 段」「第 3 页」；10 个文档解析失败（pdf-extract 在个别 PDF 上 panic，已捕获），24 个无文字层。
- 模拟 IPC：索引进行中显示「正在建立…（1/2）」并只含已索引文档，完成后自动刷新出 PDF「第 2 页」、docx「第 2 段」；有未索引文档时补做一次增量索引且不重复触发；「所有文件名」不触发索引也不显示提示；点击文档结果用系统默认应用打开。tsc 通过。
- 限制与未执行：不解析旧版 doc、xls、ppt 和 WPS 专有格式；不识别扫描件和图片中的文字（无 OCR）；没有对大工作区做长时间、低内存占用的压力测试；Copilot 工作区检索仍只读 Markdown，未接入此索引；原生窗口目视检查未执行。

## 2026-11-10 大工作区（网络共享）可打开与搜索

- 现象：打开 `\\SVR1\data\JinSiLu\保留\科研部` 时界面长时间没有反应。原因是目录树一次读完整棵树（逐项再访问一次网络），搜索每次也重新遍历全部文件。该共享实测超过 30 万个文件，只有 12 个顶层文件夹。
- 处理：目录树有读取预算（4000 条目或 2 秒），预算内读完保持原有行为；超出就改为按需加载，只读顶层，展开才读取，并在树上方说明；逐项改用 `DirEntry::metadata`（Windows 上直接取目录枚举带回的属性，不再为每个文件访问一次网络）。搜索现场遍历超过 2 秒时转为后台扫描并缓存文件列表（带进度，30 分钟内复用，可手动重新扫描），大工作区不自动建立文档索引，提供「建立正文索引」按钮；大工作区的 Markdown 一并进索引，其他纯文本只能按文件名搜索。
- 真实共享上的实测（只读）：整树读取 2.0 秒后按预算放弃；顶层一层 2 毫秒、12 个文件夹；展开一个文件夹不到 1 毫秒；60 秒内扫描 200481 个文件；完整扫描 78 秒，达到 30 万文件上限（列表标记为不完整），其中可索引文档 9303 个；按文件名搜索「报告」0.67 秒、548 个文件；未建索引时按正文搜索 0.38 秒，没有读任何文件。
- Rust 测试 25 项通过：预算耗尽改按需、单目录条目过多的截断标记、文件扫描的上限与超时、网络路径判定为大工作区且扫描被缓存、大工作区纯文本走索引而不现场读取。模拟 IPC：大工作区只显示顶层并说明、展开显示「正在读取…」、嵌套展开、条目过多提示、全部展开不触发读取；搜索先提示正在扫描并显示已发现文件数、完成后自动搜索、说明文件列表几分钟前扫描并可重新扫描、点按钮手动建立索引后出现文档命中；小工作区行为不变。tsc 与 Release 构建通过。
- 限制与未执行：该共享超过 30 万文件，文件列表不完整，超出部分搜不到；首次扫描约 80 秒；没有真的对该共享手动建立正文索引（9303 个文档读取量大，未执行）；原生窗口中打开该共享的实际体验未验证。

## 2026-11-21 大工作区文件列表被截断导致搜不到

- 现象（DC-060）：工作区显示「300,000 个文件」，搜「wb2api」提示没有匹配，但文件确实存在。原因：扫描上限正好是 30 万个文件，且按文件夹名排序深度优先，到上限后其后的整个文件夹都没进列表；界面在「没有匹配」时又不提示列表不完整。另外扫描读单个文件夹时沿用目录树的 2000 条上限，超出的条目被静默丢弃。
- 处理：扫描上限提高到 100 万个文件，单文件夹扫描上限提高到 20 万条，超出时把列表标记为不完整；后端 `SearchResult` 新增 `scan_incomplete`，界面在无匹配和有结果时都提示「文件太多，只扫描了前 N 个文件，其余文件夹没有参与搜索」。实现：`src-tauri/src/workspace.rs`、`editor/src/backend.ts`、`SearchView.tsx`。
- 验收：Rust 测试通过（Linux 下用 tauri 替身编译 `extract.rs`、`textindex.rs`、`workspace.rs`，24 项通过，含新增的切换工作区释放测试；临时复现 32 万文件、目标在靠后文件夹：30 万上限找不到，100 万上限找到）；`tsc --noEmit` 通过。未测试：Tauri 完整构建与界面、真实共享、单文件夹超 20 万条。若该共享超过 100 万文件仍会截断，需缩小工作区到子文件夹。
- 内存释放：`SearchIndex::begin` 在切换到新工作区开始准备搜索时，丢弃其他工作区的文件列表和文档文本（正在建立索引的除外；文档文本有磁盘缓存，切回后增量恢复）。此前它们要到退出应用才释放。状态：已实现，单元测试通过（`switching_workspace_releases_other_roots_but_not_running_ones`），界面未测试。

## 2026-11-24 0.4.5 本地试用包（DC-038、DC-082、DC-083、DC-084）

- 范围：包含当前文件定位、正文与选区字数统计及万位显示、Word 表格所有框线，版本号及 npm、Cargo 锁文件同步到 0.4.5。
- 状态：已打包。Python sidecar 已按当前源码重建，补齐 pyoxipng、MozJPEG 与 ffmpeg；MSVC Release 编译和 NSIS 打包成功。本机未配置更新签名私钥，仅在此次构建配置中关闭更新签名产物，应用更新公钥与正式打包流程不变。
- 构建结果：`editor/src-tauri/target/release/bundle/nsis/DocumentCraft_0.4.5_x64-setup.exe`（117.40 MiB）；编译产物的 FileVersion 与 ProductVersion 均为 0.4.5，sidecar 与随包资源副本的 SHA-256 一致；构建信息保存在 `out/release/build-0.4.5.json`。
- 验收：构建所需的 TypeScript 检查通过；未运行测试，未安装或启动应用，功能由用户试用；未发布 GitHub Release。

- DC-083 显示修订：全文与选区字数统一采用「万＋余数」，不做小数舍入；已实现并重新打包 0.4.5，构建自带的 TypeScript 检查与 MSVC、NSIS 构建通过；未运行功能测试。

- DC-084 修订：Markdown 表格导出统一设置所有外框与内部横竖线，黑色 0.5 磅单实线。已重建 sidecar 并重新打包 0.4.5；随包 sidecar 与新构建副本的 SHA-256 一致，构建信息已更新；未执行转换测试及 Word/WPS 打开验收。

- DC-053 修订：`import_image` 按真实路径检查图片是否位于当前文档的 assets 及子目录，命中时返回原相对路径，跳过图片读取和副本写入；外部来源继续按重名保护复制。`imageSupport.ts` 使用尖括号包裹图片目标路径以兼容空格、括号，插入与粘贴提示同步改为复用/导入通用表述。TypeScript/Vite、MSVC Release 与 NSIS 构建通过，0.4.5 安装包和构建信息已更新；未运行测试及原生界面验收。

- DC-085：新增图片浮窗重命名，按用户选择同步整个工作区及已打开页签的引用。重命名保留扩展名，改写标准行内图片、引用式定义及链接；代码块、元数据和普通文字不参与改写。改名期间等待已有保存并暂停新保存、关闭窗口和安装更新；回写前核对原文并持有独占句柄，异常时尝试恢复并明确列出恢复失败项。扫描跳过隐藏条目与链接，最多 100 万条目、60 秒、128 MiB Markdown，超限或文件无法读取时整体中止，不执行部分扫描的改名。TypeScript/Vite、MSVC Release 和 NSIS 构建通过，0.4.5 试用安装包已更新；按用户约定未执行功能测试、恢复故障演练及原生界面验收。

- DC-086：编辑区 Ctrl+F 新增当前 Markdown 正文搜索，含未保存的内容；支持命中计数、高亮、前后循环定位、Enter/Shift+Enter、F3/Shift+F3、Esc 返回编辑，定位时展开收拢章节与 details。搜索按可编辑正文文本进行，不搜索图片地址、公式源码等原子节点属性，不跨段落或图片/公式；高亮用 ProseMirror 装饰，查询与定位不写入 Markdown、不进入撤销历史、不改变未保存状态。左侧栏及其他非文档区域沿用工作区搜索，自定义快捷键继续使用原绑定 ID。TypeScript/Vite、MSVC Release 与 NSIS 构建通过，0.4.5 试用安装包已更新；未运行测试及原生界面验收。

## 2026-11-26 文件树展开状态（DC-030，Must）

- 验收条件：在同一工作区从「文件」切到「大纲」再返回，原来展开及折叠的目录保持原状。工作区搜索结果临时替换目录树后，返回「文件」同样保留层级。工作区之间分别保留各自的展开状态。
- 已实现 · `store.ts` 按工作区保存展开状态，`FileTree.tsx` 挂载时读取当前工作区的状态。`documentActions.ts` 在切换视图后仍复用进行中的按需读取。
- `npm run typecheck` 通过。未测试。本地安装包记录见 `out/release/build-0.4.5.json`。

## 2026-11-26 长 Markdown 页签阅读位置（DC-054、DC-086，Must）

- 验收条件：鼠标或快捷键切回已打开的长 Markdown 时，回到切走前看到的正文。图片随后加载时仍保持该位置，手动滚动或主动定位后可正常阅读。已开启的 Ctrl+F 随页签刷新计数和高亮，不移动光标或正文，主动输入和前后定位继续可用。
- 已实现 · `documentViewport.ts`、`editorHandle.ts` 记录视口上缘的正文位置和偏移，随图片加载及排版变化补偿。手动滚动、主动定位或换页签时清理恢复监听。`DocumentSearchBar.tsx`、`documentSearch.ts` 在切页签时只刷新查询结果和装饰。
- `npm run typecheck` 通过。未测试，未在 Windows 原生窗口验收。本地安装包记录见 `out/release/build-0.4.5.json`。

## 2026-11-25 Markdown 文档间复制图文（DC-044、DC-053，Must）

- 验收条件：通过快捷键或右键复制、剪切、粘贴图文时保留图片及其位置。同目录粘贴保留相对引用，跨目录粘贴从源文档位置读取图片，导入目标 `assets/` 后写入新的相对引用。目标目录有同名文件时保留原文件，读取失败时保留可排查的原位置并提示。
- 已实现 · `imageSupport.ts`、`clipboardHtml.ts`、`extensions.ts`、`EditorContextMenu.tsx`、`clipboard.rs`。复制的 HTML 携带相对图片的来源目录，粘贴只改写待插入片段中的图片地址，并在导入结束后一起插入图文。
- `npm run typecheck`、`cargo check --offline` 通过。未测试，未在 Windows 原生窗口或网络共享中验收。本地安装包记录见 `out/release/build-0.4.5.json`。

## 2026-11-25 Word/WPS 图文混合粘贴（DC-044、DC-053）

- 右键粘贴读取系统剪贴板的 HTML、纯文本或独立图片，纯文本继续按 Markdown 解析。Ctrl+V 的富文本片段缺少可用图片时，从原生剪贴板补读 HTML。两种入口识别 Office 图片标签，并将可读取的本地临时图片和内嵌图片保存到文档旁的 `assets/`，在原位置使用相对路径。
- `npm run typecheck`、`cargo check --offline` 通过。未测试，未用真实 Word/WPS 剪贴板验收，未更新安装包。

## 2026-11-29 旧稿 PPT 整册化（DC-087、DC-088、DC-089，Must）

- 背景：搜索到历史 PPTX 后预览单页要等演示软件打开整份旧稿，195 MB 的样例稿每次 2～6 秒；且只能沿用一页内容，做不成整册。
- 方案来源：交 cage cli 的 claude-opus-5-5 设计，产出 `local/deck-redesign/plan.md`（963 行，P0→P7 分阶段）。本条目对应其中 P1a 与 P1 的核心层部分。
- 已实现：单页迷你稿（`deck_minideck.py`）、按修订失效的迷你稿缓存、`deck-preview --engine`、整册结构扫描 `deck-scan`、整册页图批量导出 `deck-render`；前端新增 `deckCache.ts`（页图 LRU，80 页）、`deckScan.ts`（扫描与批量导出），`deckSource.ts` 接入缓存。
- 验收（命令行，WPS COM，本机）：
  - 保真：195 MB 样例稿取 10 页（覆盖多组合、表格、多图、密集文字页），迷你稿导出与整份打开导出的 PNG SHA-256 逐字节相同；迷你稿体积 0.9–15.9 MB，装配 0.03–0.09 秒；`validate_minideck` 全部无问题。
  - 提速：第 256、288、324 页端到端（含进程启动）旧引擎中位 2.19/2.45/2.19 秒，迷你稿 1.71/1.72/1.73 秒；整册结构扫描 30 页 0.47 秒（不启动演示软件）；6 页批量导出单进程合计 2.87 秒，产出与单页预览逐字节相同。
  - 单元测试：`test_deck_minideck` 7 项、`test_deck_scan` 7 项通过。`test_conversion` 4 项失败（书签/超链接锚点既有问题）与 `test_media_compress` 导入失败（环境缺 numpy）与本次改动无关。
- 未测试：前端界面（多页草稿、画布式排版、AI 补全、整册 HTML 预览尚未实现）；PowerPoint 引擎路径（本机只验证了 WPS）；非 Windows 平台。

## 2026-11-29 整册工作台、三种使用方式与整册导出（DC-090、DC-091、DC-092，Must）

- 背景：DC-087～DC-089 只解决了「单页预览慢」与底层取页能力，要在一册里逐页设计、混用旧稿素材与新写内容、把说明交给 AI 补全，还需要整册数据模型、画布界面与多页导出。
- 方案来源：`local/deck-redesign/plan.md` 的 P2（整册模型与工作台）、P3（多页导出）、P4（画布预研）、P5（AI 版位补全）。
- 已实现：
  - 整册模型与文件：`deckModel.ts`（v2 数据结构、EMU 坐标、原位换算、吸附参考线、序列化与校验）、`deckFile.ts`（`.dcdeck` 读写、写入前比对修改时间）、`deckStore.ts`（zustand 状态、60 步撤销重做、页与元素操作，无 localStorage 持久化——数据只在文件里）。
  - 界面：`DeckWorkbench.tsx` 三栏工作台（页列表 / 画布 / 检查栏）、`DeckPageCanvas.tsx`（等比缩放舞台、拖动与缩放、吸附线、旧稿元素按源页图裁切显示）、`DeckBookPreview.tsx`（应用内整册预览）、`DeckDraftDialog` 保留为「旧版单页草稿」入口。
  - 三种使用方式：`useDeckSourcePicker.ts` 新增「原位加入本页 / 原位加入新页 / 文字写入本页」，`DeckSourcePreview.tsx` 相应按钮；画布自由摆放；`deckAi.ts` 的版位补全（JSON 契约、按版位 id 白名单、按 kind 截断、外发前确认）。
  - 多页导出：`deck_book.py`（按页序在模板副本里逐页建页、旧稿素材经迷你稿 COM 复制原生对象、文字与 AI 内容写可编辑文本/真表格、备注页、导出后核对页数与每页对象）；`cli.py` 的 `deck-export` 接受 `{"deck": …}` 整册载荷，`--template` 变为可选；前端 `useDeckBookExport.ts` 串行排队后调用并显示进度。
- 验收（命令行，WPS COM，本机 195 MB 样例稿）：
  - 3 页样例（1 页旧稿原位素材 + 1 页新写文字 + 1 页 AI 标题与要点）导出成功：`pages: 3`、`elements: 5`、引擎 WPS 演示、耗时 2.55 秒；导出稿用 `deck-render` 出图逐页目视核对，旧稿图片为原生 `pic`、文字与要点为可编辑文本框且位置/尺寸与草稿坐标一致（示例 610000 EMU 落为 609600，磅取整误差 <1/100 像素）；待补版位未导出；两页备注生成了 `notesSlide` 部件。
  - 单元测试：`test_deck_book` 14 项通过（载荷校验、页面尺寸回退、EMU 换算、AI 文本整理）。
  - `pnpm typecheck` 通过。
- 未测试：界面整体手测（工作台、画布拖动、AI 补全真实链路需用户自己的 AI 账号）；PowerPoint 引擎路径（本次 PowerPoint 尝试返回通用 COM 错误，回退到 WPS 成功，P3 交接时需单独复查）；`.dcdeck` 在文件树中的展示样式；整册 HTML 导出文件（当前只有应用内预览）。


## 2026-11-29 整册工作台界面冒烟与四处修正（DC-090、DC-091、DC-092，Must）

- 目的：DC-090～DC-092 此前只有命令层实测，界面靠 `pnpm typecheck` 兜底。本轮用 GUI 自动化驱动真实窗口（WPS 演示引擎、195 MB 样例稿）走完整条链路，并把冒烟暴露的问题修掉。
- 冒烟路径与结果：
  - 打开工作区 → 「组汇报」→「新建整册」：起始页三个入口可用，新建后工作区根目录出现 `新汇报.dcdeck`，内容是 2 空格缩进的可读 JSON，`schemaVersion` 为 2。
  - 「加标题 / 加正文 / 加 AI 版位」→ 保存：三个元素按 EMU 坐标写入文件（例如标题 `x 1828800 / y 2948940 / cx 8534400 / cy 960120`），版位说明「用三句话说明本项目的创新点」随文件保存。
  - 「整册预览」：浮层按页渲染，标题与正文可见，未填写的版位显示虚线框与说明。
  - 「导出 PPTX」（GUI → WPS 演示）：整册 5 页导出成功，第 1 页两个可编辑文本框写入所填文字，空白页在结果里逐页提示。
  - 「AI 补全本页」在未配置账号时给出「AI 补全失败：请在 AI 设置中填写 API Key 和分析模型。」，不发起外发。
- 本轮修正（都由冒烟暴露）：
  1. `.dcdeck` 存不下来：`editor/src-tauri/src/workspace.rs` 的 `write_text` 只接受 Markdown。新增 `DECK_EXTENSION` / `is_deck` / `is_text_document`，保存校验与两处文件树过滤改用后者，错误文案改为「只能保存 Markdown 或整册草稿文件。」
  2. 页面尺寸换算漂移：`deckModel.ts` 的 `refitFrame` 复用了 `inplaceFrame` 的等比留边算法，留边不可逆，16:9→4:3→16:9 后元素偏出 `1524000 − 0.25x` EMU。改为两轴各自按比例伸缩（与演示软件「缩放以适应新页面尺寸」一致）。
  3. 新元素默认落点重叠：`DeckWorkbench.tsx` 原来把新元素统一放页面正中。改为按内容类型分竖向带（标题 6%、正文 26%、AI 版位 56%、署名 82%），撞上已有元素就下移一档，连续加三个元素不再叠在一起。
  4. 空页让整册导出整体失败：`deck_book.py` 的 `_check_book` 只要某页有元素却没写出对象就报错，「只有空文字框或未填版位」的页会把整册卡住。新增 `_page_is_visible` 判断可见内容，空白页照常导出并在 `warnings` 里逐页列出；`_build_book` 同步给出「第 N 页还没有内容，导出为空白页。」；`DeckWorkbench` 增加这些提示的显示（`.dc-deck-warnings`）。
- 验收：`test_deck_book` 18 项通过（新增 4 项页面可见性：空文字框/有文字/旧稿素材/未填版位）；`pnpm typecheck`、`pnpm build` 通过；GUI 导出 5 页成功，界面显示「已导出 5 页、4 个对象（WPS 演示）。」并列出 4 条空白页提示；导出文件 `out/measure/smoke/gui-export.pptx`（63740 字节）核对到第 1 页 2 个 `sp` 且文字正确、其余 4 页无对象。
- 未测试：PowerPoint 引擎路径；AI 真实补全（本机未配置账号）；整册导出为独立 HTML 文件；`.dcdeck` 在文件树里点击打开（后端已放行，尚未逐项点验）。


## 2026-11-29 API Key 持久化与整册 AI 补全的真实链路（DC-036、DC-091，Must）

- 目的：API Key 原先只存在内存里，关掉应用要重新输入；同时「AI 补全本页」在真实模型上直接失败。
- API Key 持久化：
  - 核心：`core/src/documentcraft/ai.py` 新增 `protect_secret`/`unprotect_secret`，Windows 走 `win32crypt.CryptProtectData` 并用 `dpapi:` 前缀标记，缺 pywin32 时退回 `plain:`+Base64（宁可写明是明文，也不假装加密）；设置文件仍是 `%LOCALAPPDATA%\DocumentCraft\ai-settings.json`。
  - 接口：`editor_api.py` 的 `save_ai_settings` 接受 `api_key` 字段（传入即加密写入，传空串即删除，缺省保持原值），`ai_settings` 按「环境变量 > 已保存的 Key」取值，`ai_status` 增加 `saved_key` 布尔值且不回传明文。
  - 界面：`AIConnectionSettings.tsx` 不再从内存回显 Key，输入框留空表示沿用原值，提示按「环境变量 / 已保存 / 未保存」三种状态显示，并新增「删除已保存的 Key」。
- 整册 AI 补全：`deckAi.ts` 原来只认 `{"items":[...]}`，真实模型常回纯文本条目导致整页失败。现在逐层找对象数组（含 `items`/`slots`/`results` 等包装与裸数组），漏 id 时按内容类型落到本页未填版位，只有一个版位时直接把纯文本收为内容；`accepted` 改为生成即采用，`deckSummary` 的「待补」只数没有 AI 结果的版位。
- 验收（本机 195 MB 样例稿、本机配置的 AI 端点）：
  - 单测：`test_ai_key_store` 7 项通过（加密落盘、状态只给布尔、保留原值、空串清除、环境变量优先、坏密文容错、明文前缀往返）；全量 `discover` 55 项仍只有此前 5 个无关失败。
  - 命令行：`docflow ai save` 后设置文件里只有 `dpapi:…` 密文，`docflow ai status` 的 `saved_key` 为真，`docflow chat` 能正常流式返回。
  - 界面：真实窗口里「设置 → AI 连接」显示「已加密保存在本机设置里，下次启动自动沿用；留空保持原值，填入新值则替换。」与「删除已保存的 Key」；工作台点「AI 补全本页」经确认对话框后写入 3 条 AI 要点，页头统计变为「旧稿 0 · 新写 2 · 待补 0 · AI 1」。
  - `pnpm typecheck`、`pnpm build` 通过。
- 未测试：ChatGPT 套餐登录与模型列表；PowerPoint 引擎路径；整册导出为独立 HTML 文件。

## 2026-11-29 AI 文本清洗与版位补全接口（DC-093，Must）

- 目的：用户拿到导出稿后指出 AI 写出的页面「不能交付」——带 `**`、`*创新点说明：**` 这类 Markdown 记号，还夹着「根据您提供的JSON指令…以下是示例框架」「我为您整理了…」「版式建议…」「如需调整…欢迎告知」这类说明性句子。PPT 不渲染 Markdown，这些内容一律不能进页面。
- 核心实现：
  - 新增 `core/src/documentcraft/deck_text.py`：规则 R1–R19 的唯一实现。`normalize`（统一换行、去零宽字符与多余空白）、`strip_markup`（代码围栏连同内容删除、行内代码、HTML、图片链接、链接留文字、成对强调、孤立星号但保住 `2*3`、`\\.` 反转义、标题与引用记号、列表与编号记号、表格行与分隔行删除、断行合并）、`meta_sentences`（按句判定并删除元话术：指向请求本身、引出示例、缺信息声明、自我指涉、「我为您整理」、排版议论、结尾客套、通用场景）、`placeholders`（占位词只告警不删）、`truncate`（按句截断到预算内）、`tidy`、`split_paragraphs`、`clean_block`（块级清洗并给出 `reason`）。
  - 新增 `core/src/documentcraft/deck_fill.py` + `docflow deck-fill`：提示词与解析都在 Python。按版位矩形估算容量（`slot_capacity`）作为提示；返回块逐块清洗，空块丢弃并写明原因；模型不守 JSON 时两级兜底——先从重试文本里截出 JSON（兼容代码围栏与前后说明），再把模型自创字段名里的字符串数组（如 `bulletList`）收为唯一版位的内容，最后才退回纯文本按行整理。
  - 前端 `deckAi.ts` 改为调用 `deck-fill`：删掉本地提示词、JSON 容错与截断逻辑（原来 `parseItems`/`collectItems`/`mapItems` 等一整段），只保留「收集版位 → 落成元素」与确认外发。`useDeckSourcePicker` 的「文字写入」不再经 `toMarkdownText` 转义（否则 `3.5` 会变成 `3\.5` 进 PPTX）。
  - 导出侧 `deck_book.py` 复用同一套规则：`clean_slide_text` 改为 `strip_markup(..., list_item=True)`，新增 `_note_suspicious`，把仍留在页面上的说明性句子与占位词写成 `warnings`，不再静默删用户可能手改过的正文。
- 验收：
  - 单测：`test_deck_text`（23 条夹具 + 幂等 + 截断）、`test_deck_fill`（16 项）、`test_deck_book`（26 项）全部通过；deck 相关五个测试文件 62 项通过；全量 `discover` 87 项仍只有此前 5 个无关失败（4 个 `test_conversion` + `test_media_compress` 缺 numpy）。
  - 命令行实测（本机配置的 AI 端点）：同一份版位请求，修复前返回带「我为您整理了三条核心创新要点：」「版式建议：…」「如需调整…欢迎告知」「--」等杂质的 9 条内容，修复后返回三条干净要点：「全生命周期BIM协同…」「不中断交通快速施工…」「绿色低碳建造…」，无 Markdown、无元话术。
  - `pnpm typecheck`、`pnpm build` 通过。
- 未测试：界面里点「AI 补全本页」的回归（本轮只到命令行）；多版位页面的真实模型表现；PowerPoint 引擎路径。

## 2026-11-29 AI 版位分块落位与字号一致（DC-094，Must）

- 目的：用户拿到导出稿后指出 AI 写出的内容「全挤在一个位置、还要手动挪」——一个版位只生成一个文本框、固定字号、导出时还关掉自动调整，交付前必须手工返工。本轮把「一个版位 = 一个框」改成「一个版位 = 若干块，每块一个元素」。
- 核心实现：
  - 新增 `core/src/documentcraft/deck_layout.py`：块高与字号估算。`block_height`（按版位宽度逐字符换行估行数）、`block_point`（标题阶梯 28/24/20，正文 20/18/16/14）、`content_frame`（无矩形时按 6% 页边）、`layout_slot`（挑字号 → 超容量降档 → 仍超就按自然高度分配并标 `overflow`）、`apply_layout`（把 `part` / `frame` / `style{fontPt,bold,lineSpacing}` 合并回块）。量字优先 Pillow + 系统字体，退化到 CJK 1 em / 拉丁 0.55 em，两者都乘 1.08 安全系数。
  - `deck_fill.py` 在返回前调用 `apply_layout`，`deckAi.ts` 一个块一个元素落盘（`part` 递增、`frame` 与 `style` 取自块），schemaVersion 升 3（`DeckAiElement.part/style`、迁移 `upgradeAiBlocks`）。
  - 画布 `DeckPageCanvas.tsx` 按 `style.fontPt` 渲染（`96/72` 换算成 CSS px），行高按 `lineSpacing × 1.2`；`DeckWorkbench.tsx` 提示「AI 写入了 N 块内容」与溢出计数。
  - 导出 `deck_book.py`：`_fit_text`（14 pt 底线、2% 容差）、`_apply_text_layout`（左右内边距 3.6 pt、上下 0、只设 `SpaceWithin` 倍数）、`_format_bullets`（`Bullet.Type = 1` 再设 `Character = 8226`）、`_write_textbox` 用 `\r` 分段。
- COM 实测结论（本机 WPS 演示，`out/measure/smoke/*.py` 留证）：
  - `TextRange.Text` 里的 `\n` 只算软换行，`Paragraphs().Count` 仍是 1，项目符号与逐段字号落不到每一行；必须用 `\r`。
  - 行距只能设 `SpaceWithin = 1.35` 且**不能**动 `LineRuleWithin`：先设 `LineRuleWithin = TRUE` 会让 WPS 把 1.35 当磅值（`BoundHeight` 从 97.2 掉到 4.05）。
  - 1 倍行距的实际字面高度是字号的 1.2 倍（20 pt / 4 行 / 1.35 倍 → 129.6 pt，即每行 1.62 em），排版与画布都按这个口径，导出字号才不会再被压一档。
  - 只设 `Bullet.Visible` 时 WPS 写出 `a:buAutoNum`（自动编号）；再设 `Bullet.Type = BULLET_UNNUMBERED` 才写出 `a:buChar`。
- 验收：
  - 单测：`test_deck_layout` 16 项（块高单调、字号阶梯、三块不重叠且都在版位内、长文降到 14 pt、溢出被标记而非截断）、`test_deck_fill` 16 项、`test_deck_text` 23 条夹具、`test_deck_book` 27 项，四处合计 65 项通过；全量 `discover` 仍只有此前 5 个无关失败。
  - 导出实测（一页「标题 + 4 条要点 + 一段说明 + 未填版位」，模板为 195 MB 旧稿）：`{"status":"ok","engine":"WPS 演示","pages":1,"elements":3,"warnings":[]}`；三个形状的坐标与草稿计划逐一对应（差 ≤127 EMU），字号 2800/2000/2000 与计划完全一致，要点 `a:buChar` 计数 4、无 `buAutoNum`，未填版位未导出；渲染成 PNG 后目视无重叠、无裁切、无 Markdown 记号。
  - `pnpm typecheck` 通过。
- 未测试：界面里点「AI 补全本页」的回归（本轮只到命令行与导出实测）；多版位页面（两个以上版位各出多块）的真实模型表现；PowerPoint 引擎路径；画布与导出在同一页上的像素级对照。

## 2026-11-29 图片版位与旧稿入口修正（DC-095，Must）

- 目的：用户指出两点——①「AI 希望也能出图片」；②「从旧 PPT 素材原位 copy 的功能是不是没做」。后者实测是入口被藏起来：整册没打开时预览页只显示旧版单页草稿的按钮。
- 图片版位：`deck_fill` 的版位期望增加 `image`，AI 只返回 `{"kind":"image","text":"图意","caption":"图注"}`，路径一律不收；`deck_layout` 给图片块预留「宽 × 0.62 + 一行图注」的高度；前端 `DeckAiKind`/`DeckAiContent.image` 落地，检查栏提供「选择图片／换一张图片／移除图片」与「完整显示／铺满」；导出 `_write_image` 按 `_image_box` 算 contain/cover 矩形后 `AddPicture`，图注单独一个 12 pt 文本框，缺图时只写图注并记 `warnings`，`_image_source` 拒绝越出草稿目录的路径。
- 旧稿入口与几何：`DeckSourcePreview` 常显整册按钮（未打开整册时给「打开或新建整册」），旧版单页草稿降为次级；`SourceVisual` 的裁切比从「元素矩形」改为「源矩形」（原来在换页面尺寸时会把页图放大比例算错）；`chooseTemplate` 改为取旧尺寸后在同一次 `update` 里同时写模板与换算元素（原先先写模板会让 `resizePages` 看到 `from === to` 而直接返回）；`_place` 先 `LockAspectRatio = FALSE` 再按草稿宽高摆放。
- 验收：`docflow deck-export` 导出一页「标题 + AI 图片 + 图注」的草稿返回 `{"status":"ok","pages":1,"elements":2,"warnings":[]}`；解包核对 `ppt/media/image1.png` 存在、`p:pic` 1 个、`a:off x=1524000 y=2013585`、`a:ext cx=9144000 cy=3173095`（contain 居中）、图注文本框 `y=5676900 cy=246888`、`sz=1200`；`deck-render` 出图目视正常。
- 未测试：界面里「AI 补全本页」后再选图再导出的完整点击链路；`cover` 铺满的实际裁切效果；PowerPoint 引擎路径。

## 2026-11-29 整册导出后的四处返工（DC-091、DC-092、DC-093、DC-095，Must）

用户拿导出的 PPTX 与工作台界面提出四条问题，逐条处理：

1. **AI 结果仍带 Markdown 与元回答**（DC-093）。截图那版内容里「根据您的需求，以下是符合要求的架构说明内容：」「要点：」「说明：」「（示意图建议：…）」「需要调整技术细节…可以告诉我」全部漏网。补法：`META_REQUEST` 增加「根据您的需求／要求、按照／基于…」四组变体，`META_EXAMPLE_TOPIC` 增加「符合要求」「说明内容」，`META_LAYOUT` 增加「示意图建议／图示建议／图形建议／结构建议」，`META_POLITE` 增加「可以告诉我／请告诉我／随时告诉／可以随时调整」；新增 `SUGGESTION_BRACKET`，整句包在括号里且含建议/标注/布局/排版/示意/箭头的一律判为元话术；条目撞 `LABEL_ONLY` 直接丢；条目开头的「标题／副标题／要点／说明／内容／正文／注释／备注 + 冒号」去掉标签只留内容。夹具 `core/tests/fixtures/deck_text_cases.json` 从 28 条加到 32 条覆盖这批变体，`test_deck_text` 全过。
2. **用户在工作台里找不到「从旧稿原位 copy」**（DC-091）。原来入口只在搜索结果的旧稿预览页。现在工作台画布工具条新增「从旧稿加入」，打开 `DeckSourceDialog`：选一份 PPTX → 列出全部页（页号、标题、对象数）→ 选页后渲染页图与可点热区（复用 `DeckSlideView`）→ 勾选对象后「原位加入当前页 / 原位加入新页」，换算仍走 `sourceElementFromAsset` + `inplaceFrame`。搜索结果页那条路一并改成常显：未打开整册时显示「打开或新建整册」，旧版单页草稿降为次级入口。
3. **换页面尺寸后素材错位**（DC-092）。`SourceVisual` 的裁切比例原本除以元素矩形，改成除以源页矩形（`slideCx/cx`、`-x/cx`）并去掉内层旋转；`chooseTemplate` 改为同一次 `update` 里写模板并按 `refitFrame(frame, before, after)` 换算，避免先写尺寸导致 `from === to` 提前返回；导出 `_place` 先 `LockAspectRatio = FALSE` 再写宽高。
4. **AI 版位要能出图片**（DC-095）。见 DC-095 行：AI 只给图意与图注，图片由用户在本机挑（`importImage` 落到草稿同目录 `assets/`），导出 `AddPicture` 等比摆放。

验证：`core/tests` 106 项（4 失败 + 1 错误均为既有无关项：`test_conversion` 4 项、`test_media_compress` 缺 numpy）；`pnpm typecheck`、`pnpm build` 通过；CLI 实测 `deck-export` 出图后核对 `ppt/media/image1.png`、`p:pic`、`<a:off>/<a:ext>` 与图注文本框 `sz=1200`；GUI 实测工作台工具条出现「从旧稿加入」，弹层含「选择旧稿 PPTX / 原位加入当前页 / 原位加入新页 / 关闭」，页列表与版位「图片」复选框可用。

未测试：原生文件选择对话框（选旧稿、选图片）在自动化里点不进去，需人工点一次确认；工作台内「从旧稿加入」的完整取页流程未在界面里走完（换算与出图逻辑已由 CLI 与导出核对覆盖）。

## 2026-11-29 拖拽、工作台布局、视频素材与版位配图（DC-090、DC-091、DC-097、DC-098，Must）

来源：`local/deck-redesign/plan3.md`（cage claude 复核方案）。五条反馈逐条落地：

1. **画布拖不动**（DC-090）：根因是吸附收边把「宽或高等于页面」的元素钉死、自动排版元素没有矩形时直接 return、选中态重渲染后指针捕获丢失。改为 `deckDrag.ts` 纯几何 + 窗口级指针监听（3 px 阈值、rAF 合并预览、抬起只提交一次、取消不提交）、`limitFrame` 允许出血对象留在页外、控制柄按 `--dc-deck-stage-scale` 反向抵消并在屏幕像素上补命中区、方向键 1 px / Shift 10 px。`out/measure/model-check/drag-check.ts` 六组几何核对通过。
2. **左侧文件树动不了**（DC-090）：工作台从全窗浮层改为挂在 `.dc-main` 里的主区视图，`.dc-deck-workbench` 改 `position: absolute; inset: 0`。
3. **「从旧稿加入」布局**（DC-091）：弹层改 `.dc-deck-source` 两栏——左侧页大纲（页号/标题/对象数），右侧预览页图 + 对象清单，勾选后原位加入当前页或新页。
4. **视频不能 copy**（DC-097）：识别、清单、计数、标签与 COM 原生导出已打通，实测 `media1.mp4` 随对象进入目标稿。
5. **AI 生成图片**（DC-098）：`docflow deck-image` 走 `{端点}/images/generations`；本机端点无该路由（404/405），退回本地示意图并在界面给出原因，实测出图成功。

验证：`python -m unittest core.tests.test_ai_image core.tests.test_deck_office core.tests.test_deck_scan core.tests.test_deck_minideck` 全部通过（14 + 11 + 7 + 7）；`pnpm typecheck`、`pnpm build` 通过。未测试：真实生图端点（本机不支持）、界面拖拽（cua-driver 无法向 WebView2 投递指针事件，只做了几何核对与代码走查）。

## 2026-11-30 旧稿预览选框与箭头（DC-091，Must）

- 验收条件：缩放预览时选框贴合原页对象，独立箭头形状与连接符可在原页或素材清单中点选。
- 已实现，未测试。涉及 DeckSlideView.tsx、deck.css、DeckSourceDialog.tsx、deckSource.ts 和 deck_preview.py。

- 旧稿选择窗口优先显示整页预览，下方对象清单独立滚动（DC-091，Must）。
- 已实现，未测试。布局位于 deck.css，对象清单高度上限由 tokens.css 控制。

## 2026-11-30 版位生图连接选择（DC-098，Must）

- 验收条件：在版位选择已配置的 API 或 ChatGPT 套餐，默认沿用设置；本次选择只作用于生图。套餐请求返回图片后可直接在版位使用。
- 已实现，未测试。连接选择位于 DeckWorkbench.tsx，命令路由位于 cli.py，套餐生图位于 siwc.py，图片保存位于 ai_image.py。

- DC-098 修订验收条件：套餐连接明确标为本地示意图；真实文生图由用户选择生图 API。套餐对 image_generation 的实际响应为 subscription_sharing_unsupported_capability。
- 已实现。已通过真实服务响应定位套餐限制；修复后界面操作未测试。

## 本机 Codex 图片版位生成（DC-098，Must）

- 验收条件：可在图片版位显式选择本机 Codex，以图意和图注生成 PNG；可识别运行状态、取消和失败，仅在校验成功后将素材写入原版位，沿用草稿保存及导出路径。状态：已实现，未做新版界面测试。
- 实现：codex_image.py、cli.py、deckAi.ts、DeckWorkbench.tsx。已按 Cage Claude Opus medium 评审加入任务编号、版位与内容快照核对，以及原位取消。前端与 Windows 测试包 0.4.5-deck.6 构建通过；此前独立 spike 已验证 CLI 生成及会话 PNG 取回。

- DC-098（Must）：AI 连接分区配置分析和 Codex，检测登录与功能开关，可覆盖模型、设置整册默认及保存单版位覆盖；覆盖不可用时显示实际回退路径。已实现：AIConnectionSettings.tsx、DeckWorkbench.tsx、deckModel.ts、editor_api.py、codex_image.py、cli.py。前端和 Windows 测试包 0.4.5-deck.7 构建通过，未做界面测试。

- DC-098（Must）：共享目录保存配图时只需在 assets 内写文件，发布失败时提示本机原图位置。已实现于 codex_image.py。既有海景 PNG 已恢复至共享盘并核对哈希；0.4.5-deck.8 构建通过，新版界面未测试。

- DC-090、DC-098（Must）：选中生成的图片后可拖四角等比缩放、拖边中点单轴修改版位大小，拖动中实时预览，松开记录一次修改。
- 已实现：DeckPageCanvas.tsx、deckDrag.ts、deck.css。前端类型检查、构建与 Windows 安装包 0.4.5-deck.9 构建通过；未做真实鼠标拖动和导出验收。
