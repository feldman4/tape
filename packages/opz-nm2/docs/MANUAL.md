# OP-Z NM2 manual

OP-Z NM2 is an independent companion app to OP-Z Pads. It is a **preview**,
not a complete OP-Z controller. Some behavior has not yet been verified on
hardware; see the [hardware feedback checklist](hardware-feedback.md).

## Setup

1. Run `npm run dev:opz-nm2` from the repository root and open the displayed
   URL. MIDI access is requested on startup; use **Enable MIDI** to retry if
   it fails.
2. Connect your NM2 and OP-Z. The app automatically selects one NM2 input,
   preferring USB over Bluetooth when both are available, the OP-Z input and
   output, and IAC Driver Bus 1 by name. Automatic selection switches to the
   available connection when either NM2 port disconnects or USB reconnects.
   Override these in settings if needed. A manually selected port is
   remembered and waits for that port to reconnect. Use distinct NM2 and OP-Z
   inputs and distinct OP-Z and IAC outputs.
3. Enable the IAC Driver in macOS Audio MIDI Setup, select its output in NM2
   settings, and enable that bus as a MIDI input in Ableton. The app forwards
   OP-Z notes, CCs and transport/clock to IAC, applying mixer tilt and scene
   offsets there, not to the OP-Z.
4. On the OP-Z, disable **channel one to active** so MIDI channel 1 controls
   track 1 rather than the currently selected track.

Avoid forwarding the same OP-Z input to Ableton by another route, including
OP-Z Pads, and do not route IAC back into OP-Z NM2. Disable OP-Z MIDI echo to
avoid duplicating drum hits on IAC. If tilting changes the
OP-Z itself, check that Ableton or another MIDI router is not sending the IAC
bus or NM2 input back to the OP-Z.

