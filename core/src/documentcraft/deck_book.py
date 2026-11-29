"""把整册 .dcdeck 草稿导出成一份多页 PPTX。

坐标系只用草稿里的 EMU：页码顺序、每页元素的位置与大小都由草稿决定，
不再像单页导出那样由模板版式重新分配版位。旧稿素材用 COM 从源稿
（经单页迷你稿加速）复制原生对象，文字与 AI 内容写成可编辑文本框。
"""

import os
import shutil
import time
import zipfile
from contextlib import suppress
from dataclasses import dataclass, field
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any, Callable, Iterator

from .deck_preview import (
    PRESENTATION,
    _read_xml,
    _revision,
    is_owned_office_app,
    quit_owned_office_app,
)
from .deck_minideck import build_minideck
from .deck_text import meta_sentences, placeholders, strip_markup
from .templates import ConversionError

# 1 磅 = 12700 EMU；PPTX 的页面与对象尺寸都以磅为单位。
EMU_PER_POINT = 12700.0

PPTX_FILE_FORMAT = 24
BLANK_LAYOUT = 12
TRUE = -1
FALSE = 0
ROUNDED_RECTANGLE = 5
DEFAULT_SLIDE_SIZE = {"cx": 12192000, "cy": 6858000}
EXPORTABLE = ("source", "text", "ai")

MIN_TEXT_POINT = 14.0
# 排版阶段按「行数 × 字号 × 行距」算块高，演示软件报出的 BoundHeight 还含字形
# 上下留白，通常比理论值高 3%–8%。留这点容差，避免每块都被无谓地降一档字号。
FIT_TOLERANCE = 1.02
"""可读性底线：正文再小就不适合投屏，缩小到这个字号还放不下就保持并让用户自己删减。"""

TEXT_MARGIN_POINT = 3.6
"""文本框内边距（0.05 英寸），与画布的留白口径接近，避免文字贴边。"""

DEFAULT_LINE_SPACING = 1.35
BULLET_CHARACTER = 8226
BULLET_UNNUMBERED = 1


@dataclass
class BookPage:
    """一页待导出的内容。元素按草稿中的顺序，即自下而上的叠放顺序。"""

    index: int
    title: str
    note: str
    speaker_notes: str
    elements: list[dict] = field(default_factory=list)


def _points(emu: float) -> float:
    """EMU 转磅。"""
    return float(emu) / EMU_PER_POINT


def _items(collection: Any) -> Iterator[Any]:
    for index in range(1, int(collection.Count) + 1):
        yield collection.Item(index)


def _frame_of(element: dict) -> dict:
    frame = element.get("frame")
    if not isinstance(frame, dict):
        return {}
    values = {}
    for key in ("x", "y", "cx", "cy"):
        value = frame.get(key, 0)
        if not isinstance(value, (int, float)):
            raise ConversionError("整册草稿里有无效的元素位置。")
        values[key] = value
    return values


def _slide_size(deck: dict) -> tuple[int, int]:
    """从模板引用取页面尺寸，缺省按 16:9。"""
    template = deck.get("template")
    if isinstance(template, dict):
        size = template.get("slideSize")
        if isinstance(size, dict):
            cx = size.get("cx")
            cy = size.get("cy")
            if isinstance(cx, int) and isinstance(cy, int) and cx > 0 and cy > 0:
                return cx, cy
    return DEFAULT_SLIDE_SIZE["cx"], DEFAULT_SLIDE_SIZE["cy"]


def _book_pages(deck: dict) -> list[BookPage]:
    """校验整册草稿并取出可导出的页。"""
    if not isinstance(deck, dict):
        raise ConversionError("整册草稿数据格式无效。")
    if deck.get("format") != "documentcraft.deck":
        raise ConversionError("这不是 DocumentCraft 的整册草稿。")
    version = deck.get("schemaVersion")
    if not isinstance(version, int) or version < 1:
        raise ConversionError("整册草稿版本无效。")
    pages = deck.get("pages")
    if not isinstance(pages, list) or not pages:
        raise ConversionError("整册草稿还没有任何页。")
    result = []
    for index, page in enumerate(pages):
        if not isinstance(page, dict):
            raise ConversionError(f"第 {index + 1} 页数据无效。")
        elements = page.get("elements")
        if not isinstance(elements, list):
            raise ConversionError(f"第 {index + 1} 页缺少元素列表。")
        usable = [element for element in elements
                  if isinstance(element, dict) and element.get("origin") in EXPORTABLE]
        result.append(BookPage(
            index=index,
            title=str(page.get("title") or ""),
            note=str(page.get("note") or ""),
            speaker_notes=str(page.get("speakerNotes") or ""),
            elements=usable,
        ))
    return result


