"""AI 图片生成的本地可测部分：提示词、格式判定、结构校验、兜底示意图。"""

import unittest
from types import SimpleNamespace

from documentcraft.ai_image import (
    _body,
    _extension,
    _outline_diagram,
    _prompt,
    _read_diagram,
)
from documentcraft.templates import ConversionError

PNG_HEADER = b"\x89PNG\r\n\x1a\n" + b"\x00" * 8
JPEG_HEADER = b"\xff\xd8\xff" + b"\x00" * 9
WEBP_HEADER = b"RIFF" + b"\x00" * 4 + b"WEBP" + b"\x00" * 4


class PromptTest(unittest.TestCase):
    """提示词只带本版位的内容，不带旧稿正文。"""

    def test_includes_title_requirement_and_caption(self):
        prompt = _prompt({"pageTitle": "平台架构", "instruction": "画三段分层", "caption": "分层示意"})

        self.assertIn("平台架构", prompt)
        self.assertIn("画三段分层", prompt)
        self.assertIn("分层示意", prompt)

    def test_keeps_suffix_without_text(self):
        prompt = _prompt({"pageTitle": "", "instruction": "画一张流程"})

        self.assertIn("不带文字", prompt)
        self.assertNotIn("图注为", prompt)


class ExtensionTest(unittest.TestCase):
    """按文件头判格式，不信任接口给的扩展名。"""

    def test_png(self):
        self.assertEqual(_extension(PNG_HEADER).lstrip("."), "png")

    def test_jpeg(self):
        self.assertIn(_extension(JPEG_HEADER).lstrip("."), ("jpg", "jpeg"))

    def test_webp(self):
        self.assertEqual(_extension(WEBP_HEADER).lstrip("."), "webp")

    def test_rejects_unknown(self):
        with self.assertRaises(ConversionError):
            _extension(b"GIF89a" + b"\x00" * 8)


class BodyTest(unittest.TestCase):
    """请求体只带必要字段，尺寸与质量按设置收敛。"""

    def test_default_size_falls_back(self):
        settings = SimpleNamespace(image_model="", image_size="", image_quality="")

        body = _body(settings, {"prompt": "x", "quality": "high"})

        self.assertEqual(body["model"], "gpt-image-1")
        self.assertEqual(body["size"], "1024x1024")
        self.assertEqual(body["quality"], "high")
        self.assertEqual(body["n"], 1)

    def test_model_and_size_from_request(self):
        settings = SimpleNamespace(image_model="gpt-image-1", image_size="1024x1024", image_quality="")

        body = _body(settings, {"prompt": "x", "model": "my-image", "size": "1536x1024"})

        self.assertEqual(body["model"], "my-image")
        self.assertEqual(body["size"], "1536x1024")
        self.assertNotIn("quality", body)

    def test_rejects_unknown_size(self):
        settings = SimpleNamespace(image_model="", image_size="", image_quality="")

        with self.assertRaises(ConversionError):
            _body(settings, {"prompt": "x", "size": "2048x2048"})


class DiagramTest(unittest.TestCase):
    """对话模型给的结构要能校验，坏结构要能兜底成链式示意图。"""

    def test_reads_nodes_and_drops_bad_edges(self):
        answer = {
            "nodes": [{"label": "甲"}, {"label": "乙"}, {"label": "丙"}],
            "edges": [{"from": 0, "to": 1}, {"from": 2, "to": 9}, {"from": 1, "to": 1}, "坏数据"],
        }

        diagram = _read_diagram(answer)

        self.assertEqual([node["label"] for node in diagram["nodes"]], ["甲", "乙", "丙"])
        self.assertEqual(diagram["edges"], [{"from": 0, "to": 1}])
        self.assertTrue(all(node["group"] == "" for node in diagram["nodes"]))

    def test_rejects_empty_nodes(self):
        with self.assertRaises(ConversionError):
            _read_diagram({"nodes": []})

    def test_rejects_non_object(self):
        with self.assertRaises(ConversionError):
            _read_diagram(["甲", "乙"])

    def test_outline_splits_requirement(self):
        diagram = _outline_diagram({"instruction": "画一张平台分层示意图：底部是感知层，中间是数据平台层，顶部是应用层"})

        labels = [node["label"] for node in diagram["nodes"]]
        self.assertIn("底部是感知层", labels)
        self.assertEqual(diagram["edges"], [{"from": 0, "to": 1}, {"from": 1, "to": 2}, {"from": 2, "to": 3}])

    def test_outline_needs_two_labels(self):
        diagram = _outline_diagram({"instruction": "画一张图"})

        self.assertEqual([node["label"] for node in diagram["nodes"]], ["目标", "路径", "结果"])


if __name__ == "__main__":
    unittest.main()
