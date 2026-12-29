"""将独立公式的 TeX 编号排在 Word 正文右侧。"""

import json
import re
from uuid import uuid4

from docx.document import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT
from docx.shared import Emu

from .templates import ConversionError

# 只接受纯文本编号，避免把嵌套 TeX 命令误当成可直接显示的文字。
_TAG = re.compile(r"(?<!\\)\\tag\s*\{([\w.：:–—-]+)\}\s*\Z")


def prepare_equations(ast: bytes) -> tuple[bytes, dict[str, str]]:
    """用唯一标记关联公式与编号，避免按位置误配未编号公式。"""
    if b"\\tag" not in ast:
        return ast, {}
    document = json.loads(ast)
    numbers = {}
    blocks = []
    for block in document["blocks"]:
        blocks.append(block)
        if block["t"] not in {"Para", "Plain"} or len(block["c"]) != 1:
            continue
        inline = block["c"][0]
        if inline["t"] != "Math" or inline["c"][0]["t"] != "DisplayMath":
            continue
        tex = inline["c"][1]
        match = _TAG.search(tex)
        if not match:
            continue
        formula = tex[:match.start()].rstrip()
        if not formula:
            continue
        marker = "DCEquation" + uuid4().hex
        numbers[marker] = match[1]
        # 单独放置标记段，保留块公式的上下限布局。
        inline["c"][1] = formula
        blocks.append({"t": "Para", "c": [{"t": "Str", "c": marker}]})
    document["blocks"] = blocks
    return json.dumps(document, ensure_ascii=False).encode(), numbers


def format_equations(document: Document, numbers: dict[str, str]) -> None:
    """按模板版心添加居中和右对齐制表位，保留 Pandoc 生成的 OMML。"""
    section = document.sections[-1]
    if None in (section.page_width, section.left_margin, section.right_margin):
        raise ConversionError("编号公式排版需要模板指定纸张宽度和左右页边距。")
    width = section.page_width - section.left_margin - section.right_margin
    pending = numbers.copy()
    paragraphs = document.paragraphs
    for index, label in enumerate(paragraphs):
        marker = label.text
        if marker not in pending:
            continue
        paragraph = paragraphs[index - 1]
        element = paragraph._p
        equations = element.xpath("./m:oMathPara/m:oMath")
        if index == 0 or len(equations) != 1 or element.getnext() is not label._p:
            raise ConversionError("无法定位编号公式的 Word 数学对象。")
        label._p.getparent().remove(label._p)
        # 仅移除独占一行的外层容器，保留完整数学对象及段落书签。
        equation = equations[0]
        container = equation.getparent()
        container.addprevious(paragraph.add_run("\t")._r)
        element.replace(container, equation)
        equation.addnext(paragraph.add_run(f"\t({pending.pop(marker)})")._r)
        paragraph.alignment = WD_ALIGN_PARAGRAPH.LEFT
        layout = paragraph.paragraph_format
        layout.first_line_indent = Emu(0)
        layout.left_indent = Emu(0)
        layout.right_indent = Emu(0)
        layout.tab_stops.clear_all()
        layout.tab_stops.add_tab_stop(Emu(width // 2), WD_TAB_ALIGNMENT.CENTER)
        layout.tab_stops.add_tab_stop(Emu(width), WD_TAB_ALIGNMENT.RIGHT)
    if pending:
        raise ConversionError("无法恢复全部公式编号。")