@dataclass
class _Source:
    """一份源稿里的一页，按需抽取迷你稿后再打开。"""

    presentation: Any
    slide: Any


class _SourceCache:
    """按（源稿，页）缓存打开的源页，避免整册导出时反复开 200 MB 的稿子。"""

    def __init__(self, app: Any, directory: Path, com_error: type[Exception]) -> None:
        self._app = app
        self._directory = directory
        self._com_error = com_error
        self._opened: dict[tuple[str, int], _Source] = {}

    def slide(self, path: Path, slide_id: int, number: int) -> Any:
        key = (os.path.normcase(str(path)), slide_id)
        existing = self._opened.get(key)
        if existing is not None:
            return existing.slide
        target = self._directory / f"source-{len(self._opened)}.pptx"
        build_minideck(path, slide_id, target)
        presentation = self._app.Presentations.Open(str(target), FALSE, FALSE, FALSE)
        try:
            slide = presentation.Slides.Item(1)
            if int(slide.SlideID) != slide_id:
                raise ConversionError(f"源稿第 {number} 页在抽取后 ID 不一致。")
        except self._com_error:
            with suppress(self._com_error):
                presentation.Close()
            raise ConversionError(f"无法打开源稿第 {number} 页。") from None
        self._opened[key] = _Source(presentation, slide)
        return slide

    def close(self) -> None:
        for source in self._opened.values():
            with suppress(self._com_error):
                source.presentation.Close()
        self._opened.clear()


def _shape_by_id(slide: Any, shape_id: int, com_error: type[Exception]) -> Any:
    for shape in _items(slide.Shapes):
        try:
            current = int(shape.Id)
        except (com_error, AttributeError, TypeError):
            continue
        if current == shape_id:
            return shape
    return None


PASTE_ATTEMPTS = 3
PASTE_RETRY_SECONDS = 0.2


def _shape_count(slide: Any, com_error: type[Exception]) -> int:
    """取页上的形状数量；演示软件偶发取不到时按 0 处理。"""
    with suppress(com_error, AttributeError, TypeError):
        return int(slide.Shapes.Count)
    return 0


def _pasted_shape(slide: Any, com_error: type[Exception]) -> Any:
    """把剪贴板里的对象贴到页上并返回它。

    演示软件的 Paste 偶发返回空范围（COM 报 E_INVALIDARG），此时剪贴板内容
    其实已经贴上了。因此用形状数量是否增加判断成败，失败时重试，最后退回
    「取页上最新的那个形状」。
    """
    for attempt in range(PASTE_ATTEMPTS):
        before = _shape_count(slide, com_error)
        pasted = None
        with suppress(com_error):
            pasted = slide.Shapes.Paste()
        after = _shape_count(slide, com_error)
        if after > before:
            if pasted is not None:
                with suppress(com_error):
                    return pasted.Item(1)
            with suppress(com_error):
                return slide.Shapes.Item(after)
        if attempt + 1 < PASTE_ATTEMPTS:
            time.sleep(PASTE_RETRY_SECONDS)
    return None


def _place(shape: Any, frame: dict) -> None:
    """把对象摆到草稿坐标上；宽高为 0 时只改位置。"""
    if not frame:
        return
    shape.Left = _points(frame["x"])
    shape.Top = _points(frame["y"])
    # 图片和组合对象默认锁定宽高比，直接改宽高会只生效一半（另一边被换算回去），
    # 草稿坐标就落不准；先解锁再按草稿的宽高写，几何才和画布一致。
    try:
        shape.LockAspectRatio = FALSE
    except Exception:
        pass
    if frame["cx"] > 0:
        shape.Width = _points(frame["cx"])
    if frame["cy"] > 0:
        shape.Height = _points(frame["cy"])


