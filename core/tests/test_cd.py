"""CD 保护条件。使用临时文件和模拟的 GitHub CLI，不接触密钥和网络。"""

import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

if sys.version_info >= (3, 11):
    from core.tools import delivery as cd


@unittest.skipUnless(sys.version_info >= (3, 11), "CD 使用 Python 3.12 的标准库")
class ReleaseTests(unittest.TestCase):
    def test_nsis_editor_identity(self):
        """仅构建目录的唯一 UNK 可变成 NSS，安装包须逐字节等于推导的结果。"""
        prefix = b"__TAURI_BUNDLE_TYPE_VAR_"
        original = b"header" + prefix + b"UNKpayload"
        packed = b"header" + prefix + b"NSSpayload"
        expected = cd._nsis_editor_sha(original)
        self.assertEqual(expected, hashlib.sha256(packed).hexdigest())
        self.assertEqual(expected, cd._nsis_editor_sha(packed))
        for offset in range(len(packed)):
            changed = bytearray(packed)
            changed[offset] ^= 1
            self.assertNotEqual(expected, hashlib.sha256(changed).hexdigest())
        for invalid in [b"", original + original, prefix + b"MSI"]:
            with self.assertRaises(RuntimeError):
                cd._nsis_editor_sha(invalid)

    def test_stable_tags(self):
        """只允许规范的三段数字，按数字比较而非字符串。"""
        self.assertGreater(cd._semver("v0.4.10"), cd._semver("v0.4.9"))
        for tag in ["v1", "v1.2", "1.2.3", "v01.2.3", "v1.2.3-beta", "v1.2.3+build", "v1.2.3\n"]:
            with self.subTest(tag=tag), self.assertRaises(RuntimeError):
                cd._semver(tag)

    def test_tag_identity(self):
        """轻量标签和附注标签都必须指向构建提交，拒绝回退或同版重发。"""
        sha = "a" * 40
        env = {"GITHUB_REPOSITORY": cd.REPO, "GITHUB_REF": "refs/tags/v1.2.3", "GITHUB_SHA": sha}
        with patch.dict(os.environ, env), patch.object(cd, "TAG", "v1.2.3"):
            for annotated in (False, True):
                for target, latest in [(sha, "v1.2.2"), ("b" * 40, "v1.2.2"), (sha, "v1.2.3"), (sha, "v2.0.0")]:
                    replies = [json.dumps({"object": {"type": "commit", "sha": target}}), json.dumps({"tag_name": latest})]
                    if annotated:
                        replies.insert(0, json.dumps({"object": {"type": "tag", "sha": "c" * 40}}))
                    with self.subTest(annotated=annotated, target=target, latest=latest):
                        with patch.object(cd, "_run", side_effect=replies):
                            if target == sha and latest == "v1.2.2":
                                cd._remote()
                            else:
                                with self.assertRaises(RuntimeError):
                                    cd._remote()

    def test_draft_roundtrip(self):
        """缺失、多余、损坏、清单替换及重复草稿都不能触发正式发布。"""
        for case in ["ok", "missing", "extra", "corrupt", "manifest", "exists", "moved"]:
            with self.subTest(case=case), TemporaryDirectory() as folder:
                root = Path(folder)
                signed = root / "signed"
                signed.mkdir()
                (signed / cd.EXE).write_bytes(b"candidate")
                (signed / "latest.json").write_text('{"notes":"release"}', encoding="utf8")
                with patch.object(cd, "_output") as output:
                    cd._checksums(signed, create=True)
                calls = []

                def fake_cli(command, **kwargs):
                    action = command[2]
                    calls.append(action)
                    if action == "download":
                        destination = Path(command[-1])
                        shutil.copytree(signed, destination, dirs_exist_ok=True)
                        if case == "missing":
                            (destination / cd.EXE).unlink()
                        if case == "extra":
                            (destination / "extra").touch()
                        if case == "corrupt":
                            (destination / cd.EXE).write_bytes(b"replaced")
                        if case == "manifest":
                            (destination / cd.CHECKSUMS).write_bytes(b"new checksums")

                existing = cd.TAG if case == "exists" else ""
                remote = [None, RuntimeError("tag changed") if case == "moved" else None]
                with (
                    patch.dict(os.environ, {"EXPECTED_DIGEST": output.call_args.args[1]}),
                    patch.object(cd, "SIGNED", signed),
                    patch.object(cd, "RELEASE", root),
                    patch.object(cd, "_remote", side_effect=remote),
                    patch.object(cd, "_run", return_value=existing),
                    patch.object(cd, "_summary"),
                    patch.object(cd.subprocess, "run", side_effect=fake_cli),
                ):
                    if case == "ok":
                        cd._publish()
                        self.assertEqual(calls, ["create", "download", "edit"])
                    else:
                        with self.assertRaises(RuntimeError):
                            cd._publish()
                        self.assertEqual(calls, [] if case == "exists" else ["create", "download"])
