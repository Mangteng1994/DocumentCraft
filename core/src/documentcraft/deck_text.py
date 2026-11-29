"""整册 AI 文字的清洗规则：去掉 Markdown/HTML 记号与模型的元话术。

PPTX 不渲染 Markdown，`**技术融合创新**` 会原样显示；模型还常在正文前写
「根据您提供的指令……以下是示例框架」这类解释自己如何作答的句子。本模块是
清洗的唯一实现：入库时（`deck_fill`）清一次，导出前（`deck_book`）再清一次，
两处都用同一套规则。所有函数都是纯函数，便于单测。
"""

import re
from dataclasses import dataclass, field

# 与文字排版无关的控制字符：零宽字符、不间断空格与软连字符。
INVISIBLE = re.compile(r"[\u200b-\u200d\u2060\ufeff\u00ad]")
CODE_FENCE_LINE = re.compile(r"^\s*```.*$", re.MULTILINE)
# 整块围栏代码在幻灯片上没有意义，连内容一起删掉，而不是只删围栏行。
CODE_BLOCK = re.compile(r"```[\s\S]*?```")
INLINE_CODE = re.compile(r"`+([^`]*)`+")
LINE_BREAK_TAG = re.compile(r"<br\s*/?>", re.IGNORECASE)
HTML_TAG = re.compile(r"</?[a-zA-Z][^>]*>")
IMAGE_LINK = re.compile(r"!\[[^\]]*\]\([^)]*\)")
TEXT_LINK = re.compile(r"\[([^\]\n]*)\]\(([^)\n]*)\)")
PAIRED_STARS = re.compile(r"\*\*(.+?)\*\*")
PAIRED_UNDERSCORES = re.compile(r"__(.+?)__")
PAIRED_STRIKES = re.compile(r"~~(.+?)~~")
SOFT_EMPHASIS = re.compile(r"(?<![\w*])\*([^*\n]+)\*(?![\w*])")
SOFT_UNDERSCORE = re.compile(r"(?<![\w_])_([^_\n]+)_(?![\w_])")
HEADING_OR_QUOTE = re.compile(r"^\s*(?:#{1,6}|>)\s*")
LIST_MARKER = re.compile(
    r"^\s*(?:[-*+•·●○▪■◆◇※→✓➢]|\(?\d+[.、)]|（\d+）|[①-⑳]|[一二三四五六七八九十]+[、.]|"
    r"第[一二三四五六七八九十]+[，,、])[\s、.]*"
)
ESCAPED_PUNCTUATION = re.compile(r"\\([!-/:-@\[-`{-~])")
MARKDOWN_TABLE_ROW = re.compile(r"^\s*\|.*\|\s*$")
SENTENCE_END = re.compile(r"(?<=[。！？!?；;\n])")
LABEL_ONLY = re.compile(r"^[^\s。！？!?；;，,：:]{1,12}[：:]\s*$")
# 模型常把「标题：」「要点：」当小标题写在条目前面，去掉标签只留内容。
LABEL_PREFIX = re.compile(r"^(标题|副标题|要点|说明|内容|正文|注释|备注)\s*[：:]\s*")
PLACEHOLDER = re.compile(r"XX+|某某|【[^】]*】|\[待填\]|（具体[^）]*）")

# 元话术：模型在解释自己怎么回答。按句判定，命中的句子整句删除。
META_REQUEST = ("根据您提供", "根据你提供", "根据您给出", "根据你给出", "您提供的", "你提供的",
                "根据您的需求", "根据你的需求", "根据您的要求", "根据你的要求", "按照您的需求", "按照你的需求",
                "基于您的需求", "基于你的需求")
META_TOPIC = ("json", "JSON", "指令", "要求", "提示", "输入")
META_EXAMPLE = ("以下是", "以下为", "如下", "下面")
META_EXAMPLE_TOPIC = ("示例", "框架", "模板", "参考", "建议", "通用", "符合要求", "说明内容")
META_MISSING = ("需要更多信息", "需要更多背景", "需要更多细节", "请提供", "无法准确", "无法精准", "无法确定")
META_SELF = ("作为一个", "作为AI", "作为人工智能", "作为语言模型", "作为助手")
META_POLITE = ("希望以上", "希望这些", "希望对您", "有所帮助", "如有需要", "如有其他", "仅供参考", "您可以根据",
               "如需调整", "如需补充", "欢迎告知", "欢迎随时", "欢迎告诉我", "可以告诉我", "请告诉我", "随时告诉", "可以随时调整")
META_STRONG = ("通用场景", "一般情况下", "通用示例", "示例框架", "通用框架")
# 模型常以「我为您整理了…」「为您提供如下」开头，或对排版本身发议论。
META_SELF_OFFER = ("我为您", "为您整理", "为您提供", "为您梳理", "整理如下", "梳理如下")
META_LAYOUT = ("版式建议", "布局建议", "排版建议", "设计调性", "视觉重心", "卡片式布局", "横向三栏",
               "示意图建议", "图示建议", "图形建议", "结构建议")
