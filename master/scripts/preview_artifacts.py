#!/usr/bin/env python3
"""Serve the working artifacts UI with a local copy of the local manifest."""

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen


REPO = Path(__file__).resolve().parents[2]
UI = REPO / "master/artifacts-ui"
MANIFEST = REPO / ".local/artifacts-ui/manifest.json"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=5500)
    parser.add_argument("--manifest", type=Path, default=MANIFEST)
    parser.add_argument("--upstream", default="http://localhost:8080")
    parser.add_argument("--refresh-manifest", action="store_true",
                        help="download the manifest before starting")
    args = parser.parse_args()
    upstream = args.upstream.rstrip("/")
    if urlsplit(upstream).scheme not in ("http", "https") or not urlsplit(upstream).netloc:
        parser.error("--upstream must be an HTTP(S) URL")

    try:
        if args.refresh_manifest:
            with urlopen(upstream + "/artifacts/manifest.json", timeout=60) as response:
                data = response.read()
            manifest = json.loads(data)
            if not isinstance(manifest, dict) or not isinstance(manifest.get("children"), list):
                raise ValueError("manifest must be an object with a children array")
            args.manifest.parent.mkdir(parents=True, exist_ok=True)
            temporary = args.manifest.with_suffix(".json.tmp")
            temporary.write_bytes(data)
            temporary.replace(args.manifest)
            print(f"Manifest saved: {args.manifest}", flush=True)
        with args.manifest.open() as source:
            manifest = json.load(source)
        if not isinstance(manifest, dict) or not isinstance(manifest.get("children"), list):
            raise ValueError("manifest must be an object with a children array")
    except (OSError, ValueError) as error:
        parser.error(f"{error}. Copy a manifest to {args.manifest} or use --refresh-manifest")

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.respond()

        def do_HEAD(self):
            self.respond(head=True)

        def respond(self, head=False):
            path = urlsplit(self.path).path
            files = {
                "/artifacts/": (UI / "index.html", "text/html; charset=utf-8"),
                "/artifacts/tree.css": (UI / "tree.css", "text/css; charset=utf-8"),
                "/artifacts/tree.js": (UI / "tree.js", "text/javascript; charset=utf-8"),
                "/artifacts/favicon.svg": (UI / "favicon.svg", "image/svg+xml"),
                "/artifacts/logo.svg": (UI / "logo.svg", "image/svg+xml"),
                "/artifacts/manifest.json": (args.manifest, "application/json"),
            }
            if path in ("/", "/artifacts"):
                self.redirect("/artifacts/")
            elif path in files:
                filename, content_type = files[path]
                try:
                    data = filename.read_bytes()
                except OSError:
                    self.send_error(404)
                    return
                self.send_response(200)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                if not head:
                    self.wfile.write(data)
            elif path.startswith(("/artifacts/", "/artifacts-raw/")):
                self.redirect(upstream + path)
            else:
                self.send_error(404)

        def redirect(self, location):
            self.send_response(302)
            self.send_header("Location", location)
            self.send_header("Content-Length", "0")
            self.end_headers()

    try:
        server = ThreadingHTTPServer((args.host, args.port), Handler)
    except OSError as error:
        parser.error(str(error))
    print(f"Preview: http://{args.host}:{args.port}/artifacts/", flush=True)
    print("Reload the browser after editing; Ctrl+C stops the server.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
