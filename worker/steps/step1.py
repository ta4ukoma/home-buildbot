"""Один checkout на воркер. Повторный запуск сохраняет dl, toolchain и ccache."""
from pathlib import Path
import shutil
import subprocess
import sys

version, commit = sys.argv[1:]
if Path("publish").exists():
    shutil.rmtree("publish")
if not Path("source/.git").exists():
    subprocess.run(["git", "clone", "--depth=1", "--branch", "v" + version,
                    "https://github.com/openwrt/openwrt.git", "source"], check=True)
if subprocess.check_output(["git", "rev-parse", "HEAD"], cwd="source", text=True).strip() != commit:
    raise SystemExit("Unexpected OpenWrt revision. Create a fresh worker workspace.")
shutil.copyfile("/steps/feeds.conf", "source/feeds.conf")
