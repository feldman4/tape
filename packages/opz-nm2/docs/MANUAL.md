# OP-Z NM2 manual (draft)

OP-Z NM2 is an independent companion app to OP-Z Pads. The current app is a
**preview**, not a complete OP-Z controller. It decodes the manufacturer's
default button and encoder messages and implements mixer, drum, FX, scene,
guitar and sync controls. See the [hardware feedback checklist](hardware-feedback.md)
for the status of device testing.

Run `npm run dev:opz-nm2` from the repository root, open the displayed URL,
MIDI access is requested on startup; use **Enable MIDI** to retry if it fails.
The app automatically selects one NM2 input, the OP-Z input and output, and
IAC Driver Bus 1 by name. Settings can override each selection; a manually
selected port is remembered and waits for that port to reconnect.
Enable the IAC Driver in macOS Audio MIDI Setup and select its output in NM2
settings. Enable that IAC bus as a MIDI input in Ableton. The app forwards
OP-Z notes, CCs and transport/clock to IAC, applying mixer tilt and scene
offsets there; it does not send those offsets to the OP-Z. Select distinct
OP-Z and IAC outputs. Avoid forwarding the same OP-Z input to Ableton by
another route, including OP-Z Pads, and do not route IAC back into OP-Z NM2.
If tilting changes the OP-Z itself, check that Ableton or another MIDI router
is not sending the IAC bus or NM2 input back to the OP-Z.
On the OP-Z, disable **channel one to active** so MIDI channel 1 controls
track 1 rather than the currently selected track.
Use the [MIDI checker](../midi-check/) and
[verification checklist](noise-machine-midi.md) to check your own device's
configuration. On-screen buttons allow a preview without a device.
Choose the dark or light theme in settings; the selection is saved on this browser.

### Implemented drum notes

Select an OP-Z output in settings. Hold C2 and press an inner button to select
one of twelve kits. To learn a note and its MIDI channel, stop the OP-Z
sequencer, hold one or more drum buttons and play a note on the OP-Z. Learning
requires an OP-Z MIDI Stop message; enable MIDI clock output and stop the
sequencer after connecting. Start or Continue disables learning until the next
Stop, and reconnecting makes transport state unknown again. Assignments,
velocity and duration can also be edited in settings. Unassigned buttons send nothing. A note
ends when its button is released or its configured duration expires, whichever
comes first. Channel 1, velocity 100 and 250 ms are editable starting values.
Mode changes and disconnects attempt to release notes; if a note-off fails, reconnect its output
and use **Release notes, FX, scenes and tilt** in settings. Kits use separate, versioned NM2 project
storage and are not compatible with OP-Z Pads projects.

### OP-Z sync

Select distinct NM2 and OP-Z feedback inputs and an OP-Z output. Enable OP-Z
program-change feedback and select a working pattern so it is observed by the
app. C1+C4 in either order sends `C9 0F`, waits 300 ms, sends CCs
1–16 with value 1 on all channels, waits 300 ms, and sends the observed
working pattern. **This overwrites project 10, pattern 16.** Program-change
mapping, timing, feedback, and restoration are unverified on hardware;
successful sends do not confirm a pattern switch. Unexpected pattern feedback,
mode changes and disconnects cancel sync. If the operation is interrupted,
check and select the working pattern manually. Disable MIDI echo and routing
loops. OP-Z feedback received during operation is shown for held mixer tracks.

### Encoders

The NM2 sends looping 0–127 CC values. The app converts successive values to
relative movements, including 127-to-0 and 0-to-127 wraps. The first message
from each encoder after connecting establishes its position without moving a
parameter. Movement between samples is interpreted as the shortest direction;
more than half a revolution between messages is ambiguous. In C1, hold one or
more tracks and turn L for pan (relative CC 46) or R for level (relative CC
47). Each step sends value 1 for an increase or 127 for a decrease. C1 encoder
speed is adjustable from 1× to 8× in settings and defaults to 2×. For
filters, configure each track's absolute LPF and HPF CCs in settings, hold
the track before C1, then use L for LPF and R for HPF; the app adds 31 to
send the corresponding relative CC. Unmapped filters send nothing. In C5, hold a button and turn an encoder
to assign its CC, then release the button and turn that encoder to send on
the selected channel. Assigning sends no MIDI. C5 starts on channel 14 and
assignments last only for the session. C1 knob adjustments do not require
OP-Z feedback; guitar adjustments require an observed parameter value.
In C2, L sets held buttons' velocity to 1–127; R sets duration from 2 to
1000 ms, with finer steps at short durations. Adjustments are saved. After an
OP-Z Stop message, adjusting an assigned held button auditions the updated
note through the OP-Z output at most once every 400 ms. No adjustment audition
is sent while transport is running or its state is unknown. Previously saved
durations outside this range are retained until changed.
With ALT held, L selects faster or slower straight and triplet note-repeat
subdivisions, and R sets alternating groove from 0 to 45%.

