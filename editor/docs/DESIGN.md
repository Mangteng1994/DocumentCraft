# 桌面界面尺度 · DC-011

DocumentCraft 采用一套桌面尺度。用 [Apple HIG 排版](https://developer.apple.com/design/human-interface-guidelines/typography) 和[布局](https://developer.apple.com/design/human-interface-guidelines/layout)决定文字主次、对齐和分组。保留 Windows 字体栈、现有明暗配色与用户文档排版。以下 CSS 像素值是项目选择。

| 组件 | 采用的规则 | 参考 |
| --- | --- | --- |
| 工作台、侧栏 | 窗口宽度不超过 960 时右栏浮在内容上，宽窗保留拖动并为正文预留至少 320。大纲容器宽度不超过 288 时工具按钮独占一行 | [Material 3](https://m3.material.io/m3/pages/grids-spacing) |
| 页签、菜单、输入和按钮 | 4 单位步长，工具栏高 44，控件高 32，树行与图标按钮高 28 | [Fluent 2](https://fluent2.microsoft.design/layout) |
| 设置、对话框、面板 | 以 8 为主要节奏，密集组内 4，面板内边距 12，对话框 16，设置正文 24 | [Carbon](https://www.carbondesignsystem.com/building-blocks/foundations/2x-grid/overview) |
| 列表和紧凑控件 | 共用 2、4、8、12、16、24、40 间距档，2 用于细部对齐 | [Atlassian](https://atlassian.design/foundations/spacing) |
| 设置项 | 24 份按 14/10 分给说明与操作，间隔 16。内容区不超过 560 时上下排列，间隔 8 | [Ant Design](https://ant.design/docs/spec/layout/?locale=en-US) |

| 文字角色 | 字号 / 行高 | 用途 |
| --- | --- | --- |
| caption | 11 / 16 | 状态栏、徽标 |
| secondary | 12 / 16 | 辅助说明 |
| control | 13 / 20 | 控件、菜单、文件树 |
| ui | 14 / 20 | 界面正文、设置项名称 |
| section | 15 / 20 | 分组标题 |
| dialog | 17 / 24 | 弹窗标题 |
| page | 20 / 28 | 设置页标题 |
| display | 26 / 32 | 欢迎页标题 |

[运行时令牌](../src/styles/tokens.css) 与 [Lint 验收基准](../tools/layout-contract.mjs) 分开维护。修改尺度需同时更新两处，运行 `npm --prefix editor run lint`。Markdown 正文字号、文档行距、科研图印刷尺寸和第三方源码不套用这张表。
