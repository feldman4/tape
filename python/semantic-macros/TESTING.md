# Testing

## Environment and evidence

- macOS; running Ableton Live 12 Standard reports 12.4.16
  (2026-10-30_e33287a1c7). The RPC-only build loaded successfully.
- Live 12.4.16's log lists MackieControl in slot 1 and SemanticMacros
  with no MIDI ports in slot 2. Other slots remain None.
- The default User Library exists and Live's log references its Templates
  directory. The active User Library setting is not independently verified;
  set `ABLETON_USER_LIBRARY` if it is different.
- The installed Live 12.4.16 bundle contains `_Framework/ControlSurface.pyc`
  with `schedule_message` and `disconnect`, and bundled remote script entry
  points contain `create_instance`.
- Ableton's installation guide describes User Library/Remote Scripts and a
  restart. The published LOM reference currently identifies itself as Live
  12.4.5, not 12.4.16.

## Bootstrap execution (2026-12-13)

- `npm --prefix python/semantic-macros test`: **pass** (five Python RPC
  tests and one Node deployment-safety test). These are offline tests only.
- Python 3.9 `py_compile` passed for the script and RPC tests. Pylance's
  syntax tool timed out, so the editor environment was not verified.
- `npm --prefix python/semantic-macros run deploy`: **pass**, first
  installation at the default User Library's
  `Remote Scripts/SemanticMacros`; no existing installation was replaced.
- `npm --prefix python/semantic-macros run verify`: **pass**;
  build `cf1e8ff82630a534d7631d565b3e17f066320892decdd96366501e9487d7e851`.
- `npm --prefix python/semantic-macros run rpc -- health` and
  `npm --prefix python/semantic-macros run integration`: **failed gate**,
  connection refused on 127.0.0.1:17843. The script has not been selected
  in Live, which was already running before deployment. This does not establish
  whether Live can load or run it.

## Acceptance status

- **T01, RPC bootstrap: pass**, for build
  `cf1e8ff82630a534d7631d565b3e17f066320892decdd96366501e9487d7e851`.
  Live's log at 14:32:22 shows initialization and the localhost listener;
  at 14:32:31 the portless slot and unchanged MackieControl assignment are
  logged. Authenticated health returned ready with heartbeat 175 then 179;
  an invalid token returned -32001, and an unknown method returned -32601.
  The integration command exited nonzero because later tests are absent.
- Read-only discovery: **offline tests passed; Live test not run**. Nine
  Python tests and one Node deployment test passed after implementation.
  The discovery build
  `3b371172f34ea93dff3c37409d68adb101a0a33a76296f3f487087f59a0d1216`
  was deployed and verified, but Live remained on the previous build.
- Runtime reload bootstrap: **pass for current read-only runtime**.
  Thirteen Python tests and one Node deployment test passed, including
  authentication, session invalidation, teardown, bad source, and bootstrap
  change rejection. Build
  `3ff781a1d236e72d998bd0c65448958799462625e9b2040930c9c3dc9c10027a`
  was deployed and verified. After selecting None and reselecting the
  surface, health reported the new build ID but still reported `rpc-only`;
  `npm run reload` returned RPC -32601. Reselection reused the old Python
  modules, and the old bootstrap read the new build marker from disk. A build
  marker alone is therefore insufficient proof for the old bootstrap.
- A guarded bootstrap was added and verified offline (14 Python tests and one
  Node test). It rejects reselection with a stale loaded bootstrap and reads the
  runtime from verified source bytes. The deployed and verified build is
  `c9de116d708db1f3de39309e74850fe57a2bb81836004f4f0a0ccca2e2a229fa`.
  Live's log recorded shutdown at 14:39:06. After Live restarted, authenticated
  health confirmed this build, `read-only-discovery`, and generation 0.
  Reloading the same source advanced generation to 1 and changed the session.
  A subsequent runtime-only change added `schema_version` to inventory; after
  deployment, `npm run reload` advanced generation to 2, changed the build to
  `1f36560a8f133232e544cf95ff36d8fc294eada34ee13ab5239b9dec94f6f25b`,
  and the next Live inventory response included `schema_version: 1`. Live
  remained process 69594 throughout that deployment and reload, and the
  heartbeat advanced from 230 to 237. An old session was rejected with -32602
  and an unauthenticated reload with -32001.
- Pivot discovery (read-only): **partial pass**. In the current Set, track
  `arp` index 5 contains `OPZ Arp` (InstrumentGroupDevice). Its `Amp ATK`
  Macro is rack parameter index 3, range 0–127, value 0. Chain `Pivot-1`
  index 0 contains `Pivot` (AuPluginDevice); `OP 1 Attack` is parameter
  index 1, range 0–1, value 0 and `is_enabled=true`. The screenshot shows
  that chain selected. This does not establish that the Macro has no other
  native mappings or that hardware control works.
