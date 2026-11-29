"""测量单页迷你稿的收益与保真度：装配耗时、体积、渲染耗时、逐像素差异。

每次渲染都在独立子进程里跑：演示软件的 COM 实例在长进程里容易残留状态，
上一次打开大稿的实例会拖慢甚至弄坏下一次导出。

用法（仓库根目录）：
    .venv\\Scripts\\python.exe core\\tools\\compare_minideck_render.py --source <pptx> --slides 256,258,326

结果写到 `out/measure/minideck/`：每页一份迷你稿、源页图、迷你稿图，以及 report.json。
本脚本只读源稿，写入目录固定为 out/measure，符合仓库「构建产物只进 out/」的约定。
"""

from __future__ import annotations

import argparse
import base64
import json
import subprocess
import sys
import time
from pathlib import Path

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "core" / "src"))

from documentcraft.deck_minideck import build_minideck, validate_minideck  # noqa: E402
from documentcraft.deck_preview import PREVIEW_EDGE, _read_slide, _render_slide  # noqa: E402

DIFFERENT_CHANNEL = 16
RENDER_TIMEOUT_SECONDS = 180


def render_in_child(source: Path, slide_id: int, number: int, destination: Path) -> dict:
    """在独立进程里导出一页，返回耗时与退出信息。"""
    started = time.perf_counter()
    command = [
        sys.executable,
        "-u",
        str(Path(__file__).resolve()),
        "--render",
        str(source),
        "--slide-id",
        str(slide_id),
        "--number",
        str(number),
        "--output",
        str(destination),
    ]
    try:
        finished = subprocess.run(command, capture_output=True, text=True, timeout=RENDER_TIMEOUT_SECONDS)
    except subprocess.TimeoutExpired:
        return {"seconds": round(time.perf_counter() - started, 3), "image": None, "warning": "渲染超时"}
    elapsed = time.perf_counter() - started
    if finished.returncode != 0:
        return {"seconds": round(elapsed, 3), "image": None, "warning": finished.stderr.strip()[-400:]}
    image_path = str(destination) if destination.exists() else None
    return {
        "seconds": round(elapsed, 3),
        "image": image_path,
        "warning": finished.stdout.strip()[-400:],
    }


def render_part(arguments: argparse.Namespace) -> int:
    """子进程入口：按预览参数导出单页，成功时把 base64 写到 --output。"""
    source = Path(arguments.render).resolve(strict=True)
    slide = _read_slide(source, arguments.slide_id)
    if arguments.number is not None:
        slide = dict(slide, number=arguments.number)
    image_b64, warning = _render_slide(source, slide)
    if not image_b64:
        print(warning)
        return 2
    Path(arguments.output).write_bytes(base64.b64decode(image_b64))
    if warning:
        print(warning)
    return 0


def load(path: str) -> Image.Image:
    with Image.open(path) as image:
        return image.convert("RGB")


def difference(reference: Image.Image, candidate: Image.Image) -> dict:
    """比较两页图：尺寸、平均通道差、明显不同的像素占比、差异范围。"""
    delta = ImageChops.difference(reference, candidate)
    histogram = delta.convert("L").histogram()
    total = reference.width * reference.height
    mean = sum(index * count for index, count in enumerate(histogram)) / total
    ratio = sum(histogram[DIFFERENT_CHANNEL:]) / total
    box = delta.convert("L").point(lambda value: 255 if value >= DIFFERENT_CHANNEL else 0).getbbox()
    return {
        "size_equal": reference.size == candidate.size,
        "mean_channel_delta": round(mean, 3),
        "different_pixel_ratio": round(ratio, 6),
        "difference_box": list(box) if box else None,
    }


def measure(source: Path, numbers: list[int], work: Path) -> dict:
    """对每张指定页做一次「源稿 vs 迷你稿」的完整对比。"""
    pages = []
    for number in numbers:
        slide = _read_slide(source, number)
        stem = f"slide{number:02d}"
        minideck = work / f"{stem}-minideck.pptx"
        started = time.perf_counter()
        artifact = build_minideck(source, number, minideck)
        build_seconds = time.perf_counter() - started
        problems = validate_minideck(minideck)
        source_render = render_in_child(source, number, slide["number"], work / f"{stem}-source.png")
        minideck_render = render_in_child(minideck, number, 1, work / f"{stem}-minideck.png")
        comparison = None
        if source_render["image"] and minideck_render["image"]:
            comparison = difference(load(source_render["image"]), load(minideck_render["image"]))
        page = {
            "slide_id": number,
            "slide_part": artifact.slide_part,
            "minideck_bytes": artifact.size,
            "minideck_parts": artifact.parts,
            "largest_parts": [list(item) for item in artifact.largest],
            "build_seconds": round(build_seconds, 3),
            "validate_problems": problems,
            "source_render_seconds": source_render["seconds"],
            "minideck_render_seconds": minideck_render["seconds"],
            "source_warning": "" if source_render["image"] else source_render["warning"],
            "minideck_warning": "" if minideck_render["image"] else minideck_render["warning"],
            "comparison": comparison,
        }
        pages.append(page)
        print(
            f"第 {number} 页：迷你稿 {artifact.size / 1024:.0f} KB / {artifact.parts} 部件，"
            f"装配 {build_seconds:.2f}s，源稿渲染 {source_render['seconds']:.2f}s，"
            f"迷你稿渲染 {minideck_render['seconds']:.2f}s，差异 {comparison}",
            flush=True,
        )
    return {
        "source": str(source),
        "source_bytes": source.stat().st_size,
        "preview_edge": PREVIEW_EDGE,
        "pages": pages,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="对比源稿与单页迷你稿的预览收益与保真度")
    parser.add_argument("--source", help="源 PPTX 路径")
    parser.add_argument("--slides", help="逗号分隔的幻灯片稳定 ID")
    parser.add_argument("--out", default=str(ROOT / "out" / "measure" / "minideck"), help="输出目录")
    parser.add_argument("--render", help="内部使用：只渲染这一份文件")
    parser.add_argument("--slide-id", type=int, help="内部使用：稳定幻灯片 ID")
    parser.add_argument("--number", type=int, help="内部使用：演示软件中的页码")
    parser.add_argument("--output", help="内部使用：PNG 输出路径")
    arguments = parser.parse_args()
    if arguments.render:
        if arguments.slide_id is None or not arguments.output:
            parser.error("--render 需要 --slide-id 与 --output")
        return render_part(arguments)
    if not arguments.source or not arguments.slides:
        parser.error("需要 --source 与 --slides")
    source = Path(arguments.source).resolve(strict=True)
    numbers = [int(item) for item in arguments.slides.split(",") if item.strip()]
    work = Path(arguments.out)
    work.mkdir(parents=True, exist_ok=True)
    report = measure(source, numbers, work)
    (work / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"报告已写入 {work / 'report.json'}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
