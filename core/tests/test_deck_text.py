"""AI 文本清洗规则的固定用例。

用例放在 `fixtures/deck_text_cases.json` 里，方便后续补规则时只改数据：
每条写明规则编号、输入块与期望结果（文本、条目、丢弃原因或告警数量）。
"""

import json
import unittest
from pathlib import Path

from documentcraft.deck_text import clean_block, strip_markup, truncate

FIXTURES = Path(__file__).parent / "fixtures" / "deck_text_cases.json"


def load_cases() -> list[dict]:
    """读出夹具里的清洗用例。"""
    return json.loads(FIXTURES.read_text(encoding="utf-8"))


class CleanBlockTest(unittest.TestCase):
    """逐条核对 clean_block 的输出。"""

    def test_cases(self) -> None:
        for case in load_cases():
            with self.subTest(case=case["name"], rule=case["rule"]):
                cleaned = clean_block(case["block"])
                expect = case["expect"]
                if "reason" in expect:
                    self.assertEqual(cleaned.reason, expect["reason"])
                    self.assertTrue(cleaned.empty)
                    continue
                if "text" in expect:
                    self.assertEqual(cleaned.text, expect["text"])
                if "items" in expect:
                    self.assertEqual(cleaned.items, expect["items"])
                if "warnings" in expect:
                    self.assertEqual(len(cleaned.warnings), expect["warnings"])
                self.assertEqual(cleaned.reason, "")


class StripMarkupTest(unittest.TestCase):
    """strip_markup 是幂等的，重复清洗不会改掉已干净的文本。"""

    def test_idempotent(self) -> None:
        source = "**要点**：`deck-fill` 与 3\\.5 m"
        once = strip_markup(source)
        self.assertEqual(strip_markup(once), once)
        self.assertEqual(once, "要点：deck-fill 与 3.5 m")

    def test_empty(self) -> None:
        self.assertEqual(strip_markup(""), "")
        self.assertEqual(strip_markup("   \n\t "), "")


class TruncateTest(unittest.TestCase):
    """超长文本按句截断，短文本原样返回。"""

    def test_short_text_untouched(self) -> None:
        text, truncated = truncate("第一句。第二句。", 40)
        self.assertEqual(text, "第一句。第二句。")
        self.assertFalse(truncated)

    def test_cut_at_sentence(self) -> None:
        text, truncated = truncate("第一句话。第二句话很长很长。第三句。", 10)
        self.assertTrue(truncated)
        self.assertEqual(text, "第一句话。")

    def test_fallback_to_comma(self) -> None:
        text, truncated = truncate("一个非常长的句子没有句号但有逗号，后面还有内容", 12)
        self.assertTrue(truncated)
        self.assertTrue(text.startswith("一个非常长的句子"))
        self.assertNotIn("后面还有内容", text)


if __name__ == "__main__":
    unittest.main()
