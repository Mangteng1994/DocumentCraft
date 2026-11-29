"""扫描 PPTX 整册结构：页序、标题、文字与对象规模，全程不需要演示软件。

整册预览的第一层（结构层）只依赖 zip 与 XML，能在几百毫秒内读完几十页稿件，
所以页面清单、纯文字页、目录页都可以先渲染出来；只有图形效果复杂的页才需要
第二层（页图层，见 `deck_render` 与 `deck_preview`）。
"""

from __future__ import annotations

import zipfile
from collections.abc import Callable
from pathlib import Path
from xml.etree import ElementTree as ET

from .deck_preview import (
    PRESENTATION,
    RELATIONSHIP_NAMESPACES,
    _read_xml,
    _relationships,
    _revision,
    _shape_elements,
    _shape_kind,
    _shape_text,
)
from .templates import ConversionError

# 单页文字上限：整册扫描要把所有页塞进一份 JSON，超出部分对阅读没有额外价值。
MAX_PAGE_CHARS = 4000
TITLE_PLACEHOLDERS = {"title", "ctrTitle"}


def _slide_list(package: zipfile.ZipFile) -> tuple[list[tuple[str, str]], int, int]:
    """读取页序与页面尺寸，返回 (稳定 ID, 页部件) 列表。"""
    presentation = _read_xml(package, PRESENTATION)
    size = presentation.find("./{*}sldSz")
    if size is None:
        raise ConversionError("源演示文稿缺少页面尺寸。")
    width = int(size.attrib["cx"])
    height = int(size.attrib["cy"])
    if width <= 0 or height <= 0:
        raise ConversionError("源演示文稿的页面尺寸无效。")
    relationships = _relationships(package, PRESENTATION)
    entries: list[tuple[str, str]] = []
    for entry in presentation.findall("./{*}sldIdLst/{*}sldId"):
        relation_id = ""
        for namespace in RELATIONSHIP_NAMESPACES:
            relation_id = entry.get(f"{{{namespace}}}id", "")
            if relation_id:
                break
        target = relationships.get(relation_id)
        if not target or target[1] is None:
            continue
        entries.append((entry.get("id", ""), target[1]))
    return entries, width, height


def _placeholder_type(shape: ET.Element) -> str:
    placeholder = shape.find("./{*}nvSpPr/{*}nvPr/{*}ph")
    if placeholder is None:
        return ""
    return placeholder.get("type", "body")


def _page_summary(part: str, slide: ET.Element, width: int, height: int) -> dict:
    """汇总一页的标题、文字与各类对象数量。"""
    texts: list[str] = []
    counts = {"text": 0, "image": 0, "video": 0, "table": 0, "chart": 0, "group": 0}
    title = ""
    tree = slide.find("./{*}cSld/{*}spTree")
    if tree is None:
        return {"texts": [], "counts": counts, "title": ""}
    for shape in _shape_elements(tree):
        kind = _shape_kind(shape)
        if kind is None:
            continue
        counts[kind[0]] = counts.get(kind[0], 0) + 1
        text = _shape_text(shape) if kind[0] == "text" else ""
        if not text:
            continue
        texts.append(text)
        if not title and _placeholder_type(shape) in TITLE_PLACEHOLDERS:
            title = text.splitlines()[0].strip()
    if not title and texts:
        title = texts[0].splitlines()[0].strip()
    total = 0
    kept: list[str] = []
    for text in texts:
        if total >= MAX_PAGE_CHARS:
            break
        clipped = text[: MAX_PAGE_CHARS - total]
        kept.append(clipped)
        total += len(clipped)
    return {"texts": kept, "counts": counts, "title": title}


def scan_deck(source: Path, emit: Callable[[dict], None] | None = None) -> dict:
    """扫描整册，逐页回调 {"status": "page", ...}，返回全部页的结构信息。"""
    source = source.resolve(strict=True)
    if source.suffix.lower() != ".pptx" or not source.is_file():
        raise ConversionError("请选择 PPTX 文件。")
    revision = _revision(source)
    pages: list[dict] = []
    try:
        with zipfile.ZipFile(source) as package:
            entries, width, height = _slide_list(package)
            for number, (slide_id, part) in enumerate(entries, 1):
                try:
                    slide = _read_xml(package, part)
                except (KeyError, ET.ParseError):
                    page = {"texts": [], "counts": {}, "title": ""}
                else:
                    page = _page_summary(part, slide, width, height)
                record = {
                    "slide_id": int(slide_id) if slide_id.isdigit() else slide_id,
                    "number": number,
                    "part": part,
                    "title": page["title"],
                    "texts": page["texts"],
                    "counts": page["counts"],
                }
                pages.append(record)
                if emit is not None:
                    emit({"status": "page", **record})
    except zipfile.BadZipFile as error:
        raise ConversionError("无法读取此 PPTX 文件。") from error
    return {
        "status": "ok",
        "path": str(source),
        "revision": revision,
        "width": width,
        "height": height,
        "pages": pages,
    }
