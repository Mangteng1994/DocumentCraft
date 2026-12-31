"""面向用户、Codex Skill 和阅读编辑器 sidecar 的 CLI。"""

import argparse
from io import TextIOWrapper
import json
import sqlite3
import sys
from pathlib import Path

from . import editor_api, media_compress
from .converter import convert
from .templates import ConversionError

# sidecar 子命令始终输出 JSON。md-to-word 为兼容既有脚本，仅在 --json 时输出 JSON。
EDITOR_COMMANDS = {"notes", "share", "illustrate", "assistant", "ai", "chat", "compress", "notes-serve", "to-markdown"}


def _read_payload() -> dict:
    """读取编辑器经标准输入传来的 JSON 对象。"""
    raw = sys.stdin.buffer.read().decode("utf-8-sig")
    if not raw.strip():
        return {}
    payload = json.loads(raw)
    if not isinstance(payload, dict):
        raise ConversionError("输入必须是 JSON 对象。")
    return payload


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="docflow", description="DocumentCraft 文档转换工具")
    commands = parser.add_subparsers(dest="command", required=True)

    command = commands.add_parser("md-to-word", help="按 DOCX 模板转换 Markdown")
    command.add_argument("--input", required=True, type=Path, help="源 Markdown 文件")
    command.add_argument("--template", required=True, type=Path, help="DOCX 模板")
    command.add_argument("--output", required=True, type=Path, help="目标 DOCX 路径")
    command.add_argument("--template-mode", choices=("auto", "style", "full"), default="auto")
    command.add_argument("--check", action="store_true", help="检查模板和图像资源，跳过输出")
    command.add_argument("--overwrite", action="store_true", help="允许替换已有输出")
    command.add_argument("--with-notes", action="store_true", help="把阅读编辑器的批注写入 Word 批注")
    command.add_argument("--skip-unresolved", action="store_true", help="跳过无法定位的批注")
    command.add_argument("--json", action="store_true", help="以 JSON 返回转换结果")

    notes = commands.add_parser("notes", help="管理阅读编辑器批注")
    notes.add_argument("action", choices=("list", "add", "update", "delete"))
    notes.add_argument("--source", required=True, type=Path)
    notes.add_argument("--id", default="")
    commands.add_parser("notes-serve", help="通过标准输入输出逐行处理编辑器批注请求")

    share = commands.add_parser("share", help="将 Markdown 与批注打成 ZIP")
    share.add_argument("--source", required=True, type=Path)
    share.add_argument("--output", required=True, type=Path)

    illustrate = commands.add_parser("illustrate", help="为科研报告生成配图")
    illustrate.add_argument("--source", required=True, type=Path)
    illustrate.add_argument("--style", choices=("mono", "colored"), default="mono")
    illustrate.add_argument(
        "--stage", choices=("plan", "generate", "review", "validate", "commit"),
        help="编辑器的分阶段配图入口，参数从标准输入读取",
    )

    assistant = commands.add_parser("assistant", help="Copilot：检索并整理工作区")
    assistant.add_argument("action", choices=("search", "organize"))
    assistant.add_argument("--workspace", required=True, type=Path)
    assistant.add_argument("--question", required=True)

    ai = commands.add_parser("ai", help="AI 连接设置与 ChatGPT 登录")
    ai.add_argument("action", choices=("status", "save", "login", "logout", "models"))

    # 流式输出：每段回答一行 {"type": "delta"}，最后一行 {"type": "done"} 或错误对象。
    commands.add_parser("chat", help="Copilot 多轮对话，从标准输入读取对话 JSON")

    # 流式输出：进度行 {"type": "start|file|progress|file_done"}，最后一行为汇总。选项从标准输入读取。
    compress = commands.add_parser("compress", help="压缩 pptx、docx、xlsx 内嵌的视频与图片，分辨率不变")
    compress.add_argument("--source", required=True, type=Path, help="源 Office 文档")
    markdown = commands.add_parser("to-markdown", help="用 MarkItDown 在原目录生成 Markdown 副本")
    markdown.add_argument("--source", required=True, type=Path, help="本地 Office、PDF 或 HTML 文件")
    return parser


def _run_notes(action: str, source: Path, note_id: str, payload: dict) -> dict:
    """单次 CLI 和常驻进程共用相同的批注读写入口。"""
    if action == "snapshot":
        return editor_api.snapshot_update(payload)
    if action == "list":
        return editor_api.list_notes(source)
    if action == "add":
        return editor_api.add_note(source, payload)
    if action == "update":
        return editor_api.update_note(source, note_id, payload)
    if action == "delete":
        return editor_api.delete_note(source, note_id)
    raise ConversionError("未知的批注操作。")


