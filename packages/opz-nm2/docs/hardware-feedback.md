# Hardware feedback

Check items when the user confirms that behavior works on the devices.

## NM2 input checker

- [x] User reported that the hardware-check observations matched expectations, except tilt calibration.
- [x] Encoder and tilt channel/CC identities match the documented defaults.
- [x] Both tilt axes return to 45–55 at rest, with approximate extremes of 0 and 120.
- [x] Endless encoders send looping absolute 0–127 CC values, not relative CC messages.

See [MIDI implementation notes](noise-machine-midi.md#reported-nm2-hardware-check)
for the scope of these observations.

## App with NM2 and OP-Z

- [ ] Automatic connection and reconnection
- [x] C1 relative encoder output felt much better than absolute output.
- [ ] C1 track 1 mixer controls with channel one to active disabled.
- [ ] C1 mixer, filters, mute groups and tilt
- [ ] C2 drum kits, note adjustment, repeat and latch
- [ ] C2 beat-aligned straight/triplet repeat, speed direction and groove against OP-Z MIDI clock
- [ ] C2 stopped-transport velocity and duration audition, limited to once per 400 ms
- [x] C2 learns OP-Z notes after starting and stopping the sequencer.
- [ ] C3 performance FX
- [ ] C4 scene learning and crossfade
- [ ] OP-Z MIDI forwarding and mixer/scene offsets through IAC to Ableton
- [ ] C5 guitar controls
- [ ] OP-Z state sync
