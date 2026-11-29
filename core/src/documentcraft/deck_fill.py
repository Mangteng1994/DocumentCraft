"""把整册草稿里的版位说明交给 AI，取回可用的文字内容。

提示词、解析与清洗都放在这一侧：前端只收集版位与落位，不让同一套规则在
TypeScript 与 Python 各写一遍。清洗实现见 `deck_text`，导出侧复用同一份规则。
"""

from __future__ import annotations

import json
from typing import Any

from .ai import AISettings, request_json, stream_chat
from .deck_layout import apply_layout
from .deck_text import clean_block, strip_markup, tidy
from .templates import ConversionError

# 1 磅 = 12700 EMU；下面的容量按「字号即字宽」估算，只作为给模型的提示。
EMU_PER_POINT = 12700.0
TITLE_POINT = 28.0
BODY_POINT = 16.0
LINE_HEIGHT = 1.4
DEFAULT_SLIDE = {"cx": 12192000, "cy": 6858000}

# 可用的块类型；图片在后续阶段接入，这里先不接受。
TEXT_KINDS = ("title", "bullets", "paragraph", "callout", "table")

SLOT_KINDS = TEXT_KINDS + ("image",)
"""版位可以要求的块类型；`image` 由 AI 给出图意、图注，图片本身由用户在界面里选。"""

SYSTEM_PROMPT = """你在为一份演示文稿补全指定版位的内容。只输出一个 JSON 对象，不要写解释、不要用 Markdown。

输出格式：
{"slots": [{"id": "版位 id", "blocks": [{"kind": "title", "text": "标题"}, {"kind": "bullets", "items": ["要点一", "要点二"]}, {"kind": "image", "text": "一句话说清这张图要表达什么", "caption": "图注"}]}]}

版位里 `expect` 含 image 时，用 kind=image 给出一句图意（text）与一句图注（caption），不要给图片路径或链接。

块类型只有五种：
- title：一句话标题，不超过 capacity.titleChars 个字；
- bullets：2 到 capacity.bulletCount 条要点，每条不超过 capacity.bulletChars 个字；
- paragraph：一到两段连续文字，总长不超过 capacity.paragraphChars 个字；
- callout：一句话提示，不超过 30 个字；
- table：{"kind": "table", "header": ["列名"], "rows": [["值"]]}，列数不超过 5。

硬性要求：
1. 只能用给定的版位 id，不能新增、不能改写；一个版位返回 1 到 3 个块，标题在前。
2. 不要写 **、##、- 之类的记号；不要把多条要点塞进一段话。
3. 不要出现「根据您提供的」「以下是示例」「需要更多信息」这类说明性句子，只写能直接放到幻灯片上的内容。
4. 不要编造具体数字、单位名称与结论；信息不足时该版位返回 {"id": "版位 id", "blocks": [], "missing": "缺少什么"}。
5. 回答必须以 { 开头、以 } 结尾。"""

PLAIN_PROMPT = """你在为一份演示文稿补全指定版位的内容。只输出能直接放到幻灯片上的正文：不要 JSON，不要 Markdown 记号，不要「根据您提供的」「以下是示例」这类说明性句子。信息不足时只回复：信息不足。"""


def _text(value: Any, limit: int = 0) -> str:
    """取字符串并去掉首尾空白，超长截断。"""
    if not isinstance(value, str):
        return ""
    stripped = value.strip()
    return stripped[:limit] if limit else stripped


def _page_size(request: dict) -> dict:
    """读页面尺寸，缺失或非法时按 16:9。"""
    size = request.get("pageSize")
    if not isinstance(size, dict):
        return dict(DEFAULT_SLIDE)
    cx = size.get("cx")
    cy = size.get("cy")
    if not isinstance(cx, int) or not isinstance(cy, int) or cx <= 0 or cy <= 0:
        return dict(DEFAULT_SLIDE)
    return {"cx": cx, "cy": cy}