# 只由横线、星号、下划线等组成的分隔行，幻灯片上没有任何意义。
SEPARATOR_LINE = re.compile(r"^[-—–_=*~·\s]{2,}$")


@dataclass
class CleanedBlock:
    """清洗后的一个内容块。"""

    kind: str
    text: str = ""
    items: list[str] = field(default_factory=list)
    dropped: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    reason: str = ""

    @property
    def empty(self) -> bool:
        return not self.text.strip() and not any(item.strip() for item in self.items)


def normalize(text: str) -> str:
    """统一换行、去掉不可见字符与多余空白（规则 R1）。"""
    cleaned = str(text).replace("\r\n", "\n").replace("\r", "\n")
    cleaned = INVISIBLE.sub("", cleaned).replace("\u00a0", " ")
    cleaned = re.sub(r"[ \t]{2,}", " ", cleaned)
    return "\n".join(line.rstrip() for line in cleaned.split("\n"))


def strip_markup(text: str, *, list_item: bool = False) -> str:
    """去掉 Markdown/HTML 记号与转义，返回纯文本；幂等。

    `list_item` 为真时再去掉行首的项目符号与编号（要点类内容使用）。
    """
    cleaned = normalize(text)
    cleaned = CODE_BLOCK.sub("", cleaned)
    cleaned = CODE_FENCE_LINE.sub("", cleaned)
    cleaned = LINE_BREAK_TAG.sub("\n", cleaned)
    cleaned = INLINE_CODE.sub(r"\1", cleaned)
    cleaned = HTML_TAG.sub("", cleaned)
    cleaned = IMAGE_LINK.sub("", cleaned)
    cleaned = TEXT_LINK.sub(r"\1", cleaned)
    cleaned = PAIRED_STARS.sub(r"\1", cleaned)
    cleaned = PAIRED_UNDERSCORES.sub(r"\1", cleaned)
    cleaned = PAIRED_STRIKES.sub(r"\1", cleaned)
    cleaned = SOFT_EMPHASIS.sub(r"\1", cleaned)
    cleaned = SOFT_UNDERSCORE.sub(r"\1", cleaned)
    cleaned = _drop_stray_stars(cleaned)
    cleaned = ESCAPED_PUNCTUATION.sub(r"\1", cleaned)
    lines = []
    for line in cleaned.split("\n"):
        stripped = line.strip()
        # 分隔行与表格行要在去掉列表记号之前判断，否则「--」会先被削成一个「-」。
        if SEPARATOR_LINE.match(stripped) or MARKDOWN_TABLE_ROW.match(stripped):
            continue
        line = HEADING_OR_QUOTE.sub("", stripped)
        if list_item:
            line = LIST_MARKER.sub("", line)
        lines.append(line.strip())
    return _join_lines(lines)


def _drop_stray_stars(text: str) -> str:
    """删掉孤立的星号，但保留 `2*3` 这类算式里的乘号（规则 R6）。"""

    def keep_or_drop(match: re.Match[str]) -> str:
        before = text[match.start() - 1] if match.start() else ""
        after = text[match.end()] if match.end() < len(text) else ""
        return "*" if before.isdigit() and after.isdigit() else ""

    return re.sub(r"\*+", keep_or_drop, text)


def _join_lines(lines: list[str]) -> str:
    """把断开的行合并（规则 R12、R13）。

    只有标签并以冒号结尾的行与下一行合并；上一行不是句末标点结尾时也合并，
    中文直接相连，拉丁字符之间补一个空格。
    """
    merged: list[str] = []
    for line in lines:
        if not line:
            merged.append("")
            continue
        if merged and merged[-1] and not merged[-1].endswith(("。", "！", "？", "；", "：", "…")):
            previous = merged[-1]
            if LINE_START_MARKER.match(line):
                merged.append(line)
                continue
            joiner = "" if _is_cjk(previous[-1]) or _is_cjk(line[0]) else " "
            merged[-1] = f"{previous}{joiner}{line}"
            continue
        if merged and merged[-1] and LABEL_ONLY.match(merged[-1]):
            merged[-1] = f"{merged[-1]}{line}"
            continue
        merged.append(line)
    return "\n".join(merged).strip()


LINE_START_MARKER = re.compile(r"^[-*+•·●○▪■◆◇※→✓➢]|^\(?\d+[.、)]")


def _is_cjk(char: str) -> bool:
    return bool(char) and "\u2e80" <= char <= "\u9fff" or "\uff00" <= char <= "\uffef"


def meta_sentences(text: str) -> tuple[str, list[str]]:
    """按句切分，返回（正文, 被判定为元话术的句子）。"""
    kept: list[str] = []
    dropped: list[str] = []
    for sentence in SENTENCE_END.split(text):
        if not sentence.strip():
            continue
        if is_meta_sentence(sentence):
            dropped.append(sentence.strip())
        else:
            kept.append(sentence)
    return "".join(kept), dropped


