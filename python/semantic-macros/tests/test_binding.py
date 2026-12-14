import importlib.util
import pathlib
import unittest
from types import SimpleNamespace
from unittest.mock import patch


path = pathlib.Path(__file__).resolve().parents[1] / "remote-script/SemanticMacros/runtime.py"
spec = importlib.util.spec_from_file_location("semantic_binding", path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class Parameter:
    def __init__(self, name, maximum, value, rounded=False, deferred=False):
        self.name = name
        self.original_name = "Macro 3" if name == "ATK" else name
        self.min, self.max = 0, maximum
        self._value = value
        self.is_enabled = True
        self.is_quantized = False
        self.rounded, self.deferred = rounded, deferred
        self.listeners = []
        self.queue = []
        self.writes = []
        self.on_write = None

    @property
    def value(self):
        return self._value

    @value.setter
    def value(self, value):
        self._value = round(value) if self.rounded else value
        self.writes.append(self._value)
        if self.on_write:
            self.on_write()
        if self.deferred:
            self.queue.extend(self.listeners)
        else:
            for callback in list(self.listeners):
                callback()

    def flush(self):
        pending, self.queue = self.queue, []
        for callback in pending:
            callback()

    def add_value_listener(self, callback):
        self.listeners.append(callback)

    def value_has_listener(self, callback):
        return callback in self.listeners

    def remove_value_listener(self, callback):
        self.listeners.remove(callback)


class FakeTimer:
    def __init__(self, callback, interval, repeat, start):
        self.callback = callback
        self.interval = interval
        self.repeat = repeat
        self.started = start
        self.stopped = False

    def stop(self):
        self.stopped = True


def watchable(obj):
    listeners = {}
    def add(collection, callback):
        listeners.setdefault(collection, []).append(callback)
    def remove(collection, callback):
        listeners[collection].remove(callback)
    def emit(collection):
        for callback in list(listeners.get(collection, [])):
            callback()
    for collection in ("tracks", "devices", "chains", "parameters"):
        setattr(obj, "add_" + collection + "_listener",
                lambda callback, name=collection: add(name, callback))
        setattr(obj, "remove_" + collection + "_listener",
                lambda callback, name=collection: remove(name, callback))
    obj.emit = emit
    return obj


class BindingTests(unittest.TestCase):
    def setUp(self):
        self.macro = Parameter("ATK", 127, 100, rounded=True, deferred=True)
        self.target = Parameter("OP 1 Attack", 1, 0.3333, deferred=True)
        self.plugin = SimpleNamespace(name="Pivot", class_name="AuPluginDevice",
                                      can_have_chains=False, parameters=[self.target])
        self.chain = SimpleNamespace(name="Pivot-1", devices=[self.plugin])
        self.rack = SimpleNamespace(name="OPZ Arp", class_name="InstrumentGroupDevice",
                                    can_have_chains=True, chains=[self.chain], parameters=[self.macro])
        self.track = SimpleNamespace(name="arp", devices=[self.rack])
        self.song = SimpleNamespace(tracks=[self.track], return_tracks=[],
                                    master_track=SimpleNamespace(name="Master", devices=[]))
        for obj in (self.song, self.track, self.rack, self.chain, self.plugin):
            watchable(obj)
        self.runtime = module.Inventory(lambda: self.song, "session", timer_factory=FakeTimer)
        self.runtime.SEMANTIC_RULES = dict(self.runtime.SEMANTIC_RULES,
                                           profiles=[dict(profile, active=True) for profile in
                                                     self.runtime.SEMANTIC_RULES["profiles"][:2]])
        track = self.runtime.read({})["items"][0]["id"]
        self.rack_id = self.page(track, "devices")[0]["id"]
        macro = self.page(self.rack_id, "parameters")[0]["id"]
        chain = self.page(self.rack_id, "chains")[0]["id"]
        plugin = self.page(chain, "devices")[0]["id"]
        target = self.page(plugin, "parameters")[0]["id"]
        self.macro_id, self.target_id = macro, target

    def page(self, node_id, collection):
        return self.runtime.read({"session_id": "session", "node_id": node_id,
                                  "collection": collection})["items"]

    def call(self, method, **params):
        result = self.runtime.dispatch(method, {"session_id": "session", **params})
        if method == "semantic.enable":
            for _ in range(1000):
                if not self.runtime.semantic_dirty and self.runtime.semantic_scan is None:
                    break
                self.runtime.tick()
            else:
                self.fail("discovery did not complete")
            result = self.runtime.dispatch("semantic.status", {"session_id": "session"})
        if method in ("semantic.enable", "semantic.status"):
            while result.get("next_offset") is not None:
                page = self.runtime.dispatch("semantic.status", {"session_id": "session",
                                            "offset": result["next_offset"]})
                result["bindings"].extend(page["bindings"])
                result["next_offset"] = page["next_offset"]
        return result

    def select(self):
        self.call("test.arm", rack_id=self.rack_id)
        return self.call("binding.select", macro_id=self.macro_id, target_id=self.target_id)

    def tearDown(self):
        self.runtime.close()

    def test_initialization_and_deferred_reverse_never_write_target(self):
        status = self.select()
        self.call("binding.enable", generation=status["generation"])
        self.assertEqual(self.target.writes, [])
        self.assertEqual(self.macro.value, 42)
        self.macro.flush()
        self.assertEqual(self.target.writes, [])
        self.target.value = 0.713
        self.target.flush()
        self.runtime.tick()
        self.macro.flush()
        self.runtime.tick()
        self.assertEqual(self.target.writes, [0.713])
        self.assertEqual(self.macro.value, 91)
        self.macro.value = 50
        self.macro.flush()
        self.runtime.tick()
        self.assertAlmostEqual(self.target.value, 50 / 127)
        self.target.flush()
        self.assertEqual(len(self.target.writes), 2)

    def test_fast_timer_processes_notifications_and_stops_on_disarm(self):
        selected = self.select()
        self.call("binding.enable", generation=selected["generation"])
        timer = self.runtime.fast_timer
        self.assertEqual(timer.interval, 10)
        self.assertTrue(timer.repeat and timer.started)
        self.macro.flush()
        timer.callback()
        self.macro.value = 64
        self.macro.flush()
        self.assertEqual(self.target.writes, [])
        timer.callback()
        self.assertAlmostEqual(self.target.value, 64 / 127)
        self.assertEqual(self.runtime.ticks, 0)
        self.assertEqual(self.call("binding.status")["fast_timer_ticks"], 2)
        self.call("test.disarm")
        self.assertTrue(timer.stopped)
        timer.callback()
        self.assertEqual(len(self.target.writes), 1)

    def test_fast_timer_is_shared_by_semantic_bindings(self):
        selected = self.call("semantic.enable", tracks=["arp"])
        timer = self.runtime.fast_timer
        self.assertIsNotNone(timer)
        self.assertEqual(len(selected["bindings"]), 1)
        self.macro.flush()
        timer.callback()
        self.target.value = 0.6
        self.target.flush()
        timer.callback()
        self.assertEqual(self.macro.value, 76)
        self.assertEqual(self.target.writes, [0.6])
        self.call("semantic.disable")
        self.assertTrue(timer.stopped)

    def test_semantic_initialization_retries_macro_conflict_without_overwriting_target(self):
        self.call("semantic.enable", tracks=["arp"])
        self.macro.value = 57
        self.macro.flush()
        self.runtime.fast_timer.callback()
        self.assertEqual(self.target.writes, [])
        self.assertEqual(self.macro.value, 42)
        self.macro.flush()
        self.runtime.fast_timer.callback()
        self.macro.value = 64
        self.macro.flush()
        self.runtime.fast_timer.callback()
        self.assertAlmostEqual(self.target.value, 64 / 127)

    def test_persistent_initialization_conflict_disables_binding_and_reports_error(self):
        self.call("semantic.enable", tracks=["arp"])
        self.macro.value = 57
        self.macro.flush()
        self.runtime.fast_timer.callback()
        self.macro.value = 57
        self.macro.flush()
        self.runtime.fast_timer.callback()
        status = self.call("semantic.status")
        self.assertEqual(status["bindings"], [])
        self.assertTrue(any("Macro changed during target initialization" in error for error in status["errors"]))
        self.assertEqual(self.target.writes, [])

    def test_unacknowledged_initialization_conflict_expires_safely(self):
        with patch.object(module.time, "monotonic", return_value=100.0) as clock:
            self.call("semantic.enable", tracks=["arp"])
            self.macro.value = 57
            clock.return_value = 100.51
            self.runtime.fast_timer.callback()
            status = self.call("semantic.status")
            self.assertEqual(status["bindings"], [])
            self.assertTrue(any("Macro changed during target initialization" in error for error in status["errors"]))
            self.assertEqual(self.target.writes, [])

    def test_suppression_expires_on_fast_timer_without_scheduler_ticks(self):
        with patch.object(module.time, "monotonic", return_value=100.0) as clock:
            selected = self.select()
            self.call("binding.enable", generation=selected["generation"])
            self.assertIn("macro", self.runtime.pending)
            clock.return_value = 100.4
            self.runtime.fast_timer.callback()
            self.assertIn("macro", self.runtime.pending)
            clock.return_value = 100.51
            self.runtime.fast_timer.callback()
            self.assertNotIn("macro", self.runtime.pending)
            self.assertEqual(self.runtime.ticks, 0)

    def test_synchronous_callbacks_and_target_reconciliation(self):
        self.macro.deferred = self.target.deferred = False
        status = self.select()
        self.call("binding.enable", generation=status["generation"])
        self.macro.value = 64
        self.runtime.tick()
        self.assertAlmostEqual(self.target.value, 64 / 127)
        self.assertEqual(len(self.target.writes), 1)
        self.target.deferred = True
        self.target.value = 0.25
        self.macro.value = 80
        self.runtime.tick()
        self.assertEqual(self.target.writes[-1], 0.25)
        self.assertEqual(self.macro.value, 32)
        self.target.flush()
        self.assertEqual(self.target.writes[-1], 0.25)

    def test_requires_arm_and_matching_generation(self):
        with self.assertRaises(ValueError):
            self.call("binding.enable")
        selected = self.select()
        status = self.call("binding.enable", generation=selected["generation"])
        with self.assertRaises(ValueError):
            self.call("parameter.write", endpoint="target", value=0.5,
                      generation=status["generation"] - 1)
        with self.assertRaises(ValueError):
            self.call("parameter.write", endpoint="target", value=float("nan"),
                      generation=status["generation"])
        self.call("test.disarm")
        self.assertEqual(self.macro.listeners, [])
        self.assertEqual(self.target.listeners, [])

    def test_removal_detaches_and_disarms(self):
        status = self.select()
        self.call("binding.enable", generation=status["generation"])
        self.chain.devices = []
        self.runtime.tick()
        self.assertIsNone(self.runtime.armed)
        self.assertFalse(self.runtime.enabled)
        self.assertEqual(self.macro.listeners, [])
        self.assertEqual(self.target.listeners, [])

    def test_explicit_replacement_rebind_is_target_authoritative(self):
        self.call("test.arm", rack_id=self.rack_id)
        status = self.call("binding.select", macro_id=self.macro_id, target_id=self.target_id,
                           auto_rebind=True)
        self.call("binding.enable", generation=status["generation"])
        self.chain.devices = []
        self.runtime.tick()
        self.assertFalse(self.runtime.enabled)
        self.assertTrue(self.call("binding.status")["waiting_for_replacement"])
        replacement = Parameter("OP 1 Attack", 1, 0.714)
        self.chain.devices = [SimpleNamespace(name="Pivot", class_name="AuPluginDevice",
                                              can_have_chains=False, parameters=[replacement])]
        for _ in range(10):
            self.runtime.tick()
        self.assertTrue(self.runtime.enabled)
        self.assertEqual(self.macro.value, 91)
        self.assertEqual(replacement.writes, [])

    def test_ambiguous_replacement_is_not_bound(self):
        self.call("test.arm", rack_id=self.rack_id)
        status = self.call("binding.select", macro_id=self.macro_id, target_id=self.target_id,
                           auto_rebind=True)
        self.call("binding.enable", generation=status["generation"])
        self.chain.devices = []
        self.runtime.tick()
        self.chain.devices = [self.plugin, self.plugin]
        for _ in range(10):
            self.runtime.tick()
        self.assertFalse(self.runtime.enabled)
        self.assertTrue(self.call("binding.status")["waiting_for_replacement"])
        self.call("test.disarm")
        self.assertFalse(self.call("binding.status")["waiting_for_replacement"])

    def test_explicit_wait_for_previously_identified_target(self):
        chain = self.page(self.rack_id, "chains")[0]["id"]
        self.chain.devices = []
        self.call("test.arm", rack_id=self.rack_id)
        status = self.call("binding.wait", macro_id=self.macro_id, chain_id=chain,
                           device_name="Pivot", device_class="AuPluginDevice",
                           parameter_name="OP 1 Attack", original_name="OP 1 Attack")
        self.assertTrue(status["waiting_for_replacement"])
        replacement = Parameter("OP 1 Attack", 1, 0.6)
        self.chain.devices = [SimpleNamespace(name="Pivot", class_name="AuPluginDevice",
                                              can_have_chains=False, parameters=[replacement])]
        for _ in range(10):
            self.runtime.tick()
        self.assertTrue(self.runtime.enabled)
        self.assertEqual(self.macro.value, 76)
        self.assertEqual(replacement.writes, [])

    def test_dispose_removes_active_listeners(self):
        status = self.select()
        self.call("binding.enable", generation=status["generation"])
        self.runtime.close()
        self.assertEqual(self.macro.listeners, [])
        self.assertEqual(self.target.listeners, [])
        self.assertFalse(self.runtime.enabled)

    def test_removed_parameter_listener_access_failure_does_not_stop_tick(self):
        status = self.select()
        self.call("binding.enable", generation=status["generation"])
        def invalid_listener(_callback):
            raise TypeError("invalid Live object")
        self.target.value_has_listener = invalid_listener
        self.chain.devices = []
        self.runtime.tick()
        self.assertIsNone(self.runtime.armed)
        self.assertFalse(self.runtime.enabled)
        self.assertEqual(self.macro.listeners, [])
        self.assertTrue(any("listener removal error" in event["disposition"] for event in self.runtime.events))

    def test_delayed_callback_after_expiry_does_not_echo(self):
        status = self.select()
        self.call("binding.enable", generation=status["generation"])
        for _ in range(6):
            self.runtime.tick()
        self.macro.flush()
        self.assertEqual(self.target.writes, [])
        self.macro.value = 25
        self.macro.flush()
        self.runtime.tick()
        self.assertAlmostEqual(self.target.value, 25 / 127)

    def test_delayed_macro_rounding_does_not_echo(self):
        self.macro.rounded = False
        self.target._value = 0.287
        status = self.select()
        self.call("binding.enable", generation=status["generation"])
        self.assertAlmostEqual(self.macro.value, 36.449)
        self.macro._value = 36
        self.macro.flush()
        self.runtime.tick()
        self.assertEqual(self.target.value, 0.287)
        self.assertEqual(self.target.writes, [])

    def test_exact_notification_then_rounded_notification_do_not_echo(self):
        self.macro.rounded = False
        self.target._value = 0.287
        status = self.select()
        self.call("binding.enable", generation=status["generation"])
        self.macro.flush()
        self.runtime.tick()
        self.macro._value = 36
        for callback in list(self.macro.listeners):
            callback()
        self.runtime.tick()
        self.assertEqual(self.target.value, 0.287)
        self.assertEqual(self.target.writes, [])

    def test_bounded_events_report_overflow(self):
        for _ in range(520):
            self.runtime._event("test", "observed", 0)
        page = self.call("events.read", after_seq=0, limit=2)
        self.assertTrue(page["overflow"])
        self.assertEqual(len(page["events"]), 2)
        self.assertEqual(page["next_cursor"], page["events"][-1]["seq"])

    def test_interleaved_target_change_reconciles_without_echo(self):
        self.macro.deferred = self.target.deferred = False
        status = self.select()
        self.call("binding.enable", generation=status["generation"])
        def interleave():
            self.macro.on_write = None
            self.target.value = 0.25
        self.macro.on_write = interleave
        self.target.value = 0.6
        self.runtime.tick()
        self.runtime.tick()
        self.assertEqual(self.target.writes, [0.6, 0.25])
        self.assertEqual(self.macro.value, 32)

    def test_rpc_stimulus_is_distinct_from_synchronization_writes(self):
        self.macro.deferred = self.target.deferred = False
        selected = self.select()
        status = self.call("binding.enable", generation=selected["generation"])
        self.call("parameter.write", endpoint="target", value=0.713,
                  generation=status["generation"])
        self.runtime.tick()
        events = self.call("events.read")["events"]
        self.assertTrue(any(event["source"] == "target" and event["disposition"] == "rpc-stimulus"
                            for event in events))
        self.assertFalse(any(event["source"] == "target" and event["disposition"] == "binding-write"
                             for event in events))
        self.assertEqual(self.target.value, 0.713)
        self.assertEqual(self.macro.value, 91)

    def test_multiple_targets_fan_out_without_echo_to_origin(self):
        second = Parameter("OP 1 Attack", 1, 0.8, deferred=True)
        plugin = SimpleNamespace(name="Pivot", class_name="AuPluginDevice",
                                 can_have_chains=False, parameters=[second])
        self.rack.chains.append(SimpleNamespace(name="Pivot-2", devices=[plugin]))
        chain = self.page(self.rack_id, "chains")[1]["id"]
        device = self.page(chain, "devices")[0]["id"]
        second_id = self.page(device, "parameters")[0]["id"]
        self.call("test.arm", rack_id=self.rack_id)
        status = self.call("binding.select", macro_id=self.macro_id,
                           target_ids=[self.target_id, second_id], auto_rebind=True)
        self.call("binding.enable", generation=status["generation"])
        self.assertEqual(self.target.writes, [])
        self.assertEqual(second.writes, [])
        self.macro.flush()
        self.runtime.tick()
        self.macro.value = 64
        self.macro.flush()
        self.runtime.tick()
        self.assertAlmostEqual(self.target.value, 64 / 127)
        self.assertAlmostEqual(second.value, 64 / 127)
        self.target.flush()
        second.flush()
        self.runtime.tick()
        before = len(second.writes)
        second.value = 0.713
        second.flush()
        self.runtime.tick()
        self.assertEqual(len(second.writes), before + 1)
        self.assertAlmostEqual(self.target.value, 0.713)
        self.assertEqual(self.macro.value, 91)
        self.macro.flush()
        self.target.flush()
        self.runtime.tick()
        self.assertEqual(len(second.writes), before + 1)
        first_before = len(self.target.writes)
        self.target.value = 0.21
        self.target.flush()
        self.runtime.tick()
        self.assertEqual(len(self.target.writes), first_before + 1)
        self.assertAlmostEqual(second.value, 0.21)
        self.assertEqual(self.macro.value, 27)
        self.rack.chains[1].devices = []
        self.runtime.tick()
        self.assertFalse(self.runtime.enabled)
        replacement = Parameter("OP 1 Attack", 1, 0.61, deferred=True)
        self.rack.chains[1].devices = [SimpleNamespace(
            name="Pivot", class_name="AuPluginDevice", can_have_chains=False, parameters=[replacement])]
        for _ in range(10):
            self.runtime.tick()
        self.assertTrue(self.runtime.enabled)
        self.assertEqual(replacement.writes, [])
        self.assertAlmostEqual(replacement.value, 0.61)

    def test_disabled_target_and_invalid_ranges_are_rejected(self):
        self.call("test.arm", rack_id=self.rack_id)
        self.target.is_enabled = False
        with self.assertRaises(ValueError):
            self.call("binding.select", macro_id=self.macro_id, target_id=self.target_id)
        self.target.is_enabled = True
        self.target.max = 0
        with self.assertRaises(ValueError):
            self.call("binding.select", macro_id=self.macro_id, target_id=self.target_id)

    def test_semantic_groups_are_independent_and_discover_added_devices(self):
        names = [("ATK", "Attack"), ("DEC", "Decay"),
                 ("SUS", "Sustain"), ("REL", "Release")]
        tracks = []
        for track_name in ("arp", "lead"):
            macros = [Parameter(name, 127, 0) for name, _ in names]
            for index, macro in enumerate(macros):
                macro.original_name = "Macro " + str(index + 1)
            targets = [Parameter("OP 1 " + name, 1, 0.2) for _, name in names]
            device = watchable(SimpleNamespace(name="Pivot", class_name="AuPluginDevice",
                                               can_have_chains=False, parameters=targets))
            chain = watchable(SimpleNamespace(name="Pivot-1", devices=[device]))
            rack = watchable(SimpleNamespace(name="Rack", class_name="InstrumentGroupDevice",
                                              can_have_chains=True, chains=[chain], parameters=macros))
            tracks.append(watchable(SimpleNamespace(name=track_name, devices=[rack])))
        self.song.tracks = tracks
        result = self.call("semantic.enable", tracks=["arp", "lead"])
        self.assertEqual(len(result["bindings"]), 8)
        self.assertEqual(result["errors"], [])
        first = self.runtime.dispatch("semantic.status", {"session_id": "session"})
        second = self.runtime.dispatch("semantic.status", {"session_id": "session", "offset": first["next_offset"]})
        self.assertEqual((len(first["bindings"]), len(second["bindings"])), (4, 4))
        self.assertIsNone(second["next_offset"])
        with self.assertRaises(ValueError):
            self.runtime.dispatch("semantic.status", {"session_id": "session", "limit": 5})
        arp = tracks[0].devices[0]
        lead = tracks[1].devices[0]
        arp.parameters[0].value = 64
        self.runtime.tick()
        self.assertAlmostEqual(arp.chains[0].devices[0].parameters[0].value, 64 / 127)
        self.assertAlmostEqual(lead.chains[0].devices[0].parameters[0].value, 0.2)
        self.assertAlmostEqual(arp.chains[0].devices[0].parameters[1].value, 0.2)
        new_targets = [Parameter(name, 1, 0.6) for _, name in names]
        plugin = watchable(SimpleNamespace(name="TyrellN6", class_name="AuPluginDevice",
                                           can_have_chains=False, parameters=new_targets))
        arp.chains.append(watchable(SimpleNamespace(name="Tyrell-1", devices=[plugin])))
        arp.emit("chains")
        for _ in range(10):
            self.runtime.tick()
        self.assertEqual(new_targets[0].writes, [])
        new_targets[0].value = 0.75
        self.runtime.tick()
        self.assertAlmostEqual(arp.chains[0].devices[0].parameters[0].value, 0.75)
        new_targets[0].value = 0.25
        new_targets.append(Parameter("Attack", 1, 0.5))
        plugin.emit("parameters")
        for _ in range(10):
            self.runtime.tick()
        status = self.call("semantic.status")
        self.assertTrue(any("ambiguous" in error for error in status["errors"]))
        self.assertEqual(len(status["bindings"]), 7)
        self.call("semantic.disable")
        self.assertEqual(arp.parameters[0].listeners, [])

    def test_semantic_rules_match_recognition(self):
        rules = self.call("semantic.rules")
        profiles = {profile["device"]: profile for profile in rules["profiles"]}
        self.assertEqual(profiles["Pivot"]["parameters"]["ATK"], module.rule("OP 1 Attack"))
        self.assertEqual(profiles["TyrellN6"]["parameters"]["REL"], module.rule("Release"))
        self.assertEqual(profiles["Pivot"]["tracks"], ["arp", "chord", "lead", "bass"])
        self.assertEqual(profiles["Pivot"]["device_class"], "AuPluginDevice")

    def test_semantic_discovery_uses_rule_data(self):
        self.target.name = self.target.original_name = "Custom Attack"
        self.runtime.SEMANTIC_RULES = dict(self.runtime.SEMANTIC_RULES, profiles=[
            {"device": "Pivot", "device_class": "AuPluginDevice", "active": True, "tracks": ["arp"], "parameters": {"ATK": module.rule("Custom Attack")}}])
        result = self.call("semantic.enable", tracks=["arp"])
        self.assertEqual(result["errors"], [])
        self.assertEqual(len(result["bindings"]), 1)
        self.macro.flush()
        self.runtime.fast_timer.callback()
        self.macro.value = 64
        self.macro.flush()
        self.runtime.tick()
        self.assertAlmostEqual(self.target.value, 64 / 127)

    def test_semantic_rules_apply_only_to_tagged_tracks(self):
        lead_target = Parameter("Lead Attack", 1, 0.6)
        lead_macro = Parameter("ATK", 127, 0)
        lead_plugin = watchable(SimpleNamespace(name="Pivot", class_name="AuPluginDevice",
                                                can_have_chains=False, parameters=[lead_target]))
        lead_chain = watchable(SimpleNamespace(name="Pivot", devices=[lead_plugin]))
        lead_rack = watchable(SimpleNamespace(name="Rack", class_name="InstrumentGroupDevice",
                                              can_have_chains=True, chains=[lead_chain], parameters=[lead_macro]))
        self.song.tracks.append(watchable(SimpleNamespace(name="lead", devices=[lead_rack])))
        self.runtime.SEMANTIC_RULES = dict(self.runtime.SEMANTIC_RULES, profiles=[
            {"device": "Pivot", "device_class": "AuPluginDevice", "active": True, "tracks": ["arp"], "parameters": {"ATK": module.rule("OP 1 Attack")}},
            {"device": "Pivot", "device_class": "AuPluginDevice", "active": True, "tracks": ["lead"], "parameters": {"ATK": module.rule("Lead Attack")}}])
        status = self.call("semantic.enable", tracks=["arp", "lead"])
        self.assertEqual(status["errors"], [])
        self.assertEqual(len(status["bindings"]), 2)
        self.assertEqual(self.macro.value, 42)
        self.assertAlmostEqual(lead_macro.value, 76.2)
        self.assertEqual(lead_target.writes, [])

    def test_overlapping_track_rules_fail_closed(self):
        self.runtime.SEMANTIC_RULES = dict(self.runtime.SEMANTIC_RULES, profiles=[
            {"device": "Pivot", "device_class": "AuPluginDevice", "active": True, "tracks": ["arp"], "parameters": {"ATK": module.rule("OP 1 Attack")}},
            {"device": "Pivot", "device_class": "AuPluginDevice", "active": True, "tracks": ["arp"], "parameters": {"ATK": module.rule("Other Attack")}}])
        status = self.call("semantic.enable", tracks=["arp"])
        self.assertEqual(status["bindings"], [])
        self.assertTrue(any("overlapping mapping rules" in error for error in status["errors"]))
        self.assertEqual(self.target.writes, [])

    def test_structure_change_cancels_queued_writes_before_discovery(self):
        self.call("semantic.enable", tracks=["arp"])
        self.macro.flush()
        self.runtime.fast_timer.callback()
        self.macro.value = 64
        self.macro.flush()
        self.assertEqual(self.target.writes, [])
        self.rack.emit("chains")
        status = self.call("semantic.status")
        self.assertEqual(status["bindings"], [])
        self.assertEqual(status["pending_tracks"], ["arp"])
        self.runtime.fast_timer.callback()
        self.assertEqual(self.target.writes, [])
        for _ in range(20):
            self.runtime.tick()
        self.assertEqual(len(self.call("semantic.status")["bindings"]), 1)
        self.assertEqual(self.target.writes, [])

    def test_semantic_events_expose_notification_and_binding_timestamps(self):
        self.call("semantic.enable", tracks=["arp"])
        self.macro.flush()
        self.runtime.fast_timer.callback()
        before = self.call("semantic.status")["bindings"][0]["event_seq"]
        self.macro.value = 64
        self.macro.flush()
        self.runtime.fast_timer.callback()
        events = self.call("semantic.events.read", track="arp", macro="ATK",
                           after_seq=before)["events"]
        queued = next(event for event in events
                      if event["source"] == "macro" and event["disposition"] == "queued")
        written = next(event for event in events
                       if event["source"] == "target" and event["disposition"] == "binding-write")
        self.assertLessEqual(queued["time"], written["time"])

    def test_missing_structural_listener_prevents_binding(self):
        del self.plugin.add_parameters_listener
        status = self.call("semantic.enable", tracks=["arp"])
        self.assertEqual(status["bindings"], [])
        self.assertTrue(any("parameters structural listener unavailable" in error
                            for error in status["errors"]))
        self.assertEqual(self.target.writes, [])

    def test_chain_gates_follow_selector_and_structural_changes(self):
        selector = Parameter("Chain Selector", 127, 0)
        self.rack.chain_selector = selector
        def gate():
            params = [Parameter(name, maximum, value) for name, maximum, value in (
                ("Device On", 1, 1), ("Mode", 2, 1), ("Operation", 2, 0),
                ("Range", 127, 0), ("Lowest", 127, 0))]
            return watchable(SimpleNamespace(name="Gate", class_name="MidiVelocity",
                                             can_have_chains=False, parameters=params))
        first, second = gate(), gate()
        self.chain.devices.insert(0, first)
        inner_chain = watchable(SimpleNamespace(name="inner", devices=[second]))
        nested_rack = watchable(SimpleNamespace(name="Nested", class_name="InstrumentGroupDevice",
                                                can_have_chains=True, chains=[inner_chain], parameters=[]))
        self.rack.chains.append(watchable(SimpleNamespace(name="second", devices=[nested_rack])))
        self.rack.chains.append(watchable(SimpleNamespace(name="no gate", devices=[])))
        self.call("semantic.enable", tracks=["arp"])
        self.assertEqual(first.parameters[0].writes, [])
        self.runtime.fast_timer.callback()
        self.assertEqual((first.parameters[0].value, second.parameters[0].value), (0, 1))
        selector.value = 10
        self.runtime.fast_timer.callback()
        self.assertEqual((first.parameters[0].value, second.parameters[0].value), (0, 1))
        selector.value = 11
        self.assertEqual((first.parameters[0].value, second.parameters[0].value), (0, 1))
        self.runtime.fast_timer.callback()
        self.assertEqual((first.parameters[0].value, second.parameters[0].value), (1, 0))
        selector.value = 22
        inner_chain.emit("devices")
        self.runtime.fast_timer.callback()
        self.assertEqual((first.parameters[0].value, second.parameters[0].value), (1, 0))
        for _ in range(1000):
            self.runtime.tick()
            if not self.runtime.semantic_dirty and self.runtime.semantic_scan is None:
                break
        self.runtime.fast_timer.callback()
        self.assertEqual((first.parameters[0].value, second.parameters[0].value), (1, 1))
        self.call("semantic.disable")
        self.assertEqual(selector.listeners, [])
        self.assertEqual(first.parameters[0].listeners, [])

    def test_invalid_gate_configuration_is_reported_and_recovers(self):
        self.rack.chain_selector = Parameter("Chain Selector", 127, 0)
        params = [Parameter(name, maximum, value) for name, maximum, value in (
            ("Device On", 1, 1), ("Mode", 2, 0), ("Operation", 2, 0),
            ("Range", 127, 0), ("Lowest", 127, 0))]
        self.chain.devices.insert(0, watchable(SimpleNamespace(
            name="Gate", class_name="MidiVelocity", can_have_chains=False, parameters=params)))
        self.call("semantic.enable", tracks=["arp"])
        self.runtime.fast_timer.callback()
        self.assertTrue(any("Gate must use" in error for error in self.call("semantic.status")["errors"]))
        self.assertEqual(params[0].writes, [])
        params[1].value = 1
        self.runtime.fast_timer.callback()
        self.assertFalse(any("Gate must use" in error for error in self.call("semantic.status")["errors"]))
        self.assertEqual(params[0].value, 0)

    def test_requested_fx_rules_support_nested_racks(self):
        self.runtime.SEMANTIC_RULES = dict(module.Inventory.SEMANTIC_RULES, profiles=[
            dict(profile, active=True) for profile in module.Inventory.SEMANTIC_RULES["profiles"]])
        fx1, fx2 = Parameter("FX1", 127, 0), Parameter("FX2", 127, 0)
        hpf, lpf = Parameter("HPF", 127, 0), Parameter("LPF", 127, 0)
        for index, macro in enumerate((fx1, fx2, hpf, lpf), 4):
            macro.original_name = "Macro " + str(index)
        self.rack.parameters.extend((fx1, fx2, hpf, lpf))
        echo, verb = Parameter("Dry/Wet Mix", 1, 0.1), Parameter("Mix", 1, 0.2)
        echo_device = watchable(SimpleNamespace(name="EchoMelt3", class_name="AuPluginDevice",
                                                can_have_chains=False, parameters=[echo]))
        verb_device = watchable(SimpleNamespace(name="ValhallaVintageVerb", class_name="AuPluginDevice",
                                                can_have_chains=False, parameters=[verb]))
        inner_chain = watchable(SimpleNamespace(name="Inner", devices=[echo_device, verb_device]))
        nested = watchable(SimpleNamespace(name="Nested", class_name="InstrumentGroupDevice",
                                           can_have_chains=True, chains=[inner_chain], parameters=[]))
        self.rack.chains.append(watchable(SimpleNamespace(name="Nested", devices=[nested])))
        status = self.call("semantic.enable", tracks=["arp"])
        self.assertEqual({binding["macro"] for binding in status["bindings"]}, {"ATK", "FX1", "FX2"})
        self.assertTrue(any("HPF: no supported targets" in error for error in status["errors"]))
        self.runtime.fast_timer.callback()
        fx1.value = 64
        self.runtime.fast_timer.callback()
        self.assertAlmostEqual(echo.value, 64 / 127)
        self.assertAlmostEqual(verb.value, 0.2)
        verb.value = 0.7
        self.runtime.fast_timer.callback()
        self.assertAlmostEqual(fx2.value, 0.7 * 127)
        self.assertEqual(verb.writes, [0.7])

    def test_frequency_curves_apply_in_both_directions(self):
        self.runtime.SEMANTIC_RULES = module.Inventory.SEMANTIC_RULES
        hpf, lpf = Parameter("HPF", 127, 0), Parameter("LPF", 127, 0)
        hpf.original_name, lpf.original_name = "Macro 5", "Macro 6"
        self.rack.parameters.extend((hpf, lpf))
        hp_frequency, lp_frequency = Parameter("Frequency", 1, 1 / 3), Parameter("Frequency", 1, 1)
        for name, parameter in (("HPF", hp_frequency), ("LPF", lp_frequency)):
            self.chain.devices.append(watchable(SimpleNamespace(
                name=name, class_name="AutoFilter2", can_have_chains=False, parameters=[parameter])))
        status = self.call("semantic.enable", tracks=["arp"])
        self.assertTrue({"HPF", "LPF"}.issubset({binding["macro"] for binding in status["bindings"]}))
        filters = {binding["macro"]: binding for binding in status["bindings"]}
        self.assertEqual(filters["HPF"]["curves"]["target"]["type"], "log_frequency")
        self.assertAlmostEqual(hpf.value, 63.5)
        self.assertAlmostEqual(lpf.value, 127)
        self.assertEqual(hp_frequency.writes, [])
        self.runtime.fast_timer.callback()
        hpf.value = 127
        lpf.value = 0
        self.runtime.fast_timer.callback()
        self.assertAlmostEqual(hp_frequency.value, 2 / 3)
        self.assertAlmostEqual(lp_frequency.value, module.math.log(100 / 20) / module.math.log(1000))
        self.runtime.fast_timer.callback()
        hp_frequency.value = 0
        lp_frequency.value = 1
        self.runtime.fast_timer.callback()
        self.assertAlmostEqual(hpf.value, 0)
        self.assertAlmostEqual(lpf.value, 127)
        self.runtime.fast_timer.callback()
        hp_frequency.value = 1 / 3
        lp_frequency.value = (module.math.log(100 / 20) / module.math.log(1000) + 1) / 2
        self.runtime.fast_timer.callback()
        self.assertAlmostEqual(hpf.value, 63.5)
        self.assertAlmostEqual(lpf.value, 63.5)

    def test_inactive_profile_is_not_discovered(self):
        self.runtime.SEMANTIC_RULES = dict(self.runtime.SEMANTIC_RULES, profiles=[
            dict(self.runtime.SEMANTIC_RULES["profiles"][0], active=False)])
        status = self.call("semantic.enable", tracks=["arp"])
        self.assertEqual(status["bindings"], [])
        self.assertEqual(self.target.writes, [])
        self.assertEqual(self.macro.value, 100)

    def test_duplicate_fx2_macros_are_not_guessed(self):
        self.runtime.SEMANTIC_RULES = dict(module.Inventory.SEMANTIC_RULES, profiles=[
            dict(profile, active=True) for profile in module.Inventory.SEMANTIC_RULES["profiles"]])
        first, second = Parameter("FX2", 127, 0), Parameter("FX2", 127, 0)
        first.original_name, second.original_name = "Macro 11", "Macro 14"
        self.rack.parameters.extend((first, second))
        status = self.call("semantic.enable", tracks=["arp"])
        self.assertTrue(any("FX2: expected exactly one Macro" in error for error in status["errors"]))
        self.assertFalse(any(binding["macro"] == "FX2" for binding in status["bindings"]))

    def test_explicit_rescan_invalidates_only_requested_track(self):
        self.call("semantic.enable", tracks=["arp"])
        self.assertTrue(self.call("semantic.rescan", track="arp")["pending"])
        status = self.call("semantic.status")
        self.assertEqual(status["bindings"], [])
        self.assertEqual(status["pending_tracks"], ["arp"])
        with self.assertRaises(ValueError):
            self.call("semantic.rescan", track="other")
