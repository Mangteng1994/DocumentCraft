"""版位补全的解析与清洗只测纯 Python 部分：容量估算、块整理、纯文本兜底。

不联网：模型的返回用一个桩替换 `request_json` 与 `stream_chat`。
"""

import unittest
from unittest import mock

from documentcraft.ai import AISettings
from documentcraft.deck_fill import (
    _block,
    _raw_blocks,
    _slots,
    fill_page_slots,
    slot_capacity,
)
from documentcraft.templates import ConversionError

SETTINGS = AISettings(provider="api", model="demo-model")

FRAME = {"x": 609600, "y": 2286000, "cx": 8534400, "cy": 2743200}


def request(slots=None):
    return {
        "deckTitle": "测试整册",
        "pageTitle": "第一页",
        "pageNote": "写三条创新点",
        "pageSize": {"cx": 12192000, "cy": 6858000},
        "slots": slots if slots is not None else [{"id": "slot-1", "instruction": "写三条要点", "expect": ["bullets"], "frame": FRAME}],
    }


class SlotCapacityTest(unittest.TestCase):
    def test_frame_gives_positive_budget(self):
        capacity = slot_capacity(FRAME)
        self.assertGreater(capacity["bulletChars"], 0)
        self.assertGreater(capacity["bulletCount"], 0)
        self.assertGreater(capacity["paragraphChars"], capacity["bulletChars"])

    def test_missing_frame_uses_defaults(self):
        self.assertEqual(slot_capacity(None)["titleChars"], 20)


class SlotsTest(unittest.TestCase):
    def test_reads_slot_fields(self):
        slots = _slots(request())
        self.assertEqual(slots[0]["id"], "slot-1")
        self.assertEqual(slots[0]["expect"], ["bullets"])
        self.assertEqual(slots[0]["position"], "横向宽版位")

    def test_drops_unknown_expect(self):
        slots = _slots(request([{"id": "s", "expect": ["video", "table"]}]))
        self.assertEqual(slots[0]["expect"], ["table"])

    def test_accepts_image_expect(self):
        slots = _slots(request([{"id": "s", "expect": ["image"]}]))
        self.assertEqual(slots[0]["expect"], ["image"])

    def test_expect_falls_back_to_bullets(self):
        slots = _slots(request([{"id": "s", "expect": []}]))
        self.assertEqual(slots[0]["expect"], ["bullets"])

    def test_drops_duplicate_and_missing_ids(self):
        slots = _slots(request([{"id": "a"}, {"id": "a"}, {"instruction": "x"}]))
        self.assertEqual([item["id"] for item in slots], ["a"])


class RawBlocksTest(unittest.TestCase):
    def test_slots_list(self):
        slots = _slots(request())
        answer = {"slots": [{"id": "slot-1", "blocks": [{"kind": "bullets", "items": ["甲"]}]}]}
        self.assertEqual(len(_raw_blocks(answer, slots)["slot-1"]), 1)

    def test_mapping_by_id(self):
        slots = _slots(request())
        answer = {"slot-1": {"kind": "title", "text": "标题"}}
        self.assertEqual(_raw_blocks(answer, slots)["slot-1"][0]["kind"], "title")

    def test_entry_without_blocks_kept_as_single_block(self):
        slots = _slots(request())
        answer = {"items": [{"id": "slot-1", "kind": "callout", "text": "提示"}]}
        self.assertEqual(_raw_blocks(answer, slots)["slot-1"][0]["kind"], "callout")

    def test_unknown_id_is_dropped(self):
        slots = _slots(request())
        answer = {"slots": [{"id": "other", "blocks": [{"kind": "title", "text": "别的"}]}]}
        self.assertEqual(_raw_blocks(answer, slots), {})


class ImageBlockTest(unittest.TestCase):
    def test_keeps_intent_and_caption(self):
        block = _block({"kind": "image", "text": "全周期平台架构图", "caption": "**图 1** 总体架构"})
        self.assertEqual(block["kind"], "image")
        self.assertEqual(block["text"], "全周期平台架构图")
        self.assertEqual(block["caption"], "图 1 总体架构")

    def test_drops_path_from_model(self):
        block = _block({"kind": "image", "text": "架构图", "path": "../secret.png"})
        self.assertNotIn("path", block)

    def test_empty_image_block_is_dropped(self):
        self.assertIsNone(_block({"kind": "image"}))


