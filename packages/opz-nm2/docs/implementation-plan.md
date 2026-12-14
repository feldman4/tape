# OP-Z NM2 implementation plan

OP-Z NM2 will be a separate browser app alongside OP-Z Pads, using the
[manual](MANUAL.md), [implementation notes](implementation-notes.md), and
[rendered lookbook](lookbook.html) as behavioral and visual references.

**Status:** A preview implements port selection, manufacturer-default input
decoding, mode display, configurable drum notes and calibration sync. Looping
encoder values are converted to relative movements for C1–C5 controls.
MIDI-clock-aligned drum repeat implements straight and triplet subdivisions,
latch and groove choices, using the sampler's shared tempo detector.
Configurable C3 kits support permanent and held-only absolute CC values with
explicit restoration handling.
Experimental C4 scenes support OP-Z-feedback learning, stored offsets and an
on-screen and slow/fast encoder crossfade controls. OP-Z MIDI is forwarded to a
configurable IAC output with C1 tilt and C4 scene offsets applied there.
Tilt faders use measured calibration, configured filter
CCs and explicit reset/cleanup behavior.
The C1-first mute-group gesture sends CC 55; C1 encoder movements use
relative OP-Z CCs, including configured per-track filters.
An NM2 input check has been reported; see the [hardware
observations](noise-machine-midi.md#reported-nm2-hardware-check). Detailed
encoder behavior, OP-Z integration verification and full project management
remain outstanding. See the [hardware feedback checklist](hardware-feedback.md).
Successful MIDI sends do not verify device behavior.

## 1. Resolve hardware and gesture semantics

Use the [MIDI checker and checklist](noise-machine-midi.md) to measure encoder
encoding, tilt calibration, button releases and C1 sleep behavior. Decide the
unresolved C1 track/mute-group precedence, encoder mappings and filter CCs;
drum repeat timing and latch release; FX assignments; crossfade control;
and guitar pickup and routing. Do not silently guess these or claim hardware
support from simulations.

## 2. Build the app foundation

Add a separate React/TypeScript/Vite workspace with Web MIDI port selection (and autoconnect),
explicit errors and a typed NM2 input adapter. Decode both note-off forms,
track press order and held controls, and keep physical input, gesture
interpretation and MIDI output separate. Model the confirmed encoder and tilt
behavior rather than assuming relative deltas. One selected NM2 input avoids
USB/Bluetooth duplicates.

## 3. Implement shared state and safe lifecycle

Keep observed OP-Z values, virtual offsets and successfully sent values
distinct, following OP-Z Pads'
[ParameterState](../../opz-pads/src/engine/parameter-state.ts). Use versioned,
validated NM2-specific settings and project storage; do not share OP-Z Pads
storage or assume project-format compatibility. On mode changes, disconnects
and teardown, cancel timers, release active notes and temporary effects, and
surface failed sends.

## 4. Implement modes in slices

- **C1:** Map the twelve buttons to tracks 1-8 and 13-16; support multi-track
  pan/level, confirmed filter mappings, tilt virtual faders, reset and mute
  groups.
- **C2:** Implement kit selection, stopped-transport note learning and rate-limited
  adjustment auditioning, note-on/off and per-note velocity/duration,
  then repeat and latch with a testable clock and explicit cancellation.
- **C3:** Implement kit selection and permanent versus held-only depth, with
  temporary values restored correctly on release.
- **C4:** Implement ten scenes, distinct assignment and clearing gestures,
  and the agreed crossfade input. Adapt OP-Z Pads' parameter-learning and
  offset composition from
  [performance-fx.ts](../../opz-pads/src/engine/performance-fx.ts), not its
  iRig-specific pressure or LED behavior.
- **C5:** Implement channel cycling and encoder CC assignment without sending
  MIDI from the buttons themselves.
- **Sync:** Implement C1+C4 in both press orders, returning to the first mode.
  Follow [OP-Z Pads sync](../../opz-pads/src/engine/engine.ts): select project
  10, pattern 16 (`C9 0F`), wait 300 ms, send CCs 1-16 with value 1 on all
  16 channels, then wait another 300 ms and return to the last observed
  pattern. If no working pattern is known, ask the user to select one. The
  calibration overwrites the reserved pattern; values changed on loading the
  working pattern depend on OP-Z feedback. Cancel on unexpected pattern
  changes or lifecycle cleanup, surface send failures, and invalidate assumed
  parameter state on partial CC failure. Verify pattern mapping, timing and
  feedback on hardware; successful sends do not confirm a pattern switch.

## 5. Build the live UI

Recreate the lookbook as responsive, state-driven UI, not static PNGs, with
the NM2 depiction, tilt arrows, settings, message gutter and mode-specific
hints. Show mixer values only for held tracks, all twelve slots of the active
drum kit, and C4 assignments and crossfader as specified. Keep detailed
configuration in settings.

## 6. Verify each slice

Add deterministic engine tests for mappings, gesture order, simultaneous
holds, output bytes, timers, cleanup and send failures; add mocked-Web-MIDI
browser workflows for ports, navigation, persistence and all five views. Run
type-check/build and lint. Finally test with NM2 and OP-Z hardware, documenting
measured results and leaving unverified behaviors clearly marked.

## Prior art

OP-Z Pads supplies the closest MIDI, mixer, scene-learning and test patterns.
The former loop-pad is now [OP-Z Sampler](../../opz-sampler/README.md); its
separate app structure, settings/device handling and browser workflow tests are
useful references. Extract shared code only where its contracts actually
match; avoid coupling the apps or copying iRig-specific assumptions.
