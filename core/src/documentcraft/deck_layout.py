"""把 AI 返回的块按版位排成互不重叠的子块位置。

一个版位只写一个文本框是先前导出的主要问题：标题、要点、结语全挤在同一个框里，
字号固定、还会溢出页面，用户导出后必须手工挪动。这里按块量字，把每个块算成
独立的矩形与字号，再由前端按块生成元素、由导出按块写形状。

坐标一律用目标页 EMU 整数，与草稿里的元素坐标同一套单位。量字优先用
Pillow 读系统字体度量，读不到时退化为按字符宽度估算（中文按一个字号宽、
西文按 0.55 个字号宽），两条路径都乘一个安全系数，宁可少放几行也不要溢出。
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Any

EMU_PER_POINT = 12700.0
"""一个排版点等于多少 EMU（1 pt = 1/72 英寸 = 12700 EMU）。"""

DEFAULT_SLIDE = {"cx": 12192000, "cy": 6858000}
"""未选模板时的 16:9 页面尺寸。"""

BLOCK_GAP_RATIO = 0.02
"""块与块之间的间距，按页高取比例。"""

MIN_POINT = 14.0
"""可读性底线：正文再小就不适合投屏，低于它就标记溢出而不是继续缩小。"""

TITLE_POINTS = (28.0, 24.0, 20.0)
BODY_POINTS = (20.0, 18.0, 16.0, 14.0)

LINE_HEIGHT = 1.35
"""行距倍数，写进元素的 style.lineSpacing，导出时设为段落行距。"""

IMAGE_RATIO = 0.62
"""图片块预留高度占版位宽度的比例（近似 16:10 的图加一行图注）。"""

LINE_BOX = 1.2
"""单倍行距的字面高度倍数。

