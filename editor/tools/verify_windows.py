"""在一次性 Windows 运行器上使用公开安装包和 Windows UI Automation 验证升级。"""

import hashlib
import json
import os
import re
import subprocess
import time
import winreg
import win32gui
from pathlib import Path
from urllib.request import urlopen, urlretrieve

from PIL import ImageGrab
from pywinauto import Desktop
from pywinauto.controls.uiawrapper import UIAWrapper
from pywinauto.uia_defines import NoPatternInterfaceError
import psutil

OUT = Path("out/release/acceptance")
SCENARIO = os.environ["SCENARIO"]
EXPECTED = os.environ["EXPECTED_SHA"].lower()
CONFIG = json.loads(Path("editor/src-tauri/tauri.conf.json").read_bytes())
VERSION = CONFIG["version"]
OLD_HASH = "8a69a0b8c36ca4d2b9e7b64ea0272876104514d339dd375af6f50e14104e94c8"
BASE = "https://github.com/Mangteng1994/DocumentCraft/releases/download"
UNINSTALL = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\DocumentCraft"
EXE = "documentcraft-editor.exe"


def _verify(path: Path, expected: str) -> None:
    with path.open("rb") as stream:
        actual = hashlib.file_digest(stream, "sha256").hexdigest()
    print(path, actual)
    assert actual == expected.lower()


def _installed(version: str) -> Path:
    """读取卸载项，独立于安装进程的退出码核对版本及目录。"""
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, UNINSTALL) as key:
        actual = winreg.QueryValueEx(key, "DisplayVersion")[0]
        path = winreg.QueryValueEx(key, "InstallLocation")[0].strip('"')
    print("已安装", actual, path)
    assert version == actual
    return Path(path)


def _window(exe: Path, previous: int = 0) -> UIAWrapper:
    """只接受安装路径正确、且不同于升级前进程的编辑器主窗口。"""
    desktop = Desktop(backend="uia")
    for _ in range(90):
        time.sleep(1)
        for win in desktop.windows(title="DocumentCraft"):
            pid = win.process_id()
            if pid != previous and Path(psutil.Process(pid).exe()) == exe:
                print("窗口", pid, exe)
                win.set_focus()
                # 临时桌面的任务栏会遮住未最大化窗口的底部按钮。
                win32gui.ShowWindow(win.handle, 3)
                time.sleep(1)
                return win
    raise TimeoutError("未找到预期的编辑器进程和窗口")


def _capture(win: UIAWrapper, name: str) -> None:
    time.sleep(0.6)
    rect = win.rectangle()
    image = ImageGrab.grab(bbox=(rect.left, rect.top, rect.right, rect.bottom))
    image.save(OUT / f"{SCENARIO}-{name}.png")


def _find(win: UIAWrapper, name: str, timeout: int = 30) -> UIAWrapper:
    """按真实界面名称查找控件，失败时保存窗口和可访问性树。"""
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        time.sleep(0.5)
        elements = win.descendants()
        for item in elements:
            if name in {"本地模式", "自动检查更新", "自动下载更新"} and item.element_info.control_type in ("Text", "Group"):
                continue
            if item.element_info.name.strip() == name:
                print("已定位", name, item.element_info.control_type)
                return item
        if any("更新失败：" in item.element_info.name for item in elements):
            break
    _capture(win, "failure")
    print([(item.element_info.control_type, item.element_info.name[:120]) for item in elements][:150])
    raise TimeoutError(name)


def _activate(item: UIAWrapper) -> None:
    """按控件语义激活按钮，避免 WebView2 切换按钮缺少 Invoke 接口。"""
    print("激活", item.element_info.name, item.rectangle())
    try:
        item.iface_legacy_iaccessible.DoDefaultAction()
    except (AttributeError, ValueError, NoPatternInterfaceError):
        item.click_input()
    time.sleep(0.5)


def _settings(win: UIAWrapper, version: str) -> None:
    _activate(_find(win, "设置"))
    _activate(_find(win, "关于与更新"))
    _find(win, "v" + version)


def main() -> None:
    """分开验证全新安装与旧版自动下载、点击安装及自动重启。"""
    if os.environ.get("DC_RUNNER") != "github-hosted" or not __debug__:
        raise RuntimeError("仅允许在 GitHub 临时机上开启断言运行")
    assert SCENARIO in ("clean", "upgrade") and re.fullmatch("[0-9a-f]{64}", EXPECTED)
    OUT.mkdir(parents=True)
    try:
        winreg.OpenKey(winreg.HKEY_CURRENT_USER, UNINSTALL)
    except FileNotFoundError:
        pass
    else:
        raise RuntimeError("已存在安装记录")
    with urlopen(CONFIG["plugins"]["updater"]["endpoints"][0], timeout=30) as response:
        assert json.load(response)["version"] == VERSION
    with urlopen(f"{BASE}/v{VERSION}/receipt-{VERSION}.json", timeout=30) as response:
        receipt = json.load(response)
    assert receipt["installerSHA256"].lower() == EXPECTED
    upgrade = SCENARIO == "upgrade"
    initial = "0.4.12" if upgrade else VERSION
    installer = OUT / f"DocumentCraft_{initial}_x64-setup.exe"
    urlretrieve(f"{BASE}/v{initial}/{installer.name}", installer)
    _verify(installer, OLD_HASH if upgrade else EXPECTED)
    subprocess.run([installer, "/S", "/NS"], check=True, timeout=180)
    folder = _installed(initial)
    exe = folder / EXE
    app = subprocess.Popen([exe])
    win = _window(exe)
    assert win.process_id() == app.pid
    if upgrade:
        # 旧版默认离线，先允许自动下载再开启检查，不点手动检查和下载按钮。
        _settings(win, initial)
        _activate(_find(win, "自动下载更新"))
        _activate(_find(win, "自动检查更新"))
        _activate(_find(win, "本地模式"))
        _activate(_find(win, "关闭设置"))
        badge = _find(win, f"新版本 v{VERSION} 已下载，点此安装", 240)
        _capture(win, "downloaded")
        _activate(badge)
        _find(win, "v" + initial)
        _find(win, f"新版本 v{VERSION}")
        ready = _find(win, "重启并安装")
        _capture(win, "ready")
        _activate(ready)
        app.wait(timeout=60)
        win = _window(exe, previous=app.pid)
        assert _installed(VERSION) == folder
    _settings(win, VERSION)
    _verify(exe, receipt["editorSHA256"])
    _verify(folder / "DocumentCraft-cli.exe", receipt["sidecarSHA256"])
    _verify(folder / "builtin-template.docx", receipt["templateSHA256"])
    if not upgrade:
        _activate(_find(win, "检查更新"))
        _find(win, "本地模式已阻止联网。")
        _capture(win, "offline")
        _activate(_find(win, "本地模式"))
    _activate(_find(win, "检查更新"))
    _find(win, "当前已是最新版本。", 60)
    _capture(win, "current")


if __name__ == "__main__":
    main()
