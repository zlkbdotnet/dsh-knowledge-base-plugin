# 本文件由知识库插件自动生成，请勿手工修改。
# 模板来源：knowledge-base-plugin/templates/convert-doc-fallback.py.tpl
# -*- coding: utf-8 -*-
"""兜底转换：把主任务处理不了的 .doc 用 Word 转成 .docx 再转 Markdown。

由独立的 Windows 计划任务每 5 分钟调用一次，与主任务隔离：
Word 自动化有卡死风险，放在这里即使超时也只影响本轮。

规则：
- 只处理 .doc；已有同名 .md 的跳过
- 文件最后修改时间需超过 2 分钟
- 单轮最多处理 MAX_FILES 个，避免任务堆积
- 单文件 90 秒超时，超时杀 Word 并记日志
- 启动前若发现 Word 已在运行（用户在用），本轮直接跳过，不打扰
"""
import shutil
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(r"{{ROOT}}")
TOOL = Path(r"{{DATA}}")
LOG = TOOL / "convert-doc.log"
def resolve_markitdown():
    """优先用 PATH 上的 markitdown，其次当前 Python 环境的 Scripts 目录；不写死用户名。"""
    found = shutil.which("markitdown")
    if found:
        return Path(found)
    return Path(sys.executable).parent / "Scripts" / "markitdown.exe"


MARKITDOWN = resolve_markitdown()
WORD_HELPER = TOOL / "word2docx.ps1"
TEMP_DIR_NAME = "_tmp"

SETTLE = timedelta(minutes=2)
MAX_FILES = 3
TIMEOUT = 90
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def log(text: str) -> None:
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    try:
        with LOG.open("a", encoding="utf-8") as f:
            f.write(f"{stamp}  {text}\n")
    except OSError:
        pass


def word_running() -> bool:
    try:
        out = subprocess.run(
            ["tasklist", "/FI", "IMAGENAME eq WINWORD.EXE"],
            capture_output=True, text=True, timeout=20, creationflags=NO_WINDOW,
        ).stdout or ""
    except Exception:  # noqa: BLE001
        return False
    return "WINWORD.EXE" in out


def kill_word() -> None:
    subprocess.run(["taskkill", "/F", "/IM", "WINWORD.EXE"],
                   capture_output=True, creationflags=NO_WINDOW)


def add_meta(dst: Path, src: Path) -> None:
    """给转换产物补 YAML 元数据；已经带元数据的文件不动。"""
    try:
        text = dst.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return
    if text.startswith("\ufeff"):
        text = text[1:]
    if text.lstrip().startswith("---"):
        return
    try:
        stamp = datetime.fromtimestamp(src.stat().st_mtime).strftime("%Y-%m-%d")
    except OSError:
        stamp = datetime.now().strftime("%Y-%m-%d")
    dst.write_text("---\ntype: 资料\ndate: " + stamp + "\n---\n\n" + text, encoding="utf-8")

def main() -> int:
    if not MARKITDOWN.exists() or not WORD_HELPER.exists() or not ROOT.is_dir():
        return 0

    if word_running():
        log("[SKIP] Word 正在运行，本轮跳过（避免打扰）")
        return 0

    cutoff = datetime.now() - SETTLE
    pending = []
    for src in ROOT.rglob("*.doc"):
        try:
            rel = src.relative_to(ROOT)
            if any(part.startswith("_") for part in rel.parts[:-1]):
                continue
            if not src.is_file():
                continue
            if src.with_suffix(".md").exists():
                continue
            stat = src.stat()
        except OSError:
            continue
        if datetime.fromtimestamp(stat.st_mtime) > cutoff:
            continue
        pending.append((stat.st_mtime, src))

    if not pending:
        return 0

    pending.sort(key=lambda item: item[0])

    for _, src in pending[:MAX_FILES]:
        # 临时文件放在源文件所在目录下的 _tmp（下划线开头，不会被扫描或再次转换）
        temp_dir = src.parent / TEMP_DIR_NAME
        try:
            temp_dir.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            log(f"[FAIL] {src}  (无法创建临时目录: {exc})")
            continue
        copy = temp_dir / (src.stem + ".doc")
        docx = temp_dir / (src.stem + ".docx")
        dst = src.with_suffix(".md")
        try:
            copy.write_bytes(src.read_bytes())  # 按字节复制，顺带剥掉 Zone.Identifier
        except OSError as exc:
            log(f"[FAIL] {src}  (复制失败: {exc})")
            continue

        try:
            result = subprocess.run(
                ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
                 "-File", str(WORD_HELPER), str(copy), str(docx)],
                capture_output=True, timeout=TIMEOUT, creationflags=NO_WINDOW,
            )
        except subprocess.TimeoutExpired:
            kill_word()
            log(f"[TIMEOUT] {src}  (Word 超过 {TIMEOUT}s，已终止)")
            copy.unlink(missing_ok=True)
            continue

        if result.returncode != 0 or not docx.exists():
            err = " ".join((result.stderr or b"").decode("utf-8", "ignore").split())[:160]
            log(f"[FAIL] {src}  (Word exit={result.returncode} {err})")
            copy.unlink(missing_ok=True)
            docx.unlink(missing_ok=True)
            continue

        subprocess.run([str(MARKITDOWN), str(docx), "-o", str(dst)],
                       capture_output=True, timeout=120, creationflags=NO_WINDOW)

        if dst.exists() and dst.stat().st_size > 0:
            add_meta(dst, src)
            log(f"[OK]   {src}  (Word -> docx -> md, {dst.stat().st_size} 字节)")
        else:
            log(f"[FAIL] {src}  (docx 转 md 失败)")

        copy.unlink(missing_ok=True)
        docx.unlink(missing_ok=True)
        try:
            temp_dir.rmdir()
        except OSError:
            pass

    return 0


if __name__ == "__main__":
    sys.exit(main())
