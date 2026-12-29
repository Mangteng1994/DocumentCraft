"""端到端测量完整 DOCX 导出，重新读取并核对正文、公式、批注和图片。"""
from hashlib import sha256
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
from time import perf_counter

from docx import Document
from documentcraft.converter import convert
from documentcraft.review_notes import ReviewNote


def measure(folder: Path, count: int, interval: int) -> None:
    """样本准备与输出核对均不计时。"""
    source = folder / "report.md"
    output = folder / "report.docx"
    template = Path("editor/resources/builtin-template.docx")
    blocks = []
    notes = []
    labels = []
    (folder / "figure.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"><circle r="5"/></svg>',encoding="utf8")
    for i in range(count):
        if i % 50 == 0:
            notes.append(ReviewNote(len(blocks), 0, "正文", str(i)))
        blocks.append(f"正文第{i}段")
        if interval and i % interval == 0:
            labels.append(str(i+1))
            blocks.extend([r"$$x^2 + y^2 = z^2\tag{" + labels[-1] + "}$$","![](figure.svg)"])
    source.write_text("\n\n".join(blocks), encoding="utf8")
    revision = sha256(source.read_bytes()).hexdigest()
    samples = []
    for _ in range(5):
        start = perf_counter()
        convert(source,template,output,mode="style",overwrite=True,notes=tuple(notes),source_revision=revision)
        samples.append(round(1000*(perf_counter()-start),2))
        doc = Document(output)
        texts = [p.text for p in doc.paragraphs]
        assert [s for s in texts if s.startswith("正文")] == [f"正文第{i}段" for i in range(count)]
        assert [c.text for c in doc.comments] == [n.body for n in notes]
        assert len(doc.element.body.xpath(".//m:oMath")) == len(labels) == len(doc.inline_shapes)
        assert [s.strip() for s in texts if s.strip().startswith("(")] == ["("+l+")" for l in labels]
    print(count,interval,samples,"median_ms",median(samples),flush=True)


if __name__ == "__main__":
    with TemporaryDirectory() as temp:
        for args in [(100,0),(5000,0),(5000,100)]:
            measure(Path(temp),*args)
