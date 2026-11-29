"""覆盖整册结构扫描：页序、标题、文字与对象计数，全程不碰演示软件。"""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from documentcraft.deck_scan import MAX_PAGE_CHARS, scan_deck

P_NS = "http://schemas.openxmlformats.org/presentationml/2006/main"
A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main"
R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
CONTENT_TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types"
TYPE_BASE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"


def shape(text: str, placeholder: str = "") -> str:
    """带文字的普通形状；placeholder 用于标记标题占位符。"""
    ph = f'<p:nvPr><p:ph type="{placeholder}"/></p:nvPr>' if placeholder else "<p:nvPr/>"
    return (
        f"<p:sp><p:nvSpPr><p:cNvPr id=\"1\" name=\"形状\"/>{ph}</p:nvSpPr>"
        f'<p:txBody><a:p><a:r><a:t>{text}</a:t></a:r></a:p></p:txBody></p:sp>'
    )


def picture() -> str:
    return '<p:pic><p:nvPicPr><p:cNvPr id="9" name="图片"/><p:nvPr/></p:nvPicPr></p:pic>'


def table() -> str:
    return (
        '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="7" name="表格"/>'
        '<p:nvPr/></p:nvGraphicFramePr><a:graphic><a:graphicData>'
        "<a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>单元格</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl>"
        "</a:graphicData></a:graphic></p:graphicFrame>"
    )


def slide_page(*shapes: str) -> str:
    return (
        f'<p:sld xmlns:p="{P_NS}" xmlns:r="{R_NS}" xmlns:a="{A_NS}"><p:cSld><p:spTree>'
        + "".join(shapes)
        + "</p:spTree></p:cSld></p:sld>"
    )


class DeckScanTest(unittest.TestCase):
    def setUp(self) -> None:
        self.folder = TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.source = Path(self.folder.name) / "整册.pptx"
        self._write_source()

    def _write_source(self) -> None:
        """三页稿：标题页、图文页、表格页，另有一页部件缺失用来验证容错。"""
        presentation = (
            f'<p:presentation xmlns:p="{P_NS}" xmlns:r="{R_NS}">'
            "<p:sldIdLst>"
            '<p:sldId id="256" r:id="rId1"/>'
            '<p:sldId id="257" r:id="rId2"/>'
            '<p:sldId id="258" r:id="rId3"/>'
            '<p:sldId id="259" r:id="rIdMissing"/>'
            "</p:sldIdLst>"
            '<p:sldSz cx="12192000" cy="6858000"/>'
            "</p:presentation>"
        )
        with ZipFile(self.source, "w") as package:
            package.writestr(
                "[Content_Types].xml",
                f'<Types xmlns="{CONTENT_TYPES_NS}"><Default Extension="xml" ContentType="application/xml"/></Types>',
            )
            package.writestr("ppt/presentation.xml", presentation)
            package.writestr(
                "ppt/_rels/presentation.xml.rels",
                f'<Relationships xmlns="{CONTENT_TYPES_NS}">'
                f'<Relationship Id="rId1" Type="{TYPE_BASE}/slide" Target="slides/slide1.xml"/>'
                f'<Relationship Id="rId2" Type="{TYPE_BASE}/slide" Target="slides/slide2.xml"/>'
                f'<Relationship Id="rId3" Type="{TYPE_BASE}/slide" Target="slides/slide3.xml"/>'
                f'<Relationship Id="rIdMissing" Type="{TYPE_BASE}/slide" Target="slides/slide9.xml"/>'
                "</Relationships>",
            )
            package.writestr(
                "ppt/slides/slide1.xml",
                slide_page(shape("项目建设背景", "title"), shape("正文第一段"), shape("正文第二段")),
            )
            package.writestr(
                "ppt/slides/slide2.xml",
                slide_page(shape("现场照片"), picture(), picture()),
            )
            package.writestr("ppt/slides/slide3.xml", slide_page(table(), shape("表下注释" * 2000)))

    def test_scan_reports_page_order_and_ids(self) -> None:
        report = scan_deck(self.source)
        self.assertEqual([page["number"] for page in report["pages"]], [1, 2, 3, 4])
        self.assertEqual([page["slide_id"] for page in report["pages"]], [256, 257, 258, 259])
        self.assertEqual((report["width"], report["height"]), (12192000, 6858000))

    def test_scan_reads_title_and_texts(self) -> None:
        report = scan_deck(self.source)
        first = report["pages"][0]
        self.assertEqual(first["title"], "项目建设背景")
        self.assertEqual(first["texts"], ["项目建设背景", "正文第一段", "正文第二段"])

    def test_scan_counts_shapes_by_kind(self) -> None:
        report = scan_deck(self.source)
        self.assertEqual(report["pages"][1]["counts"]["image"], 2)
        self.assertEqual(report["pages"][2]["counts"]["table"], 1)
        self.assertEqual(report["pages"][0]["counts"]["text"], 3)

    def test_scan_falls_back_to_first_text_without_placeholder(self) -> None:
        report = scan_deck(self.source)
        self.assertEqual(report["pages"][1]["title"], "现场照片")

    def test_scan_tolerates_missing_slide_part(self) -> None:
        """源稿里有关系但缺部件时，这一页记为空页而不是整体失败。"""
        report = scan_deck(self.source)
        self.assertEqual(report["pages"][3]["texts"], [])
        self.assertEqual(report["pages"][3]["counts"], {})

    def test_scan_clips_long_text(self) -> None:
        report = scan_deck(self.source)
        self.assertLessEqual(sum(len(text) for text in report["pages"][2]["texts"]), MAX_PAGE_CHARS)

    def test_scan_emits_one_event_per_page(self) -> None:
        events = []
        scan_deck(self.source, events.append)
        self.assertEqual(len(events), 4)
        self.assertTrue(all(event["status"] == "page" for event in events))


if __name__ == "__main__":
    unittest.main()
