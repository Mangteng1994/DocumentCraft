"""测量 deck-preview 的端到端耗时，对比「直接打开源稿」与「单页迷你稿」两条路径。

调用的是真正的 sidecar 命令（`docflow deck-preview`），所以测到的是用户点击一页后
从进程启动、读取素材、驱动演示软件导出到拿到 PNG 的总时间。

用法（仓库根目录）：
    .venv\\Scripts\\python.exe core\\tools\\measure_deck_preview.py --source <pptx> --slides 256,288,324

结果写入 out/measure/deck-preview-<时间>.json，并打印一张对照表。
本工具只读源稿。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import statistics
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def sidecar_executable() -> Path:
    """定位随虚拟环境安装的 docflow 入口。"""
    candidate = Path(sys.executable).with_name("docflow.exe" if sys.platform == "win32" else "docflow")
    if candidate.is_file():
        return candidate
    raise SystemExit(f"找不到 sidecar 入口：{candidate}，请先执行 pip install -e core")


def run_once(executable: Path, source: Path, slide_id: int, engine: str) -> dict:
    """跑一次 deck-preview，返回耗时、图像指纹与告警。"""
    command = [
        str(executable),
        "deck-preview",
        "--source",
        str(source),
        "--slide-id",
        str(slide_id),
        "--engine",
        engine,
    ]
    started = time.perf_counter()
    finished = subprocess.run(command, capture_output=True, text=True, encoding="utf-8")
    elapsed = time.perf_counter() - started
    if finished.returncode != 0:
        return {
            "seconds": round(elapsed, 3),
            "png_sha256": None,
            "warning": "",
            "error": finished.stderr.strip()[-400:] or finished.stdout.strip()[-400:],
        }
    lines = [line for line in finished.stdout.splitlines() if line.strip()]
    final = json.loads(lines[-1])
    png = final.get("png")
    digest = hashlib.sha256(png.encode("ascii")).hexdigest()[:16] if png else None
    return {
        "seconds": round(elapsed, 3),
        "png_sha256": digest,
        "image_bytes": len(png) if png else 0,
        "warning": final.get("warning", ""),
        "error": "",
    }


def measure(source: Path, numbers: list[int], engines: list[str], repeat: int) -> dict:
    executable = sidecar_executable()
    rows = []
    for number in numbers:
        for engine in engines:
            runs = [run_once(executable, source, number, engine) for _ in range(repeat)]
            seconds = [run["seconds"] for run in runs]
            digests = {run["png_sha256"] for run in runs}
            row = {
                "slide_id": number,
                "engine": engine,
                "runs": runs,
                "seconds_median": round(statistics.median(seconds), 3),
                "seconds_min": min(seconds),
                "unique_images": len(digests),
                "png_sha256": sorted(item for item in digests if item),
                "warnings": sorted({run["warning"] for run in runs if run["warning"]}),
                "errors": sorted({run["error"] for run in runs if run["error"]}),
            }
            rows.append(row)
            print(
                f"第 {number} 页 {engine:<7} 中位 {row['seconds_median']:.2f}s "
                f"最快 {row['seconds_min']:.2f}s 图像 {row['png_sha256']}",
                flush=True,
            )
    return {
        "measured_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": str(source),
        "source_bytes": source.stat().st_size,
        "repeat": repeat,
        "rows": rows,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="对比单页预览两条实现路径的端到端耗时")
    parser.add_argument("--source", required=True, help="源 PPTX 路径")
    parser.add_argument("--slides", required=True, help="逗号分隔的幻灯片稳定 ID")
    parser.add_argument("--engine", choices=("both", "cached", "legacy"), default="both")
    parser.add_argument("--repeat", type=int, default=2, help="每种组合跑几次")
    parser.add_argument("--out", default=str(ROOT / "out" / "measure"), help="输出目录")
    arguments = parser.parse_args()
    source = Path(arguments.source).resolve(strict=True)
    numbers = [int(item) for item in arguments.slides.split(",") if item.strip()]
    engines = ["legacy", "cached"] if arguments.engine == "both" else [arguments.engine]
    report = measure(source, numbers, engines, arguments.repeat)
    directory = Path(arguments.out)
    directory.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    destination = directory / f"deck-preview-{stamp}.json"
    destination.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"报告已写入 {destination}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
