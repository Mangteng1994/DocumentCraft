"""整册导出只验证纯 Python 部分：载荷校验、页面尺寸与 AI 文本整理。"""

import unittest

from documentcraft.deck_book import _ai_text, _book_pages, _page_is_visible, _points, _slide_size
from documentcraft.templates import ConversionError


def deck(pages, template=None):
    return {
        "format": "documentcraft.deck",
        "schemaVersion": 2,
        "id": "deck-1",
        "title": "示例",
        "updatedAt": "2026-01-01T00:00:00Z",
        "template": template,
        "pages": pages,
    }


def page(index, elements=()):
    return {
        "id": f"page-{index}",
        "title": f"第 {index} 页",
        "note": "",
        "speakerNotes": "",
        "layout": None,
        "base": "blank",
        "elements": list(elements),
        "ai": {"status": "none", "model": "", "error": "", "requestedAt": None},
    }


class BookPagesTest(unittest.TestCase):
    def test_collects_pages_and_skips_slots(self):
        pages = _book_pages(deck([
            page(1, [{"origin": "source", "id": "a"}, {"origin": "text", "id": "b"}]),
            page(2, [{"origin": "slot", "id": "c"}, {"origin": "ai", "id": "d"}]),
        ]))
        self.assertEqual(len(pages), 2)
        self.assertEqual([item.index for item in pages], [0, 1])
        self.assertEqual([element["id"] for element in pages[0].elements], ["a", "b"])
        self.assertEqual([element["id"] for element in pages[1].elements], ["d"])

    def test_rejects_other_formats(self):
        with self.assertRaises(ConversionError):
            _book_pages({"format": "something.else", "schemaVersion": 2, "pages": [page(1)]})

    def test_rejects_empty_deck(self):
        with self.assertRaises(ConversionError):
            _book_pages(deck([]))

    def test_rejects_page_without_elements(self):
        broken = page(1)
        del broken["elements"]
        with self.assertRaises(ConversionError):
            _book_pages(deck([broken]))

    def test_keeps_speaker_notes(self):
        broken = page(1)
        broken["speakerNotes"] = "备注内容"
        pages = _book_pages(deck([broken]))
        self.assertEqual(pages[0].speaker_notes, "备注内容")


class SlideSizeTest(unittest.TestCase):
    def test_uses_template_size(self):
        template = {"path": "a.pptx", "slideSize": {"cx": 9144000, "cy": 6858000}}
        self.assertEqual(_slide_size(deck([page(1)], template)), (9144000, 6858000))

    def test_falls_back_to_widescreen(self):
        self.assertEqual(_slide_size(deck([page(1)])), (12192000, 6858000))

    def test_ignores_invalid_size(self):
        template = {"path": "a.pptx", "slideSize": {"cx": 0, "cy": -1}}
        self.assertEqual(_slide_size(deck([page(1)], template)), (12192000, 6858000))


class PlacementTest(unittest.TestCase):
    def test_points_conversion(self):
        self.assertEqual(_points(12700), 1.0)
        self.assertAlmostEqual(_points(12192000), 960.0)


class AiTextTest(unittest.TestCase):
    def test_title_is_bold(self):
        text, bold, size = _ai_text({"kind": "title", "content": {"title": "标题"}})
        self.assertEqual(text, "标题")
        self.assertTrue(bold)
        self.assertEqual(size, 28.0)

    def test_bullets_get_prefix(self):
        text, bold, _ = _ai_text({"kind": "bullets", "content": {"bullets": ["甲", "乙"]}})
        self.assertEqual(text, "• 甲\n• 乙")
        self.assertFalse(bold)

    def test_empty_bullets_stay_empty(self):
        text, _, _ = _ai_text({"kind": "bullets", "content": {"bullets": ["", "  "]}})
        self.assertEqual(text, "")

    def test_table_becomes_pipes(self):
        text, _, _ = _ai_text({
            "kind": "table",
            "content": {"table": {"header": ["列一", "列二"], "rows": [["甲", "乙"]]}},
        })
        self.assertEqual(text, "列一 | 列二\n甲 | 乙")

    def test_unknown_kind_is_empty(self):
        text, _, _ = _ai_text({"kind": "callout", "content": {}})
        self.assertEqual(text, "")


class PageVisibilityTest(unittest.TestCase):
    """没写完的页导出成空白页，不该被当成导出失败。"""

    def test_empty_text_box_is_not_visible(self):
        pages = _book_pages(deck([{
            "elements": [{"origin": "text", "role": "title", "markdown": "  "}],
        }]))
        self.assertFalse(_page_is_visible(pages[0]))

    def test_text_with_content_is_visible(self):
        pages = _book_pages(deck([{
            "elements": [{"origin": "text", "role": "title", "markdown": "标题"}],
        }]))
        self.assertTrue(_page_is_visible(pages[0]))

    def test_source_element_is_always_visible(self):
        pages = _book_pages(deck([{
            "elements": [{"origin": "source", "source": {"path": "a.pptx"}}],
        }]))
        self.assertTrue(_page_is_visible(pages[0]))

    def test_unfilled_slot_alone_is_not_visible(self):
        pages = _book_pages(deck([{
            "elements": [{"origin": "slot", "instruction": "写三句话"}],
        }]))
        self.assertFalse(_page_is_visible(pages[0]))


if __name__ == "__main__":
    unittest.main()
