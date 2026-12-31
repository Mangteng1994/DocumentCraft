"""Windows CD 的跨任务校验和 GitHub Release 交付入口。仅使用 Python 3.12 标准库。"""

import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import tomllib
from urllib.request import urlopen
from xml.etree import ElementTree
from zipfile import ZipFile

REPO = "Mangteng1994/DocumentCraft"
BASE = f"https://github.com/{REPO}/releases"
ROOT = Path(__file__).resolve().parents[2]
TAURI = ROOT / "editor/src-tauri"
RELEASE = Path("out/release")
CANDIDATE = RELEASE / "candidate"
SIGNED = RELEASE / "signed"
BUILD = TAURI / "target/release"
BUNDLE = BUILD / "bundle/nsis"
VERSION = json.loads((TAURI / "tauri.conf.json").read_bytes())["version"]
TAG = f"v{VERSION}"
EXE = f"DocumentCraft_{VERSION}_x64-setup.exe"
CHECKSUMS = "SHA256SUMS"
RECEIPT = f"receipt-{VERSION}.json"
VERIFIED = f"verified-{VERSION}.json"


def _require(ok: bool, message: str) -> None:
    if not ok:
        raise RuntimeError(message)


def _run(*args: str) -> str:
    return subprocess.check_output(args).decode("utf-8").strip()


def _read(path: Path) -> dict:
    return json.loads(path.read_bytes())


