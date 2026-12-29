import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";

const local = createRequire(import.meta.url);
export function load(path, dependencies = {}, expose = "") {
  const source = readFileSync(new URL("../src/" + path, import.meta.url), "utf8") + expose;
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  const exports = {};
  new Function("exports", "require", compiled.outputText)(exports, (name) => {
    if (Object.hasOwn(dependencies, name)) {
      return dependencies[name];
    }
    if (name.startsWith(".") || name.startsWith("@tauri-apps/")) {
      throw new Error("测试必须显式提供应用和系统依赖 " + name);
    }
    return local(name);
  });
  return exports;
}
