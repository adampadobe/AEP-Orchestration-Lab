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
                    client.request("POST", "/api/aep", body, {"Content-Type": "application/json"})
                    response = client.getresponse()
                    self.assertEqual(response.status, 200)
                    response.read()
                    headers = request.call_args.kwargs["headers"]
                    self.assertEqual(headers["x-sandbox-name"], "selected")
                    self.assertEqual(headers["x-schema-id"], "schema")
                    self.assertIn("property=a&property=b", request.call_args.args[1])
            finally:
                client.close()
        finally:
            server.shutdown()
            thread.join()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
