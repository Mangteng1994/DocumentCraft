"""从大稿中抽出单页装配成「迷你稿」，让演示软件只打开这一页。

大稿可能包含上百页、上百 MB 媒体。每次预览都让 WPS/PowerPoint 打开整份源稿，
既慢又会把源文件留在用户的演示软件实例里。迷你稿只保留目标页及其依赖部件
（版式、母版、主题、媒体、图表、嵌入工作簿等），`[Content_Types].xml` 与页清单
都与内容一致，演示软件打开它得到的画面应与源页一致。保真度由
`core/tools/compare_minideck_render.py` 的逐像素比较验证，结构由
`core/tests/test_deck_minideck.py` 覆盖。
"""

from __future__ import annotations

import posixpath
import shutil
from dataclasses import dataclass
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from lxml import etree

from .deck_preview import (
    MAX_XML_BYTES,
    PRESENTATION,
    RELATIONSHIP_NAMESPACES,
    _internal_target,
    _read_xml,
    _relationships,
    _relationships_part,
)
from .templates import ConversionError

CONTENT_TYPES_NAME = "[Content_Types].xml"
ROOT_RELATIONSHIPS = "_rels/.rels"
# 备注页、批注、讲义不参与页面渲染，跟随它们会带进多余母版和媒体。
# 页内跳转（关系类型以 /slide 结尾）会拉进另外整页的内容，同样截断。
SKIPPED_RELATIONSHIP_SUFFIXES = (
    "/notesSlide",
    "/notesMaster",
    "/handoutMaster",
    "/comments",
    "/commentAuthors",
    "/slide",
)
# 引用被截断关系的内联元素。留着悬空的 r:id 会让演示软件要求修复。
DROPPED_LINK_ELEMENTS = ("hlinkClick", "hlinkHover", "hlinkMouseOver")
# 与页序无关、体积小的部件，演示软件打开时通常需要。源稿没有时自动跳过。
FIXED_PARTS = (
    "docProps/core.xml",
    "docProps/app.xml",
    "docProps/custom.xml",
    "ppt/presProps.xml",
    "ppt/viewProps.xml",
    "ppt/tableStyles.xml",
)


@dataclass(frozen=True)
class MiniDeck:
    """一次迷你稿装配的结果，供调用方记录体积与最重的部件。"""

    path: Path
    slide_part: str
    parts: int
    size: int
    largest: tuple[tuple[str, int], ...]


def _localname(node: etree._Element) -> str:
    return etree.QName(node).localname


def _child(parent: etree._Element, localname: str) -> etree._Element | None:
    for node in parent:
        if isinstance(node.tag, str) and _localname(node) == localname:
            return node
    return None


def _relationship_attribute(node: etree._Element) -> str | None:
    """取出元素上的 r:id 值。合并文档与严格文档的关系命名空间不同，两个都试。"""
    for namespace in RELATIONSHIP_NAMESPACES:
        value = node.get(f"{{{namespace}}}id")
        if value:
            return value
    return None


def _read_part(archive: ZipFile, part: str) -> etree._Element:
    """用 lxml 读写需要改写的部件，保留源文件的命名空间前缀。"""
    data = archive.read(archive.getinfo(part))
    parser = etree.XMLParser(resolve_entities=False, no_network=True, remove_comments=True)
    return etree.fromstring(data, parser)


def _encoded(node: etree._Element) -> bytes:
    return etree.tostring(node, encoding="UTF-8", xml_declaration=True, standalone=True)


def _part_relationships(archive: ZipFile, part: str) -> etree._Element | None:
    name = _relationships_part(part)
    if name not in archive.NameToInfo:
        return None
    return _read_part(archive, name)