def _paste_source(
    slide: Any,
    element: dict,
    sources: _SourceCache,
    warnings: list[str],
) -> None:
    """从源页复制原生对象，再按草稿坐标摆好。"""
    source = element.get("source")
    if not isinstance(source, dict):
        warnings.append("有一个旧稿素材缺少来源信息，已跳过。")
        return
    path = source.get("path")
    slide_id = source.get("slideId")
    shape_id = source.get("shapeId")
    label = str(source.get("name") or "旧稿素材")
    if not isinstance(path, str) or not isinstance(slide_id, int) or not isinstance(shape_id, int):
        warnings.append(f"「{label}」的来源信息不完整，已跳过。")
        return
    try:
        source_slide = sources.slide(Path(path), slide_id, int(source.get("pageNumberHint") or 1))
    except ConversionError as error:
        warnings.append(f"「{label}」：{error}")
        return
    shape = _shape_by_id(source_slide, shape_id, sources._com_error)
    if shape is None:
        warnings.append(f"「{label}」在源稿中已找不到，已跳过。")
        return
    shape.Copy()
    target = _pasted_shape(slide, sources._com_error)
    if target is None:
        warnings.append(f"「{label}」这次没能复制进导出的页面，已跳过。")
        return
    _place(target, _frame_of(element))
    if element.get("render") == "snapshot":
        warnings.append(f"「{label}」按原生对象导出（快照方式暂未单独截图）。")


def _paragraph_range(shape: Any, index: int) -> Any:
    """取第 index 段（从 1 起）的文字范围；取不到就返回 None。"""
    try:
        return shape.TextFrame.TextRange.Paragraphs(index)
    except Exception:
        return None


def _format_bullets(shape: Any) -> None:
    """把每段设成真项目符号，替代往正文里塞「• 」的做法（那样用户改字时会连带改掉记号）。"""
    try:
        total = int(shape.TextFrame.TextRange.Paragraphs().Count)
    except Exception:
        return
    for index in range(1, total + 1):
        paragraph = _paragraph_range(shape, index)
        if paragraph is None:
            continue
        try:
            # WPS 只设 Visible 会落到「自动编号」，必须显式指定为无编号符号，
            # 再把符号设成圆点，导出后才是项目符号而不是 1. 2. 3.。
            paragraph.ParagraphFormat.Bullet.Type = BULLET_UNNUMBERED
            paragraph.ParagraphFormat.Bullet.Visible = TRUE
            paragraph.ParagraphFormat.Bullet.Character = BULLET_CHARACTER
        except Exception:
            continue


def _fit_text(shape: Any, min_point: float = MIN_TEXT_POINT) -> float:
    """按实际排版高度缩小字号，直到放进文本框；返回最终字号。

    演示软件的 BoundHeight 是渲染后的真实高度，比按字数估更准；读不到
    （例如形状没有文本框，或引擎不支持该属性）就保持原字号不做猜测。
    比较时按 FIT_TOLERANCE 留一点余量：文本框没有填充也没有边框，溢出几个
    磅看不出来，反而是每块都降一档字号会让整页明显偏小。
    """
    try:
        frame = shape.TextFrame
        run = frame.TextRange
    except Exception:
        return min_point
    try:
        size = float(run.Font.Size)
    except Exception:
        return min_point
    try:
        while size > min_point:
            if float(run.BoundHeight) <= float(shape.Height) * FIT_TOLERANCE:
                break
            size = max(min_point, size - 1.0)
            run.Font.Size = size
    except Exception:
        return size
    return size


