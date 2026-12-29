/** 用 PostCSS 与 TypeScript 语法树检查设计值，跳过第三方源码。 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import ts from "typescript";
import { checkLayout, checkScale } from "./layout-contract.mjs";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const read = (file) => readFileSync(src + file, "utf8");
const literal = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|lab|lch)\(|(?:\d*\.)?\d+(?:px|r?em|pt|ms|s|v[hw]|ch)\b/i;
const scalar = /^(?:font-?weight|font-?size|z-?index|line-?height|opacity)$/i;
const breakpoints = new Set();
const tokens = postcss.parse(read("styles/tokens.css"));
const scale = checkScale(tokens, (line, value) => report("styles/tokens.css", line, value));
tokens.walkDecls(/^--dc-breakpoint-/, (decl) => {
  breakpoints.add(decl.value);
});

function report(file, line, value) {
  console.error("src/" + file + ":" + line + ": 设计令牌或尺度不合规 " + value);
  process.exitCode = 1;
}

function checkCss(file) {
  const root = postcss.parse(read(file), { from: src + file });
  root.walkDecls((decl) => {
    // 拖动坐标是无单位的鼠标数据，允许按像素换算。
    const value = decl.value.replace(/var\(--dc-drag-[xy]\)\s*\*\s*1px/g, "");
    const role = decl.prop === "font-size" && value.match(/^var\(--dc-font-size-([\w-]+)\)$/);
    if (role && role[1] !== "body") {
      const leading = decl.parent.nodes.filter((node) => node.prop === "line-height");
      if (leading.length !== 1 || leading[0].value !== "var(--dc-leading-" + role[1] + ")") {
        report(file, decl.source.start.line, role[1] + " 字号与行高不匹配");
      }
    }
    if (!checkLayout(decl.prop, value, scale) || literal.test(value) || (scalar.test(decl.prop) && /^-?\d/.test(value) && !/^[01]$/.test(value))) {
      report(file, decl.source.start.line, decl.toString());
    }
  });
  // CSS 媒体查询无法直接用 var()，数值必须和断点令牌一致。
  root.walkAtRules(/^(media|container)$/, (rule) => {
    for (const unit of rule.params.matchAll(/[\d.]+(?:px|r?em)\b/g)) {
      if (!breakpoints.has(unit[0])) {
        report(file, rule.source.start.line, rule.params);
      }
    }
  });
}

function checkComponents(file) {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true);
  function inspect(node) {
    if (ts.isJsxAttribute(node) && node.initializer) {
      const name = node.name.getText(source);
      const value = ts.isJsxExpression(node.initializer) ? node.initializer.expression : node.initializer;
      if (name === "style" && value && ts.isObjectLiteralExpression(value)) {
        for (const prop of value.properties) {
          if (ts.isPropertyAssignment(prop)) {
            const key = prop.name.getText(source).replace(/["']/g, "");
            const css = key.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
            const input = prop.initializer;
            if ((ts.isStringLiteralLike(input) || ts.isNumericLiteral(input)) &&
                !checkLayout(css, input.text, scale)) {
              const pos = source.getLineAndCharacterOfPosition(input.getStart(source));
              report(file, pos.line + 1, prop.getText(source));
            } else {
              checkValue(input);
            }
          }
        }
      } else if (/^(size|strokeWidth|color|fill|stroke|fontSize|width|height)$/.test(name)) {
        checkValue(value);
      }
    }
    ts.forEachChild(node, inspect);
  }
  function checkValue(node) {
    if (!node) {
      return;
    }
    const numeric = ts.isNumericLiteral(node) && Number(node.text) > 1;
    if (numeric || (ts.isStringLiteralLike(node) && literal.test(node.text))) {
      const pos = source.getLineAndCharacterOfPosition(node.getStart(source));
      report(file, pos.line + 1, node.getText(source));
    }
  }
  inspect(source);
}

function scan(dir) {
  for (const entry of readdirSync(src + dir, { withFileTypes: true })) {
    const file = dir + entry.name;
    if (entry.isDirectory() && file !== "vendor") {
      scan(file + "/");
    } else if (file.endsWith(".css") && file !== "styles/tokens.css") {
      checkCss(file);
    } else if (file.endsWith(".tsx")) {
      checkComponents(file);
    }
  }
}
scan("");
