"""从 Markdown 正文识别独立图名与表名。"""

import json
import re

from .review_notes import paragraph_text

NUMBERED_CAPTION = re.compile(r"^([图表])\s*[0-9]+(?:[.．－—–-][0-9]+)*(?:$|[\s:：、])")
TABLE_TITLE_MAX_LENGTH = 50
TABLE_INTRO = re.compile(r"^(?:下表|见下表|详见|参见)|如下$")
SENTENCE_PUNCTUATION = re.compile(r"[。！？；!?;]|[.：:]$")


def _caption_inlines(block: dict, annotation_prefix: str | None) -> list[dict]:
    inlines = block["c"]
    if annotation_prefix and len(inlines) == 1 and inlines[0]["t"] == "Span":
        attributes, content = inlines[0]["c"]
        if attributes[0].startswith(annotation_prefix):
            return content
    return inlines


def _caption_kind(block: dict | None, annotation_prefix: str | None = None) -> str:
    if block is None or block["t"] not in {"Para", "Plain"}:
        return ""
    pieces = []
    for inline in _caption_inlines(block, annotation_prefix):
        kind = inline["t"]
        if kind == "Str":
            pieces.append(inline["c"])
        elif kind == "Space":
            pieces.append(" ")
        else:
            break
    match = NUMBERED_CAPTION.match("".join(pieces).strip())
    return match[1] if match else ""


def _is_short_table_title(block: dict, annotation_prefix: str | None) -> bool:
    """识别紧邻表格的无编号纯文本短标题。"""
    if block["t"] not in {"Para", "Plain"} or _caption_kind(block, annotation_prefix):
        return False

    inlines = _caption_inlines(block, annotation_prefix)
    if any(inline["t"] not in {"Str", "Space"} for inline in inlines):
        return False
    title = "".join(inline.get("c", " ") for inline in inlines).strip()
    return (
        0 < len(title) <= TABLE_TITLE_MAX_LENGTH
        and not SENTENCE_PUNCTUATION.search(title)
        and not TABLE_INTRO.search(title)
    )


def _table_title_source(blocks: list[dict]) -> list[dict] | None:
    """返回表前候选段落所在的块列表。"""
    if not blocks:
        return None
    previous = blocks[-1]
    if previous["t"] in {"Para", "Plain"}:
        return blocks

    if previous["t"] == "BulletList":
        items = previous["c"]
    elif previous["t"] == "OrderedList":
        items = previous["c"][1]
    else:
        return None

    # 缩进的表名可能被解析为列表末项的第二段，保留该列表项本身。
    if items and len(items[-1]) > 1:
        return items[-1]
    return None


def _image_figures(block: dict) -> tuple[list[dict], dict | None]:
    """把连续的独立图片行解析成单图节点，另行返回同段内末图后的文字。"""
    if block["t"] == "Figure":
        attrs, caption, body = block["c"]
        if len(body) != 1 or body[0]["t"] not in {"Plain", "Para"}:
            return [], None
        inlines = body[0]["c"]
        if len(inlines) != 1 or inlines[0]["t"] != "Image":
            return [], None
        alternative = inlines[0]["c"][1]
        # Pandoc 的隐式图会复制 alt 到题注。已有独立题注的图块保持原状。
        implicit_caption = caption[0] is None and caption[1] == [{"t": "Plain", "c": alternative}]
        if any(caption) and not implicit_caption:
            return [], None
        return [{"t": "Figure", "c": [attrs, [None, []], body]}], None
    if block["t"] not in {"Para", "Plain"}:
        return [], None

    # 相邻 Markdown 行可能被读成同一段。逐张生成 Figure，避免 DOCX 写入器把多图排成表格。
    inlines = block["c"]
    figures = []
    position = 0
    while position < len(inlines) and inlines[position]["t"] == "Image":
        image = inlines[position]
        body = [{"t": "Plain", "c": [image]}]
        figures.append({"t": "Figure", "c": [["", [], []], [None, []], body]})
        position += 1
        if position == len(inlines):
            break
        if inlines[position]["t"] not in {"SoftBreak", "LineBreak"}:
            return [], None
        position += 1
    if figures and position < len(inlines):
        return figures, {"t": "Plain", "c": inlines[position:]}
    return figures, None