def _apply_text_layout(shape: Any, size: float, bold: bool, line_spacing: float, bullets: bool) -> None:
    """统一设置字号、行距、内边距与项目符号。"""
    frame = shape.TextFrame
    frame.WordWrap = TRUE
    frame.AutoSize = FALSE
    try:
        frame.MarginLeft = TEXT_MARGIN_POINT
        frame.MarginRight = TEXT_MARGIN_POINT
        # 上下内边距设 0：排版阶段算出的块高度就是正文高度，留边会让实际排版
        # 比计划高出几个磅，导出时字号就被迫降一档。
        frame.MarginTop = 0.0
        frame.MarginBottom = 0.0
    except Exception:
        pass
    run = frame.TextRange
    run.Font.Size = size
    run.Font.Bold = TRUE if bold else FALSE
    # 行距只设倍数，不要去改 LineRuleWithin：WPS 里先把它设成 TRUE 会把后续倍数
    # 当成磅值处理（实测 1.35 变成 1.35 磅，整段挤成一行）。默认真值就是倍数。
    try:
        run.ParagraphFormat.SpaceWithin = line_spacing
    except Exception:
        pass
    if bullets:
        _format_bullets(shape)


def _write_textbox(
    slide: Any,
    frame: dict,
    text: str,
    size: float,
    bold: bool = False,
    line_spacing: float = DEFAULT_LINE_SPACING,
    bullets: bool = False,
) -> Any:
    """在草稿坐标上写一个可编辑文本框，字号可按实际排版高度自动收缩。"""
    shape = slide.Shapes.AddTextbox(1, _points(frame["x"]), _points(frame["y"]),
                                    max(1.0, _points(frame["cx"])), max(1.0, _points(frame["cy"])))
    # 主题会为新形状套上默认填充与描边，文字框必须显式去掉，否则整块变成色块。
    shape.Fill.Visible = FALSE
    shape.Line.Visible = FALSE
    # 演示软件只把回车当段落分隔：用 \n 写进去会被当成软换行，整段只有一个段落，
    # 项目符号与逐段字号都落不到每一行上。
    shape.TextFrame.TextRange.Text = text.replace("\n", "\r")
    # 写入文字前后演示软件都会按内容自动调整文本框高度，先把草稿里的高度写回再排字。
    shape.TextFrame.AutoSize = FALSE
    if frame["cy"] > 0:
        shape.Height = max(1.0, _points(frame["cy"]))
    _apply_text_layout(shape, size, bold, line_spacing, bullets)
    _fit_text(shape)
    return shape


def clean_slide_text(text: str) -> str:
    """导出前的最后一道清洗：去掉 Markdown、HTML 与转义记号。

    幻灯片不渲染 Markdown，列表记号也必须去掉，所以按要点处理。
    导出只去记号，不删正文——用户可能已经手改过这些文字，静默删除更糟；
    疑似元话术与占位词改用 warnings 提示，见 `_note_suspicious`。
    """
    return strip_markup(text, list_item=True)


def _note_suspicious(text: str, page_number: int, warnings: list[str]) -> None:
    """把仍留在页面上的 AI 说明性句子与占位词记进导出警告。"""
    _, dropped = meta_sentences(text)
    if dropped:
        sample = dropped[0][:20]
        warnings.append(f"第 {page_number} 页有疑似 AI 说明性文字：『{sample}』")
    found = placeholders(text)
    if found:
        warnings.append(f"第 {page_number} 页含占位词：{'、'.join(sorted(set(found)))}")


def _ai_text(element: dict) -> tuple[str, bool, float, bool]:
    """把 AI 内容整理成文本、是否加粗、建议字号与是否按真项目符号排版。"""
    content = element.get("content") if isinstance(element.get("content"), dict) else {}
    kind = element.get("kind")
    if kind == "title":
        return clean_slide_text(str(content.get("title") or "")), True, 28.0, False
    if kind == "bullets":
        bullets = [clean_slide_text(str(item)) for item in content.get("bullets") or []]
        bullets = [item for item in bullets if item.strip()]
        return "\n".join(bullets), False, 18.0, True
    if kind == "paragraph":
        paragraphs = [clean_slide_text(str(item)) for item in content.get("paragraphs") or []]
        paragraphs = [item for item in paragraphs if item.strip()]
        return "\n".join(paragraphs), False, 16.0, False
    if kind == "callout":
        return clean_slide_text(str(content.get("callout") or "")), False, 16.0, False
    table = content.get("table")
    if isinstance(table, dict):
        rows = [" | ".join(str(cell) for cell in table.get("header") or [])]
        for row in table.get("rows") or []:
            rows.append(" | ".join(str(cell) for cell in row))
        return "\n".join(rows), False, 14.0, False
    return "", False, 16.0, False


