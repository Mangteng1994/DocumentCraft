"""整册版位的配图生成（DC-098）。

用户在版位里只写一句「这里要什么图」，由已配置的生图模型产出位图，落到草稿目录
下的 `assets/`，再按相对路径写进整册。模型叫法是主流的 `/images/generations`，
支持 `b64_json` 与 `url` 两种返回。

需要说明的三条约束：
- 提示词在本模块拼：只带页标题、版位说明、图注与固定风格后缀，不外发旧稿内容、
  页图、其他页与演讲者备注。
- 生成可能已经计费，所以超时与中断不自动重试；只有 429/5xx 这类明确的临时故障才重试一次。
- 落盘文件名带元素标识、时间戳与提示词摘要，不覆盖已有文件，重复生成不会互相踩掉。
"""

from __future__ import annotations

import base64
import hashlib
import json
import time
from pathlib import Path
import re
from typing import Callable
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, build_opener

from .ai import AISettings, NoRedirect, _api_target
from .templates import ConversionError

DEFAULT_IMAGE_MODEL = "gpt-image-1"
DEFAULT_IMAGE_SIZE = "1024x1024"
SIZES = ("1024x1024", "1536x1024", "1024x1536")
QUALITIES = ("", "low", "medium", "high")

TIMEOUT_SECONDS = 180
DOWNLOAD_LIMIT = 20 * 1024 * 1024
RETRY_STATUS = {429, 500, 502, 503, 504}

STYLE_SUFFIX = (
    "画面为扁平化矢量风格，白底，不带文字、水印、边框与投影，"
    "主体居中偏上，配色克制，适合直接放进技术汇报幻灯片。"
)

IMAGE_TYPE = re.compile(r"^image/(png|jpeg|webp)$")
UNSAFE_NAME = re.compile(r"[^0-9A-Za-z_-]+")


def _prompt(request: dict) -> str:
    """按版位信息拼提示词：只写画面内容，不外发整册里的其他内容。"""
    parts: list[str] = []
    page_title = str(request.get("pageTitle") or "").strip()
    if page_title:
        parts.append(f"用于幻灯片「{page_title}」的配图。")
    instruction = str(request.get("instruction") or "").strip()
    if instruction:
        parts.append(f"画面内容：{instruction}。")
    caption = str(request.get("caption") or "").strip()
    if caption:
        parts.append(f"图注为「{caption}」，画面须与图注一致。")
    parts.append(STYLE_SUFFIX)
    return "".join(parts)


def _body(settings: AISettings, request: dict) -> dict:
    model = str(request.get("model") or "").strip() or DEFAULT_IMAGE_MODEL
    size = str(request.get("size") or "").strip() or DEFAULT_IMAGE_SIZE
    if size not in SIZES:
        raise ConversionError(f"图片尺寸只能是 {'、'.join(SIZES)}。")
    quality = str(request.get("quality") or "").strip()
    body: dict = {"model": model, "prompt": _prompt(request), "n": 1, "size": size}
    if quality in QUALITIES and quality:
        body["quality"] = quality
    return body


def _post(endpoint: str, key: str, body: dict) -> dict:
    """提交生图请求，只对明确的临时故障重试一次。"""
    payload = json.dumps(body).encode("utf-8")
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    attempt = 0
    while True:
        attempt += 1
        request = Request(endpoint + "/images/generations", data=payload, headers=headers)
        try:
            with build_opener(NoRedirect()).open(request, timeout=TIMEOUT_SECONDS) as response:
                return json.load(response)
        except HTTPError as error:
            if error.code in {404, 405}:
                raise ConversionError(
                    "当前 AI 端点不支持生成图片（返回 404/405）。"
                    "请在「设置 → AI 连接」里换用支持生图的端点或模型。",
                ) from error
            if error.code in RETRY_STATUS and attempt == 1:
                time.sleep(2)
                continue
            raise ConversionError(f"生成图片失败（HTTP {error.code}）。请检查模型名称与访问权限。") from error
        except URLError as error:
            raise ConversionError("无法连接 AI 端点。请检查网络与接口地址。") from error
        except (ValueError, TypeError) as error:
            raise ConversionError("AI 端点返回了无法识别的响应。") from error


def _download(url: str, key: str) -> bytes:
    """下载临时链接里的图片；不把 Key 发给对象存储。"""
    parsed = urlsplit(url)
    if parsed.scheme != "https":
        raise ConversionError("生图接口返回的图片链接不是 HTTPS，已拒绝下载。")
    request = Request(url, headers={"Accept": "image/png,image/jpeg,image/webp"})
    try:
        with build_opener(NoRedirect()).open(request, timeout=TIMEOUT_SECONDS) as response:
            content_type = response.headers.get_content_type()
            data = response.read(DOWNLOAD_LIMIT + 1)
    except HTTPError as error:
        raise ConversionError(f"下载生成的图片失败（HTTP {error.code}）。") from error
    except URLError as error:
        raise ConversionError("无法下载生成的图片。请检查网络。") from error
    if len(data) > DOWNLOAD_LIMIT:
        raise ConversionError("生成的图片超过 20 MB，已停止下载。")
    if not IMAGE_TYPE.match(content_type):
        raise ConversionError(f"生成的图片格式不受支持（{content_type}）。")
    return data


