import hmac
import json
import socket
import time


MAX_MESSAGE = 16384
MAX_CLIENTS = 8
CLIENT_TIMEOUT = 5.0


def _reject_constant(value):
    raise ValueError("nonfinite JSON value")


class RpcServer:
    def __init__(self, token, health, port=17843, inventory=None, reload_runtime=None,
                 dispatch=None, supports_method=None):
        if len(token) != 64 or any(c not in "0123456789abcdef" for c in token):
            raise ValueError("invalid RPC token")
        self.token = token
        self.health = health
        self.inventory = inventory
        self.reload_runtime = reload_runtime
        self.dispatch = dispatch
        self.supports_method = supports_method
        self.clients = {}
        self.socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            self.socket.setblocking(False)
            self.socket.bind(("127.0.0.1", port))
            self.socket.listen(MAX_CLIENTS)
        except OSError:
            self.socket.close()
            raise

    def close(self):
        for client in list(self.clients):
            self._close_client(client)
        self.socket.close()

    def _close_client(self, client):
        self.clients.pop(client, None)
        client.close()

    def _response(self, data):
        request_id = None
        try:
            request = json.loads(data.decode("utf-8"), parse_constant=_reject_constant)
            if not isinstance(request, dict):
                raise ValueError("request must be an object")
            request_id = request.get("id")
            if (isinstance(request_id, bool) or
                    not isinstance(request_id, (str, int))):
                raise ValueError("id must be a string or integer")
            if request.get("jsonrpc") != "2.0" or not isinstance(request.get("method"), str):
                raise ValueError("invalid JSON-RPC request")
            token = request.get("token")
            if (not isinstance(token, str) or len(token) != 64 or
                    any(c not in "0123456789abcdef" for c in token) or
                    not hmac.compare_digest(token, self.token)):
                return self._error(request_id, -32001, "authentication failed")
            params = request.get("params", {})
            if not isinstance(params, dict):
                return self._error(request_id, -32602, "invalid parameters")
            if request["method"] == "health":
                if params:
                    return self._error(request_id, -32602, "invalid parameters")
                result = self.health()
            elif request["method"] == "inventory" and self.inventory is not None:
                try:
                    result = self.inventory(params)
                except ValueError as error:
                    return self._error(request_id, -32602, str(error))
                except (RuntimeError, ReferenceError, AttributeError) as error:
                    return self._error(request_id, -32010, "Live object unavailable: " + str(error))
            elif request["method"] == "runtime.reload" and self.reload_runtime is not None:
                if params:
                    return self._error(request_id, -32602, "invalid parameters")
                try:
                    result = self.reload_runtime()
                except (OSError, SyntaxError, ImportError, ValueError, RuntimeError, AttributeError) as error:
                    return self._error(request_id, -32020, "reload failed: " + str(error))
            elif (self.dispatch is not None and self.supports_method is not None and
                  self.supports_method(request["method"])):
                try:
                    result = self.dispatch(request["method"], params)
                except ValueError as error:
                    return self._error(request_id, -32602, str(error))
                except (RuntimeError, ReferenceError, AttributeError) as error:
                    return self._error(request_id, -32010, "Live object unavailable: " + str(error))
            else:
                return self._error(request_id, -32601, "method not found")
            return {"jsonrpc": "2.0", "id": request_id, "result": result}
        except (UnicodeDecodeError, ValueError, RecursionError):
            return self._error(request_id, -32600, "invalid request")

    @staticmethod
    def _error(request_id, code, message):
        return {"jsonrpc": "2.0", "id": request_id,
                "error": {"code": code, "message": message}}

    def poll(self):
        deadline = time.monotonic() + 0.002
        for _ in range(MAX_CLIENTS):
            try:
                client, _ = self.socket.accept()
            except BlockingIOError:
                break
            client.setblocking(False)
            if len(self.clients) >= MAX_CLIENTS:
                client.close()
            else:
                self.clients[client] = [bytearray(), b"", time.monotonic()]
        for client, state in list(self.clients.items()):
            if time.monotonic() >= deadline:
                break
            self.clients.pop(client)
            self.clients[client] = state
            if time.monotonic() - state[2] > CLIENT_TIMEOUT:
                self._close_client(client)
                continue
            try:
                if state[1]:
                    sent = client.send(state[1])
                    state[1] = state[1][sent:]
                    if not state[1]:
                        self._close_client(client)
                    continue
                chunk = client.recv(MAX_MESSAGE + 1)
                if not chunk:
                    self._close_client(client)
                    continue
                state[0].extend(chunk)
                if len(state[0]) > MAX_MESSAGE:
                    response = self._error(None, -32002, "message too large")
                elif b"\n" in state[0]:
                    line, remainder = bytes(state[0]).split(b"\n", 1)
                    response = (self._error(None, -32600, "one request per connection")
                                if remainder else self._response(line))
                else:
                    continue
                state[1] = json.dumps(response, allow_nan=False, separators=(",", ":")).encode() + b"\n"
                if len(state[1]) > MAX_MESSAGE:
                    state[1] = json.dumps(self._error(response.get("id"), -32002, "response too large")).encode() + b"\n"
                break
            except BlockingIOError:
                continue
            except (ConnectionError, OSError):
                self._close_client(client)
