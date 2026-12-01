"""验证常驻批注进程逐行应答，并与单次 CLI 共用文档批注库。"""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from documentcraft.editor_api import list_notes


class NoteServiceTests(unittest.TestCase):
    def test_requests_keep_document_identity_after_failure(self) -> None:
        """同名文档的本地行号可以相同，单条错误不应串文档或结束整个进程。"""
        with tempfile.TemporaryDirectory() as folder:
            sources = []
            for name in ("甲", "乙"):
                directory = Path(folder) / name
                directory.mkdir()
                source = directory / "稿件.md"
                source.write_text("共同原文", encoding="utf-8")
                sources.append(str(source))
            first, second = sources
            requests = [
                {"action": "add", "source": first, "payload": {"quote": "共同原文", "body": "第一行\n第二行"}},
                {"action": "add", "source": second, "payload": {"quote": "共同原文", "body": "乙的批注"}},
                {"action": "update", "source": first, "id": "无效", "payload": {"body": "错误写入"}},
                {"action": "list", "source": first},
                {"action": "update", "source": second, "id": "0:1", "payload": {"body": "乙已修改"}},
                {"action": "delete", "source": first, "id": "0:1"},
            ]
            lines = [json.dumps(request, ensure_ascii=False) for request in requests]
            result = subprocess.run(
                [sys.executable, "-m", "documentcraft", "notes-serve"],
                input="\n".join(lines) + "\n",
                capture_output=True,
                encoding="utf-8",
                timeout=30,
                check=True,
            )
            replies = [json.loads(line) for line in result.stdout.splitlines()]
            self.assertEqual([reply["status"] for reply in replies], ["ok", "ok", "error", "ok", "ok", "ok"])
            self.assertEqual(replies[3]["notes"][0]["body"], "第一行\n第二行")
            self.assertEqual(list_notes(Path(first))["notes"], [])
            self.assertEqual(list_notes(Path(second))["notes"][0]["body"], "乙已修改")
