/** 用独立的无头 Edge 配置验证文件树真实样式，样本不加载工作区或外部资源。 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";
const css = ["tokens", "app"].map(name =>
  readFileSync(new URL("../src/styles/" + name + ".css", import.meta.url), "utf8")).join("\n");

function verify() {
  const root = document.querySelector(".dc-tree");
  const header = root.querySelector(".dc-sidebar-header");
  const list = root.querySelector("ul");
  const create = root.querySelector(".dc-tree-create");
  let passed = 0;
  for (const width of [200, 300, 500]) {
    for (const height of [240, 510, 900]) {
      for (const count of [1, 100, 500]) {
        for (const visible of [true, false]) {
          root.parentNode.style.width = width + "px";
          root.parentNode.style.height = height + "px";
          create.style.display = visible ? "block" : "none";
          list.innerHTML = '<li class="dc-tree-row">文档.md</li>'.repeat(count);
          list.scrollTop = 0;
          const top = header.getBoundingClientRect().top;
          const middle = create.getBoundingClientRect().top;
          const first = list.firstElementChild.getBoundingClientRect().top;
          list.scrollTop = list.scrollHeight;
          const moved = first - list.firstElementChild.getBoundingClientRect().top;
          if (top !== header.getBoundingClientRect().top || middle !== create.getBoundingClientRect().top ||
              Math.abs(moved - list.scrollTop) > 1 || (list.scrollTop > 0) !== (count > 1) ||
              root.scrollHeight > root.clientHeight + 1 || list.clientHeight <= 0) {
            document.body.textContent = JSON.stringify({width,height,count,visible,moved,passed});
            return;
          }
          passed++;
        }
      }
    }
  }
  document.body.textContent = "passed=" + passed;
}

const browser = await chromium.launch({channel: "msedge", headless: true});
try {
  const page = await browser.newPage({offline: true});
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>${css}</style>
    <section><div class="dc-tree"><div class="dc-sidebar-header">工作区</div>
    <div class="dc-tree-create"><input></div><ul class="dc-tree-root"></ul></div></section>`);
  await page.evaluate(verify);
  const body = await page.locator("body").textContent();
  assert.equal(body, "passed=54", body?.slice(0, 200));
  console.log("Edge 文件树滚动与头部位置", body);
} finally {
  await browser.close();
}