Use the [MIDI checker](../midi-check/) and
[verification checklist](noise-machine-midi.md#separate-hardware-test-ui-verification-checklist)
to check your device configuration. On-screen buttons allow a preview without
a device. Choose the dark or light theme in settings; it is saved in this
browser.

## Controls

The NM2 has 18 buttons in three rows of six. The twelve inner buttons are
numbered left to right, top to bottom:

```text
C1    1   2   3   4    C4
C2    5   6   7   8    C5
C3    9  10  11  12   ALT
```

The two encoders are L and R. X and Y are the tilt axes. C1–C5 select
control modes; ALT is a modifier. A plus sign means hold the first control
while operating the second, unless the order is explicitly stated.

The first message from each encoder after connecting establishes its position
without moving a parameter. C1 encoder speed is adjustable from 1× to 8× in
settings and defaults to 2×.

## C1: mixer

The twelve inner buttons represent tracks 1–8 and 13–16 in row order.
Tracks 9–12 do not have buttons.

- Hold one or more tracks and turn L for pan or R for level.
- To adjust filters, hold C1 and a track in either order, and turn L for LPF or R
  for HPF. LPF defaults to CC 3 and HPF to CC 2 for every track; change
  these mappings in settings as needed. Unmapped filters send nothing.
- Hold ALT first, then press one of buttons 1–10 to select mute group 1–10.
  Mute-group buttons do not act as held tracks.
- Hold one or more tracks and tap ALT to mute them. Tap ALT twice within
  400 ms while holding the same tracks to unmute them. The first tap sends
  mute immediately; the second sends unmute. The app does not infer mute state.
- Hold C1 and tap ALT to mute all 16 tracks, or tap ALT twice within 400 ms
  to unmute them. This includes tracks 9–12.
- Hold tracks and tilt on Y to set their level offsets immediately. Neutral
  restores their base levels; the extremes reach 0 and 127. Tilt left on X to
  lower the configured LPF, or right to raise the configured HPF. X offsets
  stop moving and remain in place at neutral. Each parameter needs an observed
  OP-Z base value, and filter CCs must be mapped per track.
- Hold ALT and tilt Y within 10% of either extreme to reset all tilt offsets.
  Return Y away from the extreme or release ALT before resetting again.

C1 encoder adjustments do not require OP-Z feedback. Tilt offsets are sent
to IAC, not the OP-Z. While an offset is active, the mixer dial shows the
IAC value and marks the OP-Z base in gray. Offsets are also restored and
cleared on mode changes or disconnects. Failed restorations can be retried with
**Release notes, FX, scenes and tilt** in settings.

## C2: drum kit

Select separate OP-Z and IAC outputs in settings. Drum hits and repeats are
sent to both outputs. Hold C2 and press an inner button to select one of
twelve kits. To learn a note and its MIDI channel, stop the
OP-Z sequencer, hold one or more drum buttons and play a note on the OP-Z.
Learning requires an OP-Z MIDI Stop message: enable MIDI clock output and stop
the sequencer after connecting. Start or Continue disables learning until the
next Stop; reconnecting makes the transport state unknown again.

Assignments, velocity and duration can also be edited in settings. Unassigned
buttons send nothing. A note ends when its button is released or its configured
duration expires, whichever comes first. The editable starting values are
channel 1, velocity 100 and duration 250 ms.

Hold a drum button and turn L to set its velocity from 1–127, or R to set
its duration from 2–1000 ms, with finer steps at short durations. Changes are
saved. Previously saved durations outside this range are retained until
changed. After an OP-Z Stop message, adjusting an assigned held button
auditions its updated note through IAC only, at most once every 400 ms.
There is no adjustment audition while transport is running or its state is
unknown.

The drum view shows the selected kit's twelve slots with each assigned note
as channel:pitch (middle C is C4), velocity and duration. An unassigned note
is shown as —. Kits use separate, versioned NM2 project storage and are not
compatible with OP-Z Pads projects.

### Drum repeat

Repeat follows OP-Z MIDI clock on the sequencer's subdivision grid. Select
the OP-Z input, enable MIDI clock output and start the sequencer
after connecting. Tempo is detected after two beats of clock. Repeat waits for
the next grid boundary; it is unavailable while the sequencer is stopped or
its position is unknown.

- Hold ALT before a drum button to repeat while both remain held.
- Hold a drum button before pressing ALT to latch repeat. Press that button
  again to stop it.
- Hold ALT and turn L to select faster or slower straight or triplet
  subdivisions from 1/4 through 1/32T. Increasing L's value selects faster
  subdivisions. The default is 1/8.
- Hold ALT and turn R to set groove from 0 to 45%. Groove delays alternate
  hits by up to that percentage of their interval; the default is 0%.

The subdivision, groove and detected BPM are shown above the C2 kit slots.
An active repeat is marked on its controller button and kit slot, including
while latched. If clock is lost, repeat stops; restart the sequencer to
establish the grid again. Mode changes, input/output disconnects and
**Release notes, FX, scenes and tilt** stop all repeats.

## C3: performance FX

Hold C3 and press an inner button to select one of twelve FX kits. Assign a
MIDI channel and CC to each desired button in settings.

Hold a button and turn L to send and save its permanent value; turn R for a
temporary value restored on release. Pressing a button alone sends no CC.
R needs a known base from OP-Z CC feedback or a successful L adjustment.
Turning L during an R hold changes the value restored on release.

If restoration fails, check the device and use **Release notes, FX, scenes
and tilt** in settings. Pattern changes discard temporary values rather than
restoring them onto a different pattern. While R is active, feedback for that
CC is ignored; external edits to that CC will be overwritten on release.

## C4: crossfade scenes

Inner buttons 1 and 4 are the L and R scene-assignment buttons; the two rows
of four are scenes 1–8. The two top-row buttons control crossfader automation:
record/history on the left and play/stop on the right. Older projects are migrated to eight scenes, clearing assignments
to the removed slots.
L and R in the following assignment gestures
refer to buttons, not encoders. On the controller display, a scene slot shows
its number when it contains offsets and a dash when it is empty.

1. Hold the L or R scene-assignment button and press a scene slot.
2. Release all scene buttons, then hold L or R and move an OP-Z parameter down
   and back up across its starting value within one second to add it. Move up
   then down to remove it. Only CCs 1–16 are learned, and one add or remove
   is allowed per hold.
3. Continue turning an added parameter while holding L or R to change its
   offset. The app restores the locked OP-Z value as offsets are edited.

- Hold L and press R to copy L's scene assignment to R; hold R and press L to
  copy R's assignment to L. An unassigned side clears the other assignment.
- Hold a scene-slot button without L, R or ALT to preview that scene at full
  strength, ignoring the crossfader. Releasing it restores the assigned blend.
  If several scene slots are held, the most recently pressed is previewed;
  releasing it returns to the previous held slot. Pressing L, R, ALT or a
  mode button cancels the preview until a scene slot is pressed again. The
  offset table shows the previewed scene until the preview ends.
- Use the on-screen crossfader to blend the assigned offsets. Encoder 1 (L)
  moves the crossfader slowly; encoder 2 (R) moves it four times as fast.
  The assigned blend remains active in every control mode and combines with
  mixer tilt offsets. It is suspended during sync and resumes afterward.
- Hold the record button while moving the crossfader to record a loop; release it
  to finish. Tap it (less than 300 ms without movement) to undo or redo the last recording.
  Only two recordings are kept: recording after undo replaces the redo.
  Press play/stop to start or stop playback. Playback repeats in real time, including
  the initial position and the full time record was held. Moving the crossfader
  manually stops playback. Starting a recording stops playback; a tap of record
  during playback resumes it with the selected history entry, if one exists.
  Playback continues across control modes, but stops when sync starts.
  Recordings and their history persist in this browser.
- The C4 display lists the assigned scenes' stored L and R offsets by track
  (MIDI channel) and CC, with L and R at the crossfader's respective ends.
  Track names follow the [default OP-Z track order](https://teenage.engineering/guides/op-z/tracks);
  custom MIDI channel assignments are not reflected in those names.
  A dash means that scene has no offset for that CC;
  zero is an explicitly learned offset. Unobserved CCs and their offsets are
  grey until current-pattern OP-Z feedback confirms a base value. Stale values
  can still be used to apply offsets. Values do not change with the crossfader.
- ALT + scene clears its offsets without clearing assignments; ALT + L or R
  clears only that assignment.
- To define a scene from two OP-Z patterns, enable program-change and
  parameter CC feedback and select C4. First select the base pattern so the
  app receives its program change, and play it so its CC values are observed.
  Switch to the scene pattern, play it to emit its CC values, then switch
  directly back to the base pattern. Within two seconds of returning, clear
  the desired scene with ALT + scene, even if it is already blank.
  The latest CC values observed during the scene pattern are compared with
  values observed during the base-pattern visit or after returning to it;
  stale or subsequently changed but unconfirmed values are not learned.
  The differences replace the scene's offsets,
  and assignments are retained. CCs without a known base value are skipped and
  reported; if none match, the scene is left unchanged. A further pattern
  change cancels that capture. After any scene clear within two seconds of a
  pattern change, the message gutter also shows up to the last three observed
  patterns in project.pattern format. This gesture has not yet been verified on hardware.

Scene output requires an OP-Z input and output, a separate IAC
output and previously observed base values. Offsets are sent to IAC, not
the OP-Z; editing still restores the OP-Z's locked base value. Scene output
is released on disconnects. Pattern changes discard old
offsets without restoring them onto the new pattern. Scenes and assignments
persist separately from OP-Z Pads.

## C5: guitar

Press C5 again while in guitar mode to cycle through MIDI channels 14, 15 and
16, matching the opz-sampler's default banks A, B and C. C5 starts on channel
14. The first four inner buttons send the opz-sampler's default count-in off,
count-in on, delete and finalize-take notes (71, 72, 75 and 76). They send
note-on and note-off to the selected IAC output, not the OP-Z output. Select
that IAC bus as the sampler's MIDI input. The sampler's custom note settings
are not reflected here; count-in on also requires the selected C5 channel to
match the sampler's active bank when stopped.

The remaining eight buttons correspond to CCs 1–4 and 13–16. Hold one and turn an
encoder to assign that CC to the encoder. Release
the button and turn the encoder to send on the selected channel. Assigning
sends no MIDI; adjustments require an observed parameter value. Assignments
last only for the session.

## OP-Z state sync

**Sync overwrites project 10, pattern 16.** Program-change mapping, timing,
feedback and restoration are unverified on hardware; successful sends do not
confirm a pattern switch.

Select distinct NM2 and OP-Z inputs and an OP-Z output. Enable OP-Z
program-change feedback and select a working pattern so the app observes it.
Enable MIDI transport output and start or continue the OP-Z sequencer after
connecting; sync only starts while the app knows it is running. Press C1 and C4
together in either order to run sync. The app returns to the first mode pressed.
After the return command, the status shows how many of the 256 channel/CC
values have been observed since the last pattern change; repeated feedback
counts once. Last-known values are retained as stale across pattern changes.
Disable MIDI echo and routing loops.

NM2 input is ignored during sync. A three-second timeout, unexpected pattern
feedback or disconnection cancels it. If the operation is interrupted, check
and select the working pattern manually.

## Releasing active controls

Mode changes and disconnects attempt to release notes and temporary controls.
If a note-off or restoration fails, reconnect its output, check the device
and use **Release notes, FX, scenes and tilt** in settings.

For technical details and design history, see the
[implementation notes](implementation-notes.md).
