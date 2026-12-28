"""Минимальный профиль с обязательной проверкой результата make defconfig."""
from pathlib import Path
import subprocess
import sys

target, profile = sys.argv[1:]
board, subtarget = target.split("/")
base = f"CONFIG_TARGET_{board}_{subtarget}"
options = [
    f"CONFIG_TARGET_{board}", base, f"{base}_DEVICE_{profile}",
    "CONFIG_PACKAGE_luci", "CONFIG_DEVEL", "CONFIG_CCACHE", "CONFIG_TARGET_ROOTFS_SQUASHFS",
]
if board == "x86":
    options.extend(["CONFIG_TARGET_ROOTFS_EXT4FS", "CONFIG_GRUB_IMAGES",
                    "CONFIG_GRUB_EFI_IMAGES", "CONFIG_TARGET_IMAGES_GZIP"])
config = Path("source/.config")
config.write_text("".join(f"{key}=y\n" for key in options + [
    "CONFIG_JSON_OVERVIEW_IMAGE_INFO", "CONFIG_JSON_CYCLONEDX_SBOM"]))
subprocess.run(["make", "-C", "source", "defconfig"], check=True)
resolved = set(config.read_text().splitlines())
for key in options:
    if key + "=y" not in resolved:
        raise SystemExit(f"Missing OpenWrt option: {key}")
print(target, profile, "OK")
