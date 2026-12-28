"""Дерево DEVELOP / семейство / платформа / номер сборки для Home Buildbot."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import random
import re
import subprocess
import sys
import tempfile
import time

FIRMWARE_RE = re.compile(r"\.(bin|img\.gz|vdi|vmdk|itb)$")
UPGRADE_RE = re.compile(r"-sysupgrade\.itb$")
INITRAMFS_RE = re.compile(r"-initramfs-recovery\.itb$")
APK_RE = re.compile(r"\.apk$")
# SBOM-файлы при наличии:
# либо "<файл_прошивки>__sbom.<fmt>.json" (привязан к конкретной прошивке -
# см. attach_sbom_links ниже), либо "host__sbom.<fmt>.json"/"hostpkg__sbom.<fmt>.json"
# (SBOM инструментов сборки, ни к какой прошивке не привязан).
# wrt_brt_cdx - CycloneDX SBOM самого OpenWrt Buildroot.
SBOM_RE = re.compile(r"__sbom\.(cyclonedx|spdx|syft|wrt_brt_cdx)\.json$")
MANIFEST_TMP_RE = re.compile(r"^manifest\.json\.tmp\.\d+$")

# Несколько сборок (разных платформ/воркеров) финишируют почти одновременно и
# каждая запускает этот скрипт над одним и тем же artifacts_dir, поэтому доступ
# сериализуется файловой блокировкой. Скрипт всегда выполняется на buildmaster
# (см. заголовок лога "RUNNING ON BUILDMASTER"), так что локальный fcntl.flock
# достаточен - сети/NFS-гонок тут нет.
LOCK_FILE_NAME = ".manifest.lock"
LOCK_RETRY_DELAY = 1.0
LOCK_RETRY_JITTER = 0.5
LOCK_MAX_WAIT = 120

# Категории, для которых считаем и публикуем контрольную сумму
CHECKSUM_CATEGORIES = ("DEVELOP",)
CHECKSUM_KINDS = ("firmware", "upgrade", "initramfs")
CHECKSUM_ALGO = "md5"

# глубина (от корня artifacts) каталогов <buildnumber>:
# <category>/<os_type>/<platform>/<buildnumber> -> глубина 4
BUILDNUMBER_DEPTH = 4
# глубина файлов, лежащих прямо внутри каталога <buildnumber> (промотированные образы)
BUILD_ROOT_FILE_DEPTH = BUILDNUMBER_DEPTH + 1

# Время старта/окончания сборки, пишет шаг "reorganize artifacts on master" (master.cfg).
# Имя с точкой - в дерево манифеста сам файл не попадает (см. build_node).
BUILDINFO_NAME = ".buildinfo.json"


def classify(name, depth, parent_name):
    if depth == BUILD_ROOT_FILE_DEPTH:
        if SBOM_RE.search(name):
            return "sbom"
        if UPGRADE_RE.search(name):
            return "upgrade"
        if INITRAMFS_RE.search(name):
            return "initramfs"
        if FIRMWARE_RE.search(name):
            return "firmware"
    elif parent_name == "packages" and APK_RE.search(name):
        return "apk"
    return "other"


SBOM_LINK_KINDS = ("firmware", "upgrade", "initramfs")


def attach_sbom_links(children):
    """Прикрепляет node["sbom"] = {fmt: filename} к firmware/upgrade/initramfs
    файлам, у которых рядом лежит "<это_имя>__sbom.<fmt>.json" - именно это
    поле artifacts-ui рисует рядом с MD5 (см. tree.js). Сами привязанные
    SBOM-файлы после этого убираются из списка (иначе они дублируются в UI -
    один раз строкой под прошивкой, второй раз отдельным файлом в списке).
    Непривязанные SBOM (host__sbom.*, hostpkg__sbom.*) остаются как есть.
    """
    sbom_by_base = {}
    for child in children:
        if child.get("kind") != "sbom":
            continue
        match = SBOM_RE.search(child["name"])
        base = child["name"][: match.start()]
        sbom_by_base.setdefault(base, {})[match.group(1)] = child["name"]

    linked_sbom_names = set()
    for child in children:
        if child.get("kind") in SBOM_LINK_KINDS and child["name"] in sbom_by_base:
            child["sbom"] = sbom_by_base[child["name"]]
            linked_sbom_names.update(sbom_by_base[child["name"]].values())

    return [child for child in children if child["name"] not in linked_sbom_names]


def is_manifest_artifact(name):
    return name == "manifest.json" or name == LOCK_FILE_NAME or bool(MANIFEST_TMP_RE.match(name))


def acquire_lock(artifacts_dir):
    """Сериализует параллельные запуски этого скрипта над одним artifacts_dir.

    Несколько сборок могут финишировать почти одновременно, и каждая запускает
    пересборку манифеста; без блокировки они race'ятся на общем файле
    manifest.json.tmp.<pid> (один процесс видит его в листинге, другой уже
    убирает через os.replace() до того, как первый успевает сделать stat()).
    Вместо падения - ждём лок с задержкой между попытками.
    """
    lock_path = os.path.join(artifacts_dir, LOCK_FILE_NAME)
    lock_file = open(lock_path, "w")
    deadline = time.monotonic() + LOCK_MAX_WAIT
    attempt = 0
    while True:
        try:
            fcntl.flock(lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return lock_file
        except BlockingIOError:
            if time.monotonic() >= deadline:
                lock_file.close()
                raise TimeoutError(
                    f"timed out after {LOCK_MAX_WAIT}s waiting for manifest lock "
                    f"held by another worker: {lock_path}"
                )
            attempt += 1
            delay = LOCK_RETRY_DELAY + random.uniform(0, LOCK_RETRY_JITTER)
            print(
                f"[{attempt}] manifest.json lock held by another worker, "
                f"retrying in {delay:.1f}s...",
                file=sys.stderr,
            )
            time.sleep(delay)


FINAL_SUMS_HEADER = "# BuildBot final artifacts v1"


def finalize_checksums(build):
    raw = build / "raw"
    sums = raw / "sha256sums"
    if not build.name.removeprefix(".incoming-").isdecimal() or build.parents[2].name not in CHECKSUM_CATEGORIES:
        raise ValueError(f"expected a DEVELOP build directory: {build}")
    if not raw.is_dir() or (raw / "sha256sums.sig").exists() or (raw / "sha256sums.asc").exists():
        raise ValueError(f"missing raw directory or signed checksums: {raw}")
    with acquire_lock(build.parents[3]):
        images = [p for p in build.iterdir() if p.is_file()
                  and classify(p.name, BUILD_ROOT_FILE_DEPTH, "") in CHECKSUM_KINDS]
        if not images:
            raise ValueError(f"no published firmware in {build}")
        paths = sorted(p.name for p in raw.iterdir()
                       if p.is_file() and not p.name.startswith(".") and p != sums)
        paths += sorted("../" + p.name for p in build.iterdir() if p.is_file()
                        and classify(p.name, BUILD_ROOT_FILE_DEPTH, "") in (*CHECKSUM_KINDS, "sbom"))
        # Получатели используют обычный формат sha256sum относительно raw/.
        with tempfile.NamedTemporaryFile(dir=raw, prefix=".sha256sums.", delete=False) as tmp:
            tmp_path = Path(tmp.name)
        try:
            with tmp_path.open("wb", buffering=0) as stream:
                stream.write((FINAL_SUMS_HEADER + "\n").encode())
                subprocess.run(["sha256sum", "-b", "--", *paths], cwd=raw, stdout=stream, check=True)
            subprocess.run(["sha256sum", "--strict", "--check", "--status", tmp_path.name],
                           cwd=raw, check=True)
            original = raw / ".sha256sums.openwrt"
            if sums.exists() and not original.exists():
                with sums.open("rb") as stream:
                    if stream.readline().rstrip() != FINAL_SUMS_HEADER.encode():
                        os.link(sums, original)
            tmp_path.chmod(0o644)
            os.replace(tmp_path, sums)
        finally:
            tmp_path.unlink(missing_ok=True)


def raw_checksums(raw):
    try:
        lines = (raw / "sha256sums").read_text(errors="replace").splitlines()
    except FileNotFoundError:
        return False, {}
    # Готовые образы переименованы. Сопоставляем по содержимому: даже
    # для одноимённого исходника старый sha256sums может быть устаревшим.
    sums = {}
    for line in lines:
        match = re.fullmatch(r"([0-9a-fA-F]{64}) [ *](.+)", line)
        if match:
            digest = match.group(1).lower()
            sums[match.group(2)] = digest
    return bool(lines and lines[0] == FINAL_SUMS_HEADER), sums


def add_checksums(build, children):
    finalized, sums = raw_checksums(build / "raw")
    for node in children:
        if node.get("kind") not in CHECKSUM_KINDS:
            continue
        path = build / node["name"]
        md5 = hashlib.md5()
        sha256 = hashlib.sha256()
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                md5.update(chunk)
                sha256.update(chunk)
        digest = sha256.hexdigest()
        if finalized and sums.get("../" + path.name) != digest:
            raise ValueError(f"published image differs from raw/sha256sums: {path}")
        node.update(md5=md5.hexdigest(), checksum_algo=CHECKSUM_ALGO,
                    sha256=digest,
                    sha256_source="raw/sha256sums" if finalized or digest in sums.values() else "computed")


def read_build_info(build_dir):
    """Метаданные сборки; старые сборки без файла также поддерживаются."""
    try:
        with open(os.path.join(build_dir, BUILDINFO_NAME)) as f:
            info = json.load(f)
        return info if isinstance(info, dict) else {}
    except (OSError, ValueError):
        return {}


def read_build_duration(info):
    """Длительность в секундах или None при отсутствии корректного времени."""
    try:
        duration = int(info["finished_at"]) - int(info["started_at"])
    except (ValueError, KeyError, TypeError):
        return None
    return duration if duration > 0 else None


def build_node(path, name, depth, parent_name, category=None):
    if depth == 1:
        # дети корня artifacts - это каталоги категорий (DEVELOP)
        category = name
    st = os.stat(path)
    if os.path.isdir(path):
        entries = os.listdir(path)
        directory = Path(path)
        if depth == BUILDNUMBER_DEPTH - 1:
            # дети этого каталога - каталоги <buildnumber> - сортируем численно, новые первыми
            entries.sort(key=lambda n: int(n) if n.isdigit() else -1, reverse=True)
        else:
            entries.sort()
        children = [
            build_node(os.path.join(path, entry), entry, depth + 1, name, category)
            for entry in entries
            if not os.path.islink(os.path.join(path, entry)) and not is_manifest_artifact(entry) and not entry.startswith(".")
            # latest — псевдоним сборки, а не ещё одна сборка. Не разыменовываем
            # даже битую ссылку; содержимое числового каталога уже есть в дереве.
            and not (depth == BUILDNUMBER_DEPTH - 1 and entry == "latest")
        ]
        if depth == BUILDNUMBER_DEPTH:
            # Дети этого каталога - промотированные firmware/upgrade/initramfs/sbom
            # файлы (глубина BUILD_ROOT_FILE_DEPTH) - привязываем SBOM к прошивке
            # и убираем привязанные SBOM из списка (см. docstring attach_sbom_links).
            if category in CHECKSUM_CATEGORIES:
                add_checksums(directory, children)
            children = attach_sbom_links(children)
        node = {"name": name, "type": "dir", "mtime": int(st.st_mtime), "children": children}
        if depth == BUILDNUMBER_DEPTH:
            info = read_build_info(path)
            duration = read_build_duration(info)
            if duration is not None:
                node["duration"] = duration
            for key in ("build_url", "artifacts_url"):
                url = info.get(key)
                if isinstance(url, str) and url.startswith(("http://", "https://")):
                    node[key] = url
        return node
    else:
        kind = classify(name, depth, parent_name)
        node = {
            "name": name,
            "type": "file",
            "kind": kind,
            "size": st.st_size,
            "mtime": int(st.st_mtime),
        }
        return node


def main():
    if len(sys.argv) == 3 and sys.argv[1] == "--finalize-checksums":
        finalize_checksums(Path(sys.argv[2]).resolve())
        return 0
    if len(sys.argv) != 2:
        print(f"usage: {sys.argv[0]} <artifacts_dir>", file=sys.stderr)
        return 2

    artifacts_dir = sys.argv[1]
    os.makedirs(artifacts_dir, exist_ok=True)

    try:
        lock_file = acquire_lock(artifacts_dir)
    except TimeoutError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    try:
        entries = [e for e in os.listdir(artifacts_dir) if e == "DEVELOP"]
        entries.sort()
        root = {
            "name": "artifacts",
            "type": "dir",
            "mtime": int(os.stat(artifacts_dir).st_mtime),
            "children": [
                build_node(os.path.join(artifacts_dir, entry), entry, 1, "artifacts") for entry in entries
            ],
        }

        manifest_path = os.path.join(artifacts_dir, "manifest.json")
        tmp_path = f"{manifest_path}.tmp.{os.getpid()}"
        with open(tmp_path, "w") as f:
            json.dump(root, f)
        os.replace(tmp_path, manifest_path)
    finally:
        fcntl.flock(lock_file, fcntl.LOCK_UN)
        lock_file.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