# 括号里给排版/画图提建议的整句也属于「说明这个请求怎么满足」，同样不能上版。
SUGGESTION_BRACKET = ("建议", "标注", "布局", "排版", "示意", "箭头")


def is_meta_sentence(sentence: str) -> bool:
    """判断一句话是不是模型在解释自己怎么回答，而不是幻灯片内容。"""
    text = sentence.strip()
    if not text:
        return False
    # 「（示意图建议：左侧用箭头标注…）」这类整句包在括号里的排版/画图指导。
    if text.startswith(("（", "(")) and text.endswith(("）", ")")) and any(
        word in text for word in SUGGESTION_BRACKET
    ):
        return True
    if any(hint in text for hint in META_STRONG):
        return True
    if any(piece in text for piece in META_SELF_OFFER):
        return True
    if any(piece in text for piece in META_LAYOUT):
        return True
    if any(piece in text for piece in META_SELF) or any(piece in text for piece in META_MISSING):
        return True
    if any(piece in text for piece in META_POLITE):
        return True
    request = any(piece in text for piece in META_REQUEST) or any(
        piece in text for piece in META_TOPIC
    )
    if request and any(piece in text for piece in ("生成", "补全", "填写", "回答", "输出")):
        return True
    example = any(piece in text for piece in META_EXAMPLE)
    if example and any(piece in text for piece in META_EXAMPLE_TOPIC):
        return True
    return False


def placeholders(text: str) -> list[str]:
    """列出文本里的占位词，供界面与导出给出警告（规则 R16）。"""
    return [match.group(0) for match in PLACEHOLDER.finditer(text)]


def truncate(text: str, budget: int) -> tuple[str, bool]:
    """按句截断到预算字数内，不在句中切断（规则 R17）。"""
    if budget <= 0 or len(text) <= budget:
        return text, False
    kept = ""
    for sentence in SENTENCE_END.split(text):
        if len(kept) + len(sentence) > budget:
            break
        kept += sentence
    if kept.strip():
        return kept.strip(), True
    cut = text[:budget]
    for separator in ("，", "、", ",", " "):
        index = cut.rfind(separator)
        if index > budget // 2:
            return cut[:index].strip(), True
    return cut.strip(), True


def tidy(text: str, *, drop_period: bool = False) -> str:
    """去掉行首的孤立标点与行尾多余空白（规则 R18）。"""
    cleaned = text.strip().lstrip("：:，,、。")
    if drop_period:
        cleaned = cleaned.rstrip("。")
    return cleaned.strip()


def split_paragraphs(text: str) -> list[str]:
    """段落块按空行拆段（规则 R14）。"""
    return [item.strip() for item in re.split(r"\n\s*\n", text) if item.strip()]


def clean_block(block: dict) -> CleanedBlock:
    """清洗一个 AI 内容块，返回干净文本与丢弃记录。

    block 形状：`{"kind": "title|bullets|paragraph|callout", "text": "...", "items": [...]}`。
    表格块由导出与界面各自结构化处理，这里不拆。
    """
    kind = str(block.get("kind") or "paragraph")
    raw_items = block.get("items")
    raw_text = block.get("text")
    cleaned = CleanedBlock(kind=kind)
    pieces = [str(item) for item in raw_items] if isinstance(raw_items, list) else []
    if not pieces and isinstance(raw_text, str):
        # 要点类内容按行拆条；成段文字按空行拆段。
        if kind == "bullets":
            pieces = [line for line in raw_text.splitlines() if line.strip()]
        else:
            pieces = split_paragraphs(raw_text) if kind == "paragraph" else [raw_text]
    results: list[str] = []
    for piece in pieces:
        text = strip_markup(piece, list_item=kind == "bullets")
        text, dropped = meta_sentences(text)
        cleaned.dropped.extend(dropped)
        text = tidy(text, drop_period=kind == "bullets")
        if not text:
            continue
        # 「要点：」「说明：」这类只有标签的行是模型在分段，不是幻灯片内容。
        if kind == "bullets" and LABEL_ONLY.match(text):
            continue
        if kind == "bullets":
            text = LABEL_PREFIX.sub("", text)
            if not text:
                continue
        found = placeholders(text)
        if found:
            cleaned.warnings.append(f"含有占位词：{'、'.join(sorted(set(found)))}")
        results.append(text)
    if kind == "bullets":
        cleaned.items = [item for item in results if item]
        if not cleaned.items:
            cleaned.reason = "meta-example" if cleaned.dropped else "empty"
    else:
        cleaned.text = "\n".join(results)
        if not cleaned.text:
            cleaned.reason = "meta-example" if cleaned.dropped else "empty"
    return cleaned
