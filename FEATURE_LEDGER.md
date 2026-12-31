# Feature Ledger

需求基线来自[共享设计对话](https://chatgpt.com/share/6af1985c-7af8-83ea-83f3-4cb3d453c294)。DocumentCraft 面向 Windows 与 WPS 的本地科研文档工作流。两条主线共用 Python 文档处理核心。CLI 面向用户和 Codex Skill，后续桌面入口通过本地 API 调用同一核心。AI 负责配图判断与规划，确定性引擎负责文件转换、资源校验和回插。

本轮切片为 Markdown 阅读编辑器：以 [VMark](https://github.com/xiaolai/vmark)（ISC）的编辑核心为基础重组精简的 Tauri 2 应用，侧栏保留文件树、文档大纲和工作区搜索三个视图，编辑区为多文档页签。MD 转 Word、科研配图、Copilot（工作区整理）和批注都作为编辑器功能接入，Python 核心以 `docflow` sidecar 形式提供 JSON 接口。MoSCoW 优先级相对于本轮。已实现表示已落代码，验收状态单独记录。

## Must

**DC-092 导入嵌入图片（Must，已实现，源码验收通过）**　图片保存到 Markdown 同级的 `assets/`，正文相对路径引用。相同内容复用，重名不覆盖，外链不下载。实现见 `markdown_import.py`、`import_images.py`，安装包回读检查见 `delivery.py`。七种扩展名合成样本的 20 处图片像素一致，原件不变。DOCX、PPTX、XLSX、HTML、HTM 的 16 处图片字节一致，PDF 图片按页、XLS 的 BIFF 位图按工作表转为 PNG。Word 8 处图片和前后文字顺序在编辑器解析、保存及重读后保持一致，40 个公式渲染及结构比对通过。Windows 图元文件保留原件并生成 PNG 预览，已核对 WMF，未实测 EMF。五项导入回归通过。未验证所有旧 XLS 图形对象、PDF 页面排版或浮动图片精确坐标。

**DC-092 本地导入 Markdown（Must，已实现，源码验收通过）**　在显示所有文件时，右键单个 DOCX、PDF、PPTX、XLS、XLSX、HTML 或 HTM 可用 MarkItDown 本地转换。成功后在原目录新建同名 Markdown，重名递增编号，刷新文件树并打开结果。失败给出原因，不改原件或已有文件。暂不含批量转换和 Copilot 附件。实现见 `markdown_import.py`、`cli.py`、`TreeContextMenu.tsx`、`documentActions.ts` 和 `scripts/build-sidecar.ps1`。公式保护见 `word_math.py`。首次直接转换因下括号处理异常丢失 40 个公式。修正后七种扩展名样本均保留关键内容和原件，20 组行内与独立公式共 40 个经编辑器保存重读无丢失，KaTeX 字符和指定结构标签比对通过。两个回归用例通过。安装包回读检查见 `core/tools/delivery.py`，待 CI/CD 执行。未验证扫描件、MathType 或完整桌面交互。

**0.4.13（DC-001、038、063，Must，已发布并验收）** [交付](https://github.com/Mangteng1994/DocumentCraft/actions/runs/52514825035) 对应 a593408。Python 42 项通过，Rust 11 项通过、2 项忽略，Edge 54 组通过。[Windows 验收](https://github.com/Mangteng1994/DocumentCraft/actions/runs/52518162609) 通过全新安装及 0.4.12 允许联网并启用自动检查和下载后升级重启。正式包内置组件导出 269 页样稿，383 条公式逐条与 Pandoc 单独转换的数学结构、属性和文本一致，49 个编号在 WPS 导出的 PDF 右侧各定位一次。签名覆盖 Tauri 更新，未签 Authenticode。

**DC-001 编号矩阵（Must，核心与 WPS 样稿已验收，0.4.13 已发布）** 0.4.12 误拒 338 字符的四行矩阵。equations.py 按列估算并局部调整宽矩阵字号。原稿预检、整稿导出通过，383 条公式与独立 Pandoc 对照的数学节点与文本一致，49 个编号顺序一致。WPS 12 第 173 页的 4-17 等号、矩阵与编号同行，16 格和 12 个上标核对通过。test_conversion.py 增加编号矩阵回归，保留超长单行拒绝。核心 42 项通过。其他模板、Word 桌面排版未验收。

**Windows 发布后验收（DC-038、DC-063，0.4.12 已验收）** 在两台全新的 Windows 运行器上分别安装公开版本、从 0.4.9 自动发现并下载更新后点击安装。核对重启、安装记录、编辑器与随包资源哈希、当前版本检查结果，留存截图。验收不接触签名环境或用户本机安装。

**0.4.12 交付（DC-038，Must，已发布）** [交付运行](https://github.com/Mangteng1994/DocumentCraft/actions/runs/52486525998) 对应 `931a11d`。Python 41 项通过，Rust 11 项通过、2 项跳过，Edge 54 组通过。解包复核编辑器、转换组件和模板，随包组件实际生成带编号的 Word 数学对象。回下载的候选安装包 SHA-256 与构建记录一致，值为 `8a69a0b8c36ca4d2b9e7b64ea0272876104514d339dd375af6f50e14104e94c8`。补齐口令后公钥验签、草稿回读和匿名下载通过。[全新安装和从 0.4.9 升级通过](https://github.com/Mangteng1994/DocumentCraft/actions/runs/52493778408)。

**0.4.11 交付（DC-038，未发布）** [标签构建](https://github.com/Mangteng1994/DocumentCraft/actions/runs/52484224430) 已通过安装包资源核验。内置转换组件在英文 Windows 输出中文成功提示时触发 CP1252 编码异常，发布被阻断。后续版本保留非 JSON 入口并校验中文输出。

**0.4.10 交付（DC-038，未发布）** [标签构建](https://github.com/Mangteng1994/DocumentCraft/actions/runs/52481301559) 在解包校验阶段停止，未签名、未发布。Tauri 为 NSIS 写入唯一的 NSS 标记，随后恢复构建文件中的 UNK。保留标签和失败记录，后续版本仅对构建文件做该处转换后核对完整哈希。

**DC-038 Windows 持续交付（Must，部分验收）** [工作流](.github/workflows/release.yml) 调用同提交 CI，手动运行仅生成试用包，主分支历史中的新版本标签才进入签名发布。由 scripts/bundle-editor.ps1、scripts/publish-release.ps1 与 core/tools/delivery.py 处理候选包、解包转换、签名复验、草稿回读和公开下载复核。已回读 GitHub 的 release 环境，仅允许 v* 标签。core/tests/test_cd.py、云端候选构建和失败阻断已验证。见 [发布说明](README.md#github-actions-持续交付)。

**DC-091（Must，部分验收）** 目标为全项目提速 100 倍、保功能减半、历史修复属性化、隐式约束证明或反例。第二轮在 documentSearch.ts、workspace.rs、textindex.rs、converter.py、ai.py 等合并重复处理。相对本轮起点，长单段未命中快 418 倍，5 万文件索引搜索快 1.74 倍，完整混合导出快 1.11 倍。源码非空行 39,751 → 39,787 → 39,711。新增三个边界反例及回归。Python 36 通过，Rust 55 通过 6 跳过，Edge 54 组、前端构建及检查通过。四个全量目标仍未达成，详见 [第二轮证据](editor/docs/INVARIANTS.md#第二轮验证)。

**DC-054、085、001、063、090（Must，P0 部分验收）**　按专业评估 A1–A5 验证外改冲突、图片改名强停恢复、公式交稿、资料外发及安装升级。分别以文件内容、引用完整性、真实排版、请求范围、签名和恢复记录判断，不以编译代替验收。实现见 workspace.rs、image_rename/、equations.py、chatClient.ts、editor_api.py、updaterStore.ts、发布脚本。双进程 20 轮、保存 100 例、恢复 6 例及 WPS 六稿实测。Python 23 通过，Rust 47 通过、5 跳过。独立 Word、完整联网审计、正式安装升级未通过验收。[证据与限制](editor/docs/P0_VERIFICATION.md)。

**DC-011 桌面验收（Must，所列场景已验收）**　720×480 至 1440×900 验收工作台、九个设置页、弹窗和交互。状态栏（DC-056）不撑高页面，十条最近记录（DC-049）首尾可达，大纲筛选不越界，双栏拖动（DC-055）保留正文，子菜单（DC-044）在视口内。直接右键表格可操作，撤销回原稿时页签（DC-054）清除未保存标记。设置切页复位，更新日志按钮不压缩。实现见 editor/src/styles、sidebar/OutlineView.tsx（DC-031）、editor/EditorContextMenu.tsx、editor/MarkdownEditor.tsx、components/PopupMenu.tsx、features/settings/SettingsModal.tsx 及 editor/tools/layout-contract.mjs。Windows Tauri 调试窗口实测打开临时样例、缩窗、大纲折叠、表格右键插行与撤销。Edge 模拟 IPC 七档宽度共 107 个布局与 57 个交互画面，页面级溢出均为 0，含逐画面复核共 1431 项断言通过。仓库和界面 Lint、tsc 与 Vite 构建通过。报告 out/visual/index.html。未验收安装包、真实外发及更新安装。

**DC-011 全站界面尺度（Must，已实现，静态检查通过）**　以 Apple HIG 为主，统一桌面壳、侧栏、表单、弹窗与工具面板的间距、字号和栅格。窄设置窗改为上下排列，保留文档与印刷尺寸。八档界面字号与行高、七档间距及十二种栅格见 editor/src/styles/tokens.css、app.css、features/figures/lab/lab.css。editor/tools/layout-contract.mjs 与 lint-ui.mjs 校验定义和引用。规范取舍见 editor/docs/DESIGN.md。仓库 Lint、界面 Lint、tsc --noEmit 通过。桌面视觉与交互结果见上方 DC-011 桌面验收。

**DC-090 工程规则自动化（Must，已实现，部分验收）**　仓库结构、构建输出、核心公开函数、界面令牌（DC-011）与配图 Skill（DC-061）由本地和 CI 检查。违规须定位到文件，配图示例须通过实际校验器。core/tools/lint_repo.py、editor/tools/lint-ui.mjs、tsc --noEmit 及 scripts/build-sidecar.ps1 语法检查通过。配图约束见 core/tests/test_figure_guide.py，Windows CI 见 .github/workflows/checks.yml。单元测试、构建路径拦截和远程 CI 未测试。

**DC-001 公式编号（Must，CLI 已验收）**　独立块公式末尾的 `\tag{编号}` 应在严格模式下导出为可编辑公式和右侧编号。以 5-4、5-16、5-21 为基准，核对编号顺序、公式结构和源文件不变，其他无效命令仍应报错。实现见 core/src/documentcraft/equations.py 和 converter.py。Pandoc 3.10 配合内置模板的基线退出码为 3，修复后 CLI 返回 0，三条 OMML 与无编号对照组规范化 XML 一致。core/tests 共 17 项通过，未验证 WPS 视觉排版。

**0.4.9 修订发布（DC-001、DC-038）**　用户确认试用通过。GitHub Release 使用相同的 Windows x64 试用包，更新签名、公网自动更新清单和安装包 SHA-256 已核对。标签 `v0.4.9` 指向提交 `32ab7de`。已安装 0.4.9 的用户可手动覆盖安装。

**DC-038 本地安装包的 Windows 加载器（Must，已修复并重新打包）**　本地试用包与正式包通过同一 MSVC 入口构建；从安装包提取的编辑器不依赖 WebView2Loader.dll 和 libunwind.dll，随包转换组件包含 SVG 双格式修改。实现见 `scripts/bundle-editor.ps1` 和 `editor/src-tauri/build.rs`。已从 0.4.9 试用包提取编辑器，核对 PE 导入表及转换组件、模板哈希；安装和启动未测试。

**DC-001 SVG 双格式导出（Must，已实现，用户确认本轮试用通过）**　同一张图在 DOCX 中嵌入 SVG 原图与 PNG 预览，独立图使用模板图片样式，连续图片可共用图名。预览在系统临时目录生成，输出到共享盘时无需在共享子目录写入预览。实现见 `core/src/documentcraft/converter.py` 和 `svg_images.py`。Python 语法检查及 Windows x64 打包通过，安装包中的转换组件和模板已核对。本轮未执行自动化导出测试。

**DC-001 SVG 图片导出（Must，已实现并发布）**　MD 转 Word 时由随包组件在临时目录内将本地 SVG 转为 PNG。独立 SVG 沿用模板图片样式，并参与已有的连续图片与图名识别。转换只替换交给 Pandoc 的临时图片路径，原 Markdown 和 SVG 保持原样。Windows 安装包运行时无需另外安装 `rsvg-convert`。实现见 `core/src/documentcraft/converter.py`、`core/pyproject.toml` 和 `scripts/build-sidecar.ps1`。Python 语法检查通过，0.4.9 安装包包含渲染器与许可证，未运行 Word 导出测试。

**0.4.9 首次发布（DC-001、DC-038）**　2026-12-03 发布 Windows x64 安装包。首次发布包由提交 `7257cd9` 构建。TypeScript、Vite、MSVC Release 和 NSIS 构建通过。已核对安装包内置文件、更新签名、GitHub 安装包 SHA-256 和公开的 `latest.json`。

**DC-021 连续图片共用图名（Must，已验收）**　MD 转 Word 时，连续两张及以上的独立图片逐张成段，应用模板图片样式，对齐由模板决定。紧随末图的单行文字可作为整组图名，仅应用一次模板图名样式。保留已识别的单图题注和紧邻表格的题注。实现见 `core/src/documentcraft/captions.py`，沿用 `templates.py` 的图片和图名样式映射。Python 语法检查通过，用户在 0.4.8 本地试用中确认连续图片导出通过。

**DC-063 更新日志（Must，已验收）**　「设置 → 关于与更新」点击「更新日志」打开应用内窗口，读取 GitHub 正式版本说明，优先显示当前版本，可切换版本。读取失败时可重试或打开 GitHub 版本列表。实现见 `UpdateSettings.tsx`、`ReleaseNotesDialog.tsx`、`markdownRender.ts`、`app.css` 和 `capabilities/default.json`。TypeScript 静态检查通过，用户在 0.4.8 本地试用中确认更新日志通过。

**0.4.8 发布（DC-021、DC-063、DC-038）**　2026-12-03 发布 Windows x64 安装包。发布标签 `v0.4.8` 对应提交 `2cdf774`，安装包与用户试用文件的 SHA-256 一致。更新签名经项目公钥校验，安装包和公开自动更新清单均已核对。

**DC-089 五彩标题大纲（Must，已实现）**　「设置 → 文件」在五彩文件大纲（DC-068，界面名称由「五彩文档大纲」改为「五彩文件大纲」以区分）下方新增「五彩标题大纲」复选框，默认勾选；启用时旁边有「配置」按钮，配置窗口按 H1～H6 各一行：色块、HEX（#RRGGBB）与大纲效果预览，可恢复默认，保存时校验 HEX，取消或 Esc 放弃修改且不关闭设置窗口；取消勾选只停用着色、保留颜色。启用后左侧「大纲」中 H1～H6 标记为对应颜色的浅底标签，子标题列表左侧有父标题颜色的细引导线，当前章节行底色带该级别的浅色；标题文字保持正文色，不做整行彩色背景。默认色与文件大纲同一莫兰迪色系，H1～H6 依次为红 `#B97C7C`、橙 `#C89A73`、黄 `#B3A46E`、绿 `#87A28A`、蓝 `#7B93AC`、紫 `#9C8BB4`（其中四色直接复用文件颜色）；两个大纲交互方式一致，但颜色含义不同（文件类型与标题级别），不共用同一份配置。混色比例为设计令牌，浅色与深色主题各有取值，标记文字混入正文色保证可读。实现见 `settings/schema.ts` 的 `colorfulHeadings`、`normalizeColorfulHeadings`，`styles/tokens.ts` 的 `headingLevelColorDefaults`，`tokens.css` 的 `--dc-mix-outline-*`、`--dc-size-outline-guide`，`features/settings/ColorfulHeadingSettings.tsx`、`FilesSettings.tsx`、`ColorfulOutlineSettings.tsx`，`sidebar/OutlineView.tsx`、`styles/app.css`，用户说明 `editor/docs/USER_GUIDE.md`。未测试（用户未要求，未执行类型检查与界面验收）。

**DC-073 音轨移除选项（Must，已实现）**　压缩视频时可选择移除所有音轨，默认保留；勾选后原本有音轨的视频即使节省不足 5% 也应用移除，处理失败或视频不支持时保留原视频。结果另存，原文件不变。实现见 `media_compress.py`、`compressStore.ts`、`CompressDialog.tsx`；未测试。

**DC-087 重启恢复编辑会话（Must，已实现）**　重新打开软件后，恢复上次的工作区、Markdown 页签顺序与活动页签、正文阅读位置、左栏选中的视图、各工作区文件树展开状态和各文档大纲折叠状态。活动文档不可读时，尝试打开其余页签。实现见 `editorSession.ts`、`documentActions.ts`、`App.tsx`、`MarkdownEditor.tsx`、`documentViewport.ts`、`store.ts`、`OutlineView.tsx` 与 `updaterStore.ts`。TypeScript 静态检查通过，未测试。

**DC-088 刷新 Markdown 页签（Must，已实现）**　点击活动页签的刷新按钮，从磁盘重新读取正文，刷新原路径被替换的本地图片及正文对应的大纲、搜索和批注。未保存的编辑需确认后才可丢弃，读取失败时保留当前内容。实现见 `DocumentTabs.tsx`、`documentActions.ts`、`editorHandle.ts`、`assets.ts`、`imageSupport.ts`、`MarkdownEditor.tsx` 与 `DocumentSearchBar.tsx`。TypeScript 静态检查通过，未测试。

**DC-033 跨段高亮（Must，已实现）**　一次连续选区保存一条批注，正文高亮覆盖首段到末段实际选中的文字。点击侧栏从首段开始显示，重开与分享保留范围，历史批注按已有摘录定位。实现见 `annotations.ts`、`CommentsPanel.tsx`、`documentActions.ts` 与 `editor_api.py`。TypeScript 静态检查与 Python 语法检查通过，未测试。

**0.4.7 发布（DC-033、DC-038）**　Windows x64 安装包包含跨段批注选区改进。TypeScript、Vite、MSVC Release 和 NSIS 构建通过。已核对安装包内置资源、项目公钥签名、GitHub Release 资产哈希及自动更新清单。发布标签 `v0.4.7` 对应提交 `6fdb531`。跨段交互和安装流程未测试。

**DC-033 跨段选区（Must，已实现）**　右键或侧栏添加批注时，以文档顺序中首个选到有效文字的段落为锚点，摘录和跳转范围取该段实际选中的文字。反向拖选遵循相同规则。实现见 `annotations.ts`、`CommentsPanel.tsx`。TypeScript 静态检查通过，未测试。

**2026-12-01 打包（DC-038，Must，已发布）**　Windows x64 0.4.6 安装包包含 DC-033 与 DC-054 修订。Python sidecar 已重建，TypeScript、Vite、MSVC Release 和 NSIS 构建通过。安装包文件版本与产品版本均为 0.4.6，大小 117.45 MiB。已从安装包中读取并核对编辑器、sidecar 与内置模板，校验值见 `out/release/build-0.4.6.json`。自动更新签名已通过项目公钥校验，GitHub Release 已发布并核对安装包哈希与更新清单。本轮未执行安装验收。

**2026-11-30 修订（Must，本机原生窗口已验收）**

- DC-033　批注读写复用同一个后台进程。新增批注按原文与前后文保存，省去重读全文计算哈希的开销。提交后显示「正在保存…」，点击摘录或批注内容会展开目标并选中原文所在行，无法唯一匹配时显示「待定位」。实现见 `cli.py`、`editor_api.py`、`docflow.rs`、`annotations.ts`、`CommentsPanel.tsx`、`editorHandle.ts`。
- DC-054　切换页签先显示正文与已有批注，后台刷新所属文档的批注。连续打开文件时以最后一次选择为准。读取共享文件移至后台，首次显示省去全文序列化，切回已有文档复用大纲。实现见 `workspace.rs`、`documentActions.ts`、`editorHandle.ts`、`headingFold.ts`。
- DC-033 验收。Windows 原生 Tauri + WebView2、真实 Python 进程与 SQLite。右键和侧栏均可添加，点击批注后折叠章节展开，长段落中的目标选区完整落在视口内。重复原文显示待定位。关闭并重开后，两篇文档的五条批注归属和正文逐条核对通过，Markdown 与测试输入逐字节一致。常驻服务的同名文档与错误恢复回归用例通过。
- DC-054 验收。两篇本地 Markdown 各 336,606 字节，首次打开至正文显示分别为 177、157 毫秒，来回切换十次为 33～83 毫秒，中位数 53 毫秒。临时锁住批注库 1.2 秒，等待保存期间切至另一页签用时 85 毫秒，提交后结果只出现在原页签。Rust 的文件读写回归用例通过。
- 相同样文的本地后台写入计时，每版各新增十条。改动前（`ae41b94`，逐次启动源码 CLI）中位数 422.5 毫秒，改动后（已启动的批注服务）88.5 毫秒，另测服务启动至首次列表响应 254.3 毫秒。当前原生窗口点击保存至列表显示的四次观测为 156～435 毫秒。未在网络共享或新安装包中测量。

| ID | 功能 | 验收条件 | 状态与实现 |
| --- | --- | --- | --- |
| DC-001 | Markdown 解析与 DOCX 输出 | 标题、段落、列表、表格、代码、公式和本地图按正文顺序写入可编辑 DOCX | 已实现 · Pandoc JSON AST → DOCX |
| DC-002 | 样式模板 | 输出采用参考文件的样式、页面设置与页眉页脚 | 已实现 · Pandoc `--reference-doc` |
| DC-003 | 完整模板 | 在唯一正文锚点处插入内容，保留前后固定正文、封面和分节 | 已实现 · OOXML 模板为主文档，合并生成内容 |
| DC-004 | CLI 和文件保护 | 支持明确输入、模板、输出和模式，失败时返回非零状态，默认保护已有输出 | 已实现 · `docflow md-to-word` |
| DC-010 | 科研报告配图 | 自动配图区分缺图、新增、实图和待确认；按实际标题层级盘点总览、场景和细图；插入位置独立于取证范围；逐节记录未单独出图的理由，区分规划遗漏、候选校验和绘制失败。蓝图重建支持分层架构、三栏路线和时间轴 | 已实现 · `illustration.py`、`ai.py`。前一版去图稿实跑识别 32 处引用，13 个候选均回插，已对照旧版 19 图；本轮补强未测试 |
| DC-011 | 界面 100% tokenized | 界面自定义设计值全部通过语义 design tokens 引用，静态检查见 editor/tools/lint-ui.mjs | 已实现 · 阅读编辑器的令牌定义在 `editor/src/styles/tokens.css`、`tokens.ts`，组件样式只引用 token；媒体查询断点由静态检查核对 `--dc-breakpoint-narrow` |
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
| DC-036 | 编辑器 AI 设置 | 兼容 API 与 ChatGPT 套餐两种连接；登录、取消、退出、模型和推理强度选择并保存；API Key 仅保留在当前会话 | 部分验收 · 移入「设置 → AI 连接」`editor/src/features/settings/AIConnectionSettings.tsx`；登录、取消与模型读取未执行 |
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
| DC-077 | 大纲按级折叠（DC-057 的扩展） | 大纲头部新增「折叠到级别」菜单，列出「只留一级标题」「只留到二级标题」「只留到三级标题」并标出快捷键；对应快捷键默认 `Ctrl+Alt+1`、`Ctrl+Alt+2`、`Ctrl+Alt+3`，可在「设置 → 快捷键」修改，全局生效，触发时侧栏自动切到大纲视图；快捷键在捕获阶段分发，因此 `Ctrl+Alt+1～3` 会盖掉 TipTap 自带的 `Mod-Alt-1～3` 设标题（`Ctrl+1～6` 不受影响）。「只留到 N 级」指级别不小于 N 且带子标题的标题收起，其余展开；跳级文档（如 H1 下直接是 H3）中被跳过的深层标题仍会显示，因为大纲是树形、不能只隐藏部分子节点。折叠状态按文档路径保存，切换文档和重启时恢复（见 DC-087） | 已实现；折叠菜单和快捷键已通过浏览器（模拟 IPC）手动检查，折叠状态恢复未测试 · `editor/src/sidebar/OutlineView.tsx`、`editor/src/store.ts`、`editor/src/settings/schema.ts`、`editor/src/settings/useHotkeys.ts` |
| DC-078 | 正文标题收拢 | 编辑区每个顶层标题文字末尾有收拢按钮（引用、列表里的标题不提供），悬停显示，已收拢时常显；点击后该标题下直到下一个同级或更高级标题之前的内容隐藏，标题自身与其编号变浅灰；再点展开。收拢只是视图状态：不改文档、不进撤销栈、不写入 Markdown；编辑时位置随文档映射，标题被删除则丢弃。光标或选区进入被隐藏区域时（大纲点击、搜索定位、批注定位、方向键）自动展开对应标题；收拢时若光标在范围内则移到标题末尾。收拢状态随各页签的编辑状态保存和恢复；关闭页签后重新打开则不保留 | 已实现；浏览器（模拟 IPC）手动检查通过：收拢整节隐藏、标题与按钮变灰、点大纲里被收拢的标题自动展开、收拢不使文档变为未保存，未做原生窗口验收 · `editor/src/editor/headingFold.ts`、`extensions.ts`、`editor/src/styles/app.css`、`tokens.css`（`--dc-color-heading-folded`） |
| DC-079 | 图片路径浮窗 | 在编辑区点击图片，图片下方弹出浮窗，显示 Markdown 中的原路径与解析后的绝对路径（网络地址只显示地址）；提供「复制路径」「打开所在文件夹」（网络地址不提供后者）；找不到的图片同样显示路径便于排查；按 Esc、点击浮窗外、编辑区滚动、文档内容变化或切换文档时关闭，不影响图片拖拽。图片文件重命名与引用同步见 DC-085；任意编辑图片地址留待后续 | 已实现；浏览器（模拟 IPC）手动检查通过：缺图显示相对路径、本地位置和提示且「打开所在文件夹」置灰，内嵌图只显示复制，Esc 关闭，未做原生窗口验收（复制到剪贴板与资源管理器定位依赖 Tauri 原生接口，未试） · `editor/src/editor/ImagePathPopover.tsx`、`MarkdownEditor.tsx`、`assets.ts`、`editor/src/store.ts` |
| DC-080 | 编辑区表格横向滚动 | 列多或内容长的表格不再被压成窄列逐字折行，而是保持列的最小宽度并在表格内出现横向滚动条；列最小宽度为令牌 `--dc-size-table-col-min`。原因：此前 `word-break: break-word` 把单元格最小宽度压到一个字符，表格永远不会超出版心，滚动条不出现 | 已实现；浏览器手动检查通过：9 列长文本表格在 697 像素版心内 scrollWidth 995 出现横向滚动条，旧样式下 scrollWidth 等于 clientWidth（697）无法滚动 · `editor/src/styles/app.css`、`tokens.css` |
| DC-082 | 定位当前文档 | 文件树头部新增「定位当前文件」按钮；点击展开当前活跃文档的各级父文件夹并滚动到文件行，支持按需加载；文档位于其他工作区时切换到其所在目录；无文档时按钮置灰 | 已实现，未测试（用户未要求） · Must；`editor/src/sidebar/FileTree.tsx`、`editor/src/styles/app.css`、`tokens.css`；按路径逐级读取，切换文档或工作区后停止旧定位；隐藏目录、文件已不存在或目录列表被截断而未包含目标时提示原因，窄侧栏工具栏可换行 |
| DC-083 | 当前文档与选区字数 | 整个窗口右下角显示活跃 Markdown 正文与选区字数；编辑、撤销、选区变化、切换页签后同步更新；统计文本中的非空白 Unicode 字符（含标点），不计 Markdown 格式标记、图片和只读原子节点；全文和选区达到 1 万字时按「万＋余数」显示（如 254032 → 25万4032、10000 → 1万），不足 1 万直接显示整数；未打开文档时隐藏 | 已实现，未测试（用户未要求） · Must；`editor/src/editor/wordCount.ts`、`MarkdownEditor.tsx`、`editorHandle.ts`、`editor/src/store.ts`、`components/WordCountStatus.tsx`、`App.tsx`、`styles/app.css`；缓存未改变节点的字数，表格多单元格选区逐段统计，使用已有设计令牌 |
| DC-084 | Markdown 转 Word 表格所有框线 | 样式模板与完整模板模式导出的 Markdown 表格均显示全部外框及内部横竖线，采用黑色 0.5 磅单实线；覆盖生成表格及单元格的无边框设置，完整模板原有表格保持原样 | 已实现并打包 0.4.5，未测试（用户未要求） · Must；`core/src/documentcraft/templates.py` 的 `apply_generated_table_borders`，在 `apply_template_styles` 中对生成内容统一处理；表格级和单元格级显式边框覆盖无框线，保存分支同步生效 |
| DC-085 | 图片重命名并保持工作区引用 | 点击图片后的路径浮窗提供重命名，保留图片扩展名，重名与非法名称拒绝；实际修改 assets 内图片文件名，并同步整个工作区 Markdown 中的行内与引用式图片地址，以及已打开页签中的引用；保留其他未保存修改；涉及回写的文件发生外部变更时中止；写入失败时恢复并报告恢复异常；界面设计值统一引用设计令牌 | 已实现并打包 0.4.5，未测试（用户未要求） · Must；`editor/src/editor/ImagePathPopover.tsx`、`imageReferences.ts`、`documentActions.ts`、`src-tauri/src/image_rename.rs`；支持行内图片、引用定义及链接的局部改写，保留其他原文；更新页签现场并保留未保存修改，撤销/重做时纠正旧地址；同名拒绝覆盖，独占句柄核对原文，失败时恢复并列出恢复异常 |
| DC-086 | 当前 Markdown 文档内搜索与定位 | 焦点在编辑区时 Ctrl+F 打开文档顶部搜索栏，按正文纯文本不区分大小写搜索；覆盖标题、段落、列表、表格、代码块及跨格式边界的文字；显示当前/总命中数，高亮并定位命中，Enter/F3 下一处、Shift+Enter/Shift+F3 上一处，首尾循环，Esc 或关闭按钮收起并返回编辑；定位被收拢章节时展开；切换页签后按当前文档更新，搜索不改内容或未保存状态；焦点在侧栏等区域时保留工作区搜索 | 已实现并打包 0.4.5，未测试（用户未要求） · Must；`editor/src/editor/documentSearch.ts`、`DocumentSearchBar.tsx`、`MarkdownEditor.tsx`、`extensions.ts`、`editor/src/settings/useHotkeys.ts`、`schema.ts`、`styles/tokens.css`、`app.css`；按编辑器文本位置搜索，跨加粗等格式匹配，选区定位触发章节展开；使用装饰而非修改正文，全部命中均可定位，同时高亮当前附近最多 2000 处以控制长文档 DOM 数量 |

## Should

| ID | 功能 | 验收条件 | 状态 |
| --- | --- | --- | --- |
| DC-081 | 中文用户说明 | 为 0.4.2 桌面版提供操作说明与独立的用户功能说明；覆盖文件管理、编辑与搜索、批注、AI 连接与 Copilot、Word 导出、科研配图、媒体压缩及更新；功能说明仅描述用户用途、可用能力和必要限制，不包含开发与项目内部信息；README 提供入口 | 已编写 · `editor/docs/USER_GUIDE.md`、`editor/docs/FEATURES.md`，入口为 `README.md`「阅读编辑器」；已核对功能范围和用户文案，未进行应用内操作验收；未测试（用户未要求） |
| DC-062 | 科研配图分阶段模型与视觉复核 | 规划、单图和视觉复核可使用同一连接下的不同模型；视觉复核默认关闭，开启后最多两轮，修订失败可保留原预览 | 已实现 · `figure_workflow.py`、`ai.py`、`siwc.py`、`editor/src/features/figures/workflow.tsx`、`FigureSettings.tsx`；模拟接口核对了视觉复核的图片和取证载荷，真实模型未测试 |
| DC-063 | 自动检查与更新 | 启动时与之后每 6 小时检查本仓库 GitHub 最新正式 Release（预发布不拉取），间隔以上次检查时间计算，重启不重复请求；发现新版本后默认自动下载，状态栏右侧提示，由用户点击「重启并安装」，不自动关闭程序；「设置 → 关于与更新」显示当前版本、上次检查时间，可手动检查，可分别关闭自动检查与自动下载，显示新版本说明与下载进度；安装包经 minisign 签名校验；有未保存页签时先询问，有 docflow 任务时拒绝安装；网络失败只在设置页显示，下个周期重试；开发模式不自动检查 | 已实现并已发布 0.3.0（待 0.3.1 验证完整更新流程）· `editor/src/features/updater/`、`settings/schema.ts` 的 `update`、`src-tauri/src/docflow.rs` 的 `docflow_active`、`tauri.conf.json` 的 `plugins.updater`、`scripts/publish-release.ps1`、`scripts/build-release.ps1`；已核对：仓库已公开；MSVC 工具链编译通过并生成签名安装包；`v0.3.0` Release 已发布，匿名访问 `releases/latest/download/latest.json` 返回 200 且内容与本地一致，签名密钥 ID 与配置的公钥一致（4A7445FF4D67F92A）。未验证：在已安装的 0.3.0 上检查、下载并安装更新的完整流程（需要发布更高版本 0.3.1 后实测）；0.2.9 及更早的安装没有更新功能，必须手动安装一次 |

| ID | 功能 | 验收条件 | 状态与实现 |
| --- | --- | --- | --- |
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
| DC-019 | HTML 转 PPT | 可在导航中独立接入 HTML 转 PPT 工作流 | 后续切片 |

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
