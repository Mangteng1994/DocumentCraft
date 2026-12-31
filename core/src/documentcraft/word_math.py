"""保护 Word 原生公式，避免 MarkItDown 跳过整份 XML 的公式预处理。"""

from io import BytesIO
import json
from pathlib import Path
import re
from typing import BinaryIO, Callable
from uuid import uuid4
from zipfile import ZipFile, ZIP_DEFLATED

from docx import Document
from lxml import etree
from markitdown._archive import open_archive

from .converter import find_pandoc, run_pandoc

_WORD = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_MATH = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"
_PARTS = ("word/document.xml", "word/footnotes.xml", "word/endnotes.xml")


def _latex(nodes: list[etree._Element]) -> list[str]:
    # 每个公式单独占一段，一次调用随包 Pandoc。只送入公式节点，正文仍由 MarkItDown 解析。
    document = Document()
    for node in nodes:
        # Pandoc 会忽略单个正体变量的样式。显式标为普通文本，避免化学元素符号变斜体。
        for run in node.iter(_MATH + "r"):
            props = run.find(_MATH + "rPr")
            if props is None or not re.fullmatch("[A-Za-z]", run.findtext(_MATH + "t", "")):
                continue
            style = props.find(_MATH + "sty")
            if style is not None and style.get(_MATH + "val") == "p" and props.find(_MATH + "nor") is None:
                etree.SubElement(props, _MATH + "nor")
        document.add_paragraph()._p.append(node)
    data = BytesIO()
    document.save(data)
    ast = json.loads(run_pandoc(find_pandoc(), Path.cwd(), "-f", "docx", "-t", "json", data=data.getvalue()))
    result = []
    if len(ast["blocks"]) != len(nodes):
        raise ValueError("Word 公式数量不一致，未生成副本。")
    for node, block in zip(nodes, ast["blocks"]):
        items = block["c"]
        if len(items) != 1 or items[0]["t"] != "Math":
            raise ValueError("Word 公式无法完整解析，未生成副本。")
        tex = items[0]["c"][1].replace("\n", " ").removesuffix("\\ ").strip()
        # 保留单字符向量短箭头，去掉 Pandoc 为隐藏的积分上限生成的空上标。
        accents = list(node.iter(_MATH + "chr"))
        if any(item.get(_MATH + "val") == "\u20d7" for item in accents):
            tex = re.sub(r"\\overrightarrow\{([a-zA-Z])\}", r"\\vec{\1}", tex)
        if any(item.get(_MATH + "val") in ("on", "1", "true") for item in node.iter(_MATH + "supHide")):
            tex = tex.replace("^{}", "")
        if not tex:
            raise ValueError("Word 公式为空，未生成副本。")
        result.append(tex)
    return result


def convert_docx(stream: BinaryIO, convert: Callable[[BinaryIO], str]) -> str:
    """用唯一标记保护公式位置，转换后全部匹配才返回 Markdown。"""
    prefix = "DCMath" + uuid4().hex
    nodes = []
    display = []
    changes = {}
    copy = BytesIO()
    with open_archive(stream) as archive:
        for name in _PARTS:
            if name not in archive.namelist():
                continue
            root = etree.fromstring(archive.read_bytes(name), etree.XMLParser(resolve_entities=False))
            equations = list(root.iter(_MATH + "oMath"))
            if not equations:
                continue
            for node in equations:
                parent = node.getparent()
                block = parent.tag == _MATH + "oMathPara"
                run = etree.Element(_WORD + "r")
                etree.SubElement(run, _WORD + "t").text = f"{prefix}N{len(nodes)}Z"
                if block:
                    parent.addprevious(run)
                    parent.remove(node)
                    if parent.find(_MATH + "oMath") is None:
                        parent.getparent().remove(parent)
                else:
                    parent.replace(node, run)
                nodes.append(node)
                display.append(block)
            changes[name] = etree.tostring(root, encoding="utf-8", xml_declaration=True)
        if nodes:
            with ZipFile(copy, "w", ZIP_DEFLATED) as writer:
                for entry in archive.infolist():
                    if entry.filename in changes:
                        writer.writestr(entry.filename, changes[entry.filename])
                    else:
                        with writer.open(entry.filename, "w") as dest:
                            archive.copy_to(entry, dest)
    if not nodes:
        stream.seek(0)
        return convert(stream)
    formulas = _latex(nodes)
    copy.seek(0)
    text = convert(copy)
    seen = set()

    def restore(match: re.Match) -> str:
        index = int(match[1])
        if index in seen:
            raise ValueError("Word 公式位置重复，未生成副本。")
        seen.add(index)
        tex = formulas[index]
        return f"\n\n$$\n{tex}\n$$\n\n" if display[index] else f"${tex}$"

    result = re.sub(prefix + r"N(\d+)Z", restore, text)
    if len(seen) != len(nodes):
        raise ValueError("部分 Word 公式位置丢失，未生成副本。")
    return result.strip()
