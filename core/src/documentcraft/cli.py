"""面向用户、Codex Skill 和阅读编辑器 sidecar 的 CLI。"""

import argparse
import json
import sqlite3
import sys
from pathlib import Path

from . import editor_api, media_compress
from .converter import convert
from .templates import ConversionError

# sidecar 子命令始终输出 JSON。md-to-word 为兼容既有脚本，仅在 --json 时输出 JSON。
EDITOR_COMMANDS = {
    "notes",
    "share",
    "illustrate",
    "assistant",
    "ai",
    "chat",
    "compress",
    "deck-preview",
    "deck-scan",
    "deck-render",
    "deck-export",
    "deck-fill",
    "deck-image",
    "deck-image-probe",
}


def _deck_directory(payload: dict) -> Path | None:
    """取草稿文件所在目录，用它把草稿里的相对图片路径还原成本机文件。"""
    raw = payload.get("deckPath")
    if not isinstance(raw, str) or not raw.strip():
        return None
    folder = Path(raw).parent
    return folder if folder.is_dir() else None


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
    ai.add_argument("action", choices=("status", "save", "login", "logout", "models", "codex-check", "codex-sample"))

    # 流式输出：每段回答一行 {"type": "delta"}，最后一行 {"type": "done"} 或错误对象。
    commands.add_parser("chat", help="Copilot 多轮对话，从标准输入读取对话 JSON")

    # 流式输出：进度行 {"type": "start|file|progress|file_done"}，最后一行为汇总。选项从标准输入读取。
    compress = commands.add_parser("compress", help="压缩 pptx、docx、xlsx 内嵌的视频与图片，分辨率不变")
    compress.add_argument("--source", required=True, type=Path, help="源 Office 文档")
    preview = commands.add_parser("deck-preview", help="读取 PPTX 的指定页与可选素材")
    preview.add_argument("--source", required=True, type=Path, help="源 PPTX 文稿")
    preview.add_argument("--slide-id", required=True, type=int, help="幻灯片 ID")
    preview.add_argument(
        "--engine",
        choices=("cached", "legacy"),
        default="cached",
        help="cached：先抽成单页迷你稿再导出（默认）；legacy：直接打开源稿",
    )
    scan = commands.add_parser("deck-scan", help="扫描 PPTX 整册结构（页序、标题、文字、对象数量）")
    scan.add_argument("--source", required=True, type=Path, help="源 PPTX 文稿")
    render = commands.add_parser("deck-render", help="批量导出整册页图 PNG")
    render.add_argument("--source", required=True, type=Path, help="源 PPTX 文稿")
    render.add_argument("--output", required=True, type=Path, help="页图输出目录")
    render.add_argument("--slides", default="", help="逗号分隔的幻灯片 ID；留空表示整册")
    render.add_argument(
        "--engine",
        choices=("cached", "legacy"),
        default="cached",
        help="cached：逐页使用单页迷你稿（默认）；legacy：直接打开源稿",
    )
    export = commands.add_parser("deck-export", help="将汇报草稿导出成可编辑 PPTX（单页草稿或整册草稿）")
    export.add_argument(
        "--template",
        type=Path,
        default=None,
        help="单位 PPTX 模板；整册草稿可省，按草稿里记录的模板或 16:9 页面尺寸生成",
    )
    export.add_argument("--output", required=True, type=Path, help="新建 PPTX 文件")
    # 版位补全：提示词与清洗都在 docflow 一侧，参数从标准输入读取。
    commands.add_parser("deck-fill", help="按版位说明请求 AI 补全整册草稿里的一页")
    # 版位配图：提示词在本机拼，只把画面要求发给生图接口。
    commands.add_parser("deck-image", help="为一个版位生成配图并保存到草稿目录")
    commands.add_parser("deck-image-probe", help="探测当前端点是否提供生图接口")
    return parser


def _run_editor_command(args: argparse.Namespace) -> dict:
    """执行阅读编辑器 sidecar 子命令。"""
    if args.command == "deck-export":
        payload = _read_payload()
        deck = payload.get("deck") if isinstance(payload, dict) else None
        if isinstance(deck, dict):
            from .deck_book import export_deck_book

            template = args.template
            if template is None:
                declared = deck.get("template")
                recorded = declared.get("path") if isinstance(declared, dict) else None
                if isinstance(recorded, str) and Path(recorded).is_file():
                    template = Path(recorded)
            return export_deck_book(template, args.output, deck, _print_json, _deck_directory(payload))
        if args.template is None:
            raise ConversionError("单页草稿导出需要单位 PPTX 模板。")
        from .deck_export import export_deck

        return export_deck(args.template, args.output, payload, _print_json)
    if args.command == "deck-preview":
        from .deck_preview import preview_deck_slide

        return preview_deck_slide(args.source, args.slide_id, _print_json, args.engine)
    if args.command == "deck-scan":
        from .deck_scan import scan_deck

        return scan_deck(args.source, _print_json)
    if args.command == "deck-render":
        from .deck_render import render_deck_pages

        slide_ids = [int(item) for item in args.slides.split(",") if item.strip()]
        return render_deck_pages(args.source, slide_ids, args.output, _print_json, args.engine)
    if args.command == "deck-fill":
        from .deck_fill import fill_page_slots

        return fill_page_slots(editor_api.ai_settings(), _read_payload())
    if args.command == "deck-image":
        from .ai_image import generate_slot_image

        request = _read_payload()
        if request.get("provider") == "codex":
            from .codex_image import generate_codex_image

            saved = editor_api.ai_status()
            return generate_codex_image(request, _print_json, saved["codex_path"], saved["codex_model"])
        settings = editor_api.ai_settings(request.get("provider"))
        saved = editor_api.ai_status()
        for field in ("size", "quality", "model"):
            request.setdefault(field, saved["image_" + field])
        return generate_slot_image(settings, request, _print_json)
    if args.command == "deck-image-probe":
        from .ai_image import probe_image_route

        return probe_image_route(editor_api.ai_settings())
    if args.command == "chat":
        return editor_api.chat_stream(_read_payload(), _print_json)
    if args.command == "compress":
        return media_compress.compress_office_media(args.source, _read_payload(), _print_json)
    if args.command == "notes":
        if args.action == "list":
            return editor_api.list_notes(args.source)
        if args.action == "add":
            return editor_api.add_note(args.source, _read_payload())
        if args.action == "update":
            return editor_api.update_note(args.source, args.id, _read_payload())
        return editor_api.delete_note(args.source, args.id)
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
    if args.action in {"codex-check", "codex-sample"}:
        from .codex_image import check_connection, generate_codex_image

        payload = _read_payload()
        configured = str(payload.get("codex_path") or "")
        if args.action == "codex-check":
            return check_connection(configured)
        payload["instruction"] = "横向全景，蔚蓝海洋，远处海天相接。"
        return generate_codex_image(payload, _print_json, configured, str(payload.get("codex_model") or ""))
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
    parser = _build_parser()
    args = parser.parse_args(argv)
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
