# OP-Z NM2 implementation notes

These notes describe implementation details and design history. For current
operating instructions, see the [manual](MANUAL.md). See the
[implementation plan](implementation-plan.md) for remaining work, the
[MIDI implementation notes](noise-machine-midi.md) for protocol research,
and the [hardware feedback checklist](hardware-feedback.md) for verification.
Successful MIDI sends do not establish that behavior works on hardware.

## Input and encoder handling

The app decodes the manufacturer's default button and encoder messages.
Encoders send looping absolute 0–127 CC values. Successive values are
converted to relative movements, including 127-to-0 and 0-to-127 wraps. The
first message from each encoder after connecting establishes its position
without moving a parameter. Movement between samples uses the shortest
direction; more than half a revolution between messages is ambiguous.

In C1, pan and level use relative CCs 46 and 47. Each step sends 1 for an
increase or 127 for a decrease. For configured absolute LPF and HPF CCs, the
app adds 31 to send the corresponding relative CC. Holding C1 and a track in
either order selects filter adjustment. ALT-first followed by a button sends
CC 55 with values 0–9 on channel 1. Track-first with ALT sends CC 53 value 1 (mute), or
value 0 on a second ALT tap within 400 ms while the same tracks remain held.
C1 held before ALT applies the same gesture to all 16 tracks. ALT plus Y tilt within 10% of
either calibrated extreme resets the mixer tilt offsets.

## Tilt and scene output

Tilt uses the observed 0/50/120 range on both axes. Values within 5 units of
the calibrated center are neutral (45–55 with the default center). X tilt
adjusts filters at up to 64 CC units per second. Y tilt sets the level
immediately, interpolating from the observed base at neutral to 0 or 127 at
the extremes. OP-Z notes, CCs and transport/clock are
forwarded to IAC, with tilt and scene offsets applied there rather than sent
to the OP-Z. Y values above center lower level offsets; values below center
raise them.

Drum hits and repeats send notes to both the OP-Z and IAC outputs. Encoder
adjustment auditions send notes only to IAC.

C4 scene learning uses the same parameter add/remove gesture as
[OP-Z Pads](../../opz-pads/docs/MANUAL.md#add-and-edit-parameter-offsets);
the NM2 scene-assignment controls correspond to buttons 1 and 2 in that
workflow. NM2 scenes and assignments are stored separately from OP-Z Pads.

Pattern-based scene capture requires an observed baseline program change
followed by a direct baseline–scene–baseline sequence in C4. The shared OP-Z
state retains last-known values across pattern changes, but capture snapshots
only current-pattern feedback, including baseline feedback received after
returning. Sent-but-unconfirmed changes cannot be learned.
Clearing a scene within two seconds of the return immediately stores matching
differences; unmatched parameters are reported, and a capture without any
matching pairs leaves the scene unchanged. A further pattern change or
lifecycle cleanup cancels the completed sequence. Capture is disabled during
sync and requires hardware verification.

## State sync

C1+C4 requires an observed running transport and working pattern. It sends
`C9 0F`, waits 300 ms, sends CCs 1–16 with value 1 on all channels, waits
another 300 ms, and sends the observed working project and pattern. This
overwrites project 10, pattern 16. NM2 input is ignored during sync; a
three-second timeout, unexpected pattern feedback or disconnection cancels it.
Pattern mapping, timing, feedback and restoration remain unverified on hardware.

## Display direction

The original design calls for a minimal view: an NM2 depiction beside the
controls and actions available in the active C1–C5 mode, top-aligned so the
depiction stays in place when switching modes. Show minimal current-state
information on the right, updated as gestures change. In the mixer, show
nothing there unless tracks are held; while held, put compact pan and level
indicators beneath those tracks in two rows, with row labels at the side. In
the drum view, show held notes' numeric velocity and duration only while an
encoder is being adjusted, and show all twelve kit slots. Put button hints
below the NM2 in every mode, wrapping within its width; include L/R depth
hints in the performance FX view and ALT + L/R repeat speed/groove hints in
the drum view. The C4 view shows a horizontal crossfader, assigned scenes, and
their stored L and R offsets grouped by track and CC.

The design also calls for a settings icon and message gutter, a black
background with dayglo foreground colors, C1–C5 and ALT labels over their
buttons, and L and R scene-assignment labels in C4. Clockwise and
counterclockwise arrows inside each encoder flash with movement. Four
directional arrows with stems between the encoders fill to indicate X/Y tilt.
The depiction represents app state, not unverified hardware LED feedback.
