# SemanticMacros: Stage 0 prototype

This prototype includes an explicitly armed, multi-target binding. It does
not create or remove native Macro mappings or handle MIDI.

From this directory, `npm test` runs offline transport and deployment tests.
There are no npm dependencies and `npm install` does not install anything into Live.

Set `ABLETON_USER_LIBRARY` to the actual existing User Library if it differs
from `~/Music/Ableton/User Library`, then run:

```sh
npm run deploy
npm run verify
ABLETON_LOG_FILE="$HOME/Library/Preferences/Ableton/Live 12.4.16/Log.txt" npm run logs
npm run rpc -- health
npm run integration
```

Deploy only touches the `SemanticMacros` directory. It refuses unmanaged
installations and keeps previous managed installations under
`.SemanticMacros-backups` in the User Library. The deployed `.token` is
private and must not be shared. Verify reports the source build hash; compare
it to `health.build_id`. The integration command requires an explicit fixture.

To load the bootstrap initially, restart Live only when it is safe to do so,
preserving any unsaved work. Select SemanticMacros in an unused Control Surface
slot, with Input and Output set to None. Do not change other surfaces. To
disable the listener, select None in that slot (or remove the script and
restart). To uninstall, first disable the surface, then remove only
the managed `Remote Scripts/SemanticMacros` directory; backups and their
private tokens may be removed separately. Never touch other scripts.

RPC binds only to localhost port 17843 and uses a per-install token. In
addition to `health`, `inventory`, and `runtime.reload`, it exposes explicit
test arming, binding, parameter and event methods. The service runs
from Live's scheduler and does not spawn a worker thread. Connection refusal means no listener; a timeout
may indicate Live's scheduler is not advancing; authentication errors and
initialization errors are distinct where observable. A port conflict is logged
by Live; no other process is stopped.

After this bootstrap has been loaded by restarting Live, changes confined to
`remote-script/SemanticMacros/runtime.py` can be deployed and loaded with:

```sh
npm run deploy
npm run verify
npm run reload
```

Reload is authenticated, takes no code or path arguments, and loads only that
fixed file on Live's scheduler. It disposes the old inventory and issues a new
session ID; previous node IDs are invalid. It verifies source/build hashes and
rejects changes to the bootstrap, which still require a restart. The reload
command verifies the build, session, generation and scheduler heartbeat.
Reload of a changed read-only runtime was verified in Live 12.4.16. Do not
assume future listener-owning features can safely reload until their teardown
is implemented and tested.

The prototype starts disarmed. `test.arm` selects a session-scoped rack ID,
and `binding.select` selects a Macro and an exposed parameter inside that rack.
`binding.select` accepts `target_id` or an ordered `target_ids` array of up to
eight distinct parameters. `binding.enable` requires the current binding
generation and initializes the Macro from the first target without changing
any target. A Macro change updates every target; a target change updates the
Macro and all other targets, including when a preset changes that parameter.
Targets with different initial values remain different until a change occurs.
`parameter.write` is limited to selected endpoints and
requires the current session and generation. `events.read` distinguishes
`rpc-stimulus` from `binding-write`. Disable or disarm removes listeners;
reload and disconnect also disarm. Never enable against a rack until its Macro
is known to have no native targets; an enabled plugin parameter alone does not
prove that the Macro has no other mappings.

Parameter notifications are deferred to a repeating 10 ms `Live.Base.Timer`;
RPC and incremental structural discovery remain on the control-surface
scheduler. Structural listeners suspend affected bindings and discard queued
notifications before discovery runs. Feedback suppression uses monotonic
deadlines and is expired by the fast timer. The timer starts when a binding is enabled and stops
on disable, disarm, reload, or disconnect. A 10 ms interval is a scheduling
request, not a latency guarantee. Binding status reports timer ticks and the
event stream records `queued` notifications for latency measurements.
Discovery and RPC use cooperative time budgets, not hard real-time guarantees:
an individual Live API call can still exceed the budget.

For independent envelope bindings on multiple tracks, use:

```sh
npm run rpc -- semantic.enable '{"session_id":"SESSION","tracks":["lead","arp","chord","bass"]}'
npm run rpc -- semantic.status '{"session_id":"SESSION"}'
npm run rpc -- semantic.disable '{"session_id":"SESSION"}'
```

Activation is defined per profile in the shared rule data and applies to all
its tagged tracks. All current profiles are active.

