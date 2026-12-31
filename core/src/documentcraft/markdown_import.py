"""通过 MarkItDown 将单个本地文件导入为 Markdown。"""

from itertools import count
from pathlib import Path


def _extract(source: Path) -> str:
    # 只把只读文件流交给对应的本地转换器，不启用网址、云服务或插件。
    from markitdown import StreamInfo
    from markitdown.converters import (
        DocxConverter, HtmlConverter, PdfConverter, PptxConverter, XlsConverter, XlsxConverter,
    )

    extension = source.suffix.lower()
    converter = {
        ".docx": DocxConverter,
        ".pdf": PdfConverter,
        ".pptx": PptxConverter,
        ".xls": XlsConverter,
        ".xlsx": XlsxConverter,
        ".htm": HtmlConverter,
        ".html": HtmlConverter,
    }.get(extension)
    if converter is None:
        raise ValueError("请选择 DOCX、PDF、PPTX、XLS、XLSX 或 HTML 文件。")
    info = StreamInfo(extension=extension, filename=source.name)
    with source.open("rb") as stream:
        try:
            if extension == ".docx":
                from .word_math import convert_docx

                return convert_docx(stream, lambda data: converter().convert(data, info).text_content)
            return converter().convert(stream, info).text_content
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
        try:
            with handle:
                handle.write(content)
        except (OSError, UnicodeError):
            output.unlink(missing_ok=True)
            raise
        return output
