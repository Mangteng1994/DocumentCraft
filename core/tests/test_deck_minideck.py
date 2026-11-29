"""覆盖单页迷你稿的装配结果与结构校验。"""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from lxml import etree

from documentcraft.deck_minideck import (
    CONTENT_TYPES_NAME,
    ROOT_RELATIONSHIPS,
    build_minideck,
    slide_size,
    validate_minideck,
)
from documentcraft.templates import ConversionError

R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
P_NS = "http://schemas.openxmlformats.org/presentationml/2006/main"
A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main"
TYPE_BASE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
CONTENT_TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types"


def relationships(*items) -> str:
    """拼接关系部件。每项为 (Id, 类型后缀, Target, 是否外部链接)。"""
    parts = []
    for identifier, suffix, target, external in items:
        mode = ' TargetMode="External"' if external else ""
        parts.append(f'<Relationship Id="{identifier}" Type="{TYPE_BASE}{suffix}" Target="{target}"{mode}/>')
    return f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{"".join(parts)}</Relationships>'


def slide_xml(jump: bool) -> str:
    """一页最小内容；jump 为真时带一个跳到其他页的超链接。"""
    link = '<a:rPr><a:hlinkClick xmlns:r="' + R_NS + '" r:id="rIdJump"/></a:rPr>' if jump else ""
    return (
        f'<p:sld xmlns:p="{P_NS}" xmlns:r="{R_NS}" xmlns:a="{A_NS}"><p:cSld><p:spTree>'
        f"<p:sp><p:txBody><a:p>{link}<a:r><a:t>目标页</a:t></a:r></a:p></p:txBody></p:sp>"
        "</p:spTree></p:cSld></p:sld>"
    )