def _image_bytes(answer: dict, key: str) -> tuple[bytes, str]:
    """取出图片字节与模型可能改写过的提示词。"""
    items = answer.get("data")
    if not isinstance(items, list) or not items:
        raise ConversionError("生图接口没有返回图片。")
    first = items[0]
    if not isinstance(first, dict):
        raise ConversionError("生图接口返回的数据格式不认识。")
    revised = str(first.get("revised_prompt") or "")
    encoded = first.get("b64_json")
    if isinstance(encoded, str) and encoded:
        try:
            return base64.b64decode(encoded, validate=True), revised
        except ValueError as error:
            raise ConversionError("生图接口返回的图片数据损坏。") from error
    url = first.get("url")
    if isinstance(url, str) and url:
        return _download(url, key), revised
    raise ConversionError("生图接口没有返回图片数据。")


def _extension(data: bytes) -> str:
    """按文件头判定扩展名，不信接口给的 Content-Type。"""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    raise ConversionError("生成的图片不是 PNG、JPEG 或 WebP。")


def _pixel_size(data: bytes) -> tuple[int, int]:
    """读出像素尺寸，写进元素用于保持比例。"""
    from PIL import Image
    from io import BytesIO

    with Image.open(BytesIO(data)) as image:
        return int(image.width), int(image.height)


def _safe_token(text: str) -> str:
    return UNSAFE_NAME.sub("-", text).strip("-")[:40] or "slot"


def _write(directory: Path, element_id: str, prompt: str, data: bytes, extension: str) -> Path:
    """按元素标识、时间戳与提示词摘要命名，避免覆盖同名文件。"""
    directory.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:8]
    stamp = time.strftime("%Y%m%d-%H%M%S")
    name = f"ai-{_safe_token(element_id)}-{stamp}-{digest}.{extension}"
    target = directory / name
    target.write_bytes(data)
    return target


def generate_slot_image(
    settings: AISettings,
    request: dict,
    emit: Callable[[dict], None] | None = None,
) -> dict:
    """为整册里一个版位生成配图并落盘，返回相对路径与像素尺寸。

    `request` 需要 `directory`（草稿所在目录）与 `elementId`，可选 `pageTitle`、
    `instruction`、`caption`、`model`、`size`、`quality`。
    """
    directory_value = str(request.get("directory") or "").strip()
    if not directory_value:
        raise ConversionError("缺少整册草稿所在目录，无法保存生成的图片。")
    directory = Path(directory_value).expanduser() / "assets"
    element_id = str(request.get("elementId") or "").strip() or "slot"
    body = _body(settings, request)
    if settings.provider == "chatgpt":
        if request.get("mode") != "diagram":
            raise ConversionError("ChatGPT 套餐共享授权仅支持文字规划示意图。文生图请选择兼容 API。")
        if emit:
            emit({"status": "progress", "stage": "diagram", "message": "正在规划并绘制示意图…"})
        return _diagram(request, settings, directory, element_id, body["prompt"])
    if emit:
        emit({"status": "progress", "stage": "request", "message": "正在请求 AI 生成图片…"})
    endpoint, key = _api_target(settings)
    try:
        answer = _post(endpoint, key, body)
    except ConversionError as error:
        if request.get("mode") == "image" or "不支持生成图片" not in str(error):
            raise
        # 端点没有生图接口时退回本地示意图：仍然给用户一张能用的图，不外发图片请求。
        if emit:
            emit({"status": "progress", "stage": "fallback", "message": "端点没有生图接口，改为本地画示意图…"})
        return _diagram(request, settings, directory, element_id, body["prompt"])
    data, revised = _image_bytes(answer, key)
    extension = _extension(data)
    width, height = _pixel_size(data)
    target = _write(directory, element_id, body["prompt"], data, extension)
    if emit:
        emit({"status": "progress", "stage": "saved", "file": target.name})
    return {
        "status": "ok",
        "path": target.name,
        "assets": f"assets/{target.name}",
        "width": width,
        "height": height,
        "bytes": len(data),
        "model": body["model"],
        "prompt": body["prompt"],
        "revisedPrompt": revised,
    }