演示软件里「1 倍行距」等于字号 × 1.2（实测 WPS：20 pt / 4 行 / 1.35 倍 →
129.6 pt，即每行 1.62 em）。画布与导出都按这个倍数算，两边才能对得上。
"""

TEXT_WIDTH = 0.94
"""文本框可用宽度占版位宽度的比例，留出内边距。"""

WIDTH_SAFETY = 1.08
"""宽度安全系数：把估计宽度放大一点，弥补字体度量与实际渲染的差异。"""

CJK_EM = 1.0
LATIN_EM = 0.55

FONT_CANDIDATES = ("msyh.ttc", "msyhbd.ttc", "simhei.ttf", "simsun.ttc", "simkai.ttf")
"""优先用系统里的中文字体量字；毛玻璃字体缺失时按估算宽度处理。"""

MEASURE_SCALE = 4
"""量字时把字号放大几倍再取长度，避免小字号下的取整误差。"""

DEFAULT_MARGIN = 0.06
"""版位没有矩形时，内容区按页宽页高的这个比例留边。"""


def _font_directory() -> Path | None:
    """找 Windows 的字体目录；非 Windows 上返回 None，直接走估算。"""
    windir = Path("C:/Windows")
    fonts = windir / "Fonts"
    if fonts.is_dir():
        return fonts
    return None


@lru_cache(maxsize=8)
def _load_font(point: float) -> Any | None:
    """按字号加载系统字体；失败时返回 None 表示退回估算宽度。"""
    directory = _font_directory()
    if directory is None:
        return None
    try:
        from PIL import ImageFont
    except ImportError:
        return None
    size = max(8, int(round(point * MEASURE_SCALE)))
    for name in FONT_CANDIDATES:
        path = directory / name
        if not path.is_file():
            continue
        try:
            return ImageFont.truetype(str(path), size)
        except OSError:
            continue
    return None


def _char_width(char: str) -> float:
    """估算单个字符占多少个字号宽。"""
    if char in " \t":
        return 0.35
    if ord(char) < 128:
        return LATIN_EM
    return CJK_EM


def _text_width(text: str, point: float) -> float:
    """算一段文字在给定字号下的宽度（EMU）。"""
    if not text:
        return 0.0
    font = _load_font(point)
    if font is not None:
        try:
            pixels = float(font.getlength(text))
            points = pixels / MEASURE_SCALE
            return points * EMU_PER_POINT * WIDTH_SAFETY
        except (AttributeError, OSError, ValueError):
            pass
    units = sum(_char_width(char) for char in text)
    return units * point * EMU_PER_POINT * WIDTH_SAFETY


def _line_count(text: str, cx: float, point: float) -> int:
    """估算一段文字在给定宽度下要占几行。

    逐行按字符累加宽度，超过可用宽度就换行；这比按平均字宽除要准，
    中英混排时差距明显。
    """
    usable = cx * TEXT_WIDTH
    if usable <= 0:
        return 1
    lines = 0
    for paragraph in str(text).split("\n"):
        if not paragraph.strip():
            lines += 1
            continue
        width = 0.0
        count = 1
        for char in paragraph:
            step = _text_width(char, point)
            if width + step > usable and width > 0:
                count += 1
                width = step
            else:
                width += step
        lines += count
    return max(1, lines)


def _block_lines(block: dict) -> list[str]:
    """把一个块读成若干行文字，用来量高度。"""
    kind = str(block.get("kind") or "")
    if kind == "table":
        table = block.get("table")
        if isinstance(table, dict):
            header = table.get("header") or []
            rows = table.get("rows") or []
            return [" | ".join(str(cell) for cell in header)] + [
                " | ".join(str(cell) for cell in row) for row in rows
            ]
        return []
    items = block.get("items")
    if isinstance(items, list) and items:
        return [str(item) for item in items]
    text = block.get("text")
    if isinstance(text, str) and text.strip():
        return text.split("\n")
    return []


def block_height(block: dict, cx: float, point: float) -> float:
    """算一个块在给定宽度与字号下的高度（EMU）。"""
    if str(block.get("kind") or "") == "image":
        # 图片块按4:3 的版位预留:图注再占一行。
        return cx * IMAGE_RATIO + point * EMU_PER_POINT * LINE_HEIGHT * LINE_BOX
    lines = _block_lines(block)
    if not lines:
        return 0.0
    total = 0
    for line in lines:
        total += _line_count(line, cx, point)
    return total * point * EMU_PER_POINT * LINE_HEIGHT * LINE_BOX


def _ladder(block: dict) -> tuple[float, ...]:
    """标题用较大的字号阶梯，其余块从正文阶梯开始。"""
    return TITLE_POINTS if block.get("kind") == "title" else BODY_POINTS


def block_point(block: dict, cx: float, cap: float) -> float:
    """在字号阶梯上挑一个能让块放进 cap 的最大字号。"""
    ladder = _ladder(block)
    for point in ladder:
        if block_height(block, cx, point) <= cap:
            return point
    return ladder[-1]


def content_frame(frame: dict | None, slide: dict) -> dict:
    """版位没有矩形时给一个页内留边的内容区；有矩形就原样使用。"""
    if frame is not None:
        return dict(frame)
    margin_x = int(slide["cx"] * DEFAULT_MARGIN)
    margin_y = int(slide["cy"] * DEFAULT_MARGIN)
    return {
        "x": margin_x,
        "y": margin_y,
        "cx": max(1, slide["cx"] - 2 * margin_x),
        "cy": max(1, slide["cy"] - 2 * margin_y),
    }


def layout_slot(
    frame: dict | None,
    slide: dict | None,
    blocks: list[dict],
) -> list[dict]:
    """把一个版位里的块排成互不重叠的子块。

    返回与 blocks 等长的列表，每项含 `part`（块序号）、`frame`（EMU 矩形）、
    `fontPt`（该块字号）、`overflow`（是否放不下）。排法：

    1. 每个块先在字号阶梯上挑能装满整版位的最大字号；
    2. 全部块（含块间距）超过版位高度时，逐步让正文块降一档字号；
    3. 降到可读性底线仍放不下，就按自然高度比例分配空间，并把放不下的块标记溢出。
    """
    if not blocks:
        return []
    page = dict(DEFAULT_SLIDE)
    if isinstance(slide, dict):
        cx = slide.get("cx")
        cy = slide.get("cy")
        if isinstance(cx, int) and isinstance(cy, int) and cx > 0 and cy > 0:
            page = {"cx": cx, "cy": cy}
    box = content_frame(frame, page)
    gap = int(page["cy"] * BLOCK_GAP_RATIO)
    cap = box["cy"] - gap * (len(blocks) - 1)
    if cap <= 0:
        cap = box["cy"]

    points = [block_point(block, box["cx"], cap) for block in blocks]
    heights = [block_height(block, box["cx"], point) for block, point in zip(blocks, points)]

    # 逐步降档：只降还能降的块，避免标题被压到比正文还小。
    while sum(heights) > cap:
        changed = False
        for index, block in enumerate(blocks):
            ladder = _ladder(block)
            current = points[index]
            position = ladder.index(current) if current in ladder else len(ladder) - 1
            if position + 1 >= len(ladder):
                continue
            points[index] = ladder[position + 1]
            heights[index] = block_height(block, box["cx"], points[index])
            changed = True
            if sum(heights) <= cap:
                break
        if not changed:
            break

    overflow_flags = [False] * len(blocks)
    total = sum(heights)
    if total > cap and total > 0:
        # 按自然高度比例分配，最后一格吃掉取整余量，保证首尾对齐版位边界。
        allocated = [int(cap * height / total) for height in heights]
        allocated[-1] = cap - sum(allocated[:-1])
        overflow_flags = [allocated[i] < heights[i] for i in range(len(blocks))]
        heights = [max(1, value) for value in allocated]

    layout: list[dict] = []
    cursor = box["y"]
    for index, block in enumerate(blocks):
        height = int(heights[index])
        layout.append(
            {
                "part": index,
                "kind": str(block.get("kind") or ""),
                "frame": {"x": box["x"], "y": cursor, "cx": box["cx"], "cy": max(1, height)},
                "fontPt": points[index],
                "overflow": overflow_flags[index],
            }
        )
        cursor += height + gap
    return layout


def apply_layout(frame: dict | None, slide: dict | None, blocks: list[dict]) -> list[dict]:
    """把排好的矩形与字号写回块本身，交给前端与导出直接使用。"""
    places = layout_slot(frame, slide, blocks)
    result: list[dict] = []
    for block, place in zip(blocks, places):
        merged = dict(block)
        merged["frame"] = place["frame"]
        merged["style"] = {
            "fontPt": place["fontPt"],
            "bold": place["kind"] == "title",
            "lineSpacing": LINE_HEIGHT,
        }
        merged["part"] = place["part"]
        if place["overflow"]:
            merged["overflow"] = True
        result.append(merged)
    return result
