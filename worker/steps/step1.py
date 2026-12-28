"""Подготовить официальный ImageBuilder для выбранной платформы."""
import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
import urllib.request

version, target, checksum = sys.argv[1:]
name = f"openwrt-imagebuilder-{version}-{target.replace('/', '-')}.Linux-x86_64"
archive = Path(name + ".tar.zst")
url = f"https://downloads.openwrt.org/releases/{version}/targets/{target}/{archive}"


def valid():
    if not archive.is_file():
        return False
    with archive.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == checksum


if not valid():
    print(url, flush=True)
    with urllib.request.urlopen(url, timeout=120) as response, archive.open("wb") as out:
        shutil.copyfileobj(response, out)
    if not valid():
        raise SystemExit("ImageBuilder SHA-256 mismatch")

# Повторно используем скачанные пакеты только для того же архива.
cache = Path("cache-" + checksum)
cache.mkdir(exist_ok=True)
for path in ("source", "publish"):
    if Path(path).exists():
        shutil.rmtree(path)
Path("source").mkdir()
subprocess.run(["tar", "--zstd", "-xf", archive, "-C", "source", "--strip-components=1"], check=True)
downloads = Path("source/dl")
if not downloads.exists():
    downloads.symlink_to(cache.resolve(), target_is_directory=True)
