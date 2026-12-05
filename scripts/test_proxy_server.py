import json
import threading
import unittest
from http.client import HTTPConnection
from http.server import HTTPServer
from unittest.mock import patch

import proxy_server


class ProxyCatalogTest(unittest.TestCase):
    def test_local_capability_and_sandbox_header_forwarding(self):
        server = HTTPServer(("127.0.0.1", 0), proxy_server.Handler)
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            client = HTTPConnection("127.0.0.1", server.server_port)
            try:
                client.request("GET", "/api/local-proxy/capabilities")
                response = client.getresponse()
                self.assertEqual(response.status, 200)
                self.assertEqual(json.loads(response.read()), {
                    "ok": True, "decisioningCatalogViaAep": True,
                })

                with patch.object(proxy_server, "AdobeAuth"), \
                     patch.object(proxy_server, "aep_request_headers", return_value={"x-sandbox-name": "default"}), \
                     patch.object(proxy_server.requests, "request") as request:
                    request.return_value.status_code = 200
                    request.return_value.headers = {"Content-Type": "application/json"}
                    request.return_value.json.return_value = {"results": []}
                    body = json.dumps({
                        "method": "GET",
                        "path": "/data/core/dps/offer-items",
                        "params": {"property": ["a", "b"]},
                        "platform_headers": {"x-sandbox-name": "selected", "x-schema-id": "schema"},
                    })
                    client.request("POST", "/api/aep", body, {
                        "Content-Type": "application/json",
                        "Origin": f"http://127.0.0.1:{server.server_port}",
                    })
                    response = client.getresponse()
                    self.assertEqual(response.status, 200)
                    response.read()
                    headers = request.call_args.kwargs["headers"]
                    self.assertEqual(headers["x-sandbox-name"], "selected")
                    self.assertEqual(headers["x-schema-id"], "schema")
                    self.assertIn("property=a&property=b", request.call_args.args[1])
                    self.assertFalse(request.call_args.kwargs["allow_redirects"])
            finally:
                client.close()
        finally:
            server.shutdown()
            thread.join()
            server.server_close()

    def test_sandbox_override_rejects_untrusted_origins_and_non_catalog_reads(self):
        server = HTTPServer(("127.0.0.1", 0), proxy_server.Handler)
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            with patch.object(proxy_server, "AdobeAuth"), \
                 patch.object(proxy_server, "aep_request_headers", return_value={"x-sandbox-name": "default"}), \
                 patch.object(proxy_server.requests, "request") as request:
                request.return_value.status_code = 200
                request.return_value.headers = {"Content-Type": "application/json"}
                request.return_value.json.return_value = {"results": []}
                port = server.server_port
                cases = [
                    ("GET", "/data/core/dps/offer-items", "https://evil.example", None),
                    ("GET", "/data/core/dps/offer-items", "null", None),
                    ("GET", "/data/core/dps/offer-items", None, None),
                    ("GET", "/data/core/dps/offer-items", f"http://localhost:{port}", None),
                    ("GET", "/data/core/dps/offer-items", f"http://127.0.0.1:{port}", f"evil.example:{port}"),
                    ("DELETE", "/data/core/dps/offer-items", f"http://127.0.0.1:{port}", None),
                    ("GET", "/data/core/dps/offer-items/one", f"http://127.0.0.1:{port}", None),
                    ("GET", "/data/core/dps/offer-items?other=1", f"http://127.0.0.1:{port}", None),
                    ("GET", "/data/core/ups/segment/definitions/../other", f"http://127.0.0.1:{port}", None),
                ]
                for method, path, origin, host in cases:
                    with self.subTest(method=method, path=path, origin=origin, host=host):
                        client = HTTPConnection("127.0.0.1", port)
                        headers = {"Content-Type": "application/json"}
                        if origin is not None:
                            headers["Origin"] = origin
                        if host is not None:
                            headers["Host"] = host
                        body = json.dumps({
                            "method": method, "path": path,
                            "platform_headers": {"X-Sandbox-Name": "selected"},
                        })
                        try:
                            client.request("POST", "/api/aep", body, headers)
                            response = client.getresponse()
                            self.assertEqual(response.status, 403)
                            response.read()
                        finally:
                            client.close()
                client = HTTPConnection("127.0.0.1", port)
                try:
                    headers = {"Content-Type": "application/json", "Origin": "https://evil.example"}
                    client.request("OPTIONS", "/api/aep", headers=headers)
                    response = client.getresponse()
                    self.assertEqual(response.status, 403)
                    response.read()
                    client.request("POST", "/api/aep", json.dumps({
                        "method": "DELETE", "path": "/data/core/dps/offer-items/one",
                    }), headers)
                    response = client.getresponse()
                    self.assertEqual(response.status, 403)
                    response.read()
                finally:
                    client.close()
                request.assert_not_called()
                client = HTTPConnection("127.0.0.1", port)
                try:
                    body = json.dumps({
                        "method": "GET", "path": "/data/core/ups/segment/definitions/segment-1",
                        "platform_headers": {"x-sandbox-name": "selected"},
                    })
                    client.request("POST", "/api/aep", body, {
                        "Content-Type": "application/json", "Origin": f"http://127.0.0.1:{port}",
                    })
                    response = client.getresponse()
                    self.assertEqual(response.status, 200)
                    response.read()
                    self.assertFalse(request.call_args.kwargs["allow_redirects"])
                finally:
                    client.close()
        finally:
            server.shutdown()
            thread.join()
            server.server_close()

    def test_existing_cli_proxy_call_without_origin_still_works(self):
        server = HTTPServer(("127.0.0.1", 0), proxy_server.Handler)
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            with patch.object(proxy_server, "AdobeAuth"), \
                 patch.object(proxy_server, "aep_request_headers", return_value={"x-sandbox-name": "default"}), \
                 patch.object(proxy_server.requests, "request") as request:
                request.return_value.status_code = 200
                request.return_value.headers = {"Content-Type": "application/json"}
                request.return_value.json.return_value = {"results": []}
                client = HTTPConnection("127.0.0.1", server.server_port)
                try:
                    body = json.dumps({"method": "GET", "path": "/data/core/dps/tags"})
                    client.request("POST", "/api/aep", body, {"Content-Type": "application/json"})
                    response = client.getresponse()
                    self.assertEqual(response.status, 200)
                    response.read()
                    self.assertEqual(request.call_args.kwargs["headers"]["x-sandbox-name"], "default")
                finally:
                    client.close()
        finally:
            server.shutdown()
            thread.join()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
