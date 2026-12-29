"""避免配图 Skill、编辑器版式与 sidecar 校验规则各自漂移。"""

import json
import re
import unittest
from pathlib import Path

from documentcraft.figure_workflow import LAYOUTS, _guide, _spec_instructions, validate_spec
from documentcraft.templates import ConversionError


class FigureGuideTests(unittest.TestCase):
    def test_sections_and_layouts(self):
        """三阶段均可加载，版式 ID 与展示名在各端一致。"""
        guide = _guide()
        self.assertEqual(set(guide), {"规划", "单图生成", "版式示例", "组件示例", "视觉复核"})
        self.assertTrue(all(text.strip() for text in guide.values()))
        rows = re.findall(r"^\| `(\w+)` (.+?) \|", guide["版式示例"], re.M)
        expected = {key: name for key, name in LAYOUTS.items() if key != "auto"}
        self.assertCountEqual(rows, expected.items())
        editor = Path(__file__).resolve().parents[2] / "editor/src/features/figures"
        source = (editor / "spec.ts").read_text(encoding="utf-8")
        layouts = source.split("export const FIGURE_LAYOUTS = {", 1)[1].split("}", 1)[0]
        self.assertCountEqual(re.findall(r'(\w+):\s*"([^"]+)"', layouts), LAYOUTS.items())

    def test_stage_context(self):
        """固定版式只收到匹配行，自动选择保留全表。"""
        for layout in LAYOUTS:
            prompt = _spec_instructions("单图生成", layout)
            self.assertIn(_guide()["组件示例"], prompt)
            for key in LAYOUTS.keys() - {"auto"}:
                self.assertEqual(f"| `{key}` " in prompt, layout in {"auto", key})
        review = _spec_instructions("视觉复核", "auto")
        self.assertNotIn(_guide()["组件示例"], review)

    def test_example_and_evidence(self):
        """文档里的 JSON 必须可生成，替换为无出处的文字后必须拒绝。"""
        examples = _guide()["组件示例"]
        excerpt = re.search(r"取证段落为「([^」]+)」", examples)
        self.assertIsNotNone(excerpt)
        evidence = [{"id": 1, "text": excerpt.group(1)}]
        blocks = re.findall(r"```json\n(.*?)\n```", examples, re.S)
        self.assertTrue(blocks)
        for block in blocks:
            validate_spec(json.loads(block), evidence, "示例", 480, fragments=True)
        with self.assertRaises(ConversionError):
            validate_spec(json.loads(blocks[0]), [{"text": "无关段落"}], "示例", 480)