def _style_point(style: dict, fallback: float) -> float:
    """读 docflow 算好的字号；缺失或非法时用兜底值。"""
    point = style.get("fontPt")
    if isinstance(point, (int, float)) and float(point) > 0:
        return float(point)
    return fallback


def _style_bold(style: dict, fallback: bool) -> bool:
    value = style.get("bold")
    return value if isinstance(value, bool) else fallback


def _style_spacing(style: dict) -> float:
    value = style.get("lineSpacing")
    if isinstance(value, (int, float)) and float(value) > 0:
        return float(value)
    return DEFAULT_LINE_SPACING


def _write_table(slide: Any, frame: dict, table: dict, point: float = 14.0) -> bool:
    """AI 表格按真表格写入；形状不合法时返回 False 交给文本框兜底。"""
    header = [str(cell) for cell in table.get("header") or []]
    rows = [[str(cell) for cell in row] for row in table.get("rows") or []]
    columns = len(header)
    if columns == 0 or not rows:
        return False
    shape = slide.Shapes.AddTable(len(rows) + 1, columns, _points(frame["x"]), _points(frame["y"]),
                                  max(1.0, _points(frame["cx"])), max(1.0, _points(frame["cy"])))
    for column, text in enumerate(header, start=1):
        shape.Table.Cell(1, column).Shape.TextFrame.TextRange.Text = text
    for offset, row in enumerate(rows, start=1):
        for column in range(1, columns + 1):
            text = row[column - 1] if column - 1 < len(row) else ""
            shape.Table.Cell(offset + 1, column).Shape.TextFrame.TextRange.Text = text
    # 表格字号跟随版位排版结果，并收窄单元格内边距，避免多列时文字挤成两三行。
    for row_index in range(1, len(rows) + 2):
        for column in range(1, columns + 1):
            cell = shape.Table.Cell(row_index, column).Shape.TextFrame
            try:
                cell.TextRange.Font.Size = point
                cell.MarginLeft = TEXT_MARGIN_POINT
                cell.MarginRight = TEXT_MARGIN_POINT
                cell.MarginTop = 1.0
                cell.MarginBottom = 1.0
            except Exception:
                continue
    return True


def _write_ai(slide: Any, element: dict, warnings: list[str], page_number: int,
              base_directory: Path | None = None) -> None:
    """写一个 AI 块：字号与行距用 docflow 按版位算好的值，缺省时退回内容类型默认值。"""
    frame = _frame_of(element)
    content = element.get("content") if isinstance(element.get("content"), dict) else {}
    style = element.get("style") if isinstance(element.get("style"), dict) else {}
    if element.get("kind") == "image":
        _write_image(slide, element, warnings, page_number, base_directory)
        return
    text, bold, size, bullets = _ai_text(element)
    point = _style_point(style, size)
    table = content.get("table")
    if element.get("kind") == "table" and isinstance(table, dict) and _write_table(slide, frame, table, point):
        return
    if not text.strip():
        warnings.append("有一个 AI 元素没有内容，已跳过。")
        return
    _note_suspicious(text, page_number, warnings)
    is_bold = _style_bold(style, bold)
    spacing = _style_spacing(style)
    if element.get("kind") == "callout":
        shape = slide.Shapes.AddShape(ROUNDED_RECTANGLE, _points(frame["x"]), _points(frame["y"]),
                                      max(1.0, _points(frame["cx"])), max(1.0, _points(frame["cy"])))
        shape.Fill.Visible = FALSE
        shape.TextFrame.TextRange.Text = text
        _apply_text_layout(shape, point, is_bold, spacing, False)
        _fit_text(shape)
        return
    _write_textbox(slide, frame, text, point, is_bold, spacing, bullets)


def _image_source(image: dict, base_directory: Path | None) -> Path | None:
    """把草稿里的相对路径还原成本机文件；越出草稿目录的路径一律不认。"""
    raw = str(image.get("path") or "").strip()
    if not raw or base_directory is None:
        return None
    candidate = Path(raw)
    if not candidate.is_absolute():
        candidate = base_directory / candidate
    try:
        resolved = candidate.resolve()
        root = base_directory.resolve()
    except OSError:
        return None
    if root not in resolved.parents:
        return None
    return resolved if resolved.is_file() else None


