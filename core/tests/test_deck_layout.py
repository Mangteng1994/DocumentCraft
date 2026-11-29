"""整册 AI 版位分块排版的单元测试（不依赖 Office、不访问网络）。"""

from __future__ import annotations

import unittest

from documentcraft.deck_layout import (
    BODY_POINTS,
    MIN_POINT,
    TITLE_POINTS,
    apply_layout,
    block_height,
    content_frame,
    layout_slot,
)

SLIDE = {"cx": 12192000, "cy": 6858000}
FRAME = {"x": 1219200, "y": 1371600, "cx": 9753600, "cy": 4114800}


def title_block(text: str = "项目创新点") -> dict:
    return {"kind": "title", "text": text}


def bullets_block(*items: str) -> dict:
    return {"kind": "bullets", "items": list(items)}


def paragraph_block(text: str) -> dict:
    return {"kind": "paragraph", "items": [text]}


def overlaps(left: dict, right: dict) -> bool:
    return not (
        left["x"] + left["cx"] <= right["x"]
        or right["x"] + right["cx"] <= left["x"]
        or left["y"] + left["cy"] <= right["y"]
        or right["y"] + right["cy"] <= left["y"]
    )


class BlockHeightTest(unittest.TestCase):
    def test_longer_text_is_taller(self) -> None:
        short = paragraph_block("一句话。")
        long = paragraph_block("这是一段需要换行的长文字。" * 12)
        self.assertLess(
            block_height(short, FRAME["cx"], 16.0),
            block_height(long, FRAME["cx"], 16.0),
        )

    def test_table_height_counts_rows(self) -> None:
        table = {"kind": "table", "table": {"header": ["列一", "列二"], "rows": [["a", "b"], ["c", "d"]]}}
        single = {"kind": "table", "table": {"header": ["列一"], "rows": []}}
        self.assertGreater(
            block_height(table, FRAME["cx"], 14.0),
            block_height(single, FRAME["cx"], 14.0),
        )

    def test_empty_block_is_zero(self) -> None:
        self.assertEqual(block_height({"kind": "paragraph", "items": []}, FRAME["cx"], 16.0), 0.0)


class ContentFrameTest(unittest.TestCase):
    def test_uses_slot_frame_when_present(self) -> None:
        self.assertEqual(content_frame(FRAME, SLIDE), FRAME)

    def test_falls_back_to_page_margins(self) -> None:
        box = content_frame(None, SLIDE)
        self.assertGreater(box["x"], 0)
        self.assertLess(box["x"] + box["cx"], SLIDE["cx"])
        self.assertLess(box["y"] + box["cy"], SLIDE["cy"])


class LayoutSlotTest(unittest.TestCase):
    def test_empty_blocks(self) -> None:
        self.assertEqual(layout_slot(FRAME, SLIDE, []), [])

    def test_single_block_uses_largest_body_point(self) -> None:
        places = layout_slot(FRAME, SLIDE, [bullets_block("第一条", "第二条")])
        self.assertEqual(len(places), 1)
        self.assertEqual(places[0]["fontPt"], BODY_POINTS[0])
        self.assertEqual(places[0]["frame"]["x"], FRAME["x"])
        self.assertEqual(places[0]["frame"]["cx"], FRAME["cx"])

    def test_title_uses_title_ladder(self) -> None:
        places = layout_slot(FRAME, SLIDE, [title_block()])
        self.assertIn(places[0]["fontPt"], TITLE_POINTS)

    def test_blocks_do_not_overlap_and_stay_inside(self) -> None:
        blocks = [
            title_block("三项技术创新"),
            bullets_block("第一条要点内容", "第二条要点内容", "第三条要点内容"),
            paragraph_block("结语一段话。"),
        ]
        places = layout_slot(FRAME, SLIDE, blocks)
        self.assertEqual(len(places), 3)
        self.assertEqual([item["part"] for item in places], [0, 1, 2])
        for place in places:
            frame = place["frame"]
            self.assertGreaterEqual(frame["y"], FRAME["y"])
            self.assertLessEqual(frame["y"] + frame["cy"], FRAME["y"] + FRAME["cy"])
            self.assertGreater(frame["cy"], 0)
        for first, second in zip(places, places[1:]):
            self.assertFalse(overlaps(first["frame"], second["frame"]))
            self.assertLess(first["frame"]["y"], second["frame"]["y"])

    def test_long_text_drops_to_minimum_point(self) -> None:
        long_text = "这一条要点写得很长，用来把版位撑满。" * 40
        places = layout_slot(FRAME, SLIDE, [bullets_block(long_text)])
        self.assertLessEqual(places[0]["fontPt"], BODY_POINTS[1])
        self.assertGreaterEqual(places[0]["fontPt"], MIN_POINT)

    def test_overflow_is_flagged_not_silently_cut(self) -> None:
        long_text = "这一段文字远超版位容量，用来触发空间不足的分支。" * 60
        places = layout_slot(FRAME, SLIDE, [bullets_block(long_text)])
        self.assertTrue(places[0]["overflow"])
        self.assertEqual(places[0]["frame"]["cy"], FRAME["cy"])

    def test_missing_frame_uses_page_margins(self) -> None:
        places = layout_slot(None, SLIDE, [paragraph_block("一段说明。")])
        box = content_frame(None, SLIDE)
        self.assertEqual(places[0]["frame"]["x"], box["x"])
        self.assertEqual(places[0]["frame"]["cx"], box["cx"])


class ApplyLayoutTest(unittest.TestCase):
    def test_merges_frame_style_and_part(self) -> None:
        blocks = [title_block("标题"), bullets_block("甲", "乙")]
        merged = apply_layout(FRAME, SLIDE, blocks)
        self.assertEqual(len(merged), 2)
        self.assertEqual(merged[0]["part"], 0)
        self.assertTrue(merged[0]["style"]["bold"])
        self.assertFalse(merged[1]["style"]["bold"])
        self.assertAlmostEqual(merged[1]["style"]["lineSpacing"], 1.35)
        self.assertIn("frame", merged[0])
        self.assertNotIn("overflow", merged[0])

    def test_keeps_original_block_fields(self) -> None:
        blocks = [{"kind": "bullets", "items": ["甲"], "note": "保留"}]
        merged = apply_layout(FRAME, SLIDE, blocks)
        self.assertEqual(merged[0]["items"], ["甲"])
        self.assertEqual(merged[0]["note"], "保留")


if __name__ == "__main__":
    unittest.main()