def _frame(value: Any) -> dict | None:
    """把版位矩形读成整数 EMU；不完整就当作没有矩形。"""
    if not isinstance(value, dict):
        return None
    keys = ("x", "y", "cx", "cy")
    if not all(isinstance(value.get(key), (int, float)) for key in keys):
        return None
    return {key: int(value[key]) for key in keys}


def _lines(cx: int, cy: int, point: float) -> tuple[int, int]:
    """估算一行能放几个字、一列能放几行。"""
    emu_per_char = point * EMU_PER_POINT
    per_line = max(1, int(cx // emu_per_char))
    lines = max(1, int(cy // (emu_per_char * LINE_HEIGHT)))
    return per_line, lines


def slot_capacity(frame: dict | None) -> dict:
    """按版位矩形估算版位能容纳多少字，作为给模型的提示。"""
    if frame is None:
        return {"titleChars": 20, "bulletCount": 4, "bulletChars": 24, "paragraphChars": 120}
    title_per_line, title_lines = _lines(frame["cx"], frame["cy"], TITLE_POINT)
    body_per_line, body_lines = _lines(frame["cx"], frame["cy"], BODY_POINT)
    return {
        "titleChars": max(6, min(40, title_per_line * min(2, title_lines))),
        "bulletCount": max(1, min(8, body_lines // 2)),
        "bulletChars": max(6, min(60, body_per_line)),
        "paragraphChars": max(10, min(300, body_per_line * body_lines)),
    }


def _direction(frame: dict | None, page_size: dict) -> str:
    """给模型一个位置提示，便于它按版式长短写内容。"""
    if frame is None:
        return "版位位置未定"
    width_ratio = frame["cx"] / page_size["cx"] if page_size["cx"] else 0
    if width_ratio >= 0.6:
        return "横向宽版位"
    if width_ratio <= 0.25:
        return "竖向窄版位"
    return "常规版位"


def _slots(request: dict) -> list[dict]:
    """读出请求里的版位清单，丢掉标识缺失或重复的项。"""
    raw = request.get("slots")
    if not isinstance(raw, list):
        return []
    page_size = _page_size(request)
    seen: set[str] = set()
    slots: list[dict] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        slot_id = _text(item.get("id"), 80)
        if not slot_id or slot_id in seen:
            continue
        seen.add(slot_id)
        expect = item.get("expect")
        kinds = [str(kind) for kind in expect if str(kind) in SLOT_KINDS] if isinstance(expect, list) else []
        frame = _frame(item.get("frame"))
        slots.append(
            {
                "id": slot_id,
                "instruction": _text(item.get("instruction"), 400),
                "expect": kinds or ["bullets"],
                "position": _text(item.get("position"), 40) or _direction(frame, page_size),
                "capacity": slot_capacity(frame),
                "frame": frame,
            }
        )
    return slots


def _payload(request: dict, slots: list[dict]) -> dict:
    """组装发给模型的载荷，只包含这一页的必要信息。

    版位矩形本身不外发，只发位置提示与容量，模型据此决定写多少内容。
    """
    return {
        "deckTitle": _text(request.get("deckTitle"), 80),
        "pageTitle": _text(request.get("pageTitle"), 80),
        "pageNote": _text(request.get("pageNote"), 200),
        "pageSize": _page_size(request),
        "slots": [
            {
                "id": slot["id"],
                "instruction": slot["instruction"],
                "expect": slot["expect"],
                "position": slot["position"],
                "capacity": slot["capacity"],
            }
            for slot in slots
        ],
    }


def _raw_blocks(answer: object, slots: list[dict]) -> dict[str, list[dict]]:
    """从模型返回里取出每个版位的原始块，只保留请求过的版位。"""
    known = {slot["id"] for slot in slots}
    names = ("slots", "items", "results", "data", "contents", "list")
    entries: list = []
    if isinstance(answer, dict):
        for name in names:
            value = answer.get(name)
            if isinstance(value, list):
                entries = value
                break
        if not entries and all(key in known for key in answer):
            entries = [{"id": key, "blocks": answer[key]} for key in answer]
    elif isinstance(answer, list):
        entries = answer
    grouped: dict[str, list[dict]] = {}
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        slot_id = _text(entry.get("id"))
        if slot_id not in known:
            continue
        blocks = entry.get("blocks")
        if isinstance(blocks, dict):
            blocks = [blocks]
        if not isinstance(blocks, list):
            blocks = [entry] if entry.get("kind") else []
        grouped.setdefault(slot_id, []).extend(item for item in blocks if isinstance(item, dict))
    return grouped


def _loads_json(text: str) -> Any:
    """从回答里截出第一个 JSON 对象（兼容代码围栏与前后说明），失败返回 None。"""
    start = text.find("{")
    end = text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        return json.loads(text[start : end + 1])
    except json.JSONDecodeError:
        return None


def _string_lists(value: Any, depth: int = 0) -> list[list[str]]:
    """收集对象里所有「字符串数组」，用来兜住模型自创的字段名（如 bulletList）。"""
    if depth > 3:
        return []
    if isinstance(value, list):
        if value and all(isinstance(item, str) for item in value):
            return [[str(item) for item in value]]
        found: list[list[str]] = []
        for item in value:
            found.extend(_string_lists(item, depth + 1))
        return found
    if isinstance(value, dict):
        found = []
        for item in value.values():
            found.extend(_string_lists(item, depth + 1))
        return found
    return []


def _answer_blocks(answer: Any, slots: list[dict]) -> dict[str, list[dict]]:
    """把模型返回整理成「版位 -> 原始块」。

    模型常用自己起的字段名（`bulletList` 之类）放一个字符串数组；只有一个版位时
    可以把这类数组当成该版位的内容，多个版位则无法可靠归属，保持空结果让用户重试。
    """
    if not isinstance(answer, (dict, list)):
        return {}
    grouped = _raw_blocks(answer, slots)
    if any(grouped.values()) or len(slots) != 1:
        return grouped
    lists = _string_lists(answer)
    if len(lists) != 1:
        return grouped
    slot = slots[0]
    kind = slot["expect"][0]
    items = [item for item in lists[0] if item.strip()]
    if not items:
        return grouped
    return {slot["id"]: [{"kind": kind, "items": items}]}


def _table(value: Any) -> dict | None:
    """清洗表格块：表头与每个单元格都去记号，列数按最短行对齐。"""
    if not isinstance(value, dict):
        return None
    header = value.get("header")
    rows = value.get("rows")
    if not isinstance(header, list) or not isinstance(rows, list):
        return None
    head = [strip_markup(str(cell)) for cell in header][:6]
    if not head:
        return None
    body: list[list[str]] = []
    for row in rows[:12]:
        if not isinstance(row, list):
            continue
        cells = [strip_markup(str(cell)) for cell in row][: len(head)]
        cells += [""] * (len(head) - len(cells))
        body.append(cells)
    if not body:
        return None
    return {"header": head, "rows": body}


def _block(raw: dict) -> dict | None:
    """把一个原始块整理成界面与导出都能直接用的形状；空块返回 None。"""
    kind = _text(raw.get("kind"), 20) or "paragraph"
    if kind == "image":
        # 图意与图注由 AI 给，图片文件由用户在界面里挑；模型编出来的路径一律不收。
        intent = tidy(strip_markup(str(raw.get("text") or raw.get("intent") or "")))
        caption = tidy(strip_markup(str(raw.get("caption") or "")))
        if not intent and not caption:
            return None
        return {"kind": "image", "text": intent, "caption": caption}
    if kind == "table":
        table = _table(raw.get("table") if isinstance(raw.get("table"), dict) else raw)
        return {"kind": "table", "table": table} if table else None
    if kind not in TEXT_KINDS:
        return None
    items = raw.get("items")
    text = raw.get("text")
    cleaned = clean_block({"kind": kind, "items": items, "text": text})
    if kind == "bullets":
        return {"kind": "bullets", "items": cleaned.items} if cleaned.items else None
    body = cleaned.text or (items[0] if isinstance(items, list) and items else "")
    if kind == "paragraph":
        paragraphs = [line for line in str(body).split("\n") if line.strip()] or [tidy(str(body))]
        paragraphs = [item for item in paragraphs if item]
        return {"kind": "paragraph", "items": paragraphs} if paragraphs else None
    value = tidy(str(body))
    return {"kind": kind, "text": value} if value else None


def _result(grouped: dict[str, list[dict]], slots: list[dict], model: str, page: dict) -> dict:
    """把原始块整理成每个版位的结果，并记录没补上的原因。

    每个版位的块按版位矩形排成互不重叠的子块，带上各自的字号与溢出标记，
    前端据此一版位生成多个元素，不再把标题、要点、结语塞进同一个文本框。
    """
    results: list[dict] = []
    for slot in slots:
        raws = grouped.get(slot["id"], [])
        blocks = [block for block in (_block(raw) for raw in raws) if block]
        placed = apply_layout(slot.get("frame"), page, blocks)
        entry: dict = {"id": slot["id"], "blocks": placed}
        if not blocks:
            entry["reason"] = "AI 对这一版位没有给出可用内容。"
        results.append(entry)
    return {"status": "ok", "model": model, "slots": results}


def _plain_text(settings: AISettings, payload: dict) -> str:
    """JSON 走不通时改要一段纯文本，交给同一套清洗规则处理。"""
    body = json.dumps(payload, ensure_ascii=False)
    chunks = stream_chat(settings, PLAIN_PROMPT, [{"role": "user", "content": body}])
    return "".join(chunks).strip()


def _from_plain_text(text: str, slots: list[dict], model: str, page: dict) -> dict:
    """把纯文本兜底分配到版位：只有一个版位时全部给它，多个版位无法可靠拆分。"""
    if len(slots) > 1:
        raise ConversionError("AI 返回的不是可用的结构化内容，可重试一次。")
    slot = slots[0]
    if "信息不足" in text and len(text) <= 12:
        return {"status": "ok", "model": model, "slots": [{"id": slot["id"], "blocks": [], "reason": "AI 认为信息不足。"}]}
    expect = slot["expect"]
    if "bullets" in expect:
        block = _block({"kind": "bullets", "text": text})
    elif "paragraph" in expect:
        block = _block({"kind": "paragraph", "text": text})
    else:
        block = _block({"kind": expect[0], "text": text})
    blocks = [block] if block else []
    entry: dict = {"id": slot["id"], "blocks": apply_layout(slot.get("frame"), page, blocks)}
    if not blocks:
        entry["reason"] = "AI 对这一版位没有给出可用内容。"
    return {"status": "ok", "model": model, "slots": [entry]}


def fill_page_slots(settings: AISettings, request: dict) -> dict:
    """按版位说明请求 AI 补全，返回清洗后的分块内容。

    request 形状：`{"deckTitle", "pageTitle", "pageNote", "pageSize"{cx,cy}, "slots"[{id,instruction,expect,frame}]}`。
    模型不守 JSON 时按两级兜底：先从重试的原始文本里截出 JSON（模型常把 JSON 包在
    代码围栏或说明里），再退到纯文本按行整理。清洗后为空的块直接丢弃，并在该版位上
    写明原因，界面据此提示用户重试。
    """
    slots = _slots(request)
    if not slots:
        raise ConversionError("这一页没有需要补全的版位。")
    payload = _payload(request, slots)
    page = _page_size(request)
    model = settings.model or settings.provider
    grouped: dict[str, list[dict]] = {}
    try:
        grouped = _answer_blocks(request_json(settings, SYSTEM_PROMPT, payload), slots)
    except ConversionError:
        grouped = {}
    if not any(grouped.values()):
        text = _plain_text(settings, payload)
        grouped = _answer_blocks(_loads_json(text), slots)
        if not any(grouped.values()):
            return _from_plain_text(text, slots, model, page)
    return _result(grouped, slots, model, page)