def _image_box(frame: dict, image: dict, fit: str) -> tuple[float, float, float, float]:
    """按图片像素比例算摆放矩形：contain 保完整、cover 铺满并居中裁切。"""
    width = max(1.0, _points(frame["cx"]))
    height = max(1.0, _points(frame["cy"]))
    pixel_width = float(image.get("pixelWidth") or 0)
    pixel_height = float(image.get("pixelHeight") or 0)
    if pixel_width <= 0 or pixel_height <= 0:
        return 0.0, 0.0, width, height
    scale_x = width / pixel_width
    scale_y = height / pixel_height
    scale = max(scale_x, scale_y) if fit == "cover" else min(scale_x, scale_y)
    draw_width = pixel_width * scale
    draw_height = pixel_height * scale
    left = (width - draw_width) / 2.0
    top = (height - draw_height) / 2.0
    return left, top, draw_width, draw_height


def _write_image(
    slide: Any,
    element: dict,
    warnings: list[str],
    page_number: int,
    base_directory: Path | None,
) -> None:
    """写一个图片块：有图就按比例放进版位，没图只写图注并提示。"""
    frame = _frame_of(element)
    if not frame:
        warnings.append(f"第 {page_number} 页有一个图片块没有位置，已跳过。")
        return
    content = element.get("content") if isinstance(element.get("content"), dict) else {}
    image = content.get("image") if isinstance(content.get("image"), dict) else {}
    caption = str(image.get("caption") or image.get("intent") or "").strip()
    source = _image_source(image, base_directory)
    caption_point = 12.0
    caption_height = caption_point * 1.62 if caption else 0.0
    picture_frame = dict(frame)
    if caption and frame["cy"] > 0:
        reserve = int(caption_height * EMU_PER_POINT)
        picture_frame["cy"] = max(1, frame["cy"] - reserve)
    if source is None:
        warnings.append(f"第 {page_number} 页的图片还没选，已只写图注。")
        if caption:
            caption_frame = {
                "x": frame["x"],
                "y": frame["y"] + max(0, frame["cy"] - int(caption_height * EMU_PER_POINT)),
                "cx": frame["cx"],
                "cy": int(caption_height * EMU_PER_POINT) or frame["cy"],
            }
            _write_textbox(slide, caption_frame, caption, caption_point)
        return
    fit = "cover" if str(image.get("fit") or "") == "cover" else "contain"
    left, top, draw_width, draw_height = _image_box(picture_frame, image, fit)
    try:
        picture = slide.Shapes.AddPicture(
            str(source), FALSE, TRUE,
            _points(picture_frame["x"]) + left,
            _points(picture_frame["y"]) + top,
            draw_width,
            draw_height,
        )
    except Exception:
        warnings.append(f"第 {page_number} 页的图片没能插入，已只写图注。")
        if caption:
            _write_textbox(slide, frame, caption, caption_point)
        return
    if caption:
        caption_frame = {
            "x": frame["x"],
            "y": picture_frame["y"] + picture_frame["cy"],
            "cx": frame["cx"],
            "cy": int(caption_height * EMU_PER_POINT) or 0,
        }
        _write_textbox(slide, caption_frame, caption, caption_point)
    with suppress(Exception):
        picture.LockAspectRatio = TRUE


def _write_text_element(slide: Any, element: dict, warnings: list[str], page_number: int) -> None:
    frame = _frame_of(element)
    raw = str(element.get("markdown") or "")
    text = clean_slide_text(raw)
    if not text.strip():
        return
    if text != raw.strip():
        _note_suspicious(raw, page_number, warnings)
    size = 28.0 if element.get("role") == "title" else 16.0
    if element.get("role") == "caption":
        size = 12.0
    _write_textbox(slide, frame, text, size, element.get("role") == "title")



def _clear_slide(slide: Any) -> None:
    """删掉新建页上的空占位符，避免演示软件显示「单击此处添加文本」。"""
    for index in range(int(slide.Shapes.Count), 0, -1):
        shape = slide.Shapes.Item(index)
        with suppress(Exception):
            if int(shape.Type) == 14:
                shape.Delete()