def _slide_part(archive: ZipFile, slide_id: int) -> str:
    """按稳定幻灯片 ID 取出页部件名，与搜索结果里使用的 ID 一致。"""
    presentation = _read_part(archive, PRESENTATION)
    links = _relationships(archive, PRESENTATION)
    slide_list = _child(presentation, "sldIdLst")
    if slide_list is None:
        raise ConversionError("源稿缺少页清单。")
    for entry in slide_list:
        if entry.get("id") != str(slide_id):
            continue
        relation_id = _relationship_attribute(entry)
        target = links.get(relation_id, (None, None))[1] if relation_id else None
        if target is None:
            raise ConversionError("源幻灯片的关联已失效，请刷新搜索。")
        return target
    raise ConversionError("源稿已变动，找不到这张幻灯片。请刷新搜索后再选。")


def _dependency_parts(archive: ZipFile, start: str) -> set[str]:
    """收集目标页的关系闭包。只按包内关系遍历，外部链接不访问也不复制。"""
    collected: set[str] = set()
    pending = [start]
    while pending:
        part = pending.pop()
        if part in collected:
            continue
        if part not in archive.NameToInfo:
            continue
        collected.add(part)
        relationships = _part_relationships(archive, part)
        if relationships is None:
            continue
        for item in relationships:
            if item.get("TargetMode") == "External":
                continue
            if item.get("Type", "").endswith(SKIPPED_RELATIONSHIP_SUFFIXES):
                continue
            target = _internal_target(part, item.attrib["Target"])
            if target is not None:
                pending.append(target)
    # 每个部件的 .rels 也要跟着走，否则改写后的部件找不到自己的关系。
    for part in list(collected):
        relationships_part = _relationships_part(part)
        if relationships_part in archive.NameToInfo:
            collected.add(relationships_part)
    return collected


def _copied_parts(archive: ZipFile, slide_part: str) -> set[str]:
    parts = _dependency_parts(archive, slide_part)
    parts.update({PRESENTATION, _relationships_part(PRESENTATION), slide_part, CONTENT_TYPES_NAME})
    parts.update(name for name in FIXED_PARTS if name in archive.NameToInfo)
    return parts


def _kept_relationship_ids(archive: ZipFile, part: str, copied: set[str]) -> set[str]:
    """只有指向已复制部件的关系才保留；外部超链接原样保留。"""
    relationships = _part_relationships(archive, part)
    if relationships is None:
        return set()
    kept: set[str] = set()
    for item in relationships:
        identifier = item.get("Id", "")
        if item.get("TargetMode") == "External":
            kept.add(identifier)
            continue
        target = _internal_target(part, item.attrib["Target"])
        if target is not None and target in copied:
            kept.add(identifier)
    return kept


def _filter_relationships(archive: ZipFile, part: str, copied: set[str]) -> bytes:
    """重写关系部件，删除指向未复制部件的关系，避免演示软件提示修复。"""
    node = _part_relationships(archive, part)
    if node is None:
        raise ConversionError("迷你稿缺少关系部件。")
    kept = _kept_relationship_ids(archive, part, copied)
    for item in list(node):
        if item.get("Id") not in kept:
            node.remove(item)
    return _encoded(node)


def _owner_part(relationships_part: str) -> str:
    """把 `foo/_rels/bar.xml.rels` 还原成 `foo/bar.xml`，根关系还原为空字符串。"""
    folder, name = posixpath.split(relationships_part)
    owner_folder = posixpath.dirname(folder)
    owner_name = name[: -len(".rels")]
    if not owner_name:
        return ""
    return posixpath.join(owner_folder, owner_name)


def _attribute_namespace(attribute: str) -> str:
    if not attribute.startswith("{"):
        return ""
    return attribute[1:].partition("}")[0]


def _dangling_ids(archive: ZipFile, part: str, copied: set[str]) -> set[str]:
    """列出会被删掉的关系 ID，供清理引用它们的 XML。"""
    relationships = _part_relationships(archive, part)
    if relationships is None:
        return set()
    every = {item.get("Id", "") for item in relationships}
    return every - _kept_relationship_ids(archive, part, copied)


