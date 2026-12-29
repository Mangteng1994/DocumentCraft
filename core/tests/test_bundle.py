"""用隔离目录和假打包器检查 Windows 发行脚本，禁止访问真实签名材料。"""
import itertools
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest


@unittest.skipUnless(os.name == "nt", "发行脚本需要 Windows 上的 PowerShell 7")
class BundleProperties(unittest.TestCase):
    def test_signer_selection_and_target(self):
        """55bd415、eb4663c。核对签名来源优先级、工具链与配置，不运行真正的打包或发布。"""
        project = Path(__file__).resolve().parents[2]
        config = json.loads((project / "editor/src-tauri/tauri.bundle.conf.json").read_bytes())
        self.assertTrue(config["bundle"]["createUpdaterArtifacts"])
        resources = set(config["bundle"]["resources"].values())
        self.assertTrue({"builtin-template.docx", "DocumentCraft-cli.exe"} <= resources)
        with TemporaryDirectory() as temp:
            root = Path(temp)
            script = root / "scripts/bundle-editor.ps1"
            script.parent.mkdir()
            shutil.copyfile(project / "scripts/bundle-editor.ps1", script)
            stub = root / "editor/node_modules/.bin/tauri.cmd"
            stub.parent.mkdir(parents=True)
            # 返回非零哨兵，确保执行停在打包入口，避免生成正式收据。
            stub.write_text(
                '@echo off\n'
                'if not "%TAURI_SIGNING_PRIVATE_KEY%"=="%EXPECTED_FIXTURE%" exit /b 7\n'
                'if not "%RUSTUP_TOOLCHAIN%"=="stable-x86_64-pc-windows-msvc" exit /b 8\n'
                'if not "%~3"=="src-tauri/tauri.bundle.conf.json" exit /b 9\n'
                'if "%EXPECT_LOCAL%"=="1" if not exist "%~5" exit /b 10\n'
                'if "%EXPECT_LOCAL%"=="0" if not "%~4"=="" exit /b 11\n'
                'exit /b 42\n', encoding="ascii",
            )
            custom = root / "custom key"
            custom.touch()
            for supplied, location, default, local in itertools.product(
                [False, True], ["", "missing", str(custom)], [False, True], [False, True],
            ):
                with self.subTest(supplied=supplied, location=location, default=default, local=local):
                    home = root / ("with" if default else "without")
                    key = home / ".tauri/documentcraft.key"
                    key.parent.mkdir(parents=True, exist_ok=True)
                    if default:
                        key.touch()
                    selected = "fixture" if supplied else ""
                    if not selected and not local:
                        if location == str(custom):
                            selected = location
                        elif default:
                            selected = str(key)
                    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("TAURI_SIGNING_")}
                    env.update(
                        USERPROFILE=str(home), TAURI_SIGNING_PRIVATE_KEY="fixture" if supplied else "",
                        TAURI_SIGNING_PRIVATE_KEY_PATH=location, EXPECTED_FIXTURE=selected,
                        EXPECT_LOCAL=str(int(local)),
                    )
                    command = ["pwsh.exe", "-NoProfile", "-NonInteractive", "-File", str(script)]
                    if local:
                        command.append("-LocalBuild")
                    run = subprocess.run(command, cwd=root, env=env, capture_output=True, timeout=15)
                    self.assertEqual(run.returncode, 42 if selected or local else 1, run.stderr)
                    if not local and not selected:
                        self.assertIn(b"No updater signing key", run.stderr)
                    if local:
                        override = json.loads((root / "out/release/tauri-local.json").read_bytes())
                        self.assertFalse(override["bundle"]["createUpdaterArtifacts"])
