/** DC-011 的验收基准。只做静态断言，运行时设计值仍由 tokens.css 提供。 */
const type = {
  caption: [11, 16],
  secondary: [12, 16],
  control: [13, 20],
  ui: [14, 20],
  section: [15, 20],
  dialog: [17, 24],
  page: [20, 28],
  display: [26, 32],
};
const spacing = { "2xs": 2, xs: 4, md: 8, lg: 12, xl: 16, "2xl": 24, "3xl": 40 };
const geometry = {
  "size-control": 32, "size-icon-button": 28, "size-tree-row": 28,
  "size-header": 44, "size-statusbar": 24, "size-ribbon": 44,
  "size-panel-min": 280, "size-reading-min": 320,
  "indent-tree": 16, "indent-outline": 12,
  "breakpoint-narrow": 960, "breakpoint-form": 560, "breakpoint-outline": 288,
};
// 轨道只引用尺寸名称。可拖动列不能被静态默认宽度替换。
const fluid = "minmax(0, 1fr)";
const grids = {
  shell: "var(--dc-size-ribbon) " + fluid,
  rows: fluid + " var(--dc-size-statusbar)",
  workbench: "var(--dc-left-track) " + fluid,
  panels: "var(--dc-left-track) " + fluid + " var(--dc-right-track)",
  narrow: "var(--dc-size-sidebar-min) " + fluid,
  settings: "var(--dc-size-settings-nav) " + fluid,
  form: "minmax(0, 14fr) minmax(0, 10fr)",
  stack: fluid,
  color: "var(--dc-size-control) var(--dc-size-hex-input) " + fluid,
  "color-action": "var(--dc-grid-color) var(--dc-size-icon-button)",
  figure: "minmax(0, var(--dc-size-figure-field)) " + fluid,
  properties: "var(--dc-size-props-label) " + fluid,
};
const documentSpaces = new Set([
  "editor-margin-small", "editor-margin-medium", "editor-margin-large",
  "block", "heading-top", "list-item", "code-x", "code-y", "quote-bar", "cell-x", "cell-y",
]);
// 这些表达式依赖树深、边框或文档页边距，不能简化成固定间距。
const offsets = new Set([
  "calc(-1 * var(--dc-border-width))",
  "calc(-1 * var(--dc-space-xl) - var(--dc-space-2xs))",
  "calc(var(--dc-indent-tree) / 2)",
  "calc(var(--dc-indent-outline) - var(--dc-indent-tree) / 2 - var(--dc-size-outline-guide))",
  "calc(var(--dc-space-md) + var(--dc-indent-tree))",
  "calc(var(--dc-space-md) + var(--dc-tree-depth, 0) * var(--dc-indent-tree))",
  "0 0 0 calc(var(--dc-border-width-quote) + var(--dc-space-quote-bar) * 2)",
  "var(--dc-space-2xl) var(--dc-editor-margin, var(--dc-space-editor-margin-medium)) var(--dc-space-3xl)",
  "var(--dc-space-2xs) var(--dc-space-md) var(--dc-space-2xs) calc(var(--dc-space-md) + var(--dc-indent-tree))",
  "var(--dc-space-2xs) var(--dc-space-md) var(--dc-space-2xs) calc(var(--dc-space-md) + var(--dc-indent-tree) * 2 + var(--dc-tree-depth, 0) * var(--dc-indent-tree))",
]);
const locked = /^--dc-(?:font-size|leading|grid|space|breakpoint)-/;
const expected = new Map();
for (const [name, tracks] of Object.entries(grids)) {
  expected.set("--dc-grid-" + name, tracks);
}
for (const [name, [size, height]] of Object.entries(type)) {
  expected.set("--dc-font-size-" + name, size + "px");
  expected.set("--dc-leading-" + name, height + "px");
}
for (const [name, size] of Object.entries(spacing)) {
  expected.set("--dc-space-" + name, size + "px");
}
for (const [name, size] of Object.entries(geometry)) {
  expected.set("--dc-" + name, size + "px");
}

/** 防止新增未批准的层级、覆盖暗色主题尺度或删除必要定义。 */
export function checkScale(root, report) {
  const names = new Set();
  root.walkDecls((decl) => {
    const { prop, value } = decl;
    if (!locked.test(prop) && !expected.has(prop)) {
      return;
    }
    const isDocument = prop === "--dc-font-size-body" ||
      (prop.startsWith("--dc-space-") && documentSpaces.has(prop.slice("--dc-space-".length)));
    if (names.has(prop) || (!isDocument && expected.get(prop) !== value)) {
      report(decl.source.start.line, decl.toString());
    }
    names.add(prop);
  });
  for (const name of expected.keys()) {
    if (!names.has(name)) {
      report(1, "缺少 " + name);
    }
  }
  return names;
}

/** 组件按角色引用；用户正文、标题标记和图表印刷排版沿用独立尺度。 */
export function checkLayout(prop, value, names) {
  if (locked.test(prop) || expected.has(prop)) {
    return false;
  }
  for (const [, ref] of value.matchAll(/var\(\s*(--dc-[\w-]+)/g)) {
    if (locked.test(ref) && !names.has(ref)) {
      return false;
    }
  }
  if (/^grid(?:-template(?:-columns|-rows)?|-auto-(?:columns|rows))?$/.test(prop)) {
    return /^var\(--dc-grid-[\w-]+\)$/.test(value);
  }
  if (prop === "line-height") {
    return /^var\(--dc-(?:leading|line-height)-[\w-]+\)$/.test(value) ||
      value === "var(--dc-editor-line-height, var(--dc-line-height-body))";
  }
  if (prop === "font-size") {
    return value === "inherit" || value === "var(--dc-editor-font-size, var(--dc-font-size-body))" ||
      /^var\(--dc-font-(?:size|scale)-[\w-]+\)$/.test(value);
  }
  if (prop === "font") {
    return value === "inherit";
  }
  if (/^(?:(?:row-|column-)?gap|padding|margin)(?:-|$)/.test(prop)) {
    if (offsets.has(value.replace(/\s+/g, " "))) {
      return true;
    }
    return value.split(/\s+/).every((part) =>
      /^(?:0|auto|var\(--dc-(?:space-[\w-]+|indent-[\w-]+|border-width)\))$/.test(part));
  }
  return true;
}
