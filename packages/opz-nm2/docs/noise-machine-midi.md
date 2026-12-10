# Noise Machine 2 MIDI implementation notes

This is a research and verification document for the OP-Z NM2 app.
Reported hardware observations are recorded separately below. The intended controls
are described in [MANUAL.md](MANUAL.md). The attached sampler manual describes
a different app and is not an NM2 protocol reference.

## Manufacturer-documented hardware

The [product page](https://thisisnoiseinc.com/products/nm2) lists 18
buttons, two endless CC encoders and X/Y tilt CCs. It supports USB and
Bluetooth MIDI. The [manufacturer manual](https://thisisnoiseinc.com/blogs/nm2-manual)
and its [MIDI values page](https://thisisnoiseinc.com/blogs/nm2-manual/midi-values)
give these defaults:

| Physical control | Default MIDI |
| --- | --- |
| Buttons 1-18, row-major from top left | Channel 1, notes 60-77 respectively |
| Left encoder 1 | Channel 1, CC 1 |
| Right encoder 2 | Channel 2, CC 2 |
| X tilt | Channel 3, CC 74 |
| Y tilt | Channel 4, CC 75 |

With the proposed layout, C1/C4 are physical buttons 1/6, C2/C5 are 7/12,
and C3/ALT are 13/18. Inner buttons 1-12 map to physical buttons
2-5, 8-11 and 14-17. These default MIDI identities are configurable, not
immutable device identifiers.

The [customization guide](https://thisisnoiseinc.com/blogs/nm2-manual/customize-midi)
says buttons can be assigned a channel and note, CC or program change; CCs
can toggle/latch. Encoders have channel, CC and loop/hard-stop options; tilt
has on/off, channel, CC and sensitivity settings. Changes are applied and
saved to the NM2 using the manufacturer's web app over USB. Use distinct
momentary note assignments for all buttons, rather than latching CCs, so
gestures can distinguish holds and releases. The defaults are the initial
test hypothesis; verify Note On/Off behavior before depending on it.

The manual does not specify whether encoder values are absolute or relative,
their step behavior, tilt value range, center, polarity or update cadence.
The encoder loop setting suggests endpoints matter but does not establish a
wire encoding. Do not treat the encoders as signed relative controls without
measuring them. Also check encoder saturation and wrap behavior before
choosing a mapping; motion may produce unsolicited CCs while other controls
are being learned.

The [general information page](https://thisisnoiseinc.com/blogs/nm2-manual/general-info)
says the top-left button turns the device on and holding it for 10 seconds
turns it off; the customizer can shorten that to five seconds. This conflicts
with prolonged C1 holds and needs hardware testing. Its two status LEDs
indicate power/charging and input/connection; no host-controlled button LEDs
are documented in the cited pages. Do not assume iRig-style LED feedback.
USB and Bluetooth can transmit simultaneously: select one input path to avoid
duplicate gestures. The [connection guide](https://thisisnoiseinc.com/blogs/nm2-manual/how-to-connect)
describes USB and macOS Audio MIDI Setup Bluetooth pairing.

## Reported NM2 hardware check

On December 10, 2026, the user reported that the hardware-check observations
matched expectations apart from tilt calibration. The observed CC identities
matched the table above. Both tilt axes had approximate extremes of 0 and
120, with neutral around 50 and returning values between 45 and 55.
The app uses 0 / 50 / 120 and treats 45–55 as neutral.
The user also confirmed that both endless encoders send looping absolute CC
values from 0 to 127, rather than relative CC messages.

These are user-reported observations, not a retained MIDI trace. Device
configuration and detailed encoder-step, release and transport results were not
recorded. OP-Z output behavior and integration have not been verified by this
input-only check.

## OP-Z integration reference

The [OP-Z MIDI guide](https://teenage.engineering/guides/op-z/midi) documents
incoming parameter CCs 1-16 on channels 1-16, pan CC 15, volume CC 16 and
mute group CC 55 with values 0-9. Their relative counterparts use CCs 32–47
(absolute CC plus 31), with values 1 and 127. Outgoing parameter CCs and track channels
are configurable. Channel-one-to-active, MIDI echo, program-change settings,
and routing must be checked to avoid misrouting or feedback loops.

[OP-Z Pads setup](../../opz-pads/docs/device-setup.md) describes the existing
IAC routing and its sync workflow, including an explicit warning that the
documented OP-Z program-change mapping differs from the app's assumptions.
Its [manual](../../opz-pads/docs/MANUAL.md) describes fader scaling, the
parameter-sync gesture and scene parameter learning. These are reference
behavior, not automatic guarantees for the new app. In particular, LPF/HPF
track mappings and output destinations must be specified per track; the OP-Z
guide's generic CC 3 label does not establish both filters for all tracks.

## Separate hardware test UI: verification checklist

The standalone [MIDI check](../midi-check/index.html) observes one selected
input without sending MIDI. From the repository root, run
`./node_modules/.bin/vite packages/opz-nm2 --host 127.0.0.1`, open the
displayed localhost URL followed by `midi-check/` in Chrome or Edge, and
select **Enable MIDI** and the NM2 input. No OP-Z connection is needed.
Raw messages and decoded values can be downloaded as CSV. Checkboxes record
manual observations only for the current page session; they do not prove a
test passed. Clearing observations resets the log and displayed held notes,
not the hardware. Record device configuration separately.

1. Press and release each of the 18 buttons. Check note, channel, velocity,
   Note Off versus Note On with zero velocity, duplicate messages and whether
   multiple simultaneous holds and both release orders are distinguishable.
2. Test C1 held with tracks and encoders, C1 + C4 in both press orders, ALT
   before and after a drum button, and the long C1 hold/sleep threshold.
3. Turn each encoder slowly and quickly in both directions. Capture values
   at endpoints, reversal, loop and hard-stop settings, and after reconnect or
   power cycle. Determine whether values are absolute, relative, accelerated,
   or wrap, and whether turning while a button is held changes messages.
4. Tilt each axis independently and together through rest and extremes.
   Record direction, center, range, jitter, deadzone, update rate and whether
   values return to center; repeat with each sensitivity setting.
5. Test USB and Bluetooth separately, reconnection, and simultaneous transport
   behavior. Check for duplicate events when both paths are exposed.
6. Confirm whether any required NM2 output/LED control exists before designing
   feedback around it. Manufacturer status LEDs alone are not evidence of
   remotely controllable LEDs.

## Open design questions

- Which encoder maps to pan versus level and LPF versus HPF in C1? Define
  filter CCs for the different OP-Z tracks, output routing, tilt calibration,
  pickup/relative behavior and virtual-fader reset values.
- How are drum/FX kits and notes learned or edited, how many exist, and what
  persists? Define repeat clock source, rates, groove, duration, latch stop,
  and behavior on mode change or disconnect.
- What does C3 CC depth control, how are its CCs assigned, and how should a
  temporary R change interact with a permanent L change?
- What controls the C4 crossfade, what do scene buttons do when pressed alone,
  and how do assignments and editing behave when both sides point to one scene?
- In C5, verify encoder value/pickup and assignment lifetime on hardware.
- Verify the OP-Z Pads sync sequence's program-change mapping, timing and OP-Z
  feedback on hardware; see the [implementation plan](implementation-plan.md).
- Define precedence for mode changes versus modifier chords, especially C1 +
  track versus C1 + mute-group button, and behavior for held controls when
  changing modes. Avoid inventing tap/hold timing without a decision.
