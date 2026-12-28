"""Проверка работающего портала после успешной сборки обеих платформ."""
import hashlib
import json
from urllib.request import urlopen
from urllib.parse import quote

BASE = "http://localhost:8080"


def get(path):
    with urlopen(BASE + path, timeout=60) as response:
        return response.read()


def nodes(parent):
    return {entry["name"]: entry for entry in parent["children"]}


def main():
    assert b"Home Buildbot" in get("/")
    for file in ("tree.css", "tree.js", "logo.svg", "favicon.svg"):
        assert get("/artifacts/" + file)
    workers = json.loads(get("/api/v2/workers"))["workers"]
    assert {w["name"] for w in workers} == {"worker-x86", "worker-snr"}
    assert all(w["connected_to"] for w in workers)
    builders = json.loads(get("/api/v2/builders"))["builders"]
    assert len(builders) == 2
    tree = nodes(json.loads(get("/artifacts/manifest.json")))
    assert set(tree) == {"DEVELOP"}, "Сначала соберите обе платформы"
    groups = nodes(tree["DEVELOP"])
    for group, platform, kinds in [
        ("x86", "x86-64", {"firmware"}),
        ("MediaTek", "SNR-AX2", {"upgrade"}),
    ]:
        builds = nodes(nodes(groups[group])[platform])
        assert all(n.isdecimal() for n in builds) and 1 <= len(builds) <= 5
        number = max(builds, key=int)
        build = builds[number]
        builder, = [b for b in builders if b["name"] == f"DEVELOP-{group}-{platform}"]
        builder_id = builder["builderid"]
        assert build["build_url"].endswith(f"/builders/{builder_id}/builds/{number}")
        run, = json.loads(get(f"/api/v2/builders/{builder_id}/builds/{number}"))["builds"]
        assert run["complete"] and run["results"] == 0
        files = nodes(build)
        path = f"/artifacts/DEVELOP/{group}/{platform}/"
        assert "sha256sums" in nodes(files["raw"])
        sums = get(path + "latest/raw/sha256sums").decode()
        assert nodes(files["packages"])
        assert get(path.replace("/artifacts/", "/artifacts-raw/"))
        actual = {f.get("kind") for f in files.values() if f["type"] == "file"}
        assert kinds <= actual <= kinds | {"initramfs"}
        for name, image in files.items():
            if image.get("kind") in actual:
                data = get(path + number + "/" + quote(name))
                assert len(data) == image["size"] > 0
                digest = hashlib.sha256(data).hexdigest()
                assert digest == image["sha256"]
                assert f"{digest} *../{name}" in sums
                for sbom in image.get("sbom", {}).values():
                    report = json.loads(get(path + number + "/" + quote(sbom)))
                    assert report["bomFormat"] == "CycloneDX"
                print("OK", number, name, len(data))


if __name__ == "__main__":
    main()
