"""通过 MarkItDown 将单个本地文件导入为 Markdown。"""

import base64
from contextlib import ExitStack
from hashlib import sha256
from html import escape
from io import BytesIO
from itertools import count
import os
from pathlib import Path
import re
import stat
from typing import BinaryIO


_IMAGE_URI = re.compile(
    r'(?P<label>!\[[^\n]*?\]\()data:image/(?P<type>[a-z0-9.+-]+)(?:;charset=[\w-]+)?;base64,'
    r'(?P<data>[a-z0-9+/=\r\n]+)(?=[\s)])',
    re.IGNORECASE,
)
_IMAGE_TYPES = {
    "png": "png", "x-png": "png", "jpg": "jpg", "jpeg": "jpg", "pjpeg": "jpg",
    "gif": "gif", "webp": "webp", "bmp": "bmp", "x-ms-bmp": "bmp", "svg+xml": "svg",
    "tiff": "tif", "tif": "tif", "x-emf": "emf", "emf": "emf", "x-wmf": "wmf", "wmf": "wmf",
}


def _save_images(content: str, directory: Path, rollback: ExitStack) -> str:
    """还原嵌入图片，路径不采用文档提供的文件名，防止越界写入。"""
    assets = directory / "assets"
    saved: dict[str, str] = {}

    def store(data: bytes, extension: str) -> str:
        digest = sha256(data).hexdigest()
        if digest in saved:
            return saved[digest]
        assets.mkdir(exist_ok=True)
        attributes = getattr(assets.lstat(), "st_file_attributes", 0)
        if assets.is_symlink() or attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("assets 是链接目录，为保护其他位置的文件，已停止导入。")
        for index in count():
            suffix = f"-{index}" if index else ""
            path = assets / f"image-{digest[:20]}{suffix}.{extension}"
            try:
                handle = path.open("xb")
            except FileExistsError:
                if path.is_symlink() or not path.is_file() or path.stat().st_size != len(data):
                    continue
                if path.read_bytes() != data:
                    continue
            else:
                rollback.callback(path.unlink, missing_ok=True)
                with handle:
                    handle.write(data)
            saved[digest] = f"assets/{path.name}"
            return saved[digest]

    def replace(match: re.Match) -> str:
        extension = _IMAGE_TYPES.get(match["type"].lower())
        if not extension:
            # 保留未知格式的完整数据，不能用任意 MIME 子类型构造扩展名。
            return match[0]
        data = base64.b64decode(match["data"].replace("\r", "").replace("\n", ""), validate=True)
        relative = store(data, extension)
        if os.name == "nt" and extension in {"wmf", "emf"}:
            # WebView 无法显示 Windows 图元文件。保留原件，并用系统解码器生成 PNG。
            from PIL import Image

            with Image.open(BytesIO(data), formats=["WMF"]) as image:
                if extension == "wmf" and image.width * image.height <= 5_000_000:
                    image.load(dpi=192)
                buffer = BytesIO()
                image.save(buffer, format="PNG")
                relative = store(buffer.getvalue(), "png")
        return match["label"] + relative

    return _IMAGE_URI.sub(replace, content)


def _extract(source: Path) -> str:
    # 只把只读文件流交给对应的本地转换器，不启用网址、云服务或插件。
    from markitdown import StreamInfo
    from markitdown.converters import (
        DocxConverter, HtmlConverter, PdfConverter, PptxConverter, XlsConverter, XlsxConverter,
    )

    class WorkbookConverter(XlsxConverter):
        # MarkItDown 默认跳过工作表图片。通过它的图片接口保留每张表自己的图片。
        def _image_to_html(self, image_stream: BinaryIO, stream_info: StreamInfo, **kwargs: object) -> str:
            mime = escape(stream_info.mimetype or "image/png", quote=True)
            encoded = base64.b64encode(image_stream.read()).decode("ascii")
            return f'<img src="data:{mime};base64,{encoded}">'

    extension = source.suffix.lower()
    converter = {
        ".docx": DocxConverter,
        ".pdf": PdfConverter,
        ".pptx": PptxConverter,
        ".xls": XlsConverter,
        ".xlsx": WorkbookConverter,
        ".htm": HtmlConverter,
        ".html": HtmlConverter,
    }.get(extension)
    if converter is None:
        raise ValueError("请选择 DOCX、PDF、PPTX、XLS、XLSX 或 HTML 文件。")
    info = StreamInfo(extension=extension, filename=source.name)

    def convert(data: BinaryIO) -> str:
        # 默认设置会把图片截成 data:image/png;base64...，之后无法再恢复原始字节。
        return converter().convert(
            data, info, keep_data_uris=True, keep_inline_images_in=["td", "th", "p", "a", "span"]
        ).text_content

    with source.open("rb") as stream:
        try:
            if extension == ".docx":
                from .word_math import convert_docx

                return convert_docx(stream, convert)
            text = convert(stream)
            if extension in {".pdf", ".xls"}:
                from .import_images import pdf_images, xls_images

                return (pdf_images if extension == ".pdf" else xls_images)(stream, text)
            return text
        except ValueError:
            raise
        except Exception as error:
            # 各格式解析库的异常类型不同，统一交给 CLI 输出结构化错误。
            raise ValueError(f"无法解析 {extension} 文件，请检查格式、加密或损坏情况。{error}") from error


def import_markdown(source: Path) -> Path:
    """只读解析原件，独占创建同目录副本并返回实际路径。"""
    if source.is_symlink() or not source.is_file():
        raise ValueError("请选择存在的普通文件，不能使用符号链接。")
    try:
        content = _extract(source)
    except ImportError as error:
        raise ValueError(f"缺少 MarkItDown 转换组件：{error}") from error
    if not content.strip():
        raise ValueError("没有提取到正文。扫描件请先进行文字识别。")

    for index in count():
        suffix = f" ({index})" if index else ""
        output = source.with_name(f"{source.stem}{suffix}.md")
        try:
            # 独占创建，避免并发转换或外部程序在检查后抢先写入同名文件。
            handle = output.open("x", encoding="utf-8", newline="\n")
        except FileExistsError:
            continue
        with ExitStack() as rollback:
            rollback.callback(output.unlink, missing_ok=True)
            with handle:
                handle.write(_save_images(content, output.parent, rollback))
            rollback.pop_all()
        return output