def _blank_layout(document: Any) -> Any:
    """挑一个占位符最少的版式当白纸。"""
    best = None
    best_count = None
    try:
        layouts = document.Designs.Item(1).SlideMaster.CustomLayouts
    except Exception:
        return None
    for layout in _items(layouts):
        with suppress(Exception):
            count = int(layout.Shapes.Count)
            if best_count is None or count < best_count:
                best = layout
                best_count = count
    return best


def _add_page(document: Any) -> Any:
    index = int(document.Slides.Count) + 1
    layout = _blank_layout(document)
    if layout is not None:
        slide = document.Slides.AddSlide(index, layout)
    else:
        slide = document.Slides.Add(index, BLANK_LAYOUT)
    _clear_slide(slide)
    return slide


def _set_notes(slide: Any, text: str) -> None:
    """写演讲者备注；演示软件没有备注页时静默跳过。"""
    if not text.strip():
        return
    with suppress(Exception):
        slide.NotesPage.Shapes.Placeholders(2).TextFrame.TextRange.Text = text


def _open_document(app: Any, template: Path | None, directory: Path, size: tuple[int, int]) -> Any:
    """基于模板副本开一份文稿并清空自带页；保留母版、主题与页面尺寸来源。"""
    if template is not None:
        working = directory / "book-template.pptx"
        shutil.copyfile(template, working)
        document = app.Presentations.Open(str(working), FALSE, FALSE, FALSE)
    else:
        document = app.Presentations.Add()
    for index in range(int(document.Slides.Count), 0, -1):
        document.Slides.Item(index).Delete()
    document.PageSetup.SlideWidth = _points(size[0])
    document.PageSetup.SlideHeight = _points(size[1])
    return document


def _build_book(
    app: Any, template: Path | None, directory: Path, pages: list[BookPage], size: tuple[int, int],
    emit: Callable[[dict], None], warnings: list[str], base_directory: Path | None = None,
) -> Path:
    """在一份文稿里逐页搭建整册，返回暂存的 PPTX。"""
    import pythoncom

    com_error = pythoncom.com_error
    document = _open_document(app, template, directory, size)
    sources = _SourceCache(app, directory, com_error)
    try:
        for page in pages:
            emit({"status": "progress", "stage": "page", "done": page.index, "total": len(pages)})
            slide = _add_page(document)
            if not _page_is_visible(page):
                warnings.append(f"第 {page.index + 1} 页还没有内容，导出为空白页。")
            for element in page.elements:
                origin = element.get("origin")
                if origin == "source":
                    _paste_source(slide, element, sources, warnings)
                elif origin == "text":
                    _write_text_element(slide, element, warnings, page.index + 1)
                elif origin == "ai":
                    _write_ai(slide, element, warnings, page.index + 1, base_directory)
            _set_notes(slide, page.speaker_notes)
        staged = directory / "book.pptx"
        document.SaveAs(str(staged), PPTX_FILE_FORMAT)
        return staged
    finally:
        sources.close()
        with suppress(com_error):
            document.Saved = TRUE
        with suppress(com_error):
            document.Close()


def _page_is_visible(page: BookPage) -> bool:
    """判断这一页在导出文件里是否应该留下可见对象。

    草稿里允许存在「只有空文字框或没填写的 AI 版位」的页，这种页导出后就是
    一张空白页。若把这种页也当成缺内容，会让用户因为没写完就完全没法导出。
    """
    for element in page.elements:
        origin = element.get("origin")
        if origin == "source":
            return True
        if origin == "text":
            if str(element.get("markdown") or "").strip():
                return True
        elif origin == "ai":
            if element.get("kind") == "image":
                content = element.get("content") if isinstance(element.get("content"), dict) else {}
                image = content.get("image") if isinstance(content.get("image"), dict) else {}
                if str(image.get("path") or "").strip() or str(image.get("caption") or "").strip():
                    return True
                continue
            text, _bold, _size, _bullets = _ai_text(element)
            if text.strip():
                return True
    return False


