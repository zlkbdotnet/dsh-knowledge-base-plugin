# 本文件由知识库插件自动生成，请勿手工修改。
# 模板来源：knowledge-base-plugin/templates/convert-new-docs.py.tpl
# -*- coding: utf-8 -*-
"""知识库自动转换：D:\\信息化知识库 下新增的非 Markdown 文件 -> 同名 .md

由 Windows 计划任务每分钟调用一次。
只处理「最后修改时间已超过 2 分钟」的文件，避免转换正在复制的文件。
起始时间取自 _工具/watch-start.txt，早于它的文件一律不动（保护历史资料）。
"""
import json
import shutil
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path

# 根目录由脚本自身位置推导（脚本固定放在 <root>/_工具/ 下），
# 这样整个知识库文件夹搬到任何机器、任何盘符都不用改代码。
ROOT = Path(r"{{ROOT}}")
TOOL = Path(r"{{DATA}}")
START_FILE = TOOL / "watch-start.txt"
LOG_FILE = TOOL / "convert.log"
RULE_FILE = TOOL / "转换配置.json"

EXTS = {".docx", ".doc", ".xlsx", ".xls", ".pptx", ".ppt",
        ".pdf", ".csv", ".txt", ".html", ".htm", ".epub"}
SETTLE = timedelta(minutes=2)
DEFAULT_IGNORE_DIRS = ["6-分析报告"]
DEFAULT_IGNORE_PREFIXES = ["_", "."]
DEFAULT_MARKITDOWN = r"C:\Users\mzq\AppData\Local\Programs\Python\Python312\Scripts\markitdown.exe"


def load_rules():
    """规则由插件写入 转换配置.json（单一配置来源）；文件缺失或损坏时用默认值。"""
    try:
        data = json.loads(RULE_FILE.read_text(encoding="utf-8-sig"))
        dirs = [str(x).strip() for x in (data.get("ignoreDirs") or []) if str(x).strip()]
        prefixes = [str(x).strip() for x in (data.get("ignorePrefixes") or []) if str(x).strip()]
        markitdown = str(data.get("markitdownPath") or "").strip()
        return (
            dirs or DEFAULT_IGNORE_DIRS,
            prefixes or DEFAULT_IGNORE_PREFIXES,
            markitdown,
        )
    except (OSError, ValueError):
        return DEFAULT_IGNORE_DIRS, DEFAULT_IGNORE_PREFIXES, ""


IGNORE_DIRS, IGNORE_PREFIXES, CONFIG_MARKITDOWN = load_rules()


def resolve_markitdown():
    """优先用配置里的路径，其次 PATH 上的 markitdown，最后回退到常见安装位置。"""
    for candidate in (CONFIG_MARKITDOWN, shutil.which("markitdown"), DEFAULT_MARKITDOWN):
        if candidate and Path(candidate).exists():
            return Path(candidate)
    return Path(DEFAULT_MARKITDOWN)


MARKITDOWN = resolve_markitdown()


def log(text: str) -> None:
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    try:
        with LOG_FILE.open("a", encoding="utf-8") as f:
            f.write(f"{stamp}  {text}\n")
    except OSError:
        pass


def read_start() -> datetime:
    """读取起始时间。兼容带时区（...Z / +08:00）与不带时区两种写法。"""
    if not START_FILE.exists():
        value = datetime.now()
        START_FILE.write_text(value.strftime("%Y-%m-%dT%H:%M:%S"), encoding="utf-8")
        return value
    raw = START_FILE.read_text(encoding="utf-8-sig").strip()
    parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    if parsed.tzinfo is not None:
        parsed = parsed.astimezone().replace(tzinfo=None)
    return parsed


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

def ignored(path: Path) -> bool:
    try:
        parts = path.relative_to(ROOT).parts[:-1]
    except ValueError:
        return True
    for part in parts:
        # 前缀与目录都可以在 转换配置.json 里改，不用动代码
        if any(part.startswith(prefix) for prefix in IGNORE_PREFIXES):
            return True
        if part in IGNORE_DIRS:
            return True
    name = path.name
    if name.startswith("~$"):
        return True
    return name.lower().endswith((".tmp", ".part", ".crdownload"))


def main() -> int:
    if not MARKITDOWN.exists() or not ROOT.is_dir():
        return 0
    start = read_start()
    if start is None:
        return 0

    cutoff = datetime.now() - SETTLE

    for src in ROOT.rglob("*"):
        try:
            if not src.is_file():
                continue
            if src.suffix.lower() not in EXTS or ignored(src):
                continue
            stat = src.stat()
        except OSError:
            continue

        mtime = datetime.fromtimestamp(stat.st_mtime)
        if mtime < start or mtime > cutoff:
            continue

        dst = src.with_suffix(".md")
        if dst.exists():
            try:
                if dst.stat().st_mtime >= stat.st_mtime:
                    continue
            except OSError:
                pass

        try:
            result = subprocess.run(
                [str(MARKITDOWN), str(src), "-o", str(dst)],
                capture_output=True,
                timeout=300,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except Exception as exc:  # noqa: BLE001
            log(f"[FAIL] {src}  ({exc})")
            continue

        if dst.exists() and dst.stat().st_size > 0:
            add_meta(dst, src)
            log(f"[OK]   {src}")
        else:
            err = (result.stderr or b"").decode("utf-8", "ignore").strip()[:200]
            log(f"[FAIL] {src}  (exit={result.returncode} {err})")

    return 0


if __name__ == "__main__":
    sys.exit(main())