def _sha(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _output(key: str, value: str) -> None:
    with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as stream:
        print(f"{key}={value}", file=stream)


def _summary(message: str) -> None:
    """把审批和复核所需的摘要放在 Actions 运行页，避免在日志里查找。"""
    with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a", encoding="utf-8") as stream:
        print(message, file=stream)


def _semver(tag: str) -> tuple[int, ...]:
    _require(bool(re.fullmatch(r"v(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", tag)), f"非正式版本 {tag}")
    return tuple(map(int, tag[1:].split(".")))


def _remote() -> None:
    """核对远程标签和线上版本，防止排队期间改指或回退。"""
    _require(os.environ["GITHUB_REPOSITORY"] == REPO, "发布仓库不符")
    _require(os.environ["GITHUB_REF"] == f"refs/tags/{TAG}", "标签与桌面版本不符")
    prefix = f"repos/{REPO}"
    obj = json.loads(_run("gh", "api", f"{prefix}/git/ref/tags/{TAG}"))["object"]
    if obj["type"] == "tag":
        obj = json.loads(_run("gh", "api", f"{prefix}/git/tags/{obj['sha']}"))["object"]
    _require(obj["type"] == "commit" and obj["sha"] == os.environ["GITHUB_SHA"], "标签已改指")
    latest = json.loads(_run("gh", "api", f"{prefix}/releases/latest"))
    _require(_semver(TAG) > _semver(latest["tag_name"]), "版本必须高于当前正式版本")


def _preflight() -> None:
    """检查打包版本、工作树、分支和更新入口，不自动改动任何版本号。"""
    _semver(TAG)
    npm = _read(Path("editor/package-lock.json"))
    lock = tomllib.loads((TAURI / "Cargo.lock").read_text(encoding="utf-8"))
    name = "documentcraft-editor"
    cargo = tomllib.loads((TAURI / "Cargo.toml").read_text(encoding="utf-8"))
    crate, = [p for p in lock["package"] if p["name"] == name]
    versions = [npm["version"], npm["packages"][""]["version"], _read(Path("editor/package.json"))["version"],
                cargo["package"]["version"], crate["version"]]
    _require(set(versions) == {VERSION}, f"桌面版本或锁文件不一致 {versions}")
    updater = _read(TAURI / "tauri.conf.json")["plugins"]["updater"]
    _require(updater["endpoints"] == [f"{BASE}/latest/download/latest.json"], "更新地址不匹配")
    _require(_run("git", "rev-parse", "HEAD") == os.environ["GITHUB_SHA"], "非本次提交")
    subprocess.run(["git", "merge-base", "--is-ancestor", "HEAD", "origin/main"], check=True)
    if os.environ["GITHUB_EVENT_NAME"] == "push":
        _remote()
    else:
        _require(os.environ["GITHUB_REF"] == "refs/heads/main", "仅允许在 main 生成试用包")
    print(f"{TAG} @ {os.environ['GITHUB_SHA']}")


def _verify_receipt(path: Path, installer: Path) -> dict:
    receipt = _read(path)
    _require(receipt["commit"] == os.environ["GITHUB_SHA"] and receipt["dirty"] is False, "构建工作树不匹配")
    _require(receipt["version"] == VERSION, "构建版本不符")
    files = {
        "installerSHA256": installer,
        "rustLockSHA256": TAURI / "Cargo.lock",
        "nodeLockSHA256": Path("editor/package-lock.json"),
        "templateSHA256": Path("editor/resources/builtin-template.docx"),
    }
    for field, file in files.items():
        _require(receipt[field].lower() == _sha(file), f"构建记录不符 {file}")
    return receipt


def _checksums(folder: Path, create: bool = False) -> None:
    """任务之间独立传递清单摘要，不能只信任随包下载的校验文件。"""
    manifest = folder / CHECKSUMS
    # 在 Windows 生成的清单也在 Linux 上逐字节复核，显式按文件名排序。
    files = sorted(folder.iterdir(), key=lambda path: path.name)
    data = "".join(f"{_sha(p)}  {p.name}\n" for p in files if p != manifest)
    if create:
        manifest.write_bytes(data.encode("utf-8"))
        _output("digest", _sha(manifest))
    else:
        _require(_sha(manifest) == os.environ["EXPECTED_DIGEST"], "文件清单被替换")
        _require(data.encode("utf-8") == manifest.read_bytes(), "交付文件与清单不符")


def _nsis_editor_sha(binary: bytes) -> str:
    """Tauri 在打包时将唯一的安装类型改为 NSS，完成后恢复构建目录里的原文件。"""
    marker = b"__TAURI_BUNDLE_TYPE_VAR_"
    _require(binary.count(marker) == 1, "编辑器安装类型标记缺失或不唯一")
    expected = binary.replace(marker + b"UNK", marker + b"NSS", 1)
    _require(marker + b"NSS" in expected, "编辑器安装类型不是 NSIS")
    return hashlib.sha256(expected).hexdigest()


def _inspect() -> None:
    """从 NSIS 内取出真正交付的资源和程序，使用内置 Pandoc 转换合成编号公式。"""
    installer = BUNDLE / EXE
    record = RELEASE / f"candidate-{VERSION}.json"
    receipt = _verify_receipt(record, installer)
    unpack = RELEASE / "unpacked"
    unpack.mkdir()
    subprocess.run(["7z", "x", str(installer), f"-o{unpack}", "-y"], check=True)
    editor, = unpack.rglob("documentcraft-editor.exe")
    sidecar = editor.with_name("DocumentCraft-cli.exe")
    template = editor.with_name("builtin-template.docx")
    expected = _nsis_editor_sha((BUILD / editor.name).read_bytes())
    actual = _sha(editor)
    _require(actual == expected, f"安装包中的编辑器不匹配，预期 {expected}，实际 {actual}")
    receipt["editorSHA256"] = actual.upper()
    record.write_text(json.dumps(receipt, indent=2), encoding="ascii")
    _require(_sha(sidecar) == receipt["sidecarSHA256"].lower(), "安装包中的转换组件不匹配")
    _require(_sha(template) == receipt["templateSHA256"].lower(), "安装包中的模板不匹配")
    sample = RELEASE / "sample.md"
    output = RELEASE / "sample.docx"
    picture = RELEASE / "probe.png"
    picture.write_bytes(base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAABgAAAAQCAIAAACDRijCAAAAI0lEQVR4nGNkYPjPQA3ARBVTGEYNIgaMBjZhMBpGhMHgCyMA1j8BH9wczesAAAAASUVORK5CYII="
    ))
    sample.write_text("DocumentCraft\n\n![](probe.png)\n\nAfterImage\n\n$$x^2+y^2=z^2\\tag{5-4}$$\n", encoding="utf-8")
    result = subprocess.run([str(sidecar), "md-to-word", "--input", str(sample.resolve()), "--output", str(output.resolve()),
                             "--template", str(template.resolve()), "--template-mode", "style"],
                            check=True, timeout=180, stdout=subprocess.PIPE, encoding="utf-8")
    _require(result.stdout.startswith("已生成"), "转换组件未返回 UTF-8 成功提示")
    with ZipFile(output) as docx:
        body = ElementTree.fromstring(docx.read("word/document.xml"))
    text = "".join(body.itertext())
    _require(len(body.findall(".//{*}oMath")) == 1 and "(5-4)" in text and "DocumentCraft" in text, "转换结果不完整")
    # 使用解包后的组件回读原生公式，同时验证同名 Markdown 不被覆盖。
    original = _sha(sample)
    imported = subprocess.run([str(sidecar), "to-markdown", "--source", str(output.resolve())],
                              check=True, timeout=180, stdout=subprocess.PIPE, encoding="utf-8")
    converted = Path(json.loads(imported.stdout.splitlines()[-1])["output"])
    _require(converted == sample.resolve().with_name("sample (1).md") and _sha(sample) == original,
             "导入没有保护同名文件")
    markdown = "".join(converted.read_text(encoding="utf-8").split())
    _require("DocumentCraft" in markdown and "x^{2}+y^{2}=z^{2}" in markdown, "安装包回读 Word 公式失败")
    image = re.search(r"DocumentCraft!\[[^\]]*\]\((assets/image-[a-f0-9]+\.png)\)AfterImage", markdown)
    _require(image is not None and _sha(converted.parent / image[1]) == _sha(picture), "安装包回读 Word 图片位置或内容不符")
    CANDIDATE.mkdir()
    for path in [installer, record, RELEASE / "FFmpeg.txt"]:
        shutil.copyfile(path, CANDIDATE / path.name)
    _checksums(CANDIDATE, create=True)
    _summary(f"### Windows x64 候选包 {TAG}\n\n提交 `{receipt['commit']}`\n\n"
             f"安装包 `{EXE}`\n\nSHA-256 `{receipt['installerSHA256']}`\n\n"
             "安装包资源哈希、编号公式导出、Word 图文顺序、图片哈希、公式回读和重名保护已核对。")