### Performance FX

Hold C3 and press an inner button to select one of twelve FX kits. Assign a
MIDI channel and CC to each desired button in settings. Hold a button and turn L to send and save its permanent
value; turn R for a temporary value restored on release. No CC is sent merely
by pressing a button. R needs a known base from OP-Z CC feedback or a successful
L adjustment. L during an R hold changes the value restored on release. If
restoration fails, check the device and use **Release notes, FX, scenes and tilt**. Pattern
changes discard temporary values rather than restoring them onto a different
pattern. While R is active, feedback for that CC is ignored to avoid treating
an echo as the base; external edits to that CC will be overwritten on release.

### Drum repeat

Repeat follows OP-Z MIDI clock on the sequencer's subdivision grid. Select the
OP-Z feedback input, enable MIDI clock output, and start the sequencer after
connecting. Tempo is detected after two beats of clock. Repeat waits for the
next grid boundary, rather than starting its own clock when a button is pressed.
Choose straight or triplet subdivisions from 1/4 through 1/32T; the default is
1/8 with no groove. Increasing L's encoder value selects faster subdivisions.
Groove delays alternate subdivision hits by up to 45% of their interval.
The current subdivision, groove and detected BPM are shown above the C2 kit slots.
An active repeat is marked on its controller button and kit slot, including
while latched.
If clock is lost, repeat stops; restart the sequencer to establish the grid again.
Repeat is unavailable while the sequencer is stopped or its position is unknown.
Holding ALT before a drum button repeats while both remain held. Holding a
drum button before pressing ALT latches repeat; press that button again to
stop it. Mode changes, input/output disconnects and **Release
notes, FX, scenes and tilt** stop all repeats.

### Crossfade scenes

In C4, hold the L or R scene-assignment button and press one of the ten scene
slots. Release all scene buttons,
hold L or R and move an OP-Z parameter down then up across its starting value
within one second to add it. Move up then down to remove it. Only CCs 1–16
are learned; one add/remove is allowed per hold. Continue turning an added
parameter while holding L or R to change its offset. The app restores the
locked OP-Z value as offsets are edited.

The on-screen crossfader and encoder R blend the assigned offsets. Scene output
requires an OP-Z feedback input and output and a separate IAC output. Offsets
are sent to IAC, not the OP-Z; editing still restores the OP-Z's locked base
value. Bases must be observed first. Scene output is released
on mode changes and disconnects; pattern changes discard the old offsets
without restoring them onto the new pattern. ALT + scene clears its offsets
without clearing assignments; ALT + L or R clears only that assignment.
Scenes and assignments persist separately from OP-Z Pads.

### Mute-group precedence

In C1, press C1 first and then one of buttons 1–10 to send OP-Z mute-group
CC 55, values 0–9, on channel 1. That button does not act as a held track.
Pressing a track before C1 reserves the gesture for configured filter
adjustment. This ordering is a design choice pending
hardware verification. Pressing a control during sync cancels it.

### Tilt faders

Tilt uses the observed 0/50/120 range on both axes. With tracks held in C1, Y moves
level offsets; X left lowers the configured LPF CC and X right raises the
configured HPF CC. Values within 5 units of the calibrated center are neutral
(45–55 with the default center). Maximum speed is 64 CC units per
second. Returning to neutral stops movement and retains
the offset. Offsets are sent to IAC, not the OP-Z. Each parameter requires an observed OP-Z base value, and filter
CCs must be configured per track. ALT + track resets that track's offsets;
ALT + C1 resets all. Offsets are also restored and cleared on mode changes,
or disconnects. Failed restorations are reported and can be
retried with **Release notes, FX, scenes and tilt**. Tilt output behavior and
polarity remain unverified on hardware.

The NM2 has 18 buttons in three rows of six. In this manual the twelve inner
buttons are numbered left to right, top to bottom:

```text
C1    1   2   3   4    C4
C2    5   6   7   8    C5
C3    9  10  11  12   ALT
```

