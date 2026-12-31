"""DC-092：验证真实 Word 公式、重名保护和失败时不落盘。"""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from documentcraft.converter import find_pandoc, run_pandoc
from documentcraft.markdown_import import import_markdown


class MarkdownImportTests(unittest.TestCase):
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
