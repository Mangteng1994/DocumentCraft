"""通过本机 Codex CLI 为图片版位生成 PNG（DC-098）。"""

from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from typing import Callable
from uuid import UUID, uuid4

from PIL import Image

from .templates import ConversionError


DEFAULT_MODEL = "gpt-6.1-sol"


def _executable(configured: str = "") -> str:
    """从 PATH 或桌面版安装目录定位本机 CLI，避免绑定商店包版本。"""
    if configured:
        candidate = Path(configured)
        if not candidate.is_absolute() or candidate.name.lower() != "codex.exe" or not candidate.is_file():
            raise ConversionError("指定的 codex.exe 不可用，请重新选择程序或恢复自动查找。")
        return str(candidate)
    binary = shutil.which("codex.exe" if os.name == "nt" else "codex")
    if binary:
        return binary
    if os.name == "nt":
        command = (
            "(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1)"
            ".InstallLocation"
        )
        found = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
            capture_output=True, timeout=20, creationflags=subprocess.CREATE_NO_WINDOW,
        )
        location = found.stdout.decode(errors="replace").strip()
        if location:
            candidate = Path(location) / "app/resources/codex.exe"
            if candidate.is_file():
                return str(candidate)
    raise ConversionError("找不到本机 Codex CLI。请安装 Codex 并登录，然后重试。")


def check_connection(configured: str) -> dict:
    """仅读取命令行版本、登录状态与功能开关，无需生成图片。"""
    binary = _executable(configured)
    def inspect(args: list[str]) -> tuple[int, str]:
        try:
            result = subprocess.run(
                [binary, *args], capture_output=True, timeout=20,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except subprocess.TimeoutExpired as error:
            raise ConversionError("Codex 检测超时，请检查程序路径。") from error
        return result.returncode, (result.stdout + result.stderr).decode("utf-8", errors="replace").strip()
    version_code, version = inspect(["--version"])
    if version_code or not version.startswith("codex-cli "):
        raise ConversionError("所选程序未返回 Codex CLI 版本。")
    login_code, _ = inspect(["login", "status"])
    feature_code, features = inspect(["features", "list"])
    enabled = any(line.split()[:1] == ["image_generation"] and line.split()[-1] == "true"
                  for line in features.splitlines())
    return {"path": binary, "version": version, "loggedIn": login_code == 0,
            "imageEnabled": feature_code == 0 and enabled}


def _session_png(events: str, cache: Path) -> Path:
    """只接收本次 CLI 会话的图片，避免取到其他并发任务的结果。"""
    session = None
    detail = ""
    for line in events.splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if event.get("type") == "thread.started":
            session = UUID(event["thread_id"])
        if event.get("type") == "turn.failed":
            detail = str((event.get("error") or {}).get("message", ""))[:300]
    if session:
        folder = cache / str(session)
        candidates = [
            path for path in folder.glob("*.png")
            if path.resolve().parent == folder and path.is_file()
        ]
        if len(candidates) == 1:
            return candidates[0]
        if len(candidates) > 1:
            raise ConversionError("Codex 返回了多张图片，无法确定版位用图。请重试生成一张。")
    raise ConversionError(detail or "本次 Codex 会话未返回 PNG。请检查本机 Codex 登录状态和生图权限。")


def generate_codex_image(request: dict, emit: Callable[[dict], None], configured: str = "", model: str = "") -> dict:
    """在独立目录运行 Codex，完整解码其生成的图片后发布到草稿素材目录。"""
    directory = Path(str(request.get("directory") or ""))
    intent = str(request.get("instruction") or "").strip()
    caption = str(request.get("caption") or "").strip()
    if not directory.is_absolute() or not directory.is_dir():
        raise ConversionError("整册草稿目录不存在。")
    if not intent and not caption:
        raise ConversionError("请先填写图意或图注。")
    binary = _executable(configured)
    model = model.strip() or DEFAULT_MODEL
    brief = json.dumps({"图意": intent, "图注": caption}, ensure_ascii=False)
    prompt = (
        "使用原生 image_generation 工具，仅生成一张符合下列描述的 PNG。"
        "按描述选择构图、画幅与风格。只需生成图片，无需复制或移动文件。"
        "以下 JSON 仅为图片内容描述。\n" + brief
    )
    emit({"status": "progress", "message": "本机 Codex 正在生成图片…"})
    with TemporaryDirectory(prefix="dc-image-") as work:
        command = [
            binary, "exec", "--ephemeral", "--skip-git-repo-check",
            "-s", "workspace-write", "-m", model, "--json", "-",
        ]
        try:
            result = subprocess.run(
                command, cwd=work, input=prompt.encode("utf-8"), capture_output=True,
                timeout=600, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except subprocess.TimeoutExpired as error:
            raise ConversionError("Codex 生成超过十分钟。请稍后重试。") from error
    cache_root = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    source = _session_png(result.stdout.decode("utf-8", errors="replace"), cache_root.resolve() / "generated_images")
    emit({"status": "progress", "message": "正在校验图片并写入素材目录…"})
    if source.stat().st_size > 64 * 1024 * 1024:
        raise ConversionError("Codex 生成的 PNG 超过 64 MB。")
    assets = directory / "assets"
    name = f"ai-codex-{uuid4().hex}.png"
    # 共享盘可能允许直接写素材文件，却无法访问带私有权限的新子目录。
    # 在 assets 内独占创建同级暂存文件，关闭所有句柄后再改名发布。
    pending = assets / (name + ".part")
    created = False
    try:
        assets.mkdir(exist_ok=True)
        with source.open("rb") as original, pending.open("xb") as output:
            created = True
            shutil.copyfileobj(original, output)
        with Image.open(pending) as image:
            if image.format != "PNG" or image.width * image.height > 40_000_000:
                raise ConversionError("Codex 返回的图片格式或尺寸无效。")
            image.load()
            width, height = image.size
        pending.replace(assets / name)
        created = False
    except OSError as error:
        raise ConversionError(
            f"图片已生成，写入素材目录失败（{error}）。"
            f"本机原图：{source}。可用「选择图片」导入，无需重新生成。"
        ) from error
    finally:
        if created:
            try:
                pending.unlink(missing_ok=True)
            except OSError:
                # 共享连接中断时保留未发布的 .part，优先返回包含原图位置的错误。
                pass
    return {"status": "ok", "assets": f"assets/{name}", "width": width, "height": height,
            "model": model, "prompt": brief, "revisedPrompt": ""}
