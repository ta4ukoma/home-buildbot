"""Разложить результаты make image для портала."""
from pathlib import Path
import shutil
import sys

target, profile = sys.argv[1:]
source = Path("source/bin/targets") / target
output = Path("publish")
raw = output / "raw"
shutil.copytree(source, raw)
sbom = next(raw.glob("*.bom.cdx.json"), None)
if target == "x86/64":
    patterns = ["*-generic-*-combined.img.gz", "*-generic-*-combined-efi.img.gz"]
else:
    patterns = [f"*-{profile}-squashfs-sysupgrade.itb", f"*-{profile}-initramfs-recovery.itb"]

for pattern in patterns:
    images = list(raw.glob(pattern))
    if not images and "initramfs" in pattern:
        continue
    if not images:
        raise SystemExit(f"Missing image: {pattern}")
    for image in images:
        print(image.name)
        image.rename(output / image.name)
        if sbom:
            shutil.copy2(sbom, output / (image.name + "__sbom.wrt_brt_cdx.json"))

for package in Path("source/dl").rglob("*.apk"):
    packages = output / "packages"
    packages.mkdir(exist_ok=True)
    shutil.copy2(package, packages / package.name)
