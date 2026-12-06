# OP-Z NM2 manual (draft)

OP-Z NM2 is a planned, independent companion app to OP-Z Pads. It will use a
Noise Machine 2 (NM2) to control an OP-Z-based setup. Nothing in this manual
describes implemented or hardware-verified functionality yet.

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
scene-assignment buttons L and R. Between the encoders, four directional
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
turn L to change its velocity or R to change its note-on duration.

Hold ALT first, then press a drum button to trigger note repeat. Hold the drum
button first, then press ALT to latch note repeat. ALT + L changes repeat speed;
ALT + R changes repeat groove. Repeat timing, latch release and kit/note
assignment workflows remain to be specified.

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

Press C5 again while in guitar mode to cycle between MIDI channels 15 and 16.
The twelve inner buttons correspond, in row order, to CCs 1-4, 9-11 and
12-16. Hold a button and turn an encoder to assign that CC to the encoder.
The button itself sends nothing. Encoder value behavior and assignment
lifetime are not yet specified.

## OP-Z state sync

Press C1 and C4 together to sync OP-Z state using the final pattern with all
parameter values set to 1. After sync, the app ends in whichever of C1 or C4
was pressed first. This operation overwrites values in the reserved pattern;
pattern selection, timing and feedback must be verified before use.

## Build status

A separate MIDI test UI is available to verify controller assumptions.
The [lookbook](lookbook.html) shows concept views and example states as
standalone PNGs in [images](images/), which can also be inspected directly.
Concepts are awaiting feedback before implementation planning. See
[MIDI implementation notes](noise-machine-midi.md) for sources, test setup
and verification questions.
