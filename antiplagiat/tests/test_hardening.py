"""Defensive regressions against local handlers; no external network."""
import base64
import gzip
import http.client
import io
import json
import os
import socket
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import MagicMock, Mock, patch
from http.server import ThreadingHTTPServer
import zipfile

import app
import site_dev
from antiplag import sources, extract


def sample_docx():
    xml = b'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Example</w:t></w:r></w:p></w:body></w:document>'
    fp = io.BytesIO()
    with zipfile.ZipFile(fp, 'w', compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr('word/document.xml', xml)
    return fp.getvalue()


class SecurityTests(unittest.TestCase):
    def request(self, handler, method, path, body=None, headers=None):
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02})
            thread.start()
            try:
                conn = http.client.HTTPConnection(*server.server_address, timeout=3)
                try:
                    conn.request(method, path, body, headers or {})
                    response = conn.getresponse()
                    return response.status, {k.lower(): v for k, v in response.getheaders()}, response.read()
                finally:
                    conn.close()
            finally:
                server.shutdown()
                thread.join()

    def test_normal_local_document_import(self):
        data = json.dumps({"name": "sample.docx", "data": base64.b64encode(sample_docx()).decode()})
        status, headers, body = self.request(app.Handler, "POST", "/api/extract", data, {"Content-Type": "application/json"})
        self.assertEqual(status, 200)
        self.assertEqual(headers["cache-control"], "no-store")
        self.assertEqual(json.loads(body)["text"], "Example")

    def test_local_check_returns_the_submitted_text(self):
        data = {"text": "Short text for offline checking. " * 20,
                "options": {"web": False, "wiki": False, "science": False, "use_library": False}}
        with patch.object(app, "JOBS", {}):
            status, _, body = self.request(app.Handler, "POST", "/api/check", json.dumps(data), {"Content-Type": "application/json"})
            self.assertEqual(status, 200)
            job_id = json.loads(body)["id"]
            deadline = time.monotonic() + 2
            while time.monotonic() < deadline:
                status, _, body = self.request(app.Handler, "GET", "/api/status?id=" + job_id)
                self.assertEqual(status, 200)
                job = json.loads(body)
                if job["done"]:
                    self.assertFalse(job["error"])
                    self.assertEqual(job["result"]["text"].strip(), data["text"].strip())
                    return
            self.fail("Local job did not finish in time")

    def test_docx_limit(self):
        with patch.object(extract, "_MAX_DOCX_XML", 12):
            with self.assertRaises(ValueError):
                extract.docx_to_text(sample_docx())

    def test_local_origin_policy(self):
        host = "127.0.0.1:8765"
        self.assertTrue(app.local_request_allowed(host, f"http://{host}", "same-origin"))
        self.assertFalse(app.local_request_allowed(host, "https://example.org", "cross-site"))

    def test_dev_proxy_keeps_response_readable_and_isolates_navigation(self):
        with patch.object(sources, "http_get", return_value=("https://example.org/", "text/html", "utf-8", b"<p>Example</p>", 200)):
            status, headers, body = self.request(site_dev.Handler, "GET", "/proxy?url=https://example.org/")
        self.assertEqual((status, body), (200, b"<p>Example</p>"))
        self.assertEqual(headers["content-disposition"], "attachment")
        self.assertIn("sandbox", headers["content-security-policy"])

    def test_dev_pulse_accepts_normal_browser_mime(self):
        evt = json.dumps({"ev": "sto-count"})
        status, _, body = self.request(site_dev.Handler, "POST", "/pulse", evt, {"Content-Type": "text/plain"})
        self.assertEqual(status, 200)
        self.assertIn("today", json.loads(body))

    def test_outbound_socket_uses_the_validated_resolution(self):
        addr = ("93.184.216.34", 443)
        infos = [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", addr)]
        with patch.object(socket, "getaddrinfo", return_value=infos) as resolve, patch.object(socket, "socket") as make:
            client = sources._connect_public(("example.org", 443), 2, None)
        resolve.assert_called_once_with("example.org", 443, type=socket.SOCK_STREAM)
        client.connect.assert_called_once_with(addr)

    def test_python_proxy_enforces_expanded_response_limit(self):
        def response(data):
            from email.message import Message
            fake = Mock()
            fake.status = 200
            fake.headers = Message()
            fake.headers["Content-Encoding"] = "gzip"
            fake.headers["Content-Type"] = "text/plain; charset=utf-8"
            fake.geturl.return_value = "https://example.org/"
            fake.read.return_value = gzip.compress(data)
            return fake

        for body, cap, rejected in [(b"Example", 50, False), (b"A" * 100, 50, True)]:
            context = MagicMock()
            context.__enter__.return_value = response(body)
            with patch.object(sources._opener, "open", return_value=context):
                if rejected:
                    with self.assertRaises(ValueError):
                        sources.http_get("https://example.org/", max_bytes=cap)
                else:
                    self.assertEqual(sources.http_get("https://example.org/", max_bytes=cap)[3], body)

    def test_settings_and_reports_are_owner_private(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "settings.json"
            app.write_private_json(file, {"enabled": True})
            self.assertEqual(json.loads(file.read_text()), {"enabled": True})
            if os.name == "posix":
                self.assertEqual(file.stat().st_mode & 0o777, 0o600)

    def test_expired_disk_report_not_served(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(app, "JOBS_DIR", tmp):
            report_id = "1" * 32
            record = Path(app.job_file(report_id))
            record.write_text("{}")
            expired = time.time() - app.KEEP_SECONDS - 2
            os.utime(record, (expired, expired))
            with self.assertRaises(app.Refuse):
                app.job_status(report_id)


if __name__ == "__main__":
    unittest.main()