The two encoders are L and R. X and Y are the two tilt axes. C1-C5 select
control modes; ALT is a modifier. A plus sign means hold the first control
while operating the second, unless the order is explicitly stated.

## Display direction

The default view should be minimal: a simple depiction of the NM2 beside
the controls and actions currently available in the active C1-C5 mode.
Top-align the layout so the NM2 depiction stays in place when switching modes.
Show minimal current-state information on the right, updating it as gestures
change. In the mixer, show nothing there unless tracks are held; while held,
put compact pan and level indicators beneath those tracks in two rows, with
row labels at the side. In the drum view, show held notes' numeric velocity
and duration only while an encoder is being adjusted. Put button hints below
the NM2 in every mode, wrapping them within its width; include L/R depth hints
in the performance FX view and ALT + L/R repeat speed/groove hints in the
drum view.
The C4 view shows a horizontal crossfader and any assigned scenes.
Do not show unrelated information. Include a settings icon and a message
gutter. Use a black background with dayglo foreground colors. The on-screen
depiction overlays C1-C5 and ALT on their buttons, and in C4 also labels the
scene-assignment buttons L and R. Each encoder has clockwise and
counterclockwise arrows inside its knob that flash with movement. Between the encoders, four directional
arrows with stems fill to indicate the amount of X/Y tilt in each direction.
The depiction represents app state, not unverified hardware LED feedback.

## C1: mixer

The twelve inner buttons represent tracks 1-4, 5-8 and 13-16, in row order.
Tracks 9-12 do not have buttons.

- Hold a track and turn L or R to adjust its pan or level. Hold C1 as well
  to adjust LPF or HPF instead; which encoder controls which parameter is
  still to be decided.
- Hold a track and tilt on Y to move its level virtual fader.
- Hold a track and tilt on X for filter offsets: tilt left to lower LPF
  cutoff without an HPF offset, or right to raise HPF cutoff without an LPF
  offset.
- Hold C1 and press one of the first ten inner buttons to select mute group
  1-10, numbered by row.
- ALT + C1 resets all virtual faders; ALT + a track resets that track's
  virtual faders.

The mapping from tilt to virtual fader values, reset behavior and filter CCs
remains to be specified.

## C2: drum kit

Hold C2 and press an inner button to select a kit. Hold a drum button and
play an OP-Z note while the sequencer is stopped to learn its note and channel.
Turn L to change the button's velocity or R to change its note-on duration.
The right side always shows the selected kit's twelve slots, with each note as
channel:pitch (middle C is C4), velocity and duration. An unassigned note is
shown as —.

Hold ALT first, then press a drum button to trigger note repeat. Hold the drum
button first, then press ALT to latch note repeat. ALT + L changes repeat speed;
ALT + R changes repeat groove.

## C3: performance FX

Hold C3 and press an inner button to select a kit. Hold an FX button and turn
an encoder to change its CC depth: L makes a permanent change; R changes the
depth only while that button is held. The assignment and value semantics
remain to be specified.

## C4: crossfade

Inner buttons 1 and 4 are the L and R scene-assignment buttons respectively;
the other ten inner buttons are scene slots. L and R here refer to buttons,
not the encoders. X and Y refer to tilt axes.

- Hold the L or R scene button and press a scene button to assign the left or right
  scene. The assignment controls correspond to buttons 1 and 2 in
  [OP-Z Pads' scene editing workflow](../../opz-pads/docs/MANUAL.md#add-and-edit-parameter-offsets);
  use the same OP-Z parameter add/remove gesture.
- ALT + a scene button clears that scene.
- ALT + the L or R scene button clears the corresponding scene assignment.

The physical crossfade control and exact interaction with scene buttons need
to be specified. Clearing an assignment is distinct from clearing a scene.

## C5: guitar

Press C5 again while in guitar mode to cycle through MIDI channels 14, 15 and
16, matching the opz-sampler's default banks A, B and C.
The twelve inner buttons correspond, in row order, to CCs 1-4, 9-11 and
12-16. Hold a button and turn an encoder to assign that CC to the encoder.
The button itself sends nothing. Encoder adjustments require an observed
parameter value, and assignments last only for the session.

## OP-Z state sync

Press C1 and C4 together to sync OP-Z state using the final pattern with all
parameter values set to 1. After sync, the app ends in whichever of C1 or C4
was pressed first. The sync sequence matches OP-Z Pads and overwrites values
in the reserved pattern. Pattern selection, timing and feedback must be
verified on hardware before use.