def probe_image_route(settings: AISettings) -> dict:
    """用一次空提示词探测端点有没有生图路由，不产生图片。"""
    if settings.provider == "chatgpt":
        return {"status": "ok", "supported": False, "message": "套餐共享授权不支持文生图工具，可使用本地示意图。"}
    endpoint, key = _api_target(settings)
    body = {"model": DEFAULT_IMAGE_MODEL, "prompt": "", "n": 1, "size": DEFAULT_IMAGE_SIZE}
    try:
        _post(endpoint, key, body)
    except ConversionError as error:
        message = str(error)
        if "不支持生成图片" in message:
            return {"status": "ok", "supported": False, "message": message}
        if "HTTP 400" in message or "HTTP 422" in message:
            # 路由存在但参数被拒，说明端点提供生图接口。
            return {"status": "ok", "supported": True, "message": "端点提供生图接口。"}
        return {"status": "ok", "supported": False, "message": message}
    return {"status": "ok", "supported": True, "message": "端点提供生图接口。"}


DIAGRAM_INSTRUCTIONS = """你是汇报幻灯片的配图设计员。按给定的画面要求画一张流程图式的示意图。
只输出 JSON 对象：{"nodes": [{"label": "不超过 8 个字"}], "edges": [{"from": 0, "to": 1}]}。
from/to 是 nodes 的下标，从 0 开始；nodes 不超过 8 个，edges 只连存在的下标，不要自环。
标签写画面里真正要出现的部件名，不要写解释、不要写图注、不要编号。"""


def _diagram_prompt(request: dict) -> dict:
    """给示意图模型的输入：只有画面要求，不带整册其他内容。"""
    return {
        "pageTitle": str(request.get("pageTitle") or ""),
        "requirement": str(request.get("instruction") or ""),
        "caption": str(request.get("caption") or ""),
    }


def _read_diagram(answer: object) -> dict:
    """校验模型给的节点与连线，越界的连线直接丢掉，避免画出乱线。"""
    if not isinstance(answer, dict):
        raise ConversionError("示意图模型没有返回节点数据。")
    raw_nodes = answer.get("nodes")
    if not isinstance(raw_nodes, list) or not raw_nodes:
        raise ConversionError("示意图模型没有返回节点数据。")
    nodes: list[dict] = []
    for item in raw_nodes[:8]:
        if isinstance(item, dict) and str(item.get("label") or "").strip():
            nodes.append({"label": str(item["label"]).strip()[:12], "group": ""})
    if not nodes:
        raise ConversionError("示意图模型没有给出可用的节点。")
    edges: list[dict] = []
    raw_edges = answer.get("edges")
    if isinstance(raw_edges, list):
        for item in raw_edges:
            if not isinstance(item, dict):
                continue
            source, target = item.get("from"), item.get("to")
            if not isinstance(source, int) or not isinstance(target, int):
                continue
            if 0 <= source < len(nodes) and 0 <= target < len(nodes) and source != target:
                edges.append({"from": source, "to": target})
    return {"nodes": nodes, "edges": edges}


def _diagram(request: dict, settings: AISettings, directory: Path, element_id: str, prompt: str) -> dict:
    """端点没有生图接口时，用对话模型出拓扑再在本地画图。

    这条路只产出流程图式的示意图，不是写实配图；好处是完全本地渲染、不外发图片请求。
    """
    from .ai import request_json
    from .diagrams import render_diagram

    try:
        answer = request_json(settings, DIAGRAM_INSTRUCTIONS, _diagram_prompt(request))
        diagram = _read_diagram(answer)
        engine = "本地示意图"
    except ConversionError:
        # 模型没给出可用结构时仍出一张图：按版位说明里的分句画成一条链，
        # 用户拿到的是可改的示意图，而不是一个「生成失败」。
        diagram = _outline_diagram(request)
        engine = "本地示意图（模型未返回可用结构）"
    directory.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    digest = hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:8]
    target = directory / f"ai-{_safe_token(element_id)}-{stamp}-{digest}.png"
    render_diagram(diagram, target, True)
    width, height = _pixel_size(target.read_bytes())
    return {
        "status": "ok",
        "path": target.name,
        "assets": f"assets/{target.name}",
        "width": width,
        "height": height,
        "bytes": target.stat().st_size,
        "model": engine,
        "prompt": prompt,
        "revisedPrompt": "",
        "source": "diagram",
    }
OUTLINE_SPLIT = re.compile(r"[；;，,、。：:\n]+")
OUTLINE_NOISE = re.compile(r"画一张|画一幅|画个|示意图|示意|图片|配图|请|帮我|生成|一张|一幅|这里|需要")


def _outline_diagram(request: dict) -> dict:
    """按版位说明的分句拼一条链式示意图：不依赖模型，保证有图可用。"""
    text = str(request.get("instruction") or "") or str(request.get("caption") or "")
    labels: list[str] = []
    for part in OUTLINE_SPLIT.split(text):
        label = OUTLINE_NOISE.sub("", part).strip("：:（）() ")
        if 2 <= len(label) <= 12 and label not in labels:
            labels.append(label)
        if len(labels) == 5:
            break
    if len(labels) < 2:
        labels = ["目标", "路径", "结果"]
    nodes = [{"label": label, "group": ""} for label in labels]
    edges = [{"from": index, "to": index + 1} for index in range(len(nodes) - 1)]
    return {"nodes": nodes, "edges": edges}