class FillPageSlotsTest(unittest.TestCase):
    def test_markup_and_meta_are_cleaned(self):
        answer = {
            "slots": [
                {
                    "id": "slot-1",
                    "blocks": [
                        {"kind": "title", "text": "**技术融合创新**"},
                        {"kind": "bullets", "items": ["- 引入跨学科技术", "根据您提供的指令，需要更多信息。", "1. 响应速度提升"]},
                    ],
                }
            ]
        }
        with mock.patch("documentcraft.deck_fill.request_json", return_value=answer):
            result = fill_page_slots(SETTINGS, request())
        blocks = result["slots"][0]["blocks"]
        self.assertEqual({key: blocks[0][key] for key in ("kind", "text")}, {"kind": "title", "text": "技术融合创新"})
        self.assertEqual(blocks[1]["items"], ["引入跨学科技术", "响应速度提升"])
        self.assertEqual(result["model"], "demo-model")

    def test_all_meta_block_is_reported(self):
        answer = {
            "slots": [
                {
                    "id": "slot-1",
                    "blocks": [{"kind": "bullets", "items": ["以下是示例框架，实际内容需调整。"]}],
                }
            ]
        }
        with mock.patch("documentcraft.deck_fill.request_json", return_value=answer):
            result = fill_page_slots(SETTINGS, request())
        entry = result["slots"][0]
        self.assertEqual(entry["blocks"], [])
        self.assertIn("reason", entry)

    def test_table_block_is_structured(self):
        answer = {
            "slots": [
                {
                    "id": "slot-1",
                    "blocks": [{"kind": "table", "header": ["指标", "值"], "rows": [["效率", "提升 40%"]]}],
                }
            ]
        }
        with mock.patch("documentcraft.deck_fill.request_json", return_value=answer):
            result = fill_page_slots(SETTINGS, request())
        table = result["slots"][0]["blocks"][0]["table"]
        self.assertEqual(table["header"], ["指标", "值"])
        self.assertEqual(table["rows"], [["效率", "提升 40%"]])

    def test_paragraph_block_splits_paragraphs(self):
        answer = {
            "slots": [
                {"id": "slot-1", "blocks": [{"kind": "paragraph", "text": "第一段。\n\n第二段。"}]}
            ]
        }
        with mock.patch("documentcraft.deck_fill.request_json", return_value=answer):
            result = fill_page_slots(SETTINGS, request())
        self.assertEqual(result["slots"][0]["blocks"][0]["items"], ["第一段。", "第二段。"])

    def test_plain_text_fallback(self):
        slots = [{"id": "slot-1", "instruction": "写三条要点", "expect": ["bullets"], "frame": FRAME}]
        with mock.patch("documentcraft.deck_fill.request_json", side_effect=ConversionError("坏 JSON")):
            with mock.patch("documentcraft.deck_fill.stream_chat", return_value=iter(["- 第一点\n- 第二点"])):
                result = fill_page_slots(SETTINGS, request(slots))
        self.assertEqual(result["slots"][0]["blocks"][0]["items"], ["第一点", "第二点"])

    def test_creatively_named_bullet_list_is_accepted(self):
        answer = {"pageTitle": "创新点", "bulletList": ["应用 BIM 实现数字化管理。", "引入智能交通系统。"]}
        with mock.patch("documentcraft.deck_fill.request_json", return_value=answer):
            result = fill_page_slots(SETTINGS, request())
        self.assertEqual(result["slots"][0]["blocks"][0]["items"], ["应用 BIM 实现数字化管理", "引入智能交通系统"])

    def test_fenced_json_in_retry_text_is_parsed(self):
        text = '好的，如下：\n```json\n{"bulletList": ["甲要点", "乙要点"]}\n```'
        with mock.patch("documentcraft.deck_fill.request_json", side_effect=ConversionError("坏 JSON")):
            with mock.patch("documentcraft.deck_fill.stream_chat", return_value=iter([text])):
                result = fill_page_slots(SETTINGS, request())
        self.assertEqual(result["slots"][0]["blocks"][0]["items"], ["甲要点", "乙要点"])

    def test_plain_text_without_slot_raises(self):
        with self.assertRaises(ConversionError):
            fill_page_slots(SETTINGS, request([]))


if __name__ == "__main__":
    unittest.main()
