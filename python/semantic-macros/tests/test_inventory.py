import importlib.util
import pathlib
import unittest
from types import SimpleNamespace


path = pathlib.Path(__file__).resolve().parents[1] / "remote-script/SemanticMacros/runtime.py"
spec = importlib.util.spec_from_file_location("semantic_inventory", path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def parameter(name, value):
    return SimpleNamespace(name=name, original_name=name, min=0, max=1, value=value,
                           is_enabled=True, is_quantized=False)


class InventoryTests(unittest.TestCase):
    def setUp(self):
        self.plugin = SimpleNamespace(name="TyrellN6", class_name="PluginDevice",
                                      can_have_chains=False,
                                      parameters=[parameter("Attack", 0.1), parameter("Attack", 0.8)])
        self.chain = SimpleNamespace(name="Chain", devices=[self.plugin])
        self.rack = SimpleNamespace(name="Rack", class_name="InstrumentGroupDevice",
                                    can_have_chains=True, chains=[self.chain], parameters=[])
        self.track = SimpleNamespace(name="Track", devices=[self.rack])
        self.song = SimpleNamespace(tracks=[self.track], return_tracks=[],
                                    master_track=SimpleNamespace(name="Master", devices=[]))
        self.inventory = module.Inventory(lambda: self.song, "session-a")

    def children(self, node_id=None, collection="tracks", **kwargs):
        params = dict(collection=collection, **kwargs)
        if node_id:
            params.update(node_id=node_id, session_id="session-a")
        return self.inventory.read(params)

    def test_nested_inventory_distinguishes_duplicate_parameters(self):
        track = self.children()["items"][0]
        rack = self.children(track["id"], "devices")["items"][0]
        chain = self.children(rack["id"], "chains")["items"][0]
        plugin = self.children(chain["id"], "devices")["items"][0]
        first = self.children(plugin["id"], "parameters", limit=1)
        second = self.children(plugin["id"], "parameters", offset=first["next_offset"])
        self.assertEqual(first["schema_version"], 1)
        self.assertEqual((first["items"][0]["name"], first["items"][0]["index"]), ("Attack", 0))
        self.assertEqual((second["items"][0]["name"], second["items"][0]["index"]), ("Attack", 1))
        self.assertNotEqual(first["items"][0]["id"], second["items"][0]["id"])
        self.assertEqual(first["items"][0]["path"], ["Track", "Rack", "Chain", "TyrellN6", "Attack"])
        self.assertEqual(self.children()["items"][0]["id"], track["id"])

    def test_rejects_stale_session_and_removed_object(self):
        track = self.children()["items"][0]
        with self.assertRaises(ValueError):
            self.inventory.read({"node_id": track["id"], "session_id": "old", "collection": "devices"})
        self.song.tracks = []
        with self.assertRaises(ValueError):
            self.children(track["id"], "devices")

    def test_validates_bounds_and_nonfinite_values(self):
        with self.assertRaises(ValueError):
            self.children(limit=9)
        track = self.children()["items"][0]
        rack = self.children(track["id"], "devices")["items"][0]
        chain = self.children(rack["id"], "chains")["items"][0]
        plugin = self.children(chain["id"], "devices")["items"][0]
        self.plugin.parameters[0].value = float("nan")
        with self.assertRaises(ValueError):
            self.children(plugin["id"], "parameters")
