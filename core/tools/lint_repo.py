"""静态检查 Git 文件清单和 Python 核心入口，不导入业务模块。"""

import ast
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ROOT_FILES = {"README.md", "AGENTS.md", "FEATURE_LEDGER.md", ".gitignore"}
ROOT_DIRS = {"core", "editor", "scripts", ".github"}
SKILL_FILES = {
    ".agents/skills/evidence-first-delivery/SKILL.md",
    ".agents/skills/evidence-first-delivery/agents/openai.yaml",
}
OUTPUTS = ("editor/dist/", "editor/node_modules/", "editor/src-tauri/target/")
FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)


def check_python(path: Path) -> list[str]:
    """检查顶层公开函数的契约和同一行挤在一起的语句。"""
    tree = ast.parse(path.read_bytes(), filename=str(path))
    errors = []
    for node in tree.body:
        if not isinstance(node, FUNCTIONS) or node.name.startswith("_"):
            continue
        args = node.args
        params = [*args.posonlyargs, *args.args, *args.kwonlyargs, args.vararg, args.kwarg]
        if not node.returns or any(arg and not arg.annotation for arg in params):
            errors.append(f"{path}:{node.lineno}: {node.name} 缺少参数或返回类型")
        if not re.search(r"[\u4e00-\u9fff]", ast.get_docstring(node) or ""):
            errors.append(f"{path}:{node.lineno}: {node.name} 缺少中文文档字符串")

    seen = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.stmt):
            if node.lineno in seen:
                errors.append(f"{path}:{node.lineno}: 每行只写一条语句")
            seen.add(node.lineno)
    return errors


def main() -> int:
    """同时检查已入库和未忽略的新文件。"""
    files = subprocess.check_output(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], cwd=ROOT
    )
    errors = []
    names = set(files.decode("utf-8").split("\0")) - {""}
    for missing in sorted(ROOT_FILES - names):
        errors.append(f"{missing}: 缺少仓库入口文件")
    for name in sorted(names):
        top, sep, _ = name.partition("/")
        allowed = top in ROOT_DIRS if sep else name in ROOT_FILES
        if not (allowed or name in SKILL_FILES) or name.startswith(OUTPUTS):
            errors.append(f"{name}: 禁止入库，请检查目录或忽略配置")
            continue
        path = ROOT / name
        if not path.is_file():
            if name in ROOT_FILES:
                errors.append(f"{name}: 找不到文件")
            continue
        if name.startswith("scripts/") and path.suffix == ".ps1" and not path.read_bytes().isascii():
            errors.append(f"{name}: Windows PowerShell 构建脚本须为 ASCII")
        if name.startswith("core/src/") and path.suffix == ".py":
            errors.extend(check_python(path))
    for error in errors:
        print(error)
    return int(bool(errors))


if __name__ == "__main__":
    raise SystemExit(main())
