import hashlib
import importlib
import pathlib
import shutil
import sys
import tempfile
import types
import unittest
from unittest.mock import patch


SOURCE = pathlib.Path(__file__).resolve().parents[1] / "remote-script/SemanticMacros"


class FakeControlSurface:
    def __init__(self, _instance):
        self.messages = []
        self.track = types.SimpleNamespace(name="Track", devices=[])

    def song(self):
        return types.SimpleNamespace(tracks=[self.track], return_tracks=[],
                                     master_track=types.SimpleNamespace(name="Master", devices=[]))

    def schedule_message(self, _delay, _callback):
        pass

    def log_message(self, message):
        self.messages.append(message)

    def disconnect(self):
        pass


class FakeRpcServer:
    def __init__(self, _token, _health, **callbacks):
        self.callbacks = callbacks
        self.closed = False

    def close(self):
        self.closed = True


class ReloadTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.temp.name)
        self.package = self.root / "semantic_reload_test"
        self.package.mkdir()
        for path in SOURCE.glob("*.py"):
            shutil.copyfile(path, self.package / path.name)
        (self.package / ".token").write_text("a" * 64)
        self.write_build()
        framework = types.ModuleType("_Framework")
        control = types.ModuleType("_Framework.ControlSurface")
        control.ControlSurface = FakeControlSurface
        self.modules = patch.dict(sys.modules, {"_Framework": framework,
                                                "_Framework.ControlSurface": control})
        self.modules.start()
        sys.path.insert(0, str(self.root))
        self.module = importlib.import_module("semantic_reload_test.surface")
        self.module.RpcServer = FakeRpcServer
        self.surface = self.module.SemanticMacros(None)
        self.assertIsNone(self.surface._error)

    def tearDown(self):
        self.surface.disconnect()
        sys.path.remove(str(self.root))
        self.modules.stop()
        self.temp.cleanup()

    def write_build(self):
        digest = hashlib.sha256()
        for path in sorted(self.package.glob("*.py")):
            digest.update(path.name.encode() + b"\0" + path.read_bytes() + b"\0")
        build = digest.hexdigest()
        (self.package / ".build").write_text(build)
        return build

    def test_reload_uses_new_source_disposes_old_and_invalidates_session(self):
        old = self.surface._inventory
        old_session = self.surface._session
        node = old.read({})["items"][0]["id"]
        runtime = self.package / "runtime.py"
        runtime.write_text(runtime.read_text().replace("MAX_NODES = 4096", "MAX_NODES = 4097"))
        build = self.write_build()
        result = self.surface._reload_runtime()
        self.assertEqual(result["build_id"], build)
        self.assertEqual(self.surface._inventory.MAX_NODES, 4097)
        self.assertEqual(result["reload_generation"], 1)
        self.assertNotEqual(result["session_id"], old_session)
        with self.assertRaises(ValueError):
            old.read({})
        with self.assertRaises(ValueError):
            self.surface._read_inventory({"node_id": node, "session_id": old_session, "collection": "devices"})
        self.assertEqual(self.surface._rpc.callbacks["inventory"]({})["total"], 1)

    def test_bootstrap_change_requires_restart(self):
        surface = self.package / "surface.py"
        surface.write_text(surface.read_text() + "\n# changed\n")
        self.write_build()
        with self.assertRaisesRegex(ValueError, "restart Live"):
            self.surface._reload_runtime()
        self.assertTrue(self.surface._inventory.active)
        self.assertEqual(self.surface._generation, 0)
        reselected = self.module.SemanticMacros(None)
        try:
            self.assertIn("loaded bootstrap is stale", reselected._error)
            self.assertIsNone(reselected._rpc)
        finally:
            reselected.disconnect()

    def test_reselection_reads_current_runtime_not_cached_module(self):
        runtime = self.package / "runtime.py"
        runtime.write_text(runtime.read_text().replace("MAX_NODES = 4096", "MAX_NODES = 4097"))
        build = self.write_build()
        reselected = self.module.SemanticMacros(None)
        try:
            self.assertIsNone(reselected._error)
            self.assertEqual(reselected._build, build)
            self.assertEqual(reselected._inventory.MAX_NODES, 4097)
        finally:
            reselected.disconnect()

    def test_invalid_runtime_and_build_leave_old_runtime_active(self):
        runtime = self.package / "runtime.py"
        runtime.write_text("invalid python !!!")
        with self.assertRaisesRegex(ValueError, "does not match"):
            self.surface._reload_runtime()
        self.write_build()
        with self.assertRaises(SyntaxError):
            self.surface._reload_runtime()
        self.assertTrue(self.surface._inventory.active)
        self.assertEqual(self.surface._read_inventory({})["total"], 1)

    def test_reload_updates_supported_rpc_methods(self):
        supports = self.surface._rpc.callbacks["supports_method"]
        self.assertTrue(supports("binding.status"))
        runtime = self.package / "runtime.py"
        runtime.write_text(runtime.read_text().replace('"binding.status": set(),', '"new.status": set(),'))
        self.write_build()
        self.surface._reload_runtime()
        self.assertFalse(supports("binding.status"))
        self.assertTrue(supports("new.status"))
