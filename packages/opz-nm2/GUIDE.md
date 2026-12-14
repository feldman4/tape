# OP-Z NM2 guide

OP-Z NM2 uses the Noise Machine 2's buttons, encoders and tilt to control an
OP-Z and send performance MIDI to Ableton.

## Get started

1. Connect the NM2 and OP-Z. Run `npm run dev:opz-nm2` from the repository
   root and open the displayed URL in Chrome or Edge. Allow MIDI access.
2. Open **Settings** and check the NM2 input, OP-Z input and output, and IAC
   output. Use separate NM2 and OP-Z inputs and separate OP-Z and IAC outputs.
3. Enable the IAC Driver in macOS Audio MIDI Setup and select that bus as a
   MIDI input in Ableton. Do not route it back to the OP-Z.
4. On the OP-Z, disable MIDI echo and **channel one to active**. Enable MIDI
   clock, transport and program-change output for repeat and sync.

## Controls

Press C1–C5 to select a mode. The inner buttons are numbered left to right:

```text
C1    1   2   3   4    C4
C2    5   6   7   8    C5
C3    9  10  11  12   ALT
```

L and R are the left and right encoders. In gestures below, hold the first
control while operating the next unless stated otherwise.

### C1: Mixer

- Hold a track button and turn L for pan or R for level. The buttons cover
  tracks 1–8 and 13–16.
- Hold C1 and a track in either order, and turn L for LPF or R for HPF. Change the
  default filter CCs (LPF 3, HPF 2) in settings if needed.
- Hold ALT and press buttons 1–10 to select a mute group. Hold tracks and tap
  ALT to mute, or double-tap ALT to unmute. Hold C1 instead of tracks to
  mute or unmute all tracks.
- Hold tracks and tilt to change their level or configured filters on IAC.
  Hold ALT and tilt Y to either extreme to reset tilt offsets.

### C2: Drums

- Hold C2 and press an inner button to select a kit. Stop the OP-Z sequencer,
  hold a drum button and play an OP-Z note to assign it; alternatively, edit
  assignments in settings.
- Press a drum button to play it. Hold it and turn L for velocity or R for
  duration.
- Start the OP-Z sequencer for clock-synced repeat. Hold ALT before a drum
  button for repeat while held; hold the drum button before ALT to latch it,
  then press the drum button again to stop. Hold ALT and turn L for repeat
  speed or R for groove.

### C3: Performance FX

Hold C3 and press an inner button to select an FX kit. Assign MIDI channels
and CCs in settings. Hold an FX button and turn L to set a permanent value,
or R for a temporary value restored on release. Temporary changes require a
known base value.

### C4: Crossfade scenes

- Use buttons 1 and 4 as scene-assignment buttons L and R; buttons 5–12 are
  scenes 1–8. Hold L or R and press a scene to assign it.
- Release the scene buttons. Hold L or R and move an OP-Z parameter down and
  back across its starting value to add it; move up and back to remove it.
  Keep holding L or R while turning an added parameter to set its offset.
- Hold a scene to preview it. Turn encoder L or R, or move the on-screen
  crossfader, to blend assigned scenes.
- Hold button 2 while moving the crossfader to record a loop; tap it to
  undo or redo. Press button 3 to play or stop the loop.
- Hold ALT and press a scene to clear its offsets, or L or R to unassign it.

### C5: Guitar

Press C5 again to cycle channels 14–16 for opz-sampler banks A–C. Buttons
1–4 send count-in off, count-in on, delete and finalize-take commands.
Select the IAC bus as the sampler's MIDI input. Hold buttons 5–12 and turn
an encoder to assign CC 1–4 or 13–16; release the button and turn the encoder to
adjust it.

## Sync and recovery

**Sync overwrites OP-Z project 10, pattern 16.** Enable OP-Z program-change
and transport output, select a working pattern and start the sequencer. Press
C1 and C4 together to sync. If interrupted, select the working pattern
manually.

If notes or temporary effects remain active, reconnect the output and use
**Release notes, FX, scenes and tilt** in settings. See the
[manual](docs/MANUAL.md) for requirements, troubleshooting and full details.