def _strip_links(data: bytes, dropped: set[str]) -> bytes:
    """删除引用已丢弃关系的内联链接，避免页面上留下悬空 r:id。"""
    if not dropped:
        return data
    parser = etree.XMLParser(resolve_entities=False, no_network=True, remove_comments=True)
    try:
        node = etree.fromstring(data, parser)
    except etree.XMLSyntaxError:
        # 部件本身不合法时交给演示软件处理，装配流程不因此中断。
        return data
    changed = False
    for element in list(node.iter()):
        if not isinstance(element.tag, str):
            continue
        for name, value in list(element.attrib.items()):
            if value not in dropped:
                continue
            if _attribute_namespace(name) not in RELATIONSHIP_NAMESPACES:
                continue
            del element.attrib[name]
            changed = True
        parent = element.getparent()
        only_dropped_link = _localname(element) in DROPPED_LINK_ELEMENTS and not element.attrib and len(element) == 0
        if parent is not None and only_dropped_link:
            parent.remove(element)
            changed = True
    if not changed:
        return data
    return _encoded(node)



def _rewrite_presentation(archive: ZipFile, slide_part: str, copied: set[str]) -> bytes:
    """把页清单收敛到单页，并去掉引用未复制部件的母版与自定义放映。"""
    presentation = _read_part(archive, PRESENTATION)
    links = _relationships(archive, PRESENTATION)
    by_target = {target: identifier for identifier, (_, target) in links.items() if target is not None}
    kept_id = by_target.get(slide_part)
    if kept_id is None:
        raise ConversionError("源稿的页关系缺失，无法装配迷你稿。")
    slide_list = _child(presentation, "sldIdLst")
    if slide_list is None:
        raise ConversionError("源稿缺少页清单。")
    kept_entry = None
    for entry in list(slide_list):
        if _relationship_attribute(entry) == kept_id:
            kept_entry = entry
            continue
        slide_list.remove(entry)
    if kept_entry is None:
        raise ConversionError("迷你稿没有保留目标页。")
    master_list = _child(presentation, "sldMasterIdLst")
    if master_list is not None:
        for entry in list(master_list):
            target = links.get(_relationship_attribute(entry) or "", (None, None))[1]
            if target is None or target not in copied:
                master_list.remove(entry)
    for name in ("notesMasterIdLst", "handoutMasterIdLst", "custShowLst", "embeddedFontLst"):
        node = _child(presentation, name)
        if node is not None:
            presentation.remove(node)
    # p14:sectionLst 记录分节与页 ID，页被删减后要一并清理。
    for extension in [node for node in presentation if isinstance(node.tag, str) and _localname(node) == "extLst"]:
        for child in list(extension):
            if isinstance(child.tag, str) and _localname(child) == "sectionLst":
                extension.remove(child)
    return _encoded(presentation)


def _rewrite_content_types(archive: ZipFile, copied: set[str]) -> bytes:
    """保留默认扩展名映射，只保留仍在迷你稿中的部件声明。"""
    types = _read_part(archive, CONTENT_TYPES_NAME)
    for item in list(types):
        part_name = item.get("PartName")
        if part_name is None:
            continue
        if part_name.lstrip("/") not in copied:
            types.remove(item)
    return _encoded(types)


def _copy_entry(archive: ZipFile, output: ZipFile, part: str) -> None:
    """分块复制媒体与子部件，不把大文件读进内存。"""
    entry = archive.getinfo(part)
    target = ZipInfo(part)
    target.compress_type = entry.compress_type
    target.date_time = entry.date_time
    with archive.open(entry) as reader, output.open(target, "w") as writer:
        shutil.copyfileobj(reader, writer, length=1024 * 1024)


def _stripped_xml(archive: ZipFile, part: str, copied: set[str]) -> bytes | None:
    """删掉本部件中指向已丢弃关系的链接；没有可删内容时返回 None，交给流式复制。"""
    entry = archive.getinfo(part)
    if entry.file_size > MAX_XML_BYTES:
        return None
    dropped = _dangling_ids(archive, part, copied)
    if not dropped:
        return None
    return _strip_links(archive.read(entry), dropped)


