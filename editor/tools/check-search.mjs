/** 在真实 ProseMirror 文档上检查 UTF-16 定位和装饰范围，计时不含 WebView 绘制。 */
import assert from "node:assert/strict";
import { Schema } from "@tiptap/pm/model";
import { load } from "./load-test-module.mjs";

const { collectMatches, highlightMatches, indexNear } = load("editor/documentSearch.ts", {
  "../store": {}, "./editorHandle": {}, "./documentViewport": {},
}, "\nexport {collectMatches, highlightMatches, indexNear};");
const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "inline*" },
    text: { group: "inline" },
    leaf: { inline: true, group: "inline" },
    span: { inline: true, group: "inline", content: "text*" },
  },
  marks: { strong: {} },
});
const para = (content) => schema.node("paragraph", null, content);
const text = (s) => schema.text(s);
const make = (blocks) => schema.node("doc", null, blocks);
for (const prefix of ["", "甲", "🌍", "a\u0301", "İ", "🪐".repeat(33)]) {
  for (const query of ["A.🙂", "开头[", "(x)", "a+a", "1*2", "甲乙", "AaA"]) {
    const run = [text(prefix + query[0]), schema.text(query.slice(1), [schema.mark("strong")])];
    const separated = [text(query[0]), schema.node("leaf"), text(query.slice(1))];
    const doc = make([para(run), para(separated)]);
    const from = 1 + prefix.length;
    const match = collectMatches(doc, query);
    assert.deepEqual(match, [{ from, to: from + query.length }]);
    assert.equal(doc.textBetween(match[0].from, match[0].to), query);
  }
}

// 穷举每个字符有无行内容器，以及全部非空子串。每个容器的首尾分别占一个位置。
const symbols = ["🙂", "甲", "乙", "z", "Ω", "🪐"];
let checked = 0;
for (let mask = 0; mask < 2 ** symbols.length; mask++) {
  let position = 1;
  const offsets = [];
  const nodes = symbols.map((s, i) => {
    const nested = (mask >> i) & 1;
    const from = position + nested;
    const to = from + s.length;
    offsets.push({ from, to });
    position = to + nested;
    return nested ? schema.node("span", null, [text(s)]) : text(s);
  });
  const doc = make([para(nodes)]);
  for (let start = 0; start < symbols.length; start++) {
    for (let end = start; end < symbols.length; end++) {
      const query = symbols.slice(start, end + 1).join("");
      assert.deepEqual(collectMatches(doc, query), [{ from: offsets[start].from, to: offsets[end].to }]);
      checked++;
    }
  }
}
console.log("PASS: 42 marked/leaf combinations,", checked, "nested ranges");

const cases = [
  [100, "短段落🙂", "短"],
  [5000, "甲乙abcd".repeat(55), "无结果"],
  [1, "abc".repeat(500000), "z"],
  [5000, "xx关键词".repeat(20), "关键词"],
];
for (const [size, body, query] of cases) {
  const doc = make(Array.from({ length: size }, () => para([text(body)])));
  const samples = [];
  for (let i = 0; i < 12; i++) {
    const t = performance.now();
    const matches = collectMatches(doc, query);
    const cursor = Math.floor(doc.content.size / 2);
    const index = indexNear(matches, cursor);
    const decorations = highlightMatches(doc, matches, index);
    if (i >= 3) {
      samples.push(Number((performance.now() - t).toFixed(3)));
    }
    assert.equal(matches.length, size * (body.split(query).length - 1));
    assert.equal(decorations.find().length, Math.min(2000, matches.length));
    const near = matches.findIndex(m => m.to > cursor);
    assert.equal(index, near < 0 && matches.length ? 0 : near);
  }
  samples.sort((a, b) => a - b);
  console.log(size, body.length, query, samples[4], JSON.stringify(samples));
}
