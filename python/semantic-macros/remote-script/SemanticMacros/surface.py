import hashlib
import importlib.machinery
import importlib.util
import os
import time
import uuid

from _Framework.ControlSurface import ControlSurface

from .rpc import RpcServer


RUNTIME_FILE = "runtime.py"


def _read_sources(directory):
    sources = {}
    for name in sorted(name for name in os.listdir(directory) if name.endswith(".py")):
        with open(os.path.join(directory, name), "rb") as source:
            sources[name] = source.read()
    if RUNTIME_FILE not in sources:
        raise ValueError("missing runtime source")
    return sources


def _source_hash(sources, include_runtime):
    digest = hashlib.sha256()
    for name, source in sources.items():
        if include_runtime or name != RUNTIME_FILE:
            digest.update(name.encode("utf-8") + b"\0" + source + b"\0")
    return digest.hexdigest()


class _SourceLoader(importlib.machinery.SourceFileLoader):
    def __init__(self, name, path, source):
        super(_SourceLoader, self).__init__(name, path)
        self.source = source

    def get_code(self, fullname):
        return self.source_to_code(self.source, self.path)


_LOADED_BOOTSTRAP_HASH = _source_hash(_read_sources(os.path.dirname(__file__)), False)


def _load_inventory(directory, sources, song, session):
    module_name = __package__ + "._reloadable_runtime"
    path = os.path.join(directory, RUNTIME_FILE)
    loader = _SourceLoader(module_name, path, sources[RUNTIME_FILE])
    spec = importlib.util.spec_from_loader(module_name, loader)
    module = importlib.util.module_from_spec(spec)
    loader.exec_module(module)
    return module.Inventory(song, session)


class SemanticMacros(ControlSurface):
    def __init__(self, c_instance):
        super(SemanticMacros, self).__init__(c_instance)
        self._active = True
        self._heartbeat = 0
        self._started = time.monotonic()
        self._session = uuid.uuid4().hex
        self._inventory = None
        self._generation = 0
        self._rpc = None
        self._error = None
        try:
            self._directory = os.path.dirname(__file__)
            with open(os.path.join(self._directory, ".token"), "r") as token_file:
                token = token_file.read().strip()
            with open(os.path.join(self._directory, ".build"), "r") as build_file:
                self._build = build_file.read().strip()
            sources = _read_sources(self._directory)
            if self._build != _source_hash(sources, True):
                raise ValueError("deployed build does not match source")
            self._bootstrap_hash = _source_hash(sources, False)
            if self._bootstrap_hash != _LOADED_BOOTSTRAP_HASH:
                raise ValueError("loaded bootstrap is stale; restart Live")
            self._inventory = _load_inventory(self._directory, sources, self.song, self._session)
            self._rpc = RpcServer(token, self._health, inventory=self._read_inventory,
                                  reload_runtime=self._reload_runtime, dispatch=self._dispatch,
                                  supports_method=self._supports_method)
            self.log_message("SemanticMacros RPC listening on 127.0.0.1:17843")
        except (OSError, ValueError, SyntaxError, ImportError, AttributeError) as error:
            self._error = str(error)
            self.log_message("SemanticMacros initialization error: " + self._error)
        self.schedule_message(1, self._tick)

    def _health(self):
        return {
            "protocol_version": 1,
            "build_id": self._build,
            "session_id": self._session,
            "live_version": None,
            "heartbeat": self._heartbeat,
            "uptime_seconds": time.monotonic() - self._started,
            "ready": self._error is None,
            "error": self._error,
            "stage": "stage-0-binding",
            "reload_generation": self._generation,
        }

    def _read_inventory(self, params):
        return self._inventory.read(params)

    def _dispatch(self, method, params):
        return self._inventory.dispatch(method, params)

    def _supports_method(self, method):
        return self._inventory.supports_method(method)

    def _reload_runtime(self):
        sources = _read_sources(self._directory)
        if _source_hash(sources, False) != self._bootstrap_hash:
            raise ValueError("bootstrap changed; restart Live")
        with open(os.path.join(self._directory, ".build"), "r") as build_file:
            build = build_file.read().strip()
        if build != _source_hash(sources, True):
            raise ValueError("deployed build does not match source")
        session = uuid.uuid4().hex
        replacement = _load_inventory(self._directory, sources, self.song, session)
        if self._inventory is not None:
            self._inventory.close()
        self._inventory = replacement
        self._session = session
        self._build = build
        self._generation += 1
        self.log_message("SemanticMacros runtime reloaded; build " + build)
        return {"build_id": build, "session_id": session,
                "reload_generation": self._generation}

    def _tick(self):
        if not self._active:
            return
        self._heartbeat += 1
        if self._inventory:
            self._inventory.tick()
        if self._rpc:
            try:
                self._rpc.poll()
            except OSError as error:
                self._error = str(error)
                self.log_message("SemanticMacros RPC error: " + self._error)
                self._rpc.close()
                self._rpc = None
        self.schedule_message(1, self._tick)

    def disconnect(self):
        self._active = False
        if self._inventory is not None:
            self._inventory.close()
        if self._rpc:
            self._rpc.close()
            self._rpc = None
        super(SemanticMacros, self).disconnect()
