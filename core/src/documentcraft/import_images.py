"""补充 MarkItDown 只读取文字的 PDF 与旧版 Excel 图片。"""

import base64
from io import BytesIO
import struct
from typing import BinaryIO

from PIL import Image


def _png(image: Image.Image) -> str:
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    data = base64.b64encode(buffer.getvalue()).decode("ascii")
    return f"![](data:image/png;base64,{data})"


def pdf_images(stream: BinaryIO, markdown: str) -> str:
    """按 PDF 页和图像对象顺序导入，保留原有文本提取结果。"""
    import pypdfium2 as pdfium

    stream.seek(0)
    pages = markdown.split("\f")
    appendix = []
    with pdfium.PdfDocument(stream) as document:
        # 表单文本可能不含分页符，不能凭猜测将配图放进错误页面。
        separated = len(pages) == len(document) or (len(pages) == len(document) + 1 and not pages[-1].strip())
        for index, page in enumerate(document):
            images = []
            try:
                for obj in page.get_objects(filter=[pdfium.raw.FPDF_PAGEOBJ_IMAGE]):
                    width, height = obj.get_px_size()
                    if Image.MAX_IMAGE_PIXELS and width * height > Image.MAX_IMAGE_PIXELS:
                        raise ValueError(f"第 {index + 1} 页的图片过大，无法安全解码。")
                    # PIL 可能与 PDFium 共用缓冲区，由缓冲区终结器负责释放。
                    bitmap = obj.get_bitmap()
                    with bitmap.to_pil() as image:
                        images.append(_png(image))
            finally:
                page.close()
            if images:
                group = "\n\n".join(images)
                if separated:
                    pages[index] = pages[index].rstrip() + "\n\n" + group + "\n\n"
                else:
                    appendix.append(f"### 第 {index + 1} 页图片\n\n{group}")
    return "\n\n".join(["\f".join(pages), *appendix])


def _sheet_bitmaps(data: bytes, offset: int) -> list[str]:
    # BIFF 的 IMDATA 包含 8 字节记录头和 DIB。较大位图分散在随后的 CONTINUE 中。
    images = []
    while offset + 4 <= len(data):
        record, size = struct.unpack_from("<HH", data, offset)
        offset += 4
        end = offset + size
        if record == 0x000A:  # EOF
            break
        if record == 0x007F and size >= 8:
            kind, _, length = struct.unpack_from("<HHI", data, offset)
            if kind == 9:  # CF_DIB
                payload = bytearray(data[offset + 8:end])
                while len(payload) < length and end + 4 <= len(data):
                    code, extra = struct.unpack_from("<HH", data, end)
                    if code != 0x003C:
                        break
                    end += 4
                    payload.extend(data[end:end + extra])
                    end += extra
                with Image.open(BytesIO(payload), formats=["DIB"]) as image:
                    images.append(_png(image))
        offset = end
    return images


def xls_images(stream: BinaryIO, markdown: str) -> str:
    """利用 xlrd 定位各工作表的 BIFF 数据，在对应表格后插入位图。"""
    import xlrd

    stream.seek(0)
    with xlrd.open_workbook(file_contents=stream.read(), on_demand=True) as book:
        if not book.on_demand:
            return markdown
        # MarkItDown 的 XLS 转换器按工作表顺序输出二级标题。
        headings = [f"## {name}\n" for name in book.sheet_names()]
        start = len(markdown)
        for title, offset in reversed(list(zip(headings, book._sh_abs_posn))):
            pos = markdown.rfind(title, 0, start)
            if pos < 0:
                raise ValueError("无法定位旧版 Excel 工作表的图片。")
            images = _sheet_bitmaps(book.mem, offset)
            if images:
                markdown = markdown[:start].rstrip() + "\n\n" + "\n\n".join(images) + "\n\n" + markdown[start:]
            start = pos
    return markdown.rstrip()
