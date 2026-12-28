"""Проверка, публикация и ротация пяти последних сборок платформы."""
import json
from pathlib import Path
import shutil
import sys
import time

from generate_artifacts_manifest import acquire_lock, finalize_checksums

incoming, build = map(Path, sys.argv[1:3])
started, url = sys.argv[3:]
finalize_checksums(incoming)
info = dict(started_at=int(started), finished_at=int(time.time()), build_url=url)
(incoming / ".buildinfo.json").write_text(json.dumps(info))
with acquire_lock(build.parents[3]):
    incoming.rename(build)
    latest = build.parent / ".latest"
    latest.unlink(missing_ok=True)
    latest.symlink_to(build.name)
    latest.replace(build.parent / "latest")
    numbers = [d for d in build.parent.iterdir() if d.name.isdecimal() and d.is_dir()]
    for old in sorted(numbers, key=lambda d: int(d.name), reverse=True)[5:]:
        shutil.rmtree(old)
