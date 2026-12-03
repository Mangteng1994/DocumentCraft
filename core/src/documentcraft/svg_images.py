"""在一个 DrawingML 图片对象中同时保存 SVG 与兼容 PNG。"""

import gzip
from dataclasses import dataclass
from pathlib import Path

from docx.document import Document
from docx.opc.constants import RELATIONSHIP_TYPE as RT
from docx.opc.oxml import serialize_part_xml
from docx.opc.part import Part
from docx.oxml import parse_xml
from docx.oxml.ns import qn
from docx.parts.image import ImagePart
from lxml.etree import SubElement, _Element

from .templates import ConversionError

SVG_NAMESPACE = "http://schemas.microsoft.com/office/drawing/2016/SVG/main"
SVG_EXTENSION_URI = "{96DAC541-7B7A-43D3-8B79-37D633B846F1}"


@dataclass(frozen=True)
class SvgDrawing:
    """一次图片引用的原图快照、原始路径和标题。"""

    snapshot: Path
    reference: str
    title: str


def prepare_preview(source: Path, reference: str, snapshot: Path) -> Path:
    """用同一份 SVG 快照生成预览，相对资源仍从原图所在目录读取。"""
    try:
        from resvg_py import svg_to_bytes
    except ImportError as error:
        raise ConversionError("当前运行环境缺少内置 SVG 转换组件。") from error

    try:
        data = source.read_bytes()
        if data.startswith(b"\x1f\x8b"):
            data = gzip.decompress(data)
        snapshot.write_bytes(data)
        png = svg_to_bytes(svg_path=str(snapshot), resources_dir=str(source.parent))
        preview = snapshot.with_suffix(".png")
        preview.write_bytes(png)
        return preview
    except (OSError, EOFError, ValueError) as error:
        raise ConversionError(f"无法生成 SVG 的兼容预览：{reference}\n{error}") from error


def _embed_drawings(
    root: _Element,
    owner: Part,
    drawings: dict[str, SvgDrawing],
    images: dict[Path, ImagePart],
) -> bool:
    """给已排版的 PNG 对象添加 SVG 关系，恢复 Markdown 图片标题和路径。"""
    changed = False
    for properties in root.iter(qn("wp:docPr")):
        drawing = drawings.get(properties.get("title"))
        if drawing is None:
            continue
        picture = properties.getparent().find(".//" + qn("pic:pic"))
        if picture is None:
            raise ConversionError(f"找不到 SVG 的图片对象：{drawing.reference}")
        blip = picture.find(".//" + qn("a:blip"))
        description = picture.find(".//" + qn("pic:cNvPr"))
        if blip is None or description is None:
            raise ConversionError(f"找不到 SVG 的预览图片：{drawing.reference}")
        if drawing.snapshot not in images:
            name = owner.package.next_partname("/word/media/vector%d.svg")
            images[drawing.snapshot] = ImagePart(name, "image/svg+xml", drawing.snapshot.read_bytes())
        embed = owner.relate_to(images[drawing.snapshot], RT.IMAGE)
        extensions = blip.find(qn("a:extLst"))
        if extensions is None:
            extensions = SubElement(blip, qn("a:extLst"))
        extension = SubElement(extensions, qn("a:ext"), uri=SVG_EXTENSION_URI)
        vector = SubElement(extension, f"{{{SVG_NAMESPACE}}}svgBlip", nsmap={"asvg": SVG_NAMESPACE})
        vector.set(qn("r:embed"), embed)
        properties.set("title", drawing.title)
        description.set("descr", drawing.reference)
        changed = True
    return changed


def embed_svg_images(document: Document, drawings: dict[str, SvgDrawing]) -> None:
    """将原图嵌入正文和脚注，各部件使用自己的图片关系编号。"""
    images: dict[Path, ImagePart] = {}
    _embed_drawings(document.element, document.part, drawings, images)
    for relation in document.part.rels.values():
        if relation.reltype == RT.FOOTNOTES:
            footnotes = relation.target_part
            root = parse_xml(footnotes.blob)
            if _embed_drawings(root, footnotes, drawings, images):
                footnotes._blob = serialize_part_xml(root)