class MiniDeckTest(unittest.TestCase):
    def setUp(self) -> None:
        self.folder = TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.source = Path(self.folder.name) / "大稿.pptx"
        self.artifact = None
        self._write_source()

    def _write_source(self) -> None:
        """造一份两页稿：目标页带图片、备注、页内跳转、缺失部件与外部超链接。"""
        presentation = (
            f'<p:presentation xmlns:p="{P_NS}" xmlns:r="{R_NS}">'
            "<p:sldMasterIdLst>"
            '<p:sldMasterId id="2147483648" r:id="rIdMaster"/>'
            '<p:sldMasterId id="2147483649" r:id="rIdGhostMaster"/>'
            "</p:sldMasterIdLst>"
            "<p:sldIdLst>"
            '<p:sldId id="256" r:id="rIdSlide1"/>'
            '<p:sldId id="257" r:id="rIdSlide2"/>'
            "</p:sldIdLst>"
            '<p:sldSz cx="12192000" cy="6858000"/>'
            '<p:notesSz cx="6858000" cy="9144000"/>'
            "</p:presentation>"
        )
        with ZipFile(self.source, "w") as package:
            package.writestr(
                CONTENT_TYPES_NAME,
                f'<Types xmlns="{CONTENT_TYPES_NS}">'
                '<Default Extension="xml" ContentType="application/xml"/>'
                '<Default Extension="png" ContentType="image/png"/>'
                '<Override PartName="/ppt/presentation.xml" ContentType="presentation"/>'
                '<Override PartName="/ppt/slides/slide1.xml" ContentType="slide"/>'
                '<Override PartName="/ppt/slides/slide2.xml" ContentType="slide"/>'
                '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="layout"/>'
                '<Override PartName="/ppt/slideLayouts/slideLayout2.xml" ContentType="layout"/>'
                '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="master"/>'
                '<Override PartName="/ppt/theme/theme1.xml" ContentType="theme"/>'
                '<Override PartName="/ppt/notesSlides/notesSlide1.xml" ContentType="notes"/>'
                '<Override PartName="/docProps/app.xml" ContentType="app"/>'
                "</Types>",
            )
            package.writestr(
                ROOT_RELATIONSHIPS,
                relationships(
                    ("rId1", "/officeDocument", "ppt/presentation.xml", False),
                    ("rId2", "/extended-properties", "docProps/app.xml", False),
                    ("rId3", "/metadata/thumbnail", "docProps/thumbnail.jpeg", False),
                ),
            )
            package.writestr("ppt/presentation.xml", presentation)
            package.writestr(
                "ppt/_rels/presentation.xml.rels",
                relationships(
                    ("rIdSlide1", "/slide", "slides/slide1.xml", False),
                    ("rIdSlide2", "/slide", "slides/slide2.xml", False),
                    ("rIdMaster", "/slideMaster", "slideMasters/slideMaster1.xml", False),
                    ("rIdGhostMaster", "/slideMaster", "slideMasters/slideMaster2.xml", False),
                    ("rIdNotes", "/notesMaster", "notesMasters/notesMaster1.xml", False),
                ),
            )
            package.writestr("ppt/slides/slide1.xml", slide_xml(jump=True))
            package.writestr("ppt/slides/slide2.xml", slide_xml(jump=False))
            package.writestr(
                "ppt/slides/_rels/slide1.xml.rels",
                relationships(
                    ("rIdLayout", "/slideLayout", "../slideLayouts/slideLayout1.xml", False),
                    ("rIdMedia", "/image", "../media/image1.png", False),
                    ("rIdNotes", "/notesSlide", "../notesSlides/notesSlide1.xml", False),
                    ("rIdGone", "/image", "../media/missing.png", False),
                    ("rIdJump", "/slide", "../slides/slide2.xml", False),
                    ("rIdLink", "/hyperlink", "https://example.invalid/", True),
                ),
            )
            package.writestr(
                "ppt/slides/_rels/slide2.xml.rels",
                relationships(("rIdLayout", "/slideLayout", "../slideLayouts/slideLayout2.xml", False)),
            )
            package.writestr("ppt/slideMasters/slideMaster1.xml", f'<p:sldMaster xmlns:p="{P_NS}"/>')
            package.writestr(
                "ppt/slideMasters/_rels/slideMaster1.xml.rels",
                relationships(
                    ("rIdLayout", "/slideLayout", "../slideLayouts/slideLayout1.xml", False),
                    ("rIdTheme", "/theme", "../theme/theme1.xml", False),
                ),
            )
            package.writestr("ppt/slideLayouts/slideLayout1.xml", f'<p:sldLayout xmlns:p="{P_NS}"/>')
            package.writestr("ppt/slideLayouts/slideLayout2.xml", f'<p:sldLayout xmlns:p="{P_NS}"/>')
            package.writestr(
                "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
                relationships(("rIdMaster", "/slideMaster", "../slideMasters/slideMaster1.xml", False)),
            )
            package.writestr("ppt/theme/theme1.xml", f'<a:theme xmlns:a="{A_NS}"/>')
            package.writestr("ppt/notesSlides/notesSlide1.xml", f'<p:notes xmlns:p="{P_NS}"/>')
            package.writestr("ppt/media/image1.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * 32)
            package.writestr("docProps/app.xml", "<Properties/>")

    def _build(self, slide_id: int = 256) -> Path:
        output = Path(self.folder.name) / "minideck.pptx"
        self.artifact = build_minideck(self.source, slide_id, output)
        return output

    def test_minideck_keeps_only_target_page_and_its_media(self) -> None:
        output = self._build()
        with ZipFile(output) as package:
            names = set(package.namelist())

        self.assertIn("ppt/slides/slide1.xml", names)
        self.assertIn("ppt/media/image1.png", names)
        self.assertIn("ppt/slideLayouts/slideLayout1.xml", names)
        self.assertIn("ppt/theme/theme1.xml", names)
        self.assertNotIn("ppt/slides/slide2.xml", names)
        self.assertNotIn("ppt/slideLayouts/slideLayout2.xml", names)
        self.assertNotIn("ppt/notesSlides/notesSlide1.xml", names)

    def test_minideck_drops_relationships_to_unkept_parts(self) -> None:
        output = self._build()
        with ZipFile(output) as package:
            slide_relationships = etree.fromstring(package.read("ppt/slides/_rels/slide1.xml.rels"))

        identifiers = {item.get("Id") for item in slide_relationships}
        self.assertEqual(identifiers, {"rIdLayout", "rIdMedia", "rIdLink"})
        modes = {item.get("Id"): item.get("TargetMode") for item in slide_relationships}
        self.assertEqual(modes["rIdLink"], "External")

    def test_minideck_removes_inline_link_to_dropped_relationship(self) -> None:
        """跳转到其他页的超链接被截断后，页里不能留下悬空的 r:id。"""
        output = self._build()
        with ZipFile(output) as package:
            slide = etree.fromstring(package.read("ppt/slides/slide1.xml"))

        self.assertIsNone(slide.find(f".//{{{A_NS}}}hlinkClick"))

    def test_minideck_collapses_page_list_and_masters(self) -> None:
        output = self._build()
        with ZipFile(output) as package:
            presentation = etree.fromstring(package.read("ppt/presentation.xml"))

        slides = presentation.findall(f"{{{P_NS}}}sldIdLst/{{{P_NS}}}sldId")
        masters = presentation.findall(f"{{{P_NS}}}sldMasterIdLst/{{{P_NS}}}sldMasterId")
        self.assertEqual([item.get("id") for item in slides], ["256"])
        self.assertEqual([item.get("id") for item in masters], ["2147483648"])
        self.assertIsNone(presentation.find(f"{{{P_NS}}}notesMasterIdLst"))

    def test_minideck_structure_passes_validation(self) -> None:
        output = self._build()
        self.assertEqual(validate_minideck(output), [])
        with ZipFile(output) as package:
            written = set(package.namelist())
        self.assertEqual(self.artifact.parts, len(written - {ROOT_RELATIONSHIPS}))

    def test_minideck_reports_slide_size(self) -> None:
        self.assertEqual(slide_size(self.source), (12192000, 6858000))

    def test_unknown_slide_id_is_rejected(self) -> None:
        with self.assertRaisesRegex(ConversionError, "找不到这张幻灯片"):
            self._build(999)


if __name__ == "__main__":
    unittest.main()
