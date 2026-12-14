import math
import time
import uuid
from collections import deque

LINEAR = {"type": "linear"}


def rule(parameter, curve=LINEAR):
    return {"parameter": parameter, "curve": curve}


class Inventory:
    MAX_NODES = 4096
    METHOD_PARAMS = {
        "test.arm": {"rack_id"}, "test.disarm": set(),
        "binding.select": {"macro_id", "target_id", "target_ids", "auto_rebind"}, "binding.enable": {"generation"},
        "binding.wait": {"macro_id", "chain_id", "device_name", "device_class",
                         "parameter_name", "original_name"},
        "binding.disable": set(), "binding.status": set(),
        "parameter.read": {"endpoint", "generation"},
        "parameter.write": {"endpoint", "generation", "value"},
        "events.read": {"after_seq", "limit"},
        "semantic.enable": {"tracks"}, "semantic.disable": set(), "semantic.status": {"offset", "limit"},
        "semantic.rules": set(),
        "semantic.rescan": {"track"},
        "semantic.parameter.write": {"track", "macro", "endpoint", "value", "generation"},
        "semantic.events.read": {"track", "macro", "after_seq", "limit"},
    }
    SEMANTIC_RULES = {
        "macro_original_prefix": "Macro ",
        "profiles": [
            {"device": "Pivot", "device_class": "AuPluginDevice", "active": True, "tracks": ["arp", "chord", "lead", "bass"],
             "parameters": {"ATK": rule("OP 1 Attack"), "DEC": rule("OP 1 Decay"),
                            "SUS": rule("OP 1 Sustain"), "REL": rule("OP 1 Release")}},
            {"device": "TyrellN6", "device_class": "AuPluginDevice", "active": True, "tracks": ["arp", "chord", "lead", "bass"],
             "parameters": {"ATK": rule("Attack"), "DEC": rule("Decay"), "SUS": rule("Sustain"), "REL": rule("Release")}},
            {"device": "EchoMelt3", "device_class": "AuPluginDevice", "active": True, "tracks": ["arp", "chord", "lead", "bass"],
             "parameters": {"FX1": rule("Dry/Wet Mix")}},
            {"device": "ValhallaVintageVerb", "device_class": "AuPluginDevice", "active": True, "tracks": ["arp", "chord", "lead", "bass"],
             "parameters": {"FX2": rule("Mix")}},
            {"device": "HPF", "device_class": "AutoFilter2", "active": True, "tracks": ["arp", "chord", "lead", "bass"],
             "parameters": {"HPF": rule("Frequency", {"type": "log_frequency", "min_hz": 20, "max_hz": 2000,
                                                        "target_min_hz": 20, "target_max_hz": 20000, "estimated": True})}},
            {"device": "LPF", "device_class": "AutoFilter2", "active": True, "tracks": ["arp", "chord", "lead", "bass"],
             "parameters": {"LPF": rule("Frequency", {"type": "log_frequency", "min_hz": 100, "max_hz": 20000,
                                                        "target_min_hz": 20, "target_max_hz": 20000, "estimated": True}),
                            "LPF RES": rule("Resonance")}},
        ],
        "recognition": (
            "Each selected track must contain one top-level rack. Nested chain devices are recognized. "
            "Device name and class, Macro name, and exposed parameter name and original name must match exactly."
        ),
        "sync_behavior": (
            "The first recognized target initializes the Macro without changing targets. Macro changes update "
            "all targets; a target change updates the Macro and other targets. Missing parameters are reported "
            "and omitted; duplicate matches suspend the affected binding. Tyrell controls must expose the "
            "intended first ADSR."
        ),
    }

    def __init__(self, song, session, timer_factory=None, timer_owner=True):
        self.song = song
        self.session = session
        self.nodes = {}
        self.keys = {}
        self.active = True
        self.armed = None
        self.selected = None
        self.enabled = False
        self.generation = 0
        self.events = deque(maxlen=512)
        self.sequence = 0
        self.last = {}
        self.writing = None
        self.pending = {}
        self.ticks = 0
        self.reconcile = False
        self.notifications = set()
        self.recovery = None
        self.callbacks = {}
        self.semantic_tracks = None
        self.semantic_bindings = {}
        self.semantic_errors = []
        self.semantic_generation = 0
        self.semantic_revision = 0
        self.semantic_dirty = set()
        self.semantic_scan = None
        self.semantic_scan_track = None
        self.semantic_watchers = {}
        self.semantic_track_errors = {}
        self.gate_states = {}
        self.gate_errors = {}
        self.suspended = False
        self.timer_factory = timer_factory
        self.timer_owner = timer_owner
        self.fast_timer = None
        self.fast_timer_ticks = 0
        self.curves = {}
        self.initializing_macro = False
        self.initialization_retries = 0
        self.binding_error = None

    def close(self):
        self._stop_fast_timer()
        self._stop_semantic()
        self._disable()
        self.recovery = None
        self.active = False
        self.nodes.clear()
        self.keys.clear()

    def _children(self, node, collection):
        if node is None:
            if collection == "tracks":
                return self.song().tracks, "track"
            if collection == "return_tracks":
                return self.song().return_tracks, "track"
            if collection == "master_track":
                return (self.song().master_track,), "track"
        else:
            obj, kind = node["object"], node["kind"]
            if kind in ("track", "chain") and collection == "devices":
                return obj.devices, "device"
            if kind == "device" and collection == "parameters":
                return obj.parameters, "parameter"
            if kind == "device" and collection == "chains" and obj.can_have_chains:
                return obj.chains, "chain"
        raise ValueError("invalid collection for node")

    def _validate_node(self, node_id):
        if not isinstance(node_id, str):
            raise ValueError("unknown or stale node")
        node = self.nodes.get(node_id)
        if node is None:
            raise ValueError("unknown or stale node")
        parent = self._validate_node(node["parent"]) if node["parent"] else None
        children, _ = self._children(parent, node["collection"])
        if node["index"] >= len(children) or children[node["index"]] != node["object"]:
            raise ValueError("unknown or stale node")
        return node

    def _describe(self, obj, kind, index, parent, collection, path):
        key = (parent, collection, index)
        node_id = self.keys.get(key)
        if node_id is None or self.nodes[node_id]["object"] != obj:
            if len(self.nodes) >= self.MAX_NODES:
                raise ValueError("inventory node limit reached; reload the surface")
            node_id = uuid.uuid4().hex
            self.keys[key] = node_id
        name = str(obj.name)
        entry = {"id": node_id, "kind": kind, "index": index,
                 "name": name, "path": path + [name]}
        if kind in ("track", "chain", "device"):
            collections = {"track": ("devices",), "chain": ("devices",),
                           "device": ("chains", "parameters")}[kind]
            entry["observable_collections"] = [
                collection for collection in collections
                if callable(getattr(obj, "add_" + collection + "_listener", None)) and
                callable(getattr(obj, "remove_" + collection + "_listener", None))]
        if kind == "device":
            entry["class_name"] = str(obj.class_name)
            entry["can_have_chains"] = bool(obj.can_have_chains)
        elif kind == "parameter":
            for key in ("min", "max", "value"):
                value = float(getattr(obj, key))
                if not math.isfinite(value):
                    raise ValueError("nonfinite parameter value")
                entry[key] = value
            entry["is_enabled"] = bool(obj.is_enabled)
            entry["is_quantized"] = bool(obj.is_quantized)
            original_name = getattr(obj, "original_name", None)
            if original_name is not None:
                entry["original_name"] = str(original_name)
        self.nodes[node_id] = {"object": obj, "kind": kind, "parent": parent,
                               "collection": collection, "index": index,
                               "path": entry["path"]}
        return entry

    def read(self, params):
        if not self.active:
            raise ValueError("inventory has been disposed")
        allowed = {"session_id", "node_id", "collection", "offset", "limit"}
        if set(params) - allowed:
            raise ValueError("invalid inventory parameters")
        node_id = params.get("node_id")
        if node_id is not None:
            if not isinstance(node_id, str) or params.get("session_id") != self.session:
                raise ValueError("session identity required")
            node = self._validate_node(node_id)
        else:
            if "session_id" in params and params["session_id"] != self.session:
                raise ValueError("stale session")
            node = None
        collection = params.get("collection", "tracks")
        offset, limit = params.get("offset", 0), params.get("limit", 8)
        if (not isinstance(collection, str) or type(offset) is not int or
                type(limit) is not int or offset < 0 or not 1 <= limit <= 8):
            raise ValueError("invalid inventory page")
        children, kind = self._children(node, collection)
        total = len(children)
        path = node["path"] if node else []
        end = min(offset + limit, total)
        entries = [self._describe(children[index], kind, index, node_id, collection, path)
                   for index in range(min(offset, total), end)]
        return {"schema_version": 1, "session_id": self.session, "node_id": node_id,
                "collection": collection, "offset": offset, "total": total,
                "next_offset": end if end < total else None, "items": entries}

    def _event(self, source, disposition, observed=None, intended=None, actual=None):
        self.sequence += 1
        self.events.append({"seq": self.sequence, "time": time.monotonic(),
                            "tick": self.ticks, "generation": self.generation,
                            "source": source, "observed": observed, "intended": intended,
                            "actual": actual, "disposition": disposition})

    def _endpoint(self, name):
        if not self.selected:
            raise ValueError("no endpoints selected")
        return self._validate_node(self.selected[name])["object"]

    @staticmethod
    def _range(parameter):
        low, high = float(parameter.min), float(parameter.max)
        if not math.isfinite(low) or not math.isfinite(high) or high <= low:
            raise ValueError("parameter has an invalid range")
        return low, high

    @classmethod
    def _value(cls, parameter):
        low, high = cls._range(parameter)
        value = float(parameter.value)
        if not math.isfinite(value) or value < low or value > high:
            raise ValueError("parameter value is invalid")
        return value

    @classmethod
    def _equal(cls, parameter, left, right):
        low, high = cls._range(parameter)
        return abs(left - right) <= max(1e-9, (high - low) * 1e-7)

    def _map_between(self, source_name, destination_name, value):
        source, destination = self._endpoint(source_name), self._endpoint(destination_name)
        src_min, src_max = self._range(source)
        dst_min, dst_max = self._range(destination)
        position = max(0.0, min(1.0, (value - src_min) / (src_max - src_min)))
        if source_name != "macro":
            position = self._curve_position(self.curves.get(source_name, LINEAR), position, inverse=True)
        if destination_name != "macro":
            position = self._curve_position(self.curves.get(destination_name, LINEAR), position, inverse=False)
        result = dst_min + position * (dst_max - dst_min)
        if destination.is_quantized:
            result = round(result)
        return max(dst_min, min(dst_max, result))

    @staticmethod
    def _curve_position(curve, position, inverse):
        if curve["type"] == "linear":
            return position
        if curve["type"] != "log_frequency":
            raise ValueError("unsupported conversion curve")
        low, high = curve["min_hz"], curve["max_hz"]
        target_low, target_high = curve["target_min_hz"], curve["target_max_hz"]
        if not (0 < target_low <= low < high <= target_high):
            raise ValueError("invalid frequency curve range")
        start = math.log(low / target_low) / math.log(target_high / target_low)
        end = math.log(high / target_low) / math.log(target_high / target_low)
        result = (position - start) / (end - start) if inverse else start + position * (end - start)
        return max(0.0, min(1.0, result))

    def _write(self, name, value, origin):
        parameter = self._endpoint(name)
        current = self._value(parameter)
        if not parameter.is_enabled:
            raise ValueError("destination parameter is disabled")
        if self._equal(parameter, current, value):
            self.last[name] = current
            self._event(name, "no-op", current, value, current)
            return
        self.writing = name
        self.pending[name] = {"value": value, "generation": self.generation,
                              "expires_at": time.monotonic() + 0.5}
        try:
            parameter.value = value
            actual = self._value(parameter)
            self.last[name] = actual
            if name in self.pending:
                self.pending[name]["value"] = actual
            self._event(name, origin, current, value, actual)
        finally:
            self.writing = None

    def _on_macro(self):
        self._on_change("macro")

    def _on_target(self):
        self._on_change("target")

    def _targets(self):
        return [name for name in self.selected if name != "macro"] if self.selected else []

    def _on_change(self, name):
        if not self.enabled or self.suspended:
            return
        if name not in self.notifications:
            self._event(name, "queued")
        self.notifications.add(name)

    def _start_fast_timer(self):
        if not self.timer_owner or self.fast_timer is not None:
            return
        factory = self.timer_factory
        if factory is None:
            import Live
            factory = Live.Base.Timer
        self.fast_timer = factory(callback=self._fast_tick, interval=10, repeat=True, start=True)

    def _stop_fast_timer(self):
        if self.fast_timer is not None:
            self.fast_timer.stop()
            self.fast_timer = None

    def _fast_tick(self):
        if self.timer_owner and self.fast_timer is not None:
            self.fast_timer_ticks += 1
        self._expire_pending()
        for track, state in list(self.gate_states.items()):
            if state["dirty"] and not state["suspended"]:
                self._sync_gates(track, state)
        for binding in list(self.semantic_bindings.values()):
            binding._fast_tick()
        if self.armed and not self.suspended and (self.notifications or self.reconcile):
            self._drain_notifications()

    def _process_change(self, name):
        if not self.enabled:
            return
        try:
            source = self._endpoint(name)
            value = self._value(source)
            expected = self.pending.get(name)
            tolerance = 0.500001 if name == "macro" else 0
            if (expected and expected["generation"] == self.generation and
                    (self._equal(source, value, expected["value"]) or
                     abs(value - expected["value"]) <= tolerance)):
                self.last[name] = value
                if name == "macro":
                    self.initializing_macro = False
                self._event(name, "suppressed", value)
                return
            if name == "macro" and self.initializing_macro and expected:
                if self.initialization_retries:
                    raise ValueError("Macro changed during target initialization")
                self.initialization_retries += 1
                target = self._endpoint("target")
                self._event(name, "initialization-conflict", value)
                self._write("macro", self._map_between("target", "macro", self._value(target)),
                            "initialization-retry")
                return
            if self.writing == name or self._equal(source, value, self.last[name]):
                self.last[name] = value
                self._event(name, "suppressed", value)
                return
            if self.writing is not None:
                self.last[name] = value
                self.reconcile = True
                self._event(name, "deferred-reconciliation", value)
                return
            if name == "macro":
                for target_name in self._targets():
                    target = self._endpoint(target_name)
                    actual_target = self._value(target)
                    if not self._equal(target, actual_target, self.last[target_name]):
                        self._event(name, "target-reconciliation", value)
                        self.last[target_name] = actual_target
                        self._write("macro", self._map_between(target_name, "macro", actual_target), "binding-write")
                        return
            self.last[name] = value
            self.pending.pop(name, None)
            self._event(name, "observed", value)
            destinations = self._targets() if name == "macro" else ["macro"] + [
                target for target in self._targets() if target != name]
            for other in destinations:
                self._write(other, self._map_between(name, other, value), "binding-write")
        except (ValueError, RuntimeError, ReferenceError, AttributeError) as error:
            self._event(name, "error: " + str(error))
            self._disable()
            self.binding_error = str(error)
            self.armed = None
            self.selected = None
            self.recovery = None

    def _disable(self):
        was_enabled = self.enabled
        self.enabled = False
        if was_enabled and self.selected:
            for name, callback in self.callbacks.items():
                try:
                    parameter = self.nodes[self.selected[name]]["object"]
                    if parameter.value_has_listener(callback):
                        parameter.remove_value_listener(callback)
                except (KeyError, RuntimeError, ReferenceError, AttributeError, TypeError) as error:
                    self._event(name, "listener removal error: " + str(error))
        self.pending.clear()
        self.last.clear()
        self.reconcile = False
        self.notifications.clear()
        self.callbacks.clear()
        self.initializing_macro = False
        if was_enabled:
            self.generation += 1
            self._event("binding", "disabled")

    def tick(self, validate=True):
        self.ticks += 1
        for binding in list(self.semantic_bindings.values()):
            binding.tick(validate=False)
        if self.semantic_tracks is not None:
            self._advance_semantic_scan()
        self._expire_pending()
        if self.armed and not self.suspended and (validate or self.notifications or self.reconcile):
            self._drain_notifications()
        if self.recovery and not self.armed and self.ticks % 10 == 0:
            self._try_rebind()

    def _expire_pending(self):
        now = time.monotonic()
        for name, expected in list(self.pending.items()):
            if now >= expected["expires_at"]:
                self.pending.pop(name)
                self._event(name, "suppression-expired", expected["value"])
                if name == "macro" and self.initializing_macro:
                    try:
                        macro = self._endpoint("macro")
                        if abs(self._value(macro) - expected["value"]) > 0.500001:
                            raise ValueError("Macro changed during target initialization")
                        self.initializing_macro = False
                    except (ValueError, RuntimeError, ReferenceError, AttributeError) as error:
                        self._event(name, "error: " + str(error))
                        self._disable()
                        self.binding_error = str(error)
                        self.armed = self.selected = None
                        self.recovery = None
                        return

    def _drain_notifications(self):
        try:
            self._validate_node(self.armed)
            if self.selected:
                self._endpoint("macro")
                for target in self._targets():
                    self._endpoint(target)
            notifications = self.notifications
            self.notifications = set()
            for name in self._targets() + ["macro"]:
                if name in notifications:
                    self._process_change(name)
            if self.enabled and self.reconcile:
                self.reconcile = False
                target = self._endpoint("target")
                value = self._value(target)
                self.last["target"] = value
                self._write("macro", self._map_between("target", "macro", value), "reconciliation")
        except (ValueError, RuntimeError, ReferenceError, AttributeError, TypeError) as error:
            self._event("binding", "invalidated: " + str(error))
            recovering = self.recovery if self.enabled else None
            self._disable()
            self.armed = None
            self.selected = None
            self.recovery = recovering

    def _stop_semantic(self):
        self.semantic_revision += 1
        self.semantic_scan = None
        self.semantic_scan_track = None
        self.semantic_dirty.clear()
        for binding in self.semantic_bindings.values():
            binding.close()
        self.semantic_bindings.clear()
        for track in list(self.gate_states):
            self._remove_gate_state(track)
        self.gate_errors.clear()
        for track in list(self.semantic_watchers):
            self._clear_semantic_watchers(track)
        self.semantic_tracks = None
        self.semantic_errors = []
        self.semantic_track_errors.clear()

    def _invalidate_semantic(self, track_name):
        self.semantic_revision += 1
        names = self.semantic_tracks if track_name is None else [track_name]
        for name in names or []:
            self.semantic_dirty.add(name)
            if name in self.gate_states:
                self.gate_states[name]["suspended"] = True
            for key, binding in self.semantic_bindings.items():
                if key[0] == name:
                    binding.suspended = True
                    binding.notifications.clear()
                    binding.reconcile = False

    def _remove_gate_state(self, track):
        state = self.gate_states.pop(track, None)
        if state is None:
            return
        for parameter, callback in state["listeners"]:
            try:
                if parameter.value_has_listener(callback):
                    parameter.remove_value_listener(callback)
            except (RuntimeError, ReferenceError, AttributeError, TypeError) as error:
                self._event("gate", "listener removal error: " + str(error))

    def _scan_gates(self, track_name, rack, rack_entry):
        self._remove_gate_state(track_name)
        self.gate_errors.pop(track_name, None)
        gates = []
        for found in self._semantic_devices(track_name, rack_entry):
            if found is None:
                yield
                continue
            device, device_entry = found
            yield
            if str(device.name) != "Gate" or str(device.class_name) != "MidiVelocity":
                continue
            ancestor = self._validate_node(device_entry["id"])
            while ancestor["parent"] != rack_entry["id"]:
                ancestor = self._validate_node(ancestor["parent"])
            index = ancestor["index"]
            path = "/".join(device_entry["path"])
            if index >= 12:
                raise ValueError(path + ": no selector slot above 127")
            self._watch_semantic(track_name, device, "parameters")
            required = ("Device On", "Mode", "Operation", "Range", "Lowest")
            parameters = {}
            for parameter_index, parameter in enumerate(device.parameters):
                name = str(parameter.original_name)
                if name in required:
                    if name in parameters:
                        raise ValueError(path + ": duplicate Gate parameter " + name)
                    parameters[name] = (parameter_index, parameter)
            if any(name not in parameters for name in required):
                raise ValueError(path + ": Gate parameters missing")
            gate_index, gate = parameters["Device On"]
            gate_entry = self._describe(gate, "parameter", gate_index, device_entry["id"],
                                        "parameters", device_entry["path"])
            gates.append((index, gate_entry["id"], {name: parameters[name][1] for name in required}))
        if not gates:
            return
        selector = rack.chain_selector
        state = {"selector": selector, "gates": gates, "dirty": True, "suspended": False, "listeners": []}
        def changed():
            if not state["suspended"]:
                state["dirty"] = True
        try:
            for parameter in [selector] + [parameter for _, _, gate in gates for parameter in gate.values()]:
                parameter.add_value_listener(changed)
                state["listeners"].append((parameter, changed))
        except (RuntimeError, ReferenceError, AttributeError, TypeError):
            self.gate_states[track_name] = state
            self._remove_gate_state(track_name)
            raise
        self.gate_states[track_name] = state

    def _sync_gates(self, track, state):
        state["dirty"] = False
        try:
            selector = self._value(state["selector"])
            low, high = self._range(state["selector"])
            if low != 0 or high != 127:
                raise ValueError("unexpected chain selector range")
            selected = int(selector // 11)
            for _, node_id, parameters in state["gates"]:
                self._validate_node(node_id)
                if (self._value(parameters["Mode"]) != 1 or self._value(parameters["Operation"]) != 0 or
                        self._value(parameters["Range"]) != 0 or self._value(parameters["Lowest"]) != 0):
                    raise ValueError("Gate must use Velocity, Gate mode, Lowest 0 and Range 0")
                if not parameters["Device On"].is_enabled:
                    raise ValueError("Gate Device On is disabled or natively mapped")
            for index, _, parameters in sorted(state["gates"], key=lambda item: item[0] == selected):
                gate = parameters["Device On"]
                value = 0 if index == selected else 1
                if self._value(gate) != value:
                    gate.value = value
            self.gate_errors.pop(track, None)
        except (ValueError, RuntimeError, ReferenceError, AttributeError, TypeError) as error:
            self.gate_errors[track] = track + "/Gate: " + str(error)
            self._event("gate", self.gate_errors[track])

    def _watch_semantic(self, track_name, obj, collection):
        watchers = self.semantic_watchers.setdefault(track_name, [])
        if any(existing == obj and prop == collection for existing, prop, _ in watchers):
            return
        add = getattr(obj, "add_" + collection + "_listener", None)
        remove = getattr(obj, "remove_" + collection + "_listener", None)
        if not callable(add) or not callable(remove):
            raise ValueError(collection + " structural listener unavailable")
        callback = lambda: self._invalidate_semantic(track_name)
        add(callback)
        watchers.append((obj, collection, callback))

    def _clear_semantic_watchers(self, track_name):
        for obj, collection, callback in self.semantic_watchers.pop(track_name, []):
            try:
                getattr(obj, "remove_" + collection + "_listener")(callback)
            except (RuntimeError, ReferenceError, AttributeError, TypeError) as error:
                self._event("discovery", "listener removal error: " + str(error))

    def _advance_semantic_scan(self):
        if self.semantic_scan_track in self.semantic_dirty:
            self._event("discovery", "scan-cancel: " + self.semantic_scan_track)
            self.semantic_scan = None
            self.semantic_scan_track = None
        if self.semantic_scan is None:
            if not self.semantic_dirty:
                return
            track_name = sorted(self.semantic_dirty)[0]
            self.semantic_dirty.remove(track_name)
            self.semantic_scan_track = track_name
            self.semantic_scan = self._scan_semantic(track_name)
            self._event("discovery", "scan-start: " + track_name)
        deadline = time.monotonic() + 0.002
        for _ in range(64):
            try:
                next(self.semantic_scan)
            except StopIteration:
                self._event("discovery", "scan-end: " + self.semantic_scan_track)
                self.semantic_scan = None
                self.semantic_scan_track = None
                return
            if time.monotonic() >= deadline:
                return

    def _semantic_devices(self, track_name, rack_entry, depth=0):
        if depth > 8:
            raise ValueError("nested rack depth exceeds limit")
        rack = self._validate_node(rack_entry["id"])["object"]
        for chain_index, chain in enumerate(rack.chains):
            self._watch_semantic(track_name, chain, "devices")
            yield None
            chain_entry = self._describe(chain, "chain", chain_index, rack_entry["id"],
                                         "chains", rack_entry["path"])
            for device_index, device in enumerate(chain.devices):
                yield None
                device_entry = self._describe(device, "device", device_index, chain_entry["id"],
                                              "devices", chain_entry["path"])
                yield device, device_entry
                if device.can_have_chains:
                    self._watch_semantic(track_name, device, "chains")
                    self._watch_semantic(track_name, device, "parameters")
                    yield from self._semantic_devices(track_name, device_entry, depth + 1)

    def _scan_semantic(self, selected_track):
        desired, errors = {}, []
        watchers = self.semantic_watchers.get(selected_track, [])
        while watchers:
            obj, collection, callback = watchers.pop()
            try:
                getattr(obj, "remove_" + collection + "_listener")(callback)
            except (RuntimeError, ReferenceError, AttributeError, TypeError) as error:
                self._event("discovery", "listener removal error: " + str(error))
            yield
        self.semantic_watchers.pop(selected_track, None)
        try:
            tracks = self.song().tracks
            for track_name in [selected_track]:
                matches = [(index, track) for index, track in enumerate(tracks)
                           if str(track.name) == track_name]
                if len(matches) != 1:
                    errors.append(track_name + ": expected exactly one track")
                    continue
                track_index, track = matches[0]
                self._watch_semantic(track_name, track, "devices")
                yield
                track_entry = self._describe(track, "track", track_index, None, "tracks", [])
                racks = [(index, device) for index, device in enumerate(track.devices)
                         if device.can_have_chains]
                if len(racks) != 1:
                    errors.append(track_name + ": expected exactly one top-level rack")
                    continue
                rack_index, rack = racks[0]
                self._watch_semantic(track_name, rack, "chains")
                self._watch_semantic(track_name, rack, "parameters")
                yield
                rack_entry = self._describe(rack, "device", rack_index, track_entry["id"],
                                            "devices", track_entry["path"])
                try:
                    yield from self._scan_gates(track_name, rack, rack_entry)
                except (ValueError, RuntimeError, ReferenceError, AttributeError, TypeError) as error:
                    self._remove_gate_state(track_name)
                    errors.append(track_name + "/Gate: " + str(error))
                profiles = [profile for profile in self.SEMANTIC_RULES["profiles"]
                            if profile["active"] and track_name in profile["tracks"]]
                if not profiles:
                    errors.append(track_name + ": no applicable mapping rules")
                    continue
                macro_names = dict.fromkeys(name for profile in profiles for name in profile["parameters"])
                for macro_name in macro_names:
                    macros = [(index, macro) for index, macro in enumerate(rack.parameters)
                              if str(macro.name) == macro_name and
                              str(getattr(macro, "original_name", "")).startswith(self.SEMANTIC_RULES["macro_original_prefix"])]
                    if len(macros) != 1:
                        errors.append(track_name + "/" + macro_name + ": expected exactly one Macro")
                        continue
                    macro_index, macro = macros[0]
                    key = (track_name, str(macro.name))
                    macro_entry = self._describe(macro, "parameter", macro_index, rack_entry["id"],
                                                 "parameters", rack_entry["path"])
                    targets, ambiguous = [], False
                    for found in self._semantic_devices(track_name, rack_entry):
                        if found is None:
                            yield
                            continue
                        device, device_entry = found
                        yield
                        device_name = str(device.name)
                        matching_rules = [profile["parameters"][macro_name] for profile in profiles
                                          if profile["device"] == device_name and
                                          profile["device_class"] == str(device.class_name) and
                                          macro_name in profile["parameters"]]
                        if len(matching_rules) > 1:
                            errors.append(track_name + "/" + macro_name + "/" + device_name +
                                          ": overlapping mapping rules")
                            ambiguous = True
                            continue
                        if not matching_rules:
                            continue
                        self._watch_semantic(track_name, device, "parameters")
                        mapping = matching_rules[0]
                        expected = mapping["parameter"]
                        parameters = device.parameters
                        if len(parameters) > 512:
                            raise ValueError("too many parameters to resolve safely")
                        matches = []
                        for index, parameter in enumerate(parameters):
                            if (str(parameter.name) == expected and
                                    str(getattr(parameter, "original_name", "")) == expected):
                                matches.append((index, parameter))
                            yield
                        if len(matches) != 1:
                            errors.append("/".join(device_entry["path"]) + "/" + macro_name +
                                          (": parameter missing" if not matches else ": parameter ambiguous"))
                            ambiguous = ambiguous or bool(matches)
                            continue
                        parameter_index, parameter = matches[0]
                        entry = self._describe(parameter, "parameter", parameter_index, device_entry["id"],
                                               "parameters", device_entry["path"])
                        targets.append((entry["id"], mapping["curve"]))
                    if not ambiguous and targets:
                        desired[key] = (rack_entry["id"], macro_entry["id"], tuple(targets))
                    elif not targets and not ambiguous:
                        errors.append(track_name + "/" + macro_name + ": no supported targets")
        except (ValueError, RuntimeError, ReferenceError, AttributeError, TypeError) as error:
            errors.append("discovery failed: " + str(error))
            desired = {}
        for key, binding in list(self.semantic_bindings.items()):
            if key[0] == selected_track and (key not in desired or not binding.enabled or binding.suspended or
                    binding.semantic_identity != desired[key]):
                binding.close()
                del self.semantic_bindings[key]
                self.semantic_revision += 1
                yield
        for key, identity in desired.items():
            if key in self.semantic_bindings:
                continue
            binding = Inventory(self.song, self.session, timer_owner=False)
            binding.nodes, binding.keys = dict(self.nodes), dict(self.keys)
            binding.semantic_identity = identity
            self.semantic_generation += 4
            binding.generation = self.semantic_generation
            rack_id, macro_id, targets = identity
            try:
                binding.dispatch("test.arm", {"session_id": self.session, "rack_id": rack_id})
                selected = binding.dispatch("binding.select", {"session_id": self.session,
                    "macro_id": macro_id, "target_ids": [target_id for target_id, _ in targets]})
                binding.curves = {("target" if index == 0 else "target" + str(index + 1)): curve
                                  for index, (_, curve) in enumerate(targets)}
                binding.dispatch("binding.enable", {"session_id": self.session,
                                                    "generation": selected["generation"]})
                self.semantic_bindings[key] = binding
                self.semantic_revision += 1
            except (ValueError, RuntimeError, ReferenceError, AttributeError, TypeError) as error:
                binding._disable()
                errors.append("/".join(key) + ": " + str(error))
            yield
        self.semantic_track_errors[selected_track] = errors
        self.semantic_errors = [error for group in self.semantic_track_errors.values() for error in group]

    def _try_rebind(self):
        recovery = self.recovery
        try:
            self._validate_node(recovery["rack_id"])
            self._validate_node(recovery["macro_id"])
            target_ids = []
            for identity in recovery["targets"]:
                chain = self._validate_node(identity["chain_id"])
                devices = chain["object"].devices
                if len(devices) > 128:
                    raise ValueError("too many devices to resolve safely")
                matches = [(index, device) for index, device in enumerate(devices)
                           if str(device.name) == identity["device_name"] and
                           str(device.class_name) == identity["device_class"]]
                if len(matches) != 1:
                    if len(matches) > 1:
                        self._event("binding", "replacement ambiguous")
                    return
                device_index, device = matches[0]
                parameters = device.parameters
                if len(parameters) > 512:
                    raise ValueError("too many parameters to resolve safely")
                matches = [(index, parameter) for index, parameter in enumerate(parameters)
                           if str(parameter.name) == identity["parameter_name"] and
                           str(getattr(parameter, "original_name", "")) == identity["original_name"]]
                if len(matches) != 1:
                    if len(matches) > 1:
                        self._event("binding", "replacement parameter ambiguous")
                    return
                parameter_index, parameter = matches[0]
                if not parameter.is_enabled:
                    return
                device_entry = self._describe(device, "device", device_index, identity["chain_id"],
                                              "devices", chain["path"])
                target_entry = self._describe(parameter, "parameter", parameter_index, device_entry["id"],
                                              "parameters", device_entry["path"])
                target_ids.append(target_entry["id"])
            self.dispatch("test.arm", {"session_id": self.session, "rack_id": recovery["rack_id"]})
            selected = self.dispatch("binding.select", {"session_id": self.session,
                "macro_id": recovery["macro_id"], "target_ids": target_ids, "auto_rebind": True})
            self.dispatch("binding.enable", {"session_id": self.session, "generation": selected["generation"]})
            self._event("binding", "replacement rebound")
        except (ValueError, RuntimeError, ReferenceError, AttributeError, TypeError) as error:
            self._event("binding", "replacement recovery stopped: " + str(error))
            self._disable()
            self.armed = None
            self.selected = None
            self.recovery = None

    def _status(self):
        result = {"session_id": self.session, "armed_rack_id": self.armed,
                  "selected": self.selected, "enabled": self.enabled,
                  "generation": self.generation, "pending": dict(self.pending),
                  "event_seq": self.sequence, "waiting_for_replacement": bool(self.recovery and not self.armed),
                  "fast_timer_running": self.fast_timer is not None,
                  "fast_timer_ticks": self.fast_timer_ticks}
        if self.selected:
            result["values"], result["ranges"], result["normalized"] = {}, {}, {}
            result["curves"] = {name: self.curves.get(name, LINEAR) for name in self._targets()}
            result["paths"] = {name: self.nodes[self.selected[name]]["path"] for name in self._targets()}
            for name in ["macro"] + self._targets():
                parameter = self._endpoint(name)
                value = self._value(parameter)
                low, high = self._range(parameter)
                result["values"][name] = value
                result["ranges"][name] = {"min": low, "max": high}
                result["normalized"][name] = (value - low) / (high - low)
        return result

    def supports_method(self, method):
        return method in self.METHOD_PARAMS

    def dispatch(self, method, params):
        if not self.active or params.get("session_id") != self.session:
            raise ValueError("stale session")
        if method not in self.METHOD_PARAMS or set(params) - self.METHOD_PARAMS[method] - {"session_id"}:
            raise ValueError("invalid parameters")
        if method == "events.read":
            after, limit = params.get("after_seq", 0), params.get("limit", 50)
            if type(after) is not int or after < 0 or type(limit) is not int or not 1 <= limit <= 50:
                raise ValueError("invalid event cursor")
            oldest = self.events[0]["seq"] if self.events else self.sequence + 1
            events = [event for event in self.events if event["seq"] > after][:limit]
            return {"events": events, "oldest_seq": oldest,
                    "next_cursor": events[-1]["seq"] if events else after,
                    "overflow": after < oldest - 1}
        if method == "semantic.rules":
            return self.SEMANTIC_RULES
        if method == "semantic.enable":
            tracks = params.get("tracks")
            if (not isinstance(tracks, list) or not tracks or len(tracks) > 32 or
                    any(not isinstance(name, str) or not name for name in tracks) or
                    len(set(tracks)) != len(tracks)):
                raise ValueError("provide distinct track names")
            if self.armed or self.recovery:
                raise ValueError("disarm the existing binding first")
            self._start_fast_timer()
            self._stop_semantic()
            self.semantic_tracks = list(tracks)
            try:
                self._watch_semantic(None, self.song(), "tracks")
            except (ValueError, RuntimeError, ReferenceError, AttributeError, TypeError):
                self._stop_semantic()
                self._stop_fast_timer()
                raise
            self.semantic_dirty.update(tracks)
        if method == "semantic.disable":
            self._stop_semantic()
            self._stop_fast_timer()
        if method == "semantic.rescan":
            track = params.get("track")
            if self.semantic_tracks is None or track not in self.semantic_tracks:
                raise ValueError("track is not enabled for discovery")
            self._invalidate_semantic(track)
            return {"track": track, "pending": True}
        if method in ("semantic.enable", "semantic.disable", "semantic.status"):
            offset, limit = params.get("offset", 0), params.get("limit", 4)
            if type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= 4:
                raise ValueError("invalid binding page")
            bindings = [(key, binding) for key, binding in self.semantic_bindings.items()
                        if not binding.suspended and binding.enabled]
            binding_errors = ["/".join(key) + ": " + binding.binding_error
                              for key, binding in self.semantic_bindings.items() if binding.binding_error]
            return {"tracks": self.semantic_tracks, "errors": list(self.semantic_errors) +
                    list(self.gate_errors.values()) + binding_errors,
                    "revision": self.semantic_revision,
                    "pending_tracks": sorted(self.semantic_dirty | (
                        {self.semantic_scan_track} if self.semantic_scan_track else set())),
                    "fast_timer_running": self.fast_timer is not None,
                    "fast_timer_ticks": self.fast_timer_ticks,
                    "next_offset": offset + limit if offset + limit < len(bindings) else None,
                    "bindings": [{"track": key[0], "macro": key[1], **{
                        name: value for name, value in binding._status().items()
                        if name not in ("pending", "ranges", "normalized", "session_id", "armed_rack_id",
                                        "waiting_for_replacement", "fast_timer_running", "fast_timer_ticks")}}
                                 for key, binding in bindings[offset:offset + limit]]}
        if method == "semantic.parameter.write":
            binding = self.semantic_bindings.get((params.get("track"), params.get("macro")))
            if binding is None or binding.suspended:
                raise ValueError("semantic binding is not active")
            return binding.dispatch("parameter.write", {"session_id": self.session,
                "endpoint": params.get("endpoint"), "value": params.get("value"),
                "generation": params.get("generation")})
        if method == "semantic.events.read":
            binding = self.semantic_bindings.get((params.get("track"), params.get("macro")))
            if binding is None or binding.suspended:
                raise ValueError("semantic binding is not active")
            return binding.dispatch("events.read", {"session_id": self.session,
                "after_seq": params.get("after_seq", 0), "limit": params.get("limit", 50)})
        if method == "test.disarm":
            self._disable()
            self._stop_fast_timer()
            self.armed, self.selected = None, None
            self.recovery = None
            return self._status()
        if method == "binding.status":
            return self._status()
        if method == "binding.disable":
            self._disable()
            self._stop_fast_timer()
            self.recovery = None
            return self._status()
        if method == "test.arm":
            if self.semantic_tracks is not None:
                raise ValueError("disable semantic bindings first")
            rack_id = params.get("rack_id")
            rack = self._validate_node(rack_id)
            if rack["kind"] != "device" or not rack["object"].can_have_chains:
                raise ValueError("selected device is not a rack")
            self._disable()
            self.armed, self.selected = rack_id, None
            self.recovery = None
            self.generation += 1
            return self._status()
        if not self.armed:
            raise ValueError("test rack is not armed")
        self._validate_node(self.armed)
        if method == "binding.wait":
            macro_id, chain_id = params.get("macro_id"), params.get("chain_id")
            macro, chain = self._validate_node(macro_id), self._validate_node(chain_id)
            if (macro["kind"] != "parameter" or macro["parent"] != self.armed or
                    not str(getattr(macro["object"], "original_name", "")).startswith("Macro ") or
                    chain["kind"] != "chain" or chain["parent"] != self.armed):
                raise ValueError("replacement must use a Macro and chain in the armed rack")
            self._value(macro["object"])
            if not macro["object"].is_enabled:
                raise ValueError("Macro is disabled")
            keys = ("device_name", "device_class", "parameter_name", "original_name")
            if any(not isinstance(params.get(key), str) or not params[key] or len(params[key]) > 128
                   for key in keys):
                raise ValueError("invalid replacement identity")
            identity = {"chain_id": chain_id}
            identity.update({key: params[key] for key in keys})
            recovery = {"rack_id": self.armed, "macro_id": macro_id, "targets": [identity]}
            self._disable()
            self.armed, self.selected, self.recovery = None, None, recovery
            self.generation += 1
            self._event("binding", "waiting for replacement")
            return self._status()
        if method == "binding.select":
            macro_id, target_id = params.get("macro_id"), params.get("target_id")
            target_ids = params.get("target_ids", [target_id])
            if ("target_ids" in params and "target_id" in params or not isinstance(target_ids, list) or
                    not 1 <= len(target_ids) <= 8 or
                    any(not isinstance(item, str) for item in target_ids) or
                    len(set(target_ids)) != len(target_ids)):
                raise ValueError("select one to eight distinct targets")
            auto_rebind = params.get("auto_rebind", False)
            if type(auto_rebind) is not bool:
                raise ValueError("invalid auto_rebind")
            macro = self._validate_node(macro_id)
            targets = [self._validate_node(item) for item in target_ids]
            if (macro["kind"] != "parameter" or macro["parent"] != self.armed or
                    not str(getattr(macro["object"], "original_name", "")).startswith("Macro ")):
                raise ValueError("macro must be a rack Macro")
            for target in targets:
                parent = target["parent"]
                while parent and parent != self.armed:
                    parent = self._validate_node(parent)["parent"]
                if target["kind"] != "parameter" or parent != self.armed or target["parent"] == self.armed:
                    raise ValueError("target must be inside the armed rack")
            for node in [macro] + targets:
                self._value(node["object"])
                if not node["object"].is_enabled:
                    raise ValueError("endpoint is disabled or natively mapped")
            recovery = None
            if auto_rebind:
                identities = []
                for target in targets:
                    device = self._validate_node(target["parent"])
                    chain = self._validate_node(device["parent"])
                    if device["kind"] != "device" or chain["kind"] != "chain" or chain["parent"] != self.armed:
                        raise ValueError("automatic replacement requires a direct rack chain")
                    identities.append({"chain_id": device["parent"],
                        "device_name": str(device["object"].name),
                        "device_class": str(device["object"].class_name),
                        "parameter_name": str(target["object"].name),
                        "original_name": str(getattr(target["object"], "original_name", ""))})
                if len({(item["chain_id"], item["device_name"], item["device_class"],
                         item["parameter_name"], item["original_name"]) for item in identities}) != len(identities):
                    raise ValueError("replacement identities must be distinct")
                recovery = {"rack_id": self.armed, "macro_id": macro_id, "targets": identities}
            self._disable()
            self.selected = {"macro": macro_id}
            self.curves = {}
            for index, item in enumerate(target_ids):
                self.selected["target" if index == 0 else "target" + str(index + 1)] = item
            self.recovery = recovery
            self.generation += 1
            return self._status()
        if not self.selected:
            raise ValueError("no endpoints selected")
        if method == "binding.enable":
            if type(params.get("generation")) is not int or params["generation"] != self.generation:
                raise ValueError("stale binding generation")
            if self.enabled:
                return self._status()
            names = ["macro"] + self._targets()
            parameters = {name: self._endpoint(name) for name in names}
            macro, target = parameters["macro"], parameters["target"]
            for parameter in parameters.values():
                self._value(parameter)
                if not parameter.is_enabled:
                    raise ValueError("endpoint is disabled or natively mapped")
            self._start_fast_timer()
            self.generation += 1
            self.last = {name: self._value(parameter) for name, parameter in parameters.items()}
            self.enabled = True
            self.binding_error = None
            try:
                self.callbacks = {name: (lambda endpoint=name: self._on_change(endpoint)) for name in names}
                for name, parameter in parameters.items():
                    parameter.add_value_listener(self.callbacks[name])
                self.initializing_macro = not self.timer_owner
                self.initialization_retries = 0
                self._write("macro", self._map_between("target", "macro", self.last["target"]), "initialization")
                if "macro" not in self.pending:
                    self.initializing_macro = False
            except (ValueError, RuntimeError, ReferenceError, AttributeError):
                self._disable()
                if self.timer_owner:
                    self._stop_fast_timer()
                raise
            return self._status()
        if method in ("parameter.read", "parameter.write"):
            if type(params.get("generation")) is not int or params["generation"] != self.generation:
                raise ValueError("stale binding generation")
            name = params.get("endpoint")
            if name not in self.selected:
                raise ValueError("invalid endpoint")
            parameter = self._endpoint(name)
            if method == "parameter.write":
                value = params.get("value")
                if isinstance(value, bool) or not isinstance(value, (int, float)):
                    raise ValueError("invalid value")
                low, high = self._range(parameter)
                if value < low or value > high or not math.isfinite(value):
                    raise ValueError("value outside parameter range")
                if not parameter.is_enabled:
                    raise ValueError("parameter is disabled")
                self._event(name, "rpc-stimulus", self._value(parameter), value)
                parameter.value = value
            return {"endpoint": name, "value": self._value(parameter),
                    "generation": self.generation}
        raise ValueError("unknown method")
