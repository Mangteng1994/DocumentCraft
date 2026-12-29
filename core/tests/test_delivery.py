"""外发授权和安装前快照回归。全部资料均为合成内容。"""

import json
import os
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from documentcraft import editor_api
from documentcraft.templates import ConversionError


class DeliveryTests(unittest.TestCase):
    def test_approval(self):
        """拒绝未确认或确认后变更的目标。"""
        settings = editor_api.AISettings("api", "http://127.0.0.1:1")
        payload = {"messages": [{"role": "user", "content": "合成样本"}]}
        with patch.object(editor_api, "ai_settings", return_value=settings), patch("documentcraft.ai.stream_chat") as send:
            for approval in (None, {"provider": "api", "endpoint": "http://127.0.0.1:2"}):
                with self.assertRaises(ConversionError):
                    editor_api.chat_stream(dict(payload, connection=approval), lambda line: None)
            send.assert_not_called()

    def test_upgrade_snapshot(self):
        """从独立快照读取升级前的批注，检查 WAL 中的已提交记录。"""
        with tempfile.TemporaryDirectory() as path, patch.dict(os.environ, LOCALAPPDATA=path):
            root = Path(path)
            source = root / "paper.md"
            source.write_bytes(b"original")
            database = root / editor_api.NOTES_FILE
            database.parent.mkdir()
            with closing(sqlite3.connect(database)) as db:
                db.execute("PRAGMA journal_mode=WAL")
                db.execute("CREATE TABLE notes(body)")
                db.execute("INSERT INTO notes VALUES ('old')")
                db.commit()
                payload = {"paths": [str(source)], "settings": {"version": 1}}
                folder = Path(editor_api.snapshot_update(payload)["folder"])
                db.execute("DELETE FROM notes")
                db.commit()
            with closing(sqlite3.connect(folder / "notes-0.sqlite3")) as restored:
                self.assertEqual(restored.execute("SELECT body FROM notes").fetchall(), [("old",)])
            self.assertEqual(json.loads((folder / "settings.json").read_text()), payload["settings"])
            self.assertEqual(source.read_bytes(), b"original")
