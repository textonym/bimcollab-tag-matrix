#!/usr/bin/env python3
"""
Local server + CORS proxy for BIMcollab Model Tag Matrix UI.
Serves static files from this directory and proxies /proxy/<path> to
https://<space>.bimcollab.com/<path> (restricted to /moma/, /bcf/, and /api/ paths).
Zero third-party dependencies (Python stdlib only).
"""

import http.server
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HOST = "127.0.0.1"
PORT = int(os.environ.get("PORT", "8765"))
ROOT_DIR = Path(__file__).resolve().parent


class ProxyHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)

    def end_headers(self):
        if not self.path.startswith("/proxy/"):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format, *args):
        # Never log Authorization headers; keep console output clean
        sys.stderr.write(f"[server] {self.address_string()} - {format % args}\n")

    def _handle_proxy(self):
        target_origin = (self.headers.get("X-Target-Origin") or "").rstrip("/")
        parsed_origin = urllib.parse.urlparse(target_origin)
        if parsed_origin.scheme != "https" or not (
            parsed_origin.hostname and parsed_origin.hostname.endswith(".bimcollab.com")
        ):
            self._send_json(400, {"error": "X-Target-Origin must be an https://*.bimcollab.com URL"})
            return

        # Strip "/proxy" prefix and forward allowed API paths (/moma/, /bcf/, /api/) verbatim
        upstream_path = self.path[len("/proxy"):]
        if not upstream_path.startswith("/"):
            upstream_path = "/" + upstream_path
        if not (
            upstream_path.startswith("/moma/")
            or upstream_path.startswith("/bcf/")
            or upstream_path.startswith("/api/")
        ):
            self._send_json(400, {"error": "Proxy path must start with /moma/, /bcf/, or /api/"})
            return
        upstream_url = f"{target_origin}{upstream_path}"

        content_length = int(self.headers.get("Content-Length", "0") or "0")
        body = self.rfile.read(content_length) if content_length > 0 else None

        forward_headers = {
            "Accept": self.headers.get("Accept", "application/json, text/plain, */*"),
            "User-Agent": "BIMcollab-Tag-Matrix-UI/1.0",
        }
        if self.headers.get("Authorization"):
            forward_headers["Authorization"] = self.headers["Authorization"]
        if self.headers.get("Content-Type"):
            forward_headers["Content-Type"] = self.headers["Content-Type"]

        req = urllib.request.Request(
            upstream_url,
            data=body,
            headers=forward_headers,
            method=self.command,
        )

        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                resp_body = resp.read()
                self.send_response(resp.status)
                self.send_header("Content-Type", resp.headers.get("Content-Type", "application/json"))
                self.send_header("Content-Length", str(len(resp_body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                if resp_body:
                    self.wfile.write(resp_body)
        except urllib.error.HTTPError as e:
            err_body = e.read()
            self.send_response(e.code)
            self.send_header("Content-Type", e.headers.get("Content-Type", "application/json"))
            self.send_header("Content-Length", str(len(err_body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if err_body:
                self.wfile.write(err_body)
        except Exception as e:
            self._send_json(502, {"error": f"Proxy request failed: {e}"})

    def _send_json(self, status: int, payload: dict):
        data = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path.startswith("/proxy/"):
            return self._handle_proxy()
        return super().do_GET()

    def do_POST(self):
        if self.path.startswith("/proxy/"):
            return self._handle_proxy()
        self._send_json(404, {"error": "Not found"})

    def do_PUT(self):
        if self.path.startswith("/proxy/"):
            return self._handle_proxy()
        self._send_json(404, {"error": "Not found"})

    def do_PATCH(self):
        if self.path.startswith("/proxy/"):
            return self._handle_proxy()
        self._send_json(404, {"error": "Not found"})

    def do_DELETE(self):
        if self.path.startswith("/proxy/"):
            return self._handle_proxy()
        self._send_json(404, {"error": "Not found"})


def main():
    server = http.server.ThreadingHTTPServer((HOST, PORT), ProxyHandler)
    print(f"BIMcollab Model Tag Matrix UI running at http://{HOST}:{PORT}")
    print("Press Ctrl+C to stop.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
        server.server_close()


if __name__ == "__main__":
    main()