def _is_figure_caption(
    block: dict | None,
    image_count: int,
    annotation_prefix: str | None,
    *,
    before_untitled_table: bool = False,
) -> bool:
    """编号图名适用于单图和多图，多图还可使用无编号单行文字。"""
    kind = _caption_kind(block, annotation_prefix)
    if kind:
        return kind == "图"
    if image_count < 2 or block is None or block["t"] not in {"Para", "Plain"}:
        return False
    title = paragraph_text(_caption_inlines(block, annotation_prefix))
    if title is None or not title.strip():
        return False
    match = NUMBERED_CAPTION.match(title.strip())
    if match:
        return match[1] == "图"
    # 独立段落也可能是紧邻下一张表的表名，保留已有的表名推断规则。
    if before_untitled_table:
        return not _is_short_table_title(block, annotation_prefix)
    return True


def _table_caption_after(blocks: list[dict], index: int, annotation_prefix: str | None) -> dict | None:
    """返回表后的编号题注，下一张表前的题注优先留给下一张表。"""
    if index + 1 >= len(blocks) or _caption_kind(blocks[index + 1], annotation_prefix) != "表":
        return None
    if index + 2 < len(blocks) and blocks[index + 2]["t"] == "Table":
        return None
    return blocks[index + 1]


def normalize_captions(ast: bytes, *, annotation_prefix: str | None = None) -> bytes:
    """保留独立题注处理的 JSON 接口。"""
    document = json.loads(ast)
    normalize_caption_tree(document, annotation_prefix=annotation_prefix)
    return json.dumps(document, ensure_ascii=False).encode("utf-8")


def normalize_caption_tree(document: dict, *, annotation_prefix: str | None = None) -> None:
    """识别相邻的图名与表名，交给 Pandoc 的 Figure 和 Table 节点。"""
    # Pandoc 2.x 的隐式图片仍是 Image 段落，旧引擎无法读取 Figure 节点。
    supports_figure = document["pandoc-api-version"][:2] >= [1, 23]
    blocks = document["blocks"]
    normalized = []
    index = 0
    image_count = 0
    while index < len(blocks):
        block = blocks[index]
        following = blocks[index + 1] if index + 1 < len(blocks) else None
        next_block = blocks[index + 2] if index + 2 < len(blocks) else None
        figures, caption = _image_figures(block) if supports_figure else ([], None)
        if figures and caption is not None and not _is_figure_caption(
            caption, image_count + len(figures), annotation_prefix,
        ):
            figures = []
        if figures:
            image_count += len(figures)
            if caption is None:
                before_untitled_table = (
                    next_block is not None and next_block["t"] == "Table"
                    and not any(next_block["c"][1])
                    and _table_caption_after(blocks, index + 2, annotation_prefix) is None
                )
                if _is_figure_caption(
                    following, image_count, annotation_prefix, before_untitled_table=before_untitled_table,
                ):
                    caption = following
                    index += 1
            if caption is not None:
                # 仅末图带图名。各图片段落仍由 Pandoc 的图片样式映射到模板。
                figures[-1]["c"][1][1] = [caption]
                image_count = 0
            normalized.extend(figures)
            index += 1
            continue
        image_count = 0
        if block["t"] == "Table" and not any(block["c"][1]):
            # 显式编号优先于短标题推断。后置题注不能占用下一张表的前置题注。
            before = _table_title_source(normalized)
            after_caption = _table_caption_after(blocks, index, annotation_prefix)
            if before and _caption_kind(before[-1], annotation_prefix) == "表":
                block["c"][1][1] = [before.pop()]
            elif after_caption is not None:
                block["c"][1][1] = [after_caption]
                index += 1
            elif before and _is_short_table_title(before[-1], annotation_prefix):
                block["c"][1][1] = [before.pop()]
        normalized.append(block)
        index += 1
    document["blocks"] = normalized