def _write_minideck(archive: ZipFile, output: Path, slide_part: str, copied: set[str]) -> None:
    with ZipFile(output, "w", ZIP_DEFLATED) as bucket:
        bucket.writestr(CONTENT_TYPES_NAME, _rewrite_content_types(archive, copied))
        if ROOT_RELATIONSHIPS in archive.NameToInfo:
            bucket.writestr(ROOT_RELATIONSHIPS, _filter_relationships(archive, "", copied | {ROOT_RELATIONSHIPS}))
        for part in sorted(copied):
            if part in {CONTENT_TYPES_NAME, PRESENTATION, ROOT_RELATIONSHIPS}:
                continue
            if part == _relationships_part(PRESENTATION):
                bucket.writestr(part, _filter_relationships(archive, PRESENTATION, copied))
                continue
            if part.endswith(".rels"):
                bucket.writestr(part, _filter_relationships(archive, _owner_part(part), copied))
                continue
            stripped = _stripped_xml(archive, part, copied) if part.endswith(".xml") else None
            if stripped is not None:
                bucket.writestr(part, stripped)
                continue
            _copy_entry(archive, bucket, part)
        presentation = _rewrite_presentation(archive, slide_part, copied)
        dropped = _dangling_ids(archive, PRESENTATION, copied)
        bucket.writestr(PRESENTATION, _strip_links(presentation, dropped))


def build_minideck(source: Path, slide_id: int, output: Path) -> MiniDeck:
    """生成只含目标页的迷你稿，返回其体积与最重的部件。"""
    source = source.resolve(strict=True)
    if source.suffix.lower() != ".pptx":
        raise ConversionError("请选择 PPTX 文件。")
    if not source.is_file():
        raise ConversionError("源稿不存在或已被移动。")
    output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(source) as archive:
        slide_part = _slide_part(archive, slide_id)
        copied = _copied_parts(archive, slide_part)
        _write_minideck(archive, output, slide_part, copied)
        largest = sorted(
            ((part, archive.getinfo(part).file_size) for part in copied if part in archive.NameToInfo),
            key=lambda item: item[1],
            reverse=True,
        )[:5]
    return MiniDeck(
        path=output,
        slide_part=slide_part,
        parts=len(copied),
        size=output.stat().st_size,
        largest=tuple(largest),
    )


def slide_size(source: Path) -> tuple[int, int]:
    """读取源稿页面尺寸，供渲染时按同样比例导出。"""
    with ZipFile(source) as archive:
        presentation = _read_xml(archive, PRESENTATION)
    for node in presentation:
        if node.tag.endswith("}sldSz") or node.tag == "sldSz":
            width = int(node.attrib["cx"])
            height = int(node.attrib["cy"])
            if width <= 0 or height <= 0:
                break
            return width, height
    raise ConversionError("源演示文稿缺少有效的页面尺寸。")


def validate_minideck(path: Path) -> list[str]:
    """检查迷你稿结构：只有一页、关系不悬空、部件类型声明齐全。返回问题清单。"""
    problems: list[str] = []
    with ZipFile(path) as archive:
        names = set(archive.namelist())
        presentation = _read_part(archive, PRESENTATION)
        slide_list = _child(presentation, "sldIdLst")
        slides = list(slide_list) if slide_list is not None else []
        if len(slides) != 1:
            problems.append(f"迷你稿页数为 {len(slides)}，应为 1。")
        types = _read_part(archive, CONTENT_TYPES_NAME)
        declared = {item.get("PartName", "").lstrip("/") for item in types if item.get("PartName")}
        defaults = {item.get("Extension", "").lower() for item in types if item.get("Extension")}
        for part in sorted(names):
            if part == CONTENT_TYPES_NAME or part.endswith(".rels"):
                continue
            suffix = posixpath.splitext(part)[1].lower().lstrip(".")
            if part not in declared and suffix not in defaults:
                problems.append(f"部件缺少类型声明：{part}")
        for part in sorted(name for name in names if name.endswith(".rels")):
            owner = "" if part == ROOT_RELATIONSHIPS else _owner_part(part)
            for item in _read_part(archive, part):
                if item.get("TargetMode") == "External":
                    continue
                target = _internal_target(owner, item.attrib["Target"])
                if target is None or target not in names:
                    problems.append(f"关系目标缺失：{part} → {item.attrib['Target']}")
    return problems
