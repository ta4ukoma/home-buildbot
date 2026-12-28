"""Собрать APK из дерева пакетов и целевого каталога."""
from pathlib import Path
import shutil
import sys

packages = Path("publish/packages")
packages.mkdir()
for root in (Path("source/bin/packages"), Path("source/bin/targets") / sys.argv[1] / "packages"):
    for package in root.rglob("*.apk"):
        shutil.copy2(package, packages / package.name)
if not any(packages.iterdir()):
    raise SystemExit("No APK packages found")
print("APK:", len(list(packages.iterdir())))
