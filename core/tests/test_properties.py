"""从边界值、有限穷举和固定种子生成输入，检查独立于实现的可观察性质。"""

import gzip
from io import BytesIO
import itertools
import json
import random
import tempfile
import unittest
from pathlib import Path, PureWindowsPath
from unittest.mock import patch
from urllib.parse import unquote, urlsplit

from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

from documentcraft import ai
from documentcraft.captions import normalize_caption_tree, normalize_captions
from documentcraft.converter import check_images, document_options
from documentcraft.editor_api import _readonly_uri
from documentcraft.equations import prepare_equations, validate_numbered_math
from documentcraft.figure_workflow import fragment_problem
from documentcraft.reader_assistant import MAX_PASSAGE_LENGTH, _passages
from documentcraft.review_notes import ReviewNote, _split_runs, mark_paragraphs, write_notes
from documentcraft.svg_images import prepare_preview
from documentcraft.templates import ConversionError, apply_generated_table_borders


class Properties(unittest.TestCase):
    def test_figure_compatibility(self):
        """7688159。旧版协议不得输出 Figure，现代协议的图片顺序不变。"""
        for version, count in itertools.product([20, 22, 23, 24], range(1, 13)):
            images = [
                {"t": "Image", "c": [["", [], []], [], [f"图{i}.svg", ""]]}
                for i in range(count)
            ]
            blocks = [{"t": "Para", "c": [image]} for image in images]
            document = {"blocks": blocks, "pandoc-api-version": [1, version]}
            legacy = normalize_captions(ast=json.dumps(document).encode())
            normalize_caption_tree(document)
            self.assertEqual(json.loads(legacy), document)
            if version < 23:
                self.assertEqual(document["blocks"], blocks)
            else:
                self.assertEqual([b["t"] for b in document["blocks"]], ["Figure"] * count)
                actual = [b["c"][2][0]["c"][0] for b in document["blocks"]]
                self.assertEqual(actual, images)

    def test_model_json(self):
        """ef00f6f。合法 JSON、代码围栏、多余逗号和字符串内的引号。"""
        values = ["链路", "a,b", 'a"b', "\\", "😀\n下一行", "}] ,", " "]
        for value, spacing in itertools.product(values, ["", " ", "\n\t", "\u3000"]):
            expected = {"text": value, "items": [value, 1]}
            raw = json.dumps(expected, ensure_ascii=False)
            for data in [raw, "~~~json\n" + raw + "\n~~~", raw[:-2] + "," + spacing + "],}"]:
                self.assertEqual(ai._load_json_object(data), expected)
        for name in ["甲", "数据流", "🙂"]:
            obj = ai._load_json_object('{"图":"标题"' + name + '"说明"}')
            self.assertEqual(obj["图"], '标题"' + name + '"说明')

    @patch("documentcraft.ai.build_opener")
    def test_completion_contract(self, opener):
        """离线检查两种 API 调用的消息、选项、流结束、错误处理与连接释放。"""
        settings = ai.AISettings("api", key="fixture")
        for value in ["中文", "a\nb", "🙂", '"标题"']:
            messages = [{"role": "user", "content": value}]
            for stream in (False, True):
                choice = {"delta" if stream else "message": {"content": value}}
                body = json.dumps({"choices": [choice]}).encode()
                if stream:
                    body = b": keepalive\ndata: {}\ndata: " + body + b"\ndata: [DONE]\ndata: broken\n"
                for invalid in (False, True):
                    response = BytesIO((b"data: ?" if stream else b"?") if invalid else body)
                    opener.return_value.open.return_value = response

                    def call():
                        if stream:
                            return "".join(ai.stream_chat(settings, "system", messages))
                        return ai._api_analysis(settings, "system", value)

                    if invalid:
                        with self.assertRaises(ConversionError):
                            call()
                    else:
                        self.assertEqual(call(), value)
                    self.assertTrue(response.closed)
                    request = opener.return_value.open.call_args.args[0]
                    self.assertIsInstance(opener.call_args.args[0], ai.NoRedirect)
                    payload = json.loads(request.data)
                    self.assertEqual(payload["messages"], [{"role": "system", "content": "system"}, *messages])
                    self.assertEqual(payload.get("stream"), True if stream else None)
                    self.assertEqual(payload.get("response_format"), None if stream else {"type": "json_object"})

    def test_byte_interfaces(self):
        """旧脚本可继续用 ast 关键字传入字节并取回原有结果类型。"""
        for text in ["甲", "正文", "🙂"]:
            block = {"t": "Para", "c": [{"t": "Str", "c": text}]}
            document = {"meta": {}, "blocks": [block]}
            raw = json.dumps(document).encode()
            self.assertEqual(document_options(ast=raw, generate_toc=True), ["--toc"])
            self.assertEqual(check_images(ast=raw, directory=Path.cwd()), {})
            self.assertEqual(prepare_equations(ast=raw), (raw, {}))
            note = ReviewNote(0, 0, text, "批注")
            data, mapping = mark_paragraphs(ast=raw, notes=(note,), prefix="test")
            self.assertEqual(mapping["test0"], (text, [note]))
            self.assertEqual(json.loads(data)["blocks"][0]["c"][0]["t"], "Span")

    def test_local_and_shared_notes_uri(self):
        """51704a9。转义后库路径逐字符可还原，目录名不能注入 SQLite 参数。"""
        for root, name in itertools.product(
            ["C:/", "//server/share/", "//server/材料/"],
            ["报告", "a b", "🧪", "a#b", "%2F", "x&mode=rw", "x+z"],
        ):
            path = PureWindowsPath(root, name, "notes.sqlite3")
            parts = urlsplit(_readonly_uri(path))
            self.assertEqual((parts.scheme, parts.netloc, parts.query, parts.fragment), ("file", "", "mode=ro", ""))
            prefix = "/" if root == "C:/" else ""
            self.assertEqual(unquote(parts.path), prefix + path.as_posix())

    def test_passage_budget(self):
        """换行也占预算。忽略分隔符后，切片应无损且起始行可回查。"""
        limit = MAX_PASSAGE_LENGTH
        for a, b in itertools.product([0, 1, 360, 719, 720, 721, 1440, 1441], repeat=2):
            chunks = list(_passages("甲" * a + "\n" + "乙" * b))
            self.assertTrue(all(0 < len(s) <= limit for _, s in chunks))
            self.assertEqual("".join(s.replace("\n", "") for _, s in chunks), "甲" * a + "乙" * b)
            for line, text in chunks:
                self.assertEqual(line, 1 if text.startswith("甲") else 2)

    def test_intervals(self):
        """穷举短串分区和端点，检查文本、格式及端点位置。"""
        text = "甲🙂a乙中"
        doc = Document()
        positions = range(1, len(text))
        for mask in range(1 << len(positions)):
            edges = [0, *(i for i in positions if mask & (1 << (i - 1))), len(text)]
            for left, right in itertools.combinations(range(len(text) + 1), 2):
                p = doc.add_paragraph()
                for a, b in zip(edges, edges[1:]):
                    p.add_run(text[a:b]).bold = True
                starts = _split_runs(p, {left, right})
                self.assertEqual(p.text, text)
                self.assertTrue(all(run.bold for run in p.runs))
                self.assertEqual(list(starts), sorted((set(edges) | {left, right}) - {len(text)}))
                self.assertEqual("".join(r.text for i, r in starts.items() if left <= i < right), text[left:right])

    def test_bookmark_identity(self):
        """书签顺序、前缀及批注遍历顺序不改变批注归属，名称冲突必须拒绝。"""
        rng = random.Random(914)
        for size in (1, 2, 11, 51):
            doc = Document()
            expected = {}
            for i in range(size):
                name = f"N{i}"
                text = f"正文{i}"
                p = doc.add_paragraph()
                for kind in ("Start", "End"):
                    el = OxmlElement("w:bookmark" + kind)
                    el.set(qn("w:id"), str(i))
                    p._p.append(el)
                    if kind == "Start":
                        el.set(qn("w:name"), rng.choice(["", "_"]) + name)
                        p.add_run(text)
                expected[name] = (text, [ReviewNote(i, 2, str(i), name)])
            order = list(expected.items())
            rng.shuffle(order)
            if size == 1:
                duplicate = OxmlElement("w:bookmarkStart")
                duplicate.set(qn("w:name"), "N0")
                p._p.append(duplicate)
                with self.assertRaises(ConversionError):
                    write_notes(doc, expected)
                p._p.remove(duplicate)
            write_notes(doc, dict(order))
            comments = {str(c.comment_id): c.text for c in doc.comments}
            for i, paragraph in enumerate(doc.paragraphs):
                ref, = paragraph._p.xpath(".//w:commentReference/@w:id")
                self.assertEqual(comments[ref], f"N{i}")
                self.assertEqual(paragraph.text, f"正文{i}")
            self.assertFalse(doc.element.body.xpath(".//w:bookmarkStart|.//w:bookmarkEnd"))

    def test_numbered_math(self):
        """编号与公式一一对应，代码中的同名命令不变，重复编号拒绝。"""
        rng = random.Random(383)
        for size in range(1, 51):
            labels = [f"{size}-{i}" for i in rng.sample(range(100), size)]
            blocks = []
            for label in labels:
                tex = "x_" + label + r"\tag{" + label + "}"
                blocks.append({"t": "Para", "c": [{"t": "Math", "c": [{"t": "DisplayMath"}, tex]}]})
            code = {"t": "CodeBlock", "c": [["", [], []], tex]}
            raw = json.dumps({"blocks": [code, *blocks]}).encode()
            self.assertIsNone(validate_numbered_math(raw, False))
            out, numbers = prepare_equations(raw)
            result = json.loads(out)["blocks"]
            self.assertEqual(result[0], code)
            self.assertEqual(len(result), 2 * size + 1)
            for i, label in enumerate(labels):
                self.assertEqual(result[2*i+1]["c"][0]["c"][1], "x_" + label)
                self.assertEqual(numbers[result[2*i+2]["c"][0]["c"]], label)
            with self.assertRaises(ConversionError):
                validate_numbered_math(json.dumps({"blocks": blocks + blocks[:1]}).encode(), False)

    def test_grid_idempotent(self):
        """任意小表重复应用边框不产生叠加。"""
        for rows, columns in itertools.product(range(1, 5), repeat=2):
            doc = Document()
            doc.add_table(rows, columns)
            apply_generated_table_borders(doc)
            before = doc.element.body.xml
            apply_generated_table_borders(doc)
            self.assertEqual(doc.element.body.xml, before)
            cells = doc.element.body.xpath(".//w:tcBorders")
            self.assertEqual(len(cells), rows * columns)
            for cell in cells:
                self.assertEqual({e.tag for e in cell}, {qn("w:" + k) for k in ("left", "right", "top", "bottom")})
                self.assertTrue(all(e.get(qn("w:sz")) == "4" for e in cell))

    def test_svg_snapshot(self):
        """压缩和普通 SVG 都保留原始绘图内容，预览尺寸一致。"""
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for width in (1, 13, 127):
                data = f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="5"/>'.encode()
                for raw in (data, gzip.compress(data)):
                    source = root / "原图.svg"
                    snapshot = root / "snapshot.svg"
                    source.write_bytes(raw)
                    png = prepare_preview(source, source.name, snapshot).read_bytes()
                    self.assertEqual(snapshot.read_bytes(), data)
                    self.assertEqual(source.read_bytes(), raw)
                    self.assertEqual(int.from_bytes(png[16:20], "big"), width)

    def test_fragments(self):
        """首尾空白不影响配图半句识别。"""
        for end, space in itertools.product(("及", "和", "或者", "并且"), ("", " ", "\n")):
            self.assertTrue(fragment_problem(space + "施工方案" + end + space))
