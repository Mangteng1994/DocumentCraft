"""整册导出只验证纯 Python 部分：载荷校验、页面尺寸与 AI 文本整理。"""

import unittest

from documentcraft.deck_book import (
    _ai_text,
    _book_pages,
    _note_suspicious,
    _page_is_visible,
    _points,
    _slide_size,
    clean_slide_text,
)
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
        text, bold, size, _ = _ai_text({"kind": "title", "content": {"title": "标题"}})
        self.assertEqual(text, "标题")
        self.assertTrue(bold)
        self.assertEqual(size, 28.0)

    def test_bullets_are_written_without_inline_markers(self):
        text, bold, _, bullets = _ai_text({"kind": "bullets", "content": {"bullets": ["甲", "乙"]}})
        self.assertEqual(text, "甲\n乙")
        self.assertFalse(bold)
        self.assertTrue(bullets)

    def test_empty_bullets_stay_empty(self):
        text, _, _, _ = _ai_text({"kind": "bullets", "content": {"bullets": ["", "  "]}})
        self.assertEqual(text, "")

    def test_table_becomes_pipes(self):
        text, _, _, _ = _ai_text({
            "kind": "table",
            "content": {"table": {"header": ["列一", "列二"], "rows": [["甲", "乙"]]}},
        })
        self.assertEqual(text, "列一 | 列二\n甲 | 乙")

    def test_unknown_kind_is_empty(self):
        text, _, _, _ = _ai_text({"kind": "callout", "content": {}})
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


class CleanSlideTextTest(unittest.TestCase):
    def test_markdown_emphasis_is_removed(self):
        self.assertEqual(clean_slide_text("**技术融合创新**"), "技术融合创新")
        self.assertEqual(clean_slide_text("*创新点说明：**"), "创新点说明：")

    def test_list_and_heading_markings_are_removed(self):
        self.assertEqual(clean_slide_text("- 实现动态处理"), "实现动态处理")
        self.assertEqual(clean_slide_text("### 用户场景重构"), "用户场景重构")
        self.assertEqual(clean_slide_text("1. 第一条"), "第一条")

    def test_meta_answer_is_kept_but_warned(self):
        text = "根据您提供的JSON指令，需要更多背景信息。以下是示例框架。"
        warnings = []
        _note_suspicious(text, 2, warnings)
        self.assertEqual(clean_slide_text(text), text)
        self.assertTrue(any("第 2 页" in item for item in warnings))

    def test_placeholder_is_warned(self):
        warnings = []
        _note_suspicious("【项目名称】已完成验收", 1, warnings)
        self.assertTrue(any("占位词" in item for item in warnings))

    def test_plain_text_is_kept(self):
        self.assertEqual(clean_slide_text("正常内容保持不变"), "正常内容保持不变")

    def test_math_symbol_star_is_kept(self):
        self.assertEqual(clean_slide_text("面积 2*3 平方米"), "面积 2*3 平方米")

    def test_bullets_with_markup_are_cleaned(self):
        # 项目符号改由段落格式设置（`_format_bullets`），正文里不再写「• 」，
        # 这样用户改字时不会连带改掉记号。
        text, _, _, bullets = _ai_text({
            "kind": "bullets",
            "content": {"bullets": ["**技术融合创新**", "1. 三端协同"]},
        })
        self.assertEqual(text, "技术融合创新\n三端协同")
        self.assertTrue(bullets)

    def test_bullet_markers_are_not_doubled(self):
        text, _, _, bullets = _ai_text({
            "kind": "bullets",
            "content": {"bullets": ["- 动态数据实时处理"]},
        })
        self.assertEqual(text, "动态数据实时处理")
        self.assertTrue(bullets)

    def test_text_block_has_no_bullets(self):
        _, _, _, bullets = _ai_text({"kind": "paragraph", "content": {"paragraphs": ["一段说明。"]}})
        self.assertFalse(bullets)


if __name__ == "__main__":
    unittest.main()

