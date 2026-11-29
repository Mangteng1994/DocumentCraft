"""批量导出整册页图：一个进程、一个演示软件实例，逐页写出 PNG 文件。

单页预览每次都要付出「启动进程 + 启动演示软件」的固定成本；整册几十页时这笔成本
会被重复几十次。本模块把演示软件实例复用起来，逐页导出到目录，供前端做整册预览
与缓存。默认每页仍然使用单页迷你稿，源稿本身不被演示软件打开。
"""

from __future__ import annotations

import base64
import os
import zipfile
from collections.abc import Callable
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any
from xml.etree import ElementTree as ET

from .deck_preview import (
    CACHE_ENGINES,
    _export_png,
    _read_slide,
    _revision,
    cached_minideck,
    is_owned_office_app,
    quit_owned_office_app,
)
from .templates import ConversionError

PROGRAMS = ("KWPP.Application", "PowerPoint.Application")


def _write_png(payload: str, destination: Path) -> int:
    """把 base64 的 PNG 落盘，返回字节数。"""
    data = base64.b64decode(payload)
    destination.write_bytes(data)
    return len(data)


def _export_page(
    app: Any,
    path: Path,
    slide: dict,
    com_error: type[Exception],
    page_number: int,
) -> str:
    """在给定实例上导出一页，返回 base64 PNG；失败抛 ConversionError。"""
    with TemporaryDirectory(prefix="documentcraft-deck-") as folder:
        return _export_png(app, path, dict(slide, number=page_number), Path(folder), com_error)


def _render_attempt(
    app: Any,
    source: Path,
    slides: list[dict],
    output: Path,
    revision: str,
    engine: str,
    com_error: type[Exception],
    emit: Callable[[dict], None] | None,
) -> list[dict]:
    """用同一个演示软件实例依次导出所有页，返回逐页结果。"""
    pages: list[dict] = []
    for slide in slides:
        record: dict = {"slide_id": slide["slide_id"], "number": slide["number"]}
        try:
            if engine == "legacy":
                payload = _export_page(app, source, slide, com_error, slide["number"])
            else:
                minideck = cached_minideck(source, slide["slide_id"], revision)
                payload = _export_page(app, minideck, slide, com_error, 1)
        except ConversionError as error:
            record.update({"file": None, "bytes": 0, "warning": str(error)})
        else:
            destination = output / f"slide-{slide['slide_id']}.png"
            record.update({"file": str(destination), "bytes": _write_png(payload, destination), "warning": ""})
        pages.append(record)
        if emit is not None:
            emit({"status": "page", **record})
    return pages


def render_deck_pages(
    source: Path,
    slide_ids: list[int],
    output: Path,
    emit: Callable[[dict], None] | None = None,
    engine: str = "cached",
) -> dict:
    """逐页导出 PNG 到 output 目录，每页回调 {"status": "page", ...}。

    演示软件不可用时返回 status="unavailable" 而不是抛错：整册预览在没有
    演示软件的机器上仍要靠结构层工作，调用方据此降级。
    """
    if engine not in CACHE_ENGINES:
        raise ConversionError("未知的预览引擎。")
    source = source.resolve(strict=True)
    if source.suffix.lower() != ".pptx" or not source.is_file():
        raise ConversionError("请选择 PPTX 文件。")
    output.mkdir(parents=True, exist_ok=True)
    revision = _revision(source)
    if not slide_ids:
        # 未指定页时导出整册；页序与 ID 由结构层给出，避免重复读包。
        from .deck_scan import scan_deck

        slide_ids = [int(page["slide_id"]) for page in scan_deck(source)["pages"]]
    if not slide_ids:
        return {"status": "ok", "path": str(source), "output": str(output), "pages": [], "missing": []}
    try:
        slides = [_read_slide(source, slide_id) for slide_id in slide_ids]
    except (zipfile.BadZipFile, ET.ParseError, KeyError, RuntimeError) as error:
        raise ConversionError("无法读取此 PPTX 的幻灯片或素材。") from error
    if os.name != "nt":
        return {"status": "unavailable", "message": "整册页图需要 Windows 上的 WPS 演示或 PowerPoint。"}
    try:
        import pythoncom
        from win32com.client import DispatchEx
    except ImportError:
        return {"status": "unavailable", "message": "当前 docflow 缺少演示软件自动化组件。"}

    best: list[dict] = []
    pythoncom.CoInitialize()
    try:
        for program in PROGRAMS:
            app = None
            owned = False
            attempt: list[dict] = []
            try:
                app = DispatchEx(program)
                owned = is_owned_office_app(app, pythoncom.com_error)
                attempt = _render_attempt(app, source, slides, output, revision, engine, pythoncom.com_error, emit)
            except (pythoncom.com_error, AttributeError, OSError):
                # 该演示软件不可用：丢弃本次半成品，换下一个程序重试。
                attempt = []
            finally:
                if app is not None:
                    quit_owned_office_app(app, owned, pythoncom.com_error)
                app = None
            produced = [page for page in attempt if page.get("file")]
            if len(produced) > len([page for page in best if page.get("file")]):
                best = attempt
            if len(produced) == len(slides):
                break
    finally:
        pythoncom.CoUninitialize()
    if _revision(source) != revision:
        raise ConversionError("生成预览期间源稿已变动，请重新扫描。")
    missing = [page["slide_id"] for page in best if not page.get("file")]
    return {
        "status": "ok" if not missing else "partial",
        "path": str(source),
        "output": str(output),
        "pages": best,
        "missing": missing,
    }