- Binding prototype: **offline tests only**. Synchronous, deferred, rounded,
  interleaved, stale-session and teardown cases are exercised with fakes.
  26 Python tests and 3 Node tests passed. Build
  `1bcfd212b5a6acf541b839c5f0e13815b69d8ce9d9e55281f18fda60def7241c`
  was deployed and verified. `npm run reload` rejected the changed bootstrap
  with -32020 and requested a restart. No binding listeners or parameter
  writes have yet been exercised in Live.
- After restart, Live health reported build
  `1bcfd212b5a6acf541b839c5f0e13815b69d8ce9d9e55281f18fda60def7241c`,
  ready with `stage-0-binding`. Fresh inventory again found `arp / OPZ Arp /
  Pivot-1 / Pivot / OP 1 Attack` at parameter index 1 and `Amp ATK` at rack
  parameter index 3, both enabled and at 0. No binding has been armed.
- T03 **partial**: with synchronization off, the user moved Amp ATK by mouse
  from 0 to 50; fresh inventory showed Pivot OP 1 Attack remained 0. Existing
  controller behavior and other native Macro mappings remain unverified.
- On the user's explicit request, binding was armed and enabled for the above
  endpoints. Target-authoritative initialization changed the Macro from 50
  to 0; the target remained 0. The event stream showed an initialization
  Macro write and a suppressed Macro notification, with no target writes.
  Bidirectional movement, presets, and hardware remain unverified.
- The first real Macro gesture failed: Live reported that writes cannot occur
  inside notifications, and the binding disarmed. Deferring writes to the
  scheduler fixed that error. The first RPC integration then found a delayed
  Macro rounding echo (0.287 became 0.28346458); this was a failure, not a pass.
  After adding bounded rounding suppression, build
  `dc7f7b78a24351fdb905fa09120bf2d28e0ad20ca30389be3625cbd5491d8e52`
  passed the RPC fixture test: Macro 95 produced target 0.748031497; target
  0.2870000005 produced Macro 36 with no target binding write. Both endpoints
  were restored, then the binding was re-enabled. Evidence is in
  `evidence/integration-1797202380645.json`. Native preset and hardware tests
  are still not run.
- User reports hardware working in both directions. Subsequent event inspection
  found target echo after an exact Macro notification followed by a rounded
  notification during rapid target changes. Sync was disabled. A regression
  test reproduced the echo, and keeping suppression active through the bounded
  window fixed the offline case. Build
  `6b5e5060efc9744b5af770ffd56f051ad552ccce0e379a5cd37cbf4f19c25c0a`
  passed the RPC fixture test in Live and was re-armed for the removal test.
  Rapid real-world target changes still require verification.
- Removal test: **failed** on Live 12.4.17. Deleting Pivot invalidated the
  selected node, but listener teardown raised `Boost.Python.ArgumentError`
  from `DeviceParameter.value_has_listener`; the scheduled task stopped and
  health and status requests timed out. A narrowly scoped invalid-object
  teardown fix passed 29 Python and 3 Node offline tests and was deployed as
  build `ac9046ed4b1d9a3993717b84bbd0f63b7b0cb613306ea2be7c860e548eb5bcd8`.
  Live validation of the fix remains pending. Live had updated from 12.4.16
  to 12.4.17; the active log is the latter version's `Log.txt`.
- After reselecting the surface, build `ac9046ed...` reported ready with an
  advancing heartbeat and started disarmed.
- On the second removal, the service stayed responsive and disarmed itself.
  The event stream reported stale-node invalidation and an invalid target
  listener-removal error; teardown was therefore not completely clean.
- Optional same-chain replacement rebind has offline tests for target-authority
  and ambiguous matches. Live validation is pending; opt-in is required.
- Build `85e0f9817eb494b5b4ea1ed57388e98e8a3eecf95c81f0a40417ea75089e0f7d`
  passed 32 Python and 3 Node tests and loaded via runtime reload. With Pivot
  absent, an explicit wait was configured for `arp / OPZ Arp / Pivot-1`,
  device `Pivot` class `AuPluginDevice`, parameter `OP 1 Attack` with matching
  original name. Live reports `waiting_for_replacement: true`; replacement
  rebinding is not yet verified.
- The user restored Pivot. Live recorded `replacement rebound`, initialized
  the Macro from target 0.0349999964, and reported the binding enabled.
  At the next inventory, `Pivot-1` contained Pivot but `Pivot-2` was empty;
  no multi-instance synchronization has been implemented or tested.
