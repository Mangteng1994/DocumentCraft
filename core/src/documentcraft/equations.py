"""将独立公式的 TeX 编号排在 Word 正文右侧。"""

import json
import re
from uuid import uuid4

from docx.document import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_TAB_ALIGNMENT
from docx.shared import Emu
from docx.text.paragraph import Paragraph
from docx.section import Section

from .templates import ConversionError

# 只接受纯文本编号，避免把嵌套 TeX 命令误当成可直接显示的文字。
_TAG = re.compile(r"(?<!\\)\\tag\s*\{([\w.：:–—-]+)\}\s*\Z")


def _line_cost(tex: str) -> int:
    """矩阵横向开销按每列最长单元格累加，保留外部表达式和列间隔。"""
    compact = re.sub(r"\s+", "", tex)
    matrix = re.search(r"\\begin\{([bpBvV]?matrix)\}(.*?)\\end\{\1\}", compact)
    if not matrix or compact.count(r"\begin{") != 1:
        return len(compact)
    rows = [row.split("&") for row in matrix[2].split(r"\\")]
    if len(rows) < 2 or any(len(row) != len(rows[0]) for row in rows):
        return len(compact)
    outside = len(compact) - len(matrix[2])
    columns = sum(max(map(len, column)) for column in zip(*rows))
    return outside + columns + len(rows[0]) - 1


def validate_numbered_math(ast: bytes, ambiguous_layout: bool) -> None:
    """兼容直接传入 Pandoc JSON 的预检调用。"""
    if b"\\tag" in ast:
        plan_equations(json.loads(ast), ambiguous_layout)


def plan_equations(document: dict, ambiguous_layout: bool) -> dict[int, tuple[str, str]]:
    """在预检查和实际转换共用同一支持范围。长度只作风险筛查，不预测字体排版。"""
    plan = {}

    def math_nodes(value):
        if isinstance(value, list):
            for item in value:
                yield from math_nodes(item)
        elif isinstance(value, dict):
            if value.get("t") == "Math":
                yield value
            else:
                yield from math_nodes(value.get("c"))

    seen = set()
    for index, block in enumerate(document["blocks"], 1):
        for node in math_nodes(block):
            kind, tex = node["c"]
            if not re.search(r"(?<!\\)\\tag\b", tex):
                continue
            location = f"正文第 {index} 个内容块"
            if ambiguous_layout:
                raise ConversionError(f"{location} 的编号公式无法确定所在节，请使用单节样式模板或带正文锚点的完整模板。")
            if block["t"] not in {"Plain", "Para"} or block["c"] != [node] or kind["t"] != "DisplayMath":
                raise ConversionError(f"{location} 的编号公式请移到表格、列表和引用之外并独占一段。")
            match = _TAG.search(tex)
            if not match or not tex[:match.start()].strip() or len(re.findall(r"(?<!\\)\\tag\b", tex)) != 1:
                raise ConversionError(f"{location} 请仅在公式末尾使用一个纯文本编号，例如 \\tag{{5-4}}。")
            number = match[1]
            if number in seen:
                raise ConversionError(f"{location} 的公式编号 {number} 重复，请修改编号。")
            seen.add(number)
            if _line_cost(tex[:match.start()]) > 240 or len(number) > 24:
                raise ConversionError(f"{location} 的公式 {number} 超出单行支持范围，请拆分公式或缩短编号。")
            plan[index] = (tex[:match.start()].rstrip(), number)
    return plan


def prepare_equations(ast: bytes) -> tuple[bytes, dict[str, str]]:
    """兼容独立的字节接口。旧调用只提取可识别的编号，预检另行执行。"""
    if b"\\tag" not in ast:
        return ast, {}
    document = json.loads(ast)
    plan = {}
    for index, block in enumerate(document["blocks"], 1):
        match block:
            case {"t": "Para" | "Plain", "c": [{"t": "Math", "c": [{"t": "DisplayMath"}, tex]}]}:
                tag = _TAG.search(tex)
                if tag and tex[:tag.start()].strip():
                    plan[index] = (tex[:tag.start()].rstrip(), tag[1])
    numbers = insert_equation_markers(document, plan)
    return json.dumps(document, ensure_ascii=False).encode(), numbers


def insert_equation_markers(document: dict, plan: dict[int, tuple[str, str]]) -> dict[str, str]:
    """在批注按原段号定位后，再为已验证的编号公式插入临时段落。"""
    numbers = {}
    blocks = []
    for index, block in enumerate(document["blocks"], 1):
        blocks.append(block)
        if index in plan:
            formula, number = plan[index]
            block["c"][0]["c"][1] = formula
            marker = "DCEquation" + uuid4().hex
            numbers[marker] = number
            blocks.append({"t": "Para", "c": [{"t": "Str", "c": marker}]})
    document["blocks"] = blocks
    return numbers


def _fit_matrix(paragraph: Paragraph, width: int) -> None:
    """对宽数字矩阵局部缩小数学字符，保留模板的正文和编号字号。"""
    element = paragraph._p
    rows = element.xpath(".//m:mr")
    if not rows:
        return
    # 预留两侧编号空间，算入矩阵外的等式及每列一个 em 的间隔。
    cells = [[len("".join(cell.itertext())) for cell in row.findall(qn("m:e"))] for row in rows]
    prefix = sum(map(len, element.xpath(".//m:t[not(ancestor::m:m)]/text()")))
    lengths = [sum(row) + 2 * len(row) + prefix for row in cells]
    available = Emu(width).pt - 72
    # WPS 中含乘号与指数的数字矩阵按每字符 0.6 em 估计，字号下限 8.5 磅。
    if max(lengths) * 7.2 <= available:
        return
    half_points = max(17, int(2 * available / (0.6 * max(lengths))))
    for run in element.xpath(".//m:r|.//m:ctrlPr"):
        props = run.find(qn("w:rPr"))
        if props is None:
            props = OxmlElement("w:rPr")
            run.insert(1 if run.find(qn("m:rPr")) is not None else 0, props)
        for key in ("w:sz", "w:szCs"):
            size = props.find(qn(key))
            if size is None:
                size = OxmlElement(key)
                props.append(size)
            size.set(qn("w:val"), str(half_points))


def format_equations(document: Document, numbers: dict[str, str], section: Section) -> None:
    """按模板版心添加居中和右对齐制表位，保留 Pandoc 生成的 OMML。"""
    if None in (section.page_width, section.left_margin, section.right_margin):
        raise ConversionError("编号公式排版需要模板指定纸张宽度和左右页边距。")
    width = section.page_width - section.left_margin - section.right_margin
    pending = numbers.copy()
    # 仅访问块公式紧邻的标记段，仍按完整段落文本核对，兼容拆成多个 run 的编号。
    body = document.element.body
    for element in body.xpath("./w:p[m:oMathPara]"):
        label = element.getnext()
        if label is None or label.tag != element.tag:
            continue
        marker = Paragraph(label, document).text
        if marker not in pending:
            continue
        paragraph = Paragraph(element, document)
        equations = element.xpath("./m:oMathPara/m:oMath")
        if len(equations) != 1:
            raise ConversionError("无法定位编号公式的 Word 数学对象。")
        body.remove(label)
        # 仅移除独占一行的外层容器，保留完整数学对象及段落书签。
        equation = equations[0]
        container = equation.getparent()
        container.addprevious(paragraph.add_run("\t")._r)
        element.replace(container, equation)
        _fit_matrix(paragraph, width)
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
