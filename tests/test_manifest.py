"""Изолированная проверка манифеста без Docker и без сети."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "master/scripts/generate_artifacts_manifest.py"


class ManifestTest(unittest.TestCase):
    def test_simultaneous_updates(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            platform = root / "DEVELOP/MediaTek/SNR-AX2"
            for number in ("9", "10", ".incoming-11"):
                build = platform / number
                build.mkdir(parents=True)
                (build / "image-sysupgrade.itb").write_bytes(b"fixture")
                (build / "image-initramfs-recovery.itb").touch()
                (build / ".buildinfo.json").write_text('{"started_at":10,"finished_at":45}')
            (platform / "latest").symlink_to("10")
            command = [sys.executable, SCRIPT, root]
            with ThreadPoolExecutor(max_workers=2) as pool:
                tasks = [pool.submit(subprocess.check_call, command) for _ in range(2)]
                for task in tasks:
                    task.result()
            node = json.loads((root / "manifest.json").read_text())
            for expected in ("DEVELOP", "MediaTek", "SNR-AX2"):
                node, = node["children"]
                self.assertEqual(node["name"], expected)
            self.assertEqual([x["name"] for x in node["children"]], ["10", "9"])
            latest = node["children"][0]
            self.assertEqual(latest["duration"], 35)
            recovery, upgrade = latest["children"]
            self.assertEqual(recovery["kind"], "initramfs")
            self.assertEqual(upgrade["kind"], "upgrade")
            self.assertEqual(upgrade["sha256"], hashlib.sha256(b"fixture").hexdigest())


if __name__ == "__main__":
    unittest.main()