Disarm any individual binding first. For each named track the service finds
exactly one top-level rack and binds `ATK`, `DEC`, `SUS`, and `REL`
independently. Direct and nested rack chains are scanned for AU devices named
`Pivot` and `TyrellN6`, using `OP 1 Attack`, `OP 1 Decay`, `OP 1 Sustain`,
`OP 1 Release` and `Attack`, `Decay`, `Sustain`, `Release` respectively.
`FX1` targets EchoMelt3 `Dry/Wet Mix`, `FX2` targets ValhallaVintageVerb
`Mix`, and `LPF RES` targets the `LPF` Auto Filter's `Resonance`. Duplicate
Macro names are reported rather than guessed. `HPF` and `LPF` frequency rules
use estimated logarithmic sweeps of 20 Hz-2 kHz and 100 Hz-20 kHz,
respectively, applied to all tagged tracks. They assume the Auto Filter's normalized parameter spans
20 Hz-20 kHz logarithmically; neither that conversion nor the other tracks'
native ranges have been verified. A target outside the selected sweep is
clamped when updating the Macro. These guesses may not match Live's native
mapping, so verify before enabling synchronization in a real Set.
This Tyrell profile assumes the exposed envelope is the intended first ADSR;
verify this in Configure, since the two envelopes can share names. Duplicate
matches suspend the affected binding; missing parameters are reported and
omitted. Disabled endpoints are not bound. Status reports errors and active
bindings: an active binding does not imply every device was included.
Changes to chains and exposed parameters trigger rescanning. Each binding initializes
its Macro from its first available target without writing any target. If a
conflicting Macro change arrives before initialization is acknowledged, the
script retries once; a repeated conflict disables that binding and reports an
error rather than overwriting the target. Reload or
disconnect stops all bindings; enable them again in the new session.
When semantic discovery is enabled, top-level rack chains can also contain a
MIDI Velocity device named `Gate`, directly or inside nested racks. Every Gate
in a top-level chain follows that chain's selector slot. Set each to Velocity operation, Gate mode,
Lowest 0 and Range 0. The script bypasses the selected chain's Gate and enables
the other Gates using consecutive 11-value selector slots (0-10, 11-21, and
so on; the twelfth slot ends at 127). Chains without a Gate are untouched.
Every chain's native selector zone must separately be set to 0-127 in Live;
the script cannot inspect or change those zones. Gate devices change note
flow, so verify note-off behavior and avoid changing these settings during a
performance. Invalid Gate configurations are reported in discovery status.
`semantic.status` reports tracks awaiting discovery and returns bindings in
pages of up to four; pass the returned `next_offset` as `offset` for the next
page. `semantic.rescan` accepts
one enabled `track` to request rediscovery explicitly. `semantic.events.read`
accepts `track`, `macro`, `after_seq`, and `limit` for a binding's event stream.

To see active recognized mappings and discovery warnings in a read-only
browser view, run `npm run ui` and open http://127.0.0.1:17844/. Refresh the
page using its Refresh button after changes. The Current mappings view shows
recognized bindings and their curves;
the Mapping rules tab shows the
running script's declarative plugin profiles and recognition policy, the same
data used by discovery and synchronization, including profile activation,
each mapping's conversion curve and any estimates. Profiles list the tracks
they apply to; overlapping
rules for the same track, device and Macro suspend the affected binding.
Keep the command running while
using the view; press Ctrl-C to stop it. Set `SEMANTIC_MACROS_UI_PORT` to use
a different local port. The view does not enable bindings or expose the RPC
token to the browser.

For targets directly inside rack chains, `binding.select` can opt in to
`auto_rebind: true`. After a target is removed it waits until each target
resolves to exactly one device with the same name and class in its original,
still-valid chain and exactly one matching exposed parameter. It then
initializes the Macro from the first target without changing any target;
ambiguous or unavailable matches are not bound. Disarming, disabling, reload,
and disconnect cancel this intent. Multi-target replacement has offline tests
but has not yet been validated in Live.
If the target is already absent, `binding.wait` can explicitly specify the
armed rack's Macro and chain IDs plus the previously verified device name,
device class, parameter name and original name. It waits disarmed for that
exact replacement.

For read-only inspection after restarting with this version, start with
`npm run rpc -- inventory`. Each page includes a session ID and node IDs.
To inspect a track's devices, for example, use
`npm run rpc -- inventory '{"session_id":"SESSION","node_id":"NODE","collection":"devices"}'`,
substituting IDs from the response. Device collections are `parameters` and,
for racks, `chains`; chain collections are `devices`. Root collections are
`tracks`, `return_tracks`, and `master_track`. Pages contain at most eight
items; pass `offset` from `next_offset` to continue. IDs are session-scoped,
and nodes no longer present in their parent are rejected. Do not select a
duplicate parameter by name alone.

After confirming the Macro has no native targets and that ordinary mouse and
controller movement works, the RPC-driven fixture test can be run with:

```sh
npm run integration -- '{"session_id":"SESSION","rack_id":"RACK","macro_id":"MACRO","target_id":"TARGET"}'
```

IDs must come from the current inventory session. This test changes both
selected parameters, tries to restore their original values, disarms, and saves
JSON evidence under `evidence/`. It tests RPC stimuli, not physical controller
behavior, audible equivalence, or native plugin preset loading.

See [TESTING.md](./TESTING.md) for observed environment, gate status, and
remaining work. This prototype does not establish that Live exposes plugin
preset changes, that unmapped Macros respond to hardware, or that audible
state is preserved.