def _check_book(staged: Path, pages: list[BookPage]) -> None:
    """保存后核对页数与每页是否仍有内容，避免交出空壳文件。"""
    with zipfile.ZipFile(staged) as package:
        presentation = _read_xml(package, PRESENTATION)
        slides = presentation.findall("./{*}sldIdLst/{*}sldId")
        if len(slides) != len(pages):
            raise ConversionError(f"导出文件有 {len(slides)} 页，应为 {len(pages)} 页。")
        relations = _read_xml(package, "_rels/.rels")
        if not any(entry.get("Type", "").endswith("/officeDocument") for entry in relations):
            raise ConversionError("导出文件缺少演示文稿主关系。")
        for index, page in enumerate(pages, start=1):
            if not _page_is_visible(page):
                continue
            part = f"ppt/slides/slide{index}.xml"
            try:
                slide = _read_xml(package, part)
            except KeyError:
                continue
            tree = slide.find("./{*}cSld/{*}spTree")
            if tree is None:
                raise ConversionError(f"第 {index} 页在导出文件里没有内容。")
            # 图片是 pic，表格和图表是 graphicFrame，组合是 grpSp，都要算作内容。
            shapes = (tree.findall("./{*}sp") + tree.findall("./{*}pic")
                      + tree.findall("./{*}graphicFrame") + tree.findall("./{*}grpSp"))
            if not shapes:
                raise ConversionError(f"第 {index} 页的对象没有写进导出文件。")


def export_deck_book(
    template: Path | None,
    output: Path,
    deck: dict,
    emit: Callable[[dict], None],
    base_directory: Path | None = None,
) -> dict:
    """把整册草稿导出成多页 PPTX，拒绝覆盖任何已有路径。"""
    output = output.absolute()
    if output.suffix.lower() != ".pptx" or not output.parent.is_dir():
        raise ConversionError("请选择有效的 PPTX 保存路径。")
    if os.path.lexists(output):
        raise ConversionError(f"输出已存在，请选择新文件名：{output}")
    pages = _book_pages(deck)
    size = _slide_size(deck)
    if template is not None:
        template = template.resolve(strict=True)
        if template.suffix.lower() != ".pptx" or not template.is_file():
            raise ConversionError(f"需要 PPTX 模板：{template}")
    if os.name != "nt":
        raise ConversionError("原生 PPTX 导出需要 Windows 上的 WPS 演示或 PowerPoint。")
    total = sum(len(page.elements) for page in pages)
    emit({"status": "progress", "stage": "resolve", "done": 0, "total": total})
    try:
        import pythoncom
        from win32com.client import DispatchEx
    except ImportError as error:
        raise ConversionError("当前 docflow 缺少演示软件自动化组件。") from error
    warnings: list[str] = []
    errors: list[str] = []
    pythoncom.CoInitialize()
    try:
        for program, label in (("KWPP.Application", "WPS 演示"), ("PowerPoint.Application", "PowerPoint")):
            app = None
            owned = False
            try:
                app = DispatchEx(program)
                owned = is_owned_office_app(app, pythoncom.com_error)
                with TemporaryDirectory(prefix=".documentcraft-book-", dir=output.parent) as folder:
                    staged = _build_book(app, template, Path(folder), pages, size, emit, warnings, base_directory)
                    emit({"status": "progress", "stage": "verify", "done": total, "total": total})
                    _check_book(staged, pages)
                    try:
                        os.rename(staged, output)
                    except FileExistsError as error:
                        raise ConversionError(f"输出已存在，请选择新文件名：{output}") from error
                return {
                    "status": "ok",
                    "output": str(output),
                    "engine": label,
                    "pages": len(pages),
                    "elements": total,
                    "warnings": warnings,
                }
            except (ConversionError, pythoncom.com_error, AttributeError, OSError, ValueError) as error:
                errors.append(f"{label}：{error}")
            finally:
                # 只退出自建实例；用户自己开着的演示软件不受影响。
                if app is not None:
                    quit_owned_office_app(app, owned, pythoncom.com_error)
                app = None
    finally:
        pythoncom.CoUninitialize()
    raise ConversionError("无法生成整册 PPTX。\n" + "\n".join(errors))
