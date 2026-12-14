import importlib.util
import json
import pathlib
import socket
import time
import unittest


path = pathlib.Path(__file__).resolve().parents[1] / "remote-script/SemanticMacros/rpc.py"
spec = importlib.util.spec_from_file_location("semantic_rpc", path)
rpc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rpc)
TOKEN = "a" * 64


class RpcTests(unittest.TestCase):
    def setUp(self):
        self.server = rpc.RpcServer(TOKEN, lambda: {"heartbeat": 1}, port=0)

    def tearDown(self):
        self.server.close()

    def request(self, data):
        client = socket.create_connection(self.server.socket.getsockname(), timeout=1)
        try:
            client.sendall(data)
            for _ in range(5):
                self.server.poll()
                time.sleep(0.01)
            return json.loads(client.makefile("rb").readline())
        finally:
            client.close()

    def test_fragmented_authenticated_health(self):
        client = socket.create_connection(self.server.socket.getsockname(), timeout=1)
        try:
            request = json.dumps({"jsonrpc": "2.0", "id": 1, "token": TOKEN, "method": "health"}).encode()
            client.sendall(request[:10])
            self.server.poll()
            client.sendall(request[10:] + b"\n")
            for _ in range(5):
                self.server.poll()
                time.sleep(0.01)
            self.assertEqual(json.loads(client.makefile("rb").readline())["result"]["heartbeat"], 1)
        finally:
            client.close()

    def test_authentication_and_unknown_method(self):
        def encode(token, method):
            return (json.dumps({"jsonrpc": "2.0", "id": 1, "token": token, "method": method}) + "\n").encode()
        self.assertEqual(self.request(encode("é" * 64, "health"))["error"]["code"], -32001)
        self.assertEqual(self.request(encode(TOKEN, "parameter.write"))["error"]["code"], -32601)

    def test_invalid_nonfinite_and_oversized(self):
        self.assertEqual(self.request(b'{"id":NaN}\n')["error"]["code"], -32600)
        self.assertEqual(self.request(b"x" * (rpc.MAX_MESSAGE + 1))["error"]["code"], -32002)

    def test_rejects_nonempty_params(self):
        response = self.request(json.dumps({"jsonrpc": "2.0", "id": 1, "token": TOKEN,
                                            "method": "health", "params": {"x": 1}}).encode() + b"\n")
        self.assertEqual(response["error"]["code"], -32602)

    def test_inventory_dispatch_requires_authentication(self):
        self.server.inventory = lambda params: {"page": params["offset"]}
        def encode(token):
            return (json.dumps({"jsonrpc": "2.0", "id": 1, "token": token,
                                "method": "inventory", "params": {"offset": 1}}) + "\n").encode()
        self.assertEqual(self.request(encode("wrong"))["error"]["code"], -32001)
        self.assertEqual(self.request(encode(TOKEN))["result"], {"page": 1})

    def test_reload_requires_authentication_and_no_arguments(self):
        calls = []
        self.server.reload_runtime = lambda: calls.append(True) or {"reload_generation": 1}
        def encode(token, params):
            return (json.dumps({"jsonrpc": "2.0", "id": 1, "token": token,
                                "method": "runtime.reload", "params": params}) + "\n").encode()
        self.assertEqual(self.request(encode("wrong", {}))["error"]["code"], -32001)
        self.assertEqual(self.request(encode(TOKEN, {"code": "bad"}))["error"]["code"], -32602)
        self.assertEqual(calls, [])
        self.assertEqual(self.request(encode(TOKEN, {}))["result"]["reload_generation"], 1)
        self.assertEqual(calls, [True])

    def test_binding_methods_reject_unauthenticated_calls(self):
        calls = []
        self.server.dispatch = lambda method, params: calls.append(method) or {}
        self.server.supports_method = lambda method: method == "binding.enable"
        def encode(token, method):
            return (json.dumps({"jsonrpc": "2.0", "id": 1, "token": token,
                                "method": method, "params": {}}) + "\n").encode()
        self.assertEqual(self.request(encode("wrong", "binding.enable"))["error"]["code"], -32001)
        self.assertEqual(calls, [])
        self.assertEqual(self.request(encode(TOKEN, "binding.enable"))["result"], {})
        self.assertEqual(calls, ["binding.enable"])
        self.assertEqual(self.request(encode(TOKEN, "execute"))["error"]["code"], -32601)

    def test_port_conflict_is_reported(self):
        with self.assertRaises(OSError):
            rpc.RpcServer(TOKEN, lambda: {}, self.server.socket.getsockname()[1])

    def test_multiple_ready_requests_are_bounded_and_fair(self):
        calls = []
        self.server.health = lambda: calls.append(True) or {"heartbeat": 1}
        clients = [socket.create_connection(self.server.socket.getsockname(), timeout=1) for _ in range(3)]
        try:
            request = json.dumps({"jsonrpc": "2.0", "id": 1, "token": TOKEN, "method": "health"}).encode() + b"\n"
            for client in clients:
                client.sendall(request)
            for _ in range(12):
                before = len(calls)
                self.server.poll()
                self.assertLessEqual(len(calls) - before, 1)
            self.assertEqual(len(calls), 3)
            for client in clients:
                self.assertEqual(json.loads(client.makefile("rb").readline())["result"]["heartbeat"], 1)
        finally:
            for client in clients:
                client.close()