- Both `Pivot-1` and `Pivot-2` now contain one `AuPluginDevice` named
  `Pivot`, each exposing an enabled `OP 1 Attack` with range 0–1 and value 0.
  The existing binding remains single-target; multi-target behavior has not
  yet been implemented or verified.
- Multi-target build
  `9b7267c44a573d8931d7b61013d63bc8cb5da5341681fe44e40bbb884f445135`
  passed 33 Python and 3 Node offline tests and reloaded in Live 12.4.17.
  RPC stimuli verified Macro-to-both fan-out and each Pivot-to-Macro-and-sibling
  fan-out, with no binding write back to the originating endpoint. Initial
  differing target values were unchanged on enable and restored after testing.
  Both Pivots remain bound with automatic replacement enabled. Multi-target
  hardware, preset, and removal/replacement behavior remain unverified in Live.
- Added the exposed `Attack` at index 1 of `arp / OPZ Arp / Tyrell-1 /
  TyrellN6`, identified by the user as the first ADSR. Live RPC stimuli verified
  Macro-to-all, Tyrell-to-Macro-and-both-Pivots, and
  Pivot-2-to-Macro-and-Tyrell fan-out without writing back to the origin.
  Original target values were restored and all three targets remain enabled;
  their differing values are preserved until the next parameter change.
- Fast-timer build
  `7bd1123b3a3c830e2e0ca4ac82a3ef29519470e6cd8f12752605dd77dca8861f`
  passed 46 Python and 6 Node tests. In Live 12.4.17, with `arp / Amp ATK`
  bound to one Pivot Attack, 12 RPC Macro stimuli were measured from the
  notification's `queued` event to the target `binding-write` event while a
  second client repeatedly requested bass discovery and health over RPC.
  Eight bass scans ran during the test. Median latency was 8.24 ms; minimum
  6.04 ms and maximum (also nearest-rank p95) 19.59 ms. No binding write
  echoed to the originating Macro, and the original target value was restored.
  This small RPC-driven sample excludes physical controller and audio latency;
  it is not a real-time guarantee. Structural listener invalidation and
  fast-path monotonic suppression also have offline regression tests.
- Build `806fbd555b11feff3a250d677aededb1265d982a94dfd608f0629a06a0b8a39b`
  passed 48 Python and 7 Node tests and loaded in Live. The rules UI and
  running RPC show ATK/DEC/SUS/REL, FX1 EchoMelt3, FX2 ValhallaVintageVerb,
  and LPF RES profiles. Nested-rack recognition is tested offline; no bindings
  were armed in the real Set. HPF and LPF frequency rules remain inactive
  pending range and curve calibration. Native mappings have not been changed.
- Build `2c11fe74457b7575682b5ae42b71973f5cac09ee92006d3c30f7326dfc4994fb`
  loaded in Live with estimated HPF/LPF curves available for discovery.
  Bidirectional curve behavior passed offline tests; the estimates have not
  been validated against Live's frequency display. Synchronization remained
  disabled in the real Set.
- Build `2c1048eaec4f87d1502d238926e59c56b3dbca7aff908c8b932fc2730267f050`
  passed 50 Python and 8 Node tests and loaded in Live. Selective HPF/LPF
  discovery reports active bindings on bass and lead; arp and chord report
  disabled or natively mapped endpoints. The Current mappings UI shows the
  active targets and their estimated curves. No frequency-display calibration
  or physical-controller sweep was performed.
- Build `d6e0adcd242d3667c0b9b70e841481dcf6503a2a47903fed221cb166cae23745`
  passed 52 Python and 10 Node tests and loaded in Live. On bass, selector
  position 0 left Pivot-1's Gate bypassed and Pivot-2's Gate enabled.
  Selector switching and note-off behavior have not been tested in Live.
- Generic envelope build
  `cc11250174f0c6556a9e5a28820ccd47e07fdce361bb48a74af73970d913be1a`
  passed 34 Python and 3 Node offline tests. In Live, RPC tests verified both
  directions for `arp/Amp ATK` and `lead/Amp DEC`, including independence from
  another envelope group; tested target values were restored. Automatic
  discovery reported missing exposed Pivot parameters on lead, chord, and bass
  and disabled or natively mapped endpoints on lead and chord. Consequently
  only seven of sixteen requested envelope groups were active at this check;
  active groups can also omit devices with missing parameters. Hardware,
  preset, and dynamic replacement tests for generic groups remain pending.
- **T03-T13 and remaining RPC gates: not run**. Preset baselines and controller
  behavior have not been verified.

Live may contain unsaved work; do not restart it automatically. The integration
runner requires an explicitly selected fixture. Reselecting the surface did not
reload the old Python modules.

The RPC fixture runner has offline tests but has not been run in Live.
It does not replace the required mouse, controller, preset, Set reopen, or
audible tests. Offline tests are not evidence of Live behavior.