def _prepare() -> None:
    """签名之前重新确认标签，复核候选包后仅复制文件，不再构建。"""
    _remote()
    _checksums(CANDIDATE)
    _verify_receipt(CANDIDATE / f"candidate-{VERSION}.json", CANDIDATE / EXE)
    BUNDLE.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(CANDIDATE / EXE, BUNDLE / EXE)
    _output("installer", str(BUNDLE / EXE))
    _output("version", VERSION)


def _receipt() -> None:
    """补全本地发布脚本需要的签名记录，版本说明作为数据读取。"""
    record = _verify_receipt(CANDIDATE / f"candidate-{VERSION}.json", BUNDLE / EXE)
    record["signatureSHA256"] = _sha(BUNDLE / f"{EXE}.sig").upper()
    (RELEASE / RECEIPT).write_text(json.dumps(record, indent=2), encoding="ascii")
    notes = Path("editor/docs/releases") / f"{TAG}.md"
    content = notes.read_text(encoding="utf-8-sig").strip() if notes.exists() else f"DocumentCraft {VERSION}"
    _require(bool(content), "版本说明为空")
    (RELEASE / "notes.md").write_bytes(content.encode("utf-8"))


def _seal() -> None:
    """只将公钥验签通过的同一安装包及其更新清单交给发布任务。"""
    receipt = _verify_receipt(RELEASE / RECEIPT, BUNDLE / EXE)
    verified = _read(RELEASE / VERIFIED)
    _require(verified["checkedAtCommit"] == receipt["commit"], "验签提交不符")
    for key in ["installerSHA256", "signatureSHA256"]:
        _require(verified[key] == receipt[key], f"验签记录不符 {key}")
    manifest = _read(RELEASE / "latest.json")
    sig = BUNDLE / f"{EXE}.sig"
    _require(_sha(sig) == receipt["signatureSHA256"].lower(), "签名文件已变更")
    platform = manifest["platforms"]["windows-x86_64"]
    _require(manifest["version"] == VERSION and platform["url"] == f"{BASE}/download/{TAG}/{EXE}", "清单版本或地址错误")
    _require(platform["signature"] == sig.read_text(encoding="ascii").strip(), "清单签名与安装包不一致")
    SIGNED.mkdir()
    for file in [BUNDLE / EXE, sig, RELEASE / "latest.json", RELEASE / RECEIPT, RELEASE / VERIFIED, CANDIDATE / "FFmpeg.txt"]:
        shutil.copyfile(file, SIGNED / file.name)
    _checksums(SIGNED, create=True)


