"""AI 连接设置的 API Key 持久化：加密落盘、还原、清除与环境变量优先级。"""

import base64
import json
import os
import tempfile
import unittest
from unittest import mock

from documentcraft import ai, editor_api


class ApiKeyStoreTest(unittest.TestCase):
    """把设置文件放到临时目录，避免写入真实用户配置。"""

    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        environment = mock.patch.dict(os.environ, {"LOCALAPPDATA": self.directory.name}, clear=True)
        environment.start()
        self.addCleanup(environment.stop)
        self.path = ai.settings_path()

    def saved(self) -> dict:
        return json.loads(self.path.read_text(encoding="utf-8"))

    def save(self, **extra: object) -> dict:
        payload = {"provider": "api", "endpoint": "https://api.example.test/v1", "model": "test-model"}
        payload.update(extra)
        return editor_api.save_ai_settings(payload)

    def test_save_writes_encrypted_key(self) -> None:
        self.save(api_key="  sk-test-123  ")
        stored = self.saved()["api_key"]
        self.assertTrue(stored.startswith(ai.PROTECTED_PREFIX) or stored.startswith(ai.PLAIN_PREFIX))
        self.assertNotIn("sk-test-123", self.path.read_text(encoding="utf-8"))
        self.assertEqual(editor_api.ai_settings().key, "sk-test-123")

    def test_status_reports_saved_key_without_value(self) -> None:
        self.save(api_key="sk-test-456")
        status = editor_api.ai_status()
        self.assertTrue(status["saved_key"])
        self.assertNotIn("api_key", status)
        self.assertEqual(editor_api.ai_settings().model, "test-model")

    def test_missing_key_keeps_previous_value(self) -> None:
        self.save(api_key="sk-keep-me")
        self.save(model="another-model")
        self.assertEqual(editor_api.ai_settings().key, "sk-keep-me")
        self.assertEqual(self.saved()["model"], "another-model")

    def test_empty_key_removes_saved_value(self) -> None:
        self.save(api_key="sk-drop-me")
        self.save(api_key="")
        self.assertNotIn("api_key", self.saved())
        self.assertFalse(editor_api.ai_status()["saved_key"])
        self.assertEqual(editor_api.ai_settings().key, "")

    def test_environment_key_wins_over_saved_key(self) -> None:
        self.save(api_key="sk-saved")
        with mock.patch.dict(os.environ, {"DOCUMENTCRAFT_API_KEY": "sk-env"}):
            self.assertEqual(editor_api.ai_settings().key, "sk-env")

    def test_unprotect_ignores_unknown_and_broken_values(self) -> None:
        self.assertEqual(ai.unprotect_secret(""), "")
        self.assertEqual(ai.unprotect_secret("sk-plain-text"), "")
        self.assertEqual(ai.unprotect_secret(ai.PROTECTED_PREFIX + "not-base64"), "")

    def test_plain_prefix_round_trip(self) -> None:
        stored = ai.PLAIN_PREFIX + base64.b64encode(b"sk-plain").decode("ascii")
        self.assertEqual(ai.unprotect_secret(stored), "sk-plain")


if __name__ == "__main__":
    unittest.main()
