"""DC-092：验证真实 Word 公式、重名保护和失败时不落盘。"""

from io import BytesIO
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest

from documentcraft.converter import find_pandoc, run_pandoc
from documentcraft.markdown_import import import_markdown


class MarkdownImportTests(unittest.TestCase):
    def test_pdf_images_follow_page_order(self) -> None:
        from PIL import Image

        with TemporaryDirectory() as folder:
            directory = Path(folder)
            source = directory / "扫描.pdf"
            red = Image.new("RGB", (40, 20), "red")
            blue = Image.new("RGB", (20, 40), "blue")
            red.save(source, save_all=True, append_images=[blue])
            text = import_markdown(source).read_text(encoding="utf-8")
            refs = re.findall(r"\]\((assets/[^)]+)\)", text)
            self.assertEqual(len(refs), 2)
            for path, expected in zip(refs, [red, blue]):
                with Image.open(directory / path) as image:
                    self.assertEqual(image.size, expected.size)

    def test_word_images_keep_position_and_reuse_original_bytes(self) -> None:
        from docx import Document
        from PIL import Image

        with TemporaryDirectory() as folder:
            directory = Path(folder)
            image = BytesIO()
            Image.new("RGB", (12, 8), "red").save(image, format="PNG")
            source = directory / "图文 (试验).docx"
            doc = Document()
            doc.add_paragraph("图前正文")
            doc.add_picture(image)
            doc.add_paragraph("图后说明")
            doc.add_picture(image)
            doc.save(source)
            original = source.read_bytes()
            text = import_markdown(source).read_text(encoding="utf-8")
            self.assertNotIn("data:image", text)
            paths = re.findall(r"!\[.*?\]\((assets/[^)]+\.png)\)", text)
            self.assertEqual(len(paths), 2)
            self.assertEqual(paths[0], paths[1])
            self.assertLess(text.index("图前正文"), text.index(paths[0]))
            self.assertLess(text.index(paths[0]), text.index("图后说明"))
            self.assertLess(text.index("图后说明"), text.rindex(paths[1]))
            asset = directory / paths[0]
            self.assertEqual(asset.read_bytes(), image.getvalue())
            asset.write_bytes(b"existing")
            second = import_markdown(source).read_text(encoding="utf-8")
            self.assertNotIn(paths[0], second)
            self.assertEqual(asset.read_bytes(), b"existing")
            self.assertEqual(source.read_bytes(), original)

    def test_blocked_assets_does_not_leave_markdown(self) -> None:
        with TemporaryDirectory() as folder:
            source = Path(folder) / "图文.html"
            source.write_text('<img src="data:image/png;base64,iVBORw0KGgo=">', encoding="utf-8")
            assets = source.parent / "assets"
            assets.write_bytes(b"existing")
            with self.assertRaises(OSError):
                import_markdown(source)
            self.assertFalse(source.with_suffix(".md").exists())
            self.assertEqual(assets.read_bytes(), b"existing")

    def test_complex_formula_does_not_remove_other_equations(self) -> None:
        with TemporaryDirectory() as folder:
            directory = Path(folder)
            source = directory / "公式.docx"
            original = r"行内 $E=mc^2$ 说明" + "\n\n" + r"$$\underbrace{x+y}_{s}$$"
            data = run_pandoc(find_pandoc(), directory, "-f", "markdown", "-t", "docx", "-o", "-", data=original.encode())
            source.write_bytes(data)
            existing = source.with_suffix(".md")
            existing.write_text("原稿", encoding="utf-8")
            output = import_markdown(source)
            self.assertEqual(output.name, "公式 (1).md")
            text = output.read_text(encoding="utf-8")
            self.assertIn("行内 $E = mc^{2}$ 说明", text)
            self.assertRegex(text, r"\$\$\n.*\\underbrace\{x \+ y\}.*\n\$\$")
            self.assertEqual(source.read_bytes(), data)
            self.assertEqual(existing.read_text(encoding="utf-8"), "原稿")

    def test_unreadable_input(self) -> None:
        with TemporaryDirectory() as folder:
            for name, data in [("损坏.docx", b"broken"), ("空白.html", b"<html></html>")]:
                source = Path(folder) / name
                source.write_bytes(data)
                with self.assertRaises(ValueError):
                    import_markdown(source)
                self.assertFalse(source.with_suffix(".md").exists())
                self.assertEqual(source.read_bytes(), data)