def _serve_notes() -> None:
    """每个输入行对应一个响应，编辑器关闭管道时退出。"""
    for line in sys.stdin.buffer:
        try:
            request = json.loads(line)
            if not isinstance(request, dict):
                raise ConversionError("批注请求必须是对象。")
            payload = request.get("payload", {})
            if not isinstance(payload, dict):
                raise ConversionError("批注内容必须是对象。")
            source = Path(request["source"])
            note_id = request.get("id", "")
            if not isinstance(note_id, str):
                raise ConversionError("批注编号必须是文本。")
            report = _run_notes(request["action"], source, note_id, payload)
        except (ConversionError, OSError, ValueError, KeyError, TypeError, sqlite3.Error) as error:
            report = {"status": "error", "message": str(error)}
        _print_json(report)


def _run_editor_command(args: argparse.Namespace) -> dict:
    """执行阅读编辑器 sidecar 子命令。"""
    if args.command == "chat":
        return editor_api.chat_stream(_read_payload(), _print_json)
    if args.command == "to-markdown":
        from .markdown_import import import_markdown

        return {"status": "ok", "output": str(import_markdown(args.source))}
    if args.command == "compress":
        return media_compress.compress_office_media(args.source, _read_payload(), _print_json)
    if args.command == "notes":
        payload = {}
        if args.action in ("add", "update"):
            payload = _read_payload()
        return _run_notes(args.action, args.source, args.id, payload)
    if args.command == "share":
        return editor_api.share_package(args.source, args.output)
    if args.command == "illustrate":
        if args.stage is not None:
            return editor_api.figure_stage(args.source, args.stage, _read_payload())
        colored = args.style == "colored"
        return editor_api.illustrate_document(args.source, colored=colored)
    if args.command == "assistant":
        if args.action == "search":
            return editor_api.assistant_search(args.workspace, args.question)
        return editor_api.assistant_organize(args.workspace, args.question, _read_payload())
    actions = {
        "status": editor_api.ai_status,
        "login": editor_api.ai_login,
        "logout": editor_api.ai_logout,
        "models": editor_api.ai_models,
    }
    if args.action == "save":
        return editor_api.save_ai_settings(_read_payload())
    return actions[args.action]()


def _convert(args: argparse.Namespace) -> dict:
    if args.with_notes and not args.check:
        return editor_api.export_word(
            args.input,
            args.template,
            args.output,
            mode=args.template_mode,
            overwrite=args.overwrite,
            with_notes=True,
            skip_unresolved=args.skip_unresolved,
        )
    return convert(
        args.input,
        args.template,
        args.output,
        mode=args.template_mode,
        overwrite=args.overwrite,
        check_only=args.check,
    )


def _print_json(value: dict) -> None:
    # sidecar 的标准输出固定为 UTF-8，避免 Windows 控制台代码页改写中文。
    text = json.dumps(value, ensure_ascii=False)
    sys.stdout.buffer.write(text.encode("utf-8") + b"\n")
    sys.stdout.buffer.flush()


def main(argv: list[str] | None = None) -> int:
    """处理命令行参数并返回可供脚本判断的退出状态。"""
    # 打包后的 CLI 不一定继承 PYTHONUTF8。英文 Windows 的管道默认按 CP1252 写入，
    # 中文提示会在文件成功落盘后触发编码异常。控制台保留系统原生输出方式。
    for stream in (sys.stdout, sys.stderr):
        if isinstance(stream, TextIOWrapper) and not stream.isatty():
            stream.reconfigure(encoding="utf-8")
    parser = _build_parser()
    args = parser.parse_args(argv)
    if args.command == "notes-serve":
        _serve_notes()
        return 0
    editor_command = args.command in EDITOR_COMMANDS
    json_output = editor_command or args.json
    try:
        if editor_command:
            report = _run_editor_command(args)
        else:
            report = _convert(args)
    except (ConversionError, OSError, ValueError, sqlite3.Error) as error:
        if json_output:
            _print_json({"status": "error", "message": str(error)})
        else:
            print(f"处理失败\n{error}", file=sys.stderr)
        return 1

    if json_output:
        _print_json(report)
    elif report.get("status") == "unresolved":
        print(f"有 {report['count']} 条批注无法定位，可加 --skip-unresolved 跳过。", file=sys.stderr)
        return 1
    elif args.check:
        print(f"预检查通过（{report['template_mode']} 模板）")
    else:
        print(f"已生成 {report['output']}（{report['template_mode']} 模板）")
    return 0