def _publish() -> None:
    """草稿上传后逐个回读，异常时保留草稿供检查，禁止覆盖既有版本。"""
    _checksums(SIGNED)
    _remote()
    existing = _run("gh", "api", "--paginate", f"repos/{REPO}/releases?per_page=100",
                    "--jq", ".[] | .tag_name")
    _require(TAG not in existing.splitlines(), f"{TAG} 已有发布或草稿，请先人工检查")
    files = sorted(SIGNED.iterdir())
    notes = _read(SIGNED / "latest.json")["notes"]
    (RELEASE / "notes.md").write_bytes(notes.encode("utf-8"))
    gh = ["gh", "release"]
    target = [TAG, "--repo", REPO]
    subprocess.run([*gh, "create", *target, "--draft", "--verify-tag", "--title", f"DocumentCraft {VERSION}",
                    "--notes-file", str(RELEASE / "notes.md"), *map(str, files)], check=True)
    with tempfile.TemporaryDirectory() as folder:
        subprocess.run([*gh, "download", *target, "--dir", folder], check=True)
        _checksums(Path(folder))
    _remote()
    subprocess.run([*gh, "edit", *target, "--draft=false", "--latest"], check=True)
    _summary(f"[{TAG} 已正式发布]({BASE}/tag/{TAG})，公开下载仍需单独复核。")


def _public() -> None:
    """允许 CDN 短暂延迟，最终必须经客户端使用的公开入口取回同一版本。"""
    for delay in [0, 5, 15, 30, 60, 120]:
        time.sleep(delay)
        try:
            with urlopen(f"{BASE}/latest/download/latest.json", timeout=30) as response:
                _require(response.read() == (SIGNED / "latest.json").read_bytes(), "公开清单与已验签版本不同")
            with urlopen(f"{BASE}/download/{TAG}/{EXE}", timeout=180) as response:
                digest = hashlib.sha256()
                for chunk in iter(lambda: response.read(1024 * 1024), b""):
                    digest.update(chunk)
            _require(digest.hexdigest() == _sha(SIGNED / EXE), "公开安装包 SHA-256 不符")
            print(f"{BASE}/tag/{TAG} SHA256 {digest.hexdigest()}")
            _summary(f"已匿名核对更新清单和安装包，SHA-256 `{digest.hexdigest()}`。")
            return
        except (OSError, RuntimeError) as error:
            print(error)
    raise RuntimeError("已发布但公开下载复核失败，请检查线上版本，禁止重复发布")


if __name__ == "__main__":
    os.chdir(ROOT)
    commands = {
        "preflight": _preflight,
        "inspect": _inspect,
        "prepare": _prepare,
        "receipt": _receipt,
        "seal": _seal,
        "publish": _publish,
        "public": _public,
    }
    parser = argparse.ArgumentParser()
    parser.add_argument("phase", choices=commands)
    commands[parser.parse_args().phase]()
