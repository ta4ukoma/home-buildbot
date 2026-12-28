"""Export the verified CI manifest and CycloneDX reports to an empty Pages directory."""
import json
import os
from pathlib import Path
import re
import shutil
from urllib.parse import quote
from urllib.request import urlopen

UI = Path(__file__).resolve().parents[1] / "artifacts-ui"
REPORT = re.compile(r"[A-Za-z0-9._+-]+__sbom\.wrt_brt_cdx\.json")
BASE = "http://localhost:8080/artifacts/"


def export_site(output, tree, repo, run_id, run_number):
    output.mkdir()
    run = f"{repo}/actions/runs/{int(run_id)}"
    for filename in ("tree.css", "tree.js", "logo.svg", "favicon.svg"):
        shutil.copyfile(UI / filename, output / filename)
    html = (UI / "index.html").read_text()
    html = html.replace('<html lang="ru">', '<html lang="ru" data-demo>')
    html = html.replace('/artifacts/', './').replace('http://localhost:8010/', repo)
    html = html.replace('BUILDBOT<span', 'GITHUB<span').replace('HOME BUILDBOT</small>', 'HOME BUILDBOT · DEMO</small>')
    html = html.replace('/artifacts-raw/', './manifest.json').replace('плоский список (для скриптов)', 'manifest.json')
    html = html.replace('<main class="content">', f'''<main class="content">
      <div class="demo-note"><strong>Демо</strong> · <a href="{run}">GitHub Actions №{int(run_number)} ↗</a>
      <br>Сборки проверены. Доступны контрольные суммы и списки компонентов CycloneDX.
      Запуск и скачивание прошивок доступны в <a href="{repo}#readme">локальном стенде</a>.</div>''')
    (output / "index.html").write_text(html)

    # Export only validated reports. The other file entries remain metadata.
    category, = tree["children"]
    assert category["name"] == "DEVELOP"
    for group in category["children"]:
        for platform in group["children"]:
            build = platform["children"][0]
            platform["children"] = [build]
            build["build_url"] = run
            build.pop("artifacts_url", None)
            path = [category["name"], group["name"], platform["name"], build["name"]]
            if not all(re.fullmatch(r"[a-zA-Z0-9_-]+", part) for part in path):
                raise ValueError(path)
            build["name"] = str(int(run_number))
            directory = output.joinpath(*path[:-1], build["name"])
            directory.mkdir(parents=True)
            for image in build["children"]:
                for name in image.get("sbom", {}).values():
                    if not REPORT.fullmatch(name):
                        raise ValueError(name)
                    with urlopen(BASE + "/".join(path) + "/" + quote(name), timeout=30) as response:
                        report = json.load(response)
                    if report.get("bomFormat") != "CycloneDX":
                        raise ValueError(name)
                    (directory / name).write_text(json.dumps(report, ensure_ascii=False))
    (output / "manifest.json").write_text(json.dumps(tree, ensure_ascii=False))


if __name__ == "__main__":
    export_site(Path("_site"), json.loads(Path("manifest.json").read_text()),
                "https://github.com/" + os.environ["GITHUB_REPOSITORY"],
                os.environ["GITHUB_RUN_ID"], os.environ["GITHUB_RUN_NUMBER"])
