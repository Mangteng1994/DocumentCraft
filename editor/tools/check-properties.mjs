import assert from "node:assert/strict";
import { load } from "./load-test-module.mjs";

const paths = load("paths.ts");
const tokens = load("styles/tokens.ts");
const links = load("features/figures/links.ts", { "../../styles/tokens": tokens });
const panes = load("components/PaneResizer.tsx", { "../styles/tokens": tokens, "../settings/settingsStore": {} });
const words = load("components/WordCountStatus.tsx", { "../store": {} }, "\nexport { formatCharacterCount };");
const images = load("editor/imageReferences.ts", { "../paths": paths, "./assets": load("editor/assets.ts", { "@tauri-apps/api/core": {} }) });

for (let i = 0; i <= 2000; i++) {
  for (const side of ["sidebar", "panel"]) {
    const width = panes.clampPaneWidth(side, i - 500);
    assert.ok(width >= tokens.paneWidth[side + "Min"] && width <= tokens.paneWidth[side + "Max"]);
    assert.equal(panes.clampPaneWidth(side, width), width);
  }
  for (const n of [i, i * 10000, i * 10000 + 9999]) {
    const parts = words.formatCharacterCount(n).split("万").map(Number);
    assert.equal(parts.length === 1 ? parts[0] : parts[0] * 10000 + parts[1], n);
  }
  const gap = i % 19 + 1;
  const a = { left: 0, top: 0, right: 100, bottom: 80 };
  const b = { ...a, left: 100 + gap, right: 200 + gap };
  const points = links.routeLink({ fromSide: "right", toSide: "left", fromAt: 0.2, toAt: 0.8 }, a, b, { stub: 10, tail: 8, lane: 8 });
  assert.equal(points.length, 2);
  assert.equal(points[0][1], points[1][1]);
  const anchor = links.labelAnchor(points);
  assert.equal(anchor[1], points[0][1]);
  assert.ok(anchor[0] >= a.right && anchor[0] <= b.left);
}

for (const base of ["C:/paper", "//server/share/论文", "D:/a b/图"]) {
  for (const part of ["note", "a b", "100%", "图#7", "😀", "原文(2)"]) {
    const doc = base + "/章节/n.md";
    const target = base + "/assets/" + part + ".png";
    const source = images.imageReferencePath(doc, target);
    assert.equal(images.imageSourceKey(doc, source), images.imageSourceKey(doc, target.replaceAll("/", "\\")));
    const md = "![原图](" + source + ")\n\n~~~\n" + source + "\n~~~";
    const revised = images.rewriteImageMarkdown(md, doc, target, base + "/assets/new.png");
    assert.ok(revised.includes("new.png"));
    assert.ok(revised.endsWith("~~~\n" + source + "\n~~~"));
    for (const suffix of ["-old", "2", "资料"]) {
      const sibling = base + suffix + "/" + part;
      assert.equal(paths.relativePath(base, sibling), sibling);
    }
    assert.equal(paths.relativePath(base.replaceAll("/", "\\"), doc), "章节/n.md");
  }
}
console.log("PASS: 2001 pane/count/route cases, 18 image and path combinations");

// 模拟滚动容器和延迟图片布局。用户输入后，旧锚点不能再接管滚动。
const viewport = load("editor/documentViewport.ts");
globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
};
for (let shift = 0; shift <= 500; shift += 5) {
  const container = Object.assign(new EventTarget(), {
    scrollTop: 100, scrollHeight: 3000, clientHeight: 400, clientTop: 0,
    isConnected: true, style: { overflowAnchor: "auto" },
    getBoundingClientRect: () => ({ top: 0 }),
  });
  const dom = Object.assign(new EventTarget(), { closest: () => container });
  let y = 120;
  const view = { dom, state: { doc: { content: { size: 10 } } }, coordsAtPos: () => ({ top: y - container.scrollTop }) };
  viewport.restoreDocumentViewport(view, { scrollTop: 100, anchor: { position: 1, offset: 20 } });
  y += shift;
  dom.dispatchEvent(new Event("load"));
  assert.equal(container.scrollTop, y - 20);
  container.dispatchEvent(new Event("wheel"));
  assert.equal(container.style.overflowAnchor, "auto");
  container.scrollTop = 0;
  dom.dispatchEvent(new Event("load"));
  assert.equal(container.scrollTop, 0);
}
console.log("PASS: 101 viewport shifts and manual overrides");
