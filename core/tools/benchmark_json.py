"""按整段、包围说明和尾逗号三种输入测量模型响应解析。"""
import json
from statistics import median
from time import perf_counter

from documentcraft.ai import _load_json_object


def measure(count: int) -> None:
    """只测试本地解析，不启用模型或传输数据。"""
    expected = {"cards": [{"id": i, "text": f"测点{i}"} for i in range(count)]}
    valid = json.dumps(expected, ensure_ascii=False)
    for name, data in [
        ("valid", valid),
        ("wrapped", "结果\n" + valid + "\n结束"),
        ("repair", valid[:-1] + ",}"),
    ]:
        samples = []
        for _ in range(5):
            start = perf_counter()
            parsed = _load_json_object(data)
            samples.append(round((perf_counter() - start) * 1000, 4))
            assert parsed == expected
        print(count, name, len(data), samples, "median_ms", median(samples), flush=True)


if __name__ == "__main__":
    for size in [10, 500, 5000]:
        measure(size)
