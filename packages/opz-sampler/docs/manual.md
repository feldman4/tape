# Three-Bank MIDI Sampler

## Purpose

The sampler records and plays up to 48 audio clips in three independent 16-slot banks, controlled by MIDI notes. It is designed for an OP-Z-led setup and runs in a Chromium browser on macOS.

## Setup

1. Connect the OP-Z and audio interface.
2. Open the sampler in Chrome or Edge.
3. Allow microphone and MIDI access when prompted.
4. In the configuration panel, select the audio and MIDI devices and input channel or stereo pair. The default audio output is **BlackHole 16ch**, if available.
5. Set distinct MIDI channels for banks A, B and C, the **First Sample Note**, **Delete Note**, **Count-in On Note**, **Count-in Off Note**, **Channel Switch Note**, and **Take Mode Note**. The notes must not overlap.
6. Open the **Project** pane and select **Project 1–10**.

The app remembers device, input-channel, and project selections in browser storage. It reconnects devices by name, restores available input channels, and opens the last selected project. If the preferred output is unavailable at startup, the system default is used. Older installations using the former default bank channels 15 and 16 migrate to 14 and 15, with 16 assigned to C.

On the same browser and site, projects and settings from the previous app name
are migrated automatically. The deployed address is now `/tape/opz-sampler/`;
update any bookmarks.

## Sample notes

The **First Sample Note** begins one contiguous range of 16 notes. For example, if it is C2, the slots use C2 through D#3. Each note controls the same slot independently on each bank's MIDI channel. MIDI velocity does not change recording or playback level.

Every received Note On in the 16-note sample range briefly flashes the
corresponding slot outline in muted gray, including when the note does not
change the slot (for example, an empty slot while stopped).

| Slot state | Sequencer state | Note On | Note Off |
| --- | --- | --- | --- |
| Empty, idle | Running | Start recording | Do nothing |
| Empty, idle | Stopped | Do nothing | Do nothing |
| Recording | Any | Do nothing while the original note is held; during the recording tail, finish the take and start another | Finish the take after the recording tail |
| Unfinalized take, stopped | Running | Start the next take | Do nothing |
| Unfinalized take, stopped | Stopped | Play the latest complete take | Do nothing |
| Finalized sample, stopped | Any | Start playback from the beginning | Do nothing |
| Sample loaded, playing | Any | Restart playback from the beginning | Stop playback |

Recording begins immediately. After Note Off, recording continues for the configurable recording-tail period (300 ms by default), unless the next pattern cycle triggers that slot first. Playback fades the final recording-tail period to silence. When the same slot is retriggered before its playback ends, the outgoing playback fades out over the recording-tail period while the new playback starts from the beginning, crossfading the tail into the new attack. A slot records the selected audio input. Sample playback can overlap, and stopping the sequencer stops all playback immediately.

## Takes

1. Trigger an **empty** slot while the sequencer is running. This begins the
   first take; no mode selection is needed.
2. Each subsequent sequencer pass for that slot finishes the preceding take
   and immediately begins the next one. The slot remains an unfinalized take.
3. Send the Take Mode Note to finalize the preceding completed take
   (unless there is none, in which case it finalizes the current take). The
   finalized take's ring changes from amber to blue and it immediately starts
   playing from that point. Later sequencer passes play its sample instead of
   recording over it.

Take sequences can begin only from an empty slot. While the sequencer is
running, triggering a completed unfinalized take begins the next take;
triggering a slot while its current take is recording does nothing. Triggering
a finalized slot plays it. When the sequencer is stopped, either type of loaded
slot plays its latest complete take. An unfinalized take has an amber slot ring;
finalized samples use blue and recording slots use red.

When the sequencer is paused, triggering a slot plays its latest complete take,
even if it is not finalized. If the sequencer stops in the middle of recording
a take, that in-progress take is discarded, unless it is the first take
recorded for an empty slot.

Selecting a different slot discards any unfinalized take in the previously
selected slot.

## Banks and outputs

Banks A, B and C use the same **First Sample Note** range, but each bank is triggered from its own MIDI channel. By default, A uses MIDI channel 14, B uses 15 and C uses 16.

Sample notes record and play only their corresponding bank. The applicable control notes are
accepted on either bank channel, except that a Count-in On Note on the inactive
channel cannot enable Count-in while stopped. The **Channel Switch Note** selects the bank mapped to
the MIDI channel that sends it, clears the selection, cancels any pending
Delete Note pairing, and disables Count-in when changing banks. When selecting or recording a sample in either bank, the front panel
automatically switches to that bank so its samples are shown.

The per-slot mixer controls and mixer CCs are disabled. Playback from A, B and C is sent to mono output channels 1, 2 and 3 respectively. If the selected device exposes fewer than three channels, C is silent; select an output with at least three channels.

The selected audio input is monitored live through the speakers, panned hard to
the active bank's output. A mono input is monitored at its original level.
For a stereo pair, the left and right channels are summed, as on playback;
correlated signals can therefore be louder and may clip.

## Selected sample

The selected sample is outlined in thin yellow on the front panel. There is no selection when the app starts or after a project change. The following table lists the only actions that change the selection:

| Action | Sequencer state | Effect on selected sample |
| --- | --- | --- |
| Finish recording a slot | Any | Selects the recorded slot. |
| Trigger a loaded slot | Stopped | Selects the triggered slot. |
| Delete the selected slot | Any | Clears the selection. |
| Send a standalone Delete Note | Running | Deletes and clears the selected slot after 500 ms; if no slot is selected, it has no effect. |
| Send the Channel Switch Note | Any | Clears the selection. |
| Switch projects | Any | Clears the selection. |
| Clear Project Memory | Any | Clears the selection. |

## Deleting a sample

There is one global **Delete Note**.

1. Trigger a slot's sample note.
2. Trigger the Delete Note within 500 ms.

That slot is cleared. Repeat the same delete gesture for that slot to restore the deleted sample and its mixer settings. The two notes may arrive in either order, provided they are no more than 500 ms apart. Deleting a recording cancels it; deleting a playing sample stops it. When the sequencer is stopped, a Delete Note outside the 500 ms window does nothing.

When the sequencer is running, a Delete Note by itself deletes the selected slot after the 500 ms pairing window. Starting playback while the sequencer is running does not change the selection, so a standalone Delete Note can undo the last recording.

Delete gestures target the active bank, regardless of which
bank sends the Delete Note. Playback notes in the other bank cannot pair with
it. Switching banks cancels any pending delete gesture.

Choose a Delete Note outside the 16-note sample range.

## Mixing

Per-slot mixer settings are stored but do not affect playback. Mixer CCs, including Master Level, are disabled.

## Projects

Open the **Project** button to select **Project 1–10**, initialize the current
project, or download and restore projects. Each project stores its
three 16-slot banks and all per-sample mixer settings. Changes are saved automatically in the browser. Older two-bank projects are not supported.

**Initialize** permanently replaces the selected project with an empty project. It does not affect the other nine projects or app settings.

Project playback and recording stop when switching projects. Device selections, MIDI assignments, count-in settings, recording latency compensation, and global filter configuration are app settings and do not change with the project.

Browser storage belongs to the current browser profile and site. Clearing site data removes all projects, so use **Download Projects** for backup or transfer.

If the app reports that a locally stored project is invalid, select **Clear Project Memory** from the error screen or configuration panel.

### Download and restore

**Download Projects** produces one ZIP containing exactly ten extensionless files:

`project-01`, `project-02`, …, `project-10`

To restore projects, upload that ZIP. The app restores each valid top-level file whose name exactly matches `project-01` through `project-10`. Matching projects are overwritten; missing projects are left unchanged; other files are ignored.

To restore one project, upload a single project file. Its contents overwrite the currently selected project regardless of its filename. Restoration takes effect immediately and cannot be undone except by restoring another backup.

## Display

The panel shows the active bank's OP-Z keys, with the 16 sample slots in sequential note order across both white and black keys, beginning at the configured First Sample Note. Colored rings show the slot waveforms. Callouts identify the configured control notes on the displayed keys; assignments outside the depicted keys are listed separately by MIDI note. The selected sample's larger waveform appears below the keys, with inactive Level, Pan, and Filter (HPF/LPF) displays underneath. If no sample is selected while the sequencer is running, the waveform shows the playing sample in the current channel with the lowest-numbered slot. Waveforms are peak-normalized for display, with a fixed floor that keeps near-silent recordings visibly small.

When MIDI Clock tempo is known, the large waveform shows beat lines measured from the beginning of the sample, with every fourth beat emphasized. These are sample-relative guides, not an indication of the sequencer's current beat phase. The yellow lines mark the sample's start and tail end; the white line shows playback position.

A narrow input level meter sits to the left of the slots, showing the selected live input (independent of any slot's recording/playback state). It displays one column for a mono selection and two for a stereo pair. Both meters show peak levels on a -60 to 0 dBFS scale; silence and levels below -60 dBFS are at the bottom, and levels at or above 0 dBFS are at the top. Each column is green under normal levels, orange as it approaches saturation, and red at/near saturation.

A matching mono master meter sits to the right of the slots, showing the active bank's post-master output signal. Its thin gray horizontal line indicates the current master gain on the same dB scale.

Their appearance shows each slot's state:

- Empty: no waveform.
- Recording: live recording progress.
- Ready: the stored waveform.
- Playing: playback progress over the waveform.
- Delete: the circle returns to empty.

## Count-in

The OP-Z has no built-in count-in for recording, so **Count-in** stops it, counts the configured beats, then restarts it. It affects transport start only and does not delay an individual sample recording. The app plays an audible click for each count-in beat through the selected audio output.

Send a Note On for the **Count-in On Note** on the active MIDI channel to enable Count-in, or the **Count-in Off Note** to disable it. Its state is displayed on the front panel and cannot be changed there.
While the sequencer is stopped, any Note On on one of the other 15 MIDI channels
disables Count-in, including a Count-in On Note. The active
channel is the active bank's MIDI channel; switching to another bank also
disables Count-in, even while the sequencer is running. A count-in already
underway completes normally.

When Count-in is off, OP-Z Start passes through normally. When it is on:

1. The app receives OP-Z Start.
2. It immediately sends Stop.
3. It counts the configured number of beats using the most recently measured MIDI Clock tempo. If MIDI Clock continues while stopped, its pulses complete the count instead.
4. It sends Start to the OP-Z.

Set **Count-in Beats** to the desired length. The app derives tempo from MIDI clock; the OP-Z remains clock master. Count-in requires both MIDI input and MIDI output to be connected to the OP-Z.

The BPM indicator shows the tempo estimated from recent MIDI Clock pulses. It reads **?** until enough clock has arrived to estimate reliably, and again after MIDI Clock stops arriving (transport stopped, cable disconnected, etc.) instead of showing a stale number.

## Configuration panel

Select the settings button on the front panel to open the configuration panel. It contains device selection, numeric MIDI assignments, a filter-slope selector, and **Clear Project Memory**. The project pane, MIDI Clock state, BPM, and Count-in state remain on the front panel.

| Option | Function | Default |
| --- | --- | --- |
| Audio Input | Selects the signal recorded into slots; its device name is remembered and reconnected automatically. | — |
| Input Channels | Selects an individual mono input or stereo pair for monitoring, metering, and recording. The last selection is restored when available. The selector shows how many channels the browser exposes; unavailable channels cannot be selected. | 1–2, or 1 for a mono device |
| Audio Output | Selects where sample playback is sent; its device name is remembered and reconnected automatically. If unavailable, the system default is used. | BlackHole 16ch, if available |
| Audio Sample Rate | Shows the audio context's sample rate in Hz. | Read-only |
| Audio Render Block Size | Shows the audio context's render block size in frames when reported by the browser. This is not the input or output device buffer size. | Read-only |
| MIDI Input | Selects the source of notes, clock, and transport; its device name is remembered and reconnected automatically. | — |
| MIDI Output | Selects the destination for Stop and Start during count-in; its device name is remembered and reconnected automatically. | — |
| Program Change Project Switch | Selects project N when a Program Change arrives on MIDI channel N (1–10). | On |
| Channel A MIDI Channel | Sets the MIDI channel that triggers bank A. | 14 |
| Channel B MIDI Channel | Sets the MIDI channel that triggers bank B. | 15 |
| Channel C MIDI Channel | Sets the MIDI channel that triggers bank C. | 16 |
| First Sample Note | Sets the first note in the 16-note slot range. | 53 (F3) |
| Delete Note | Sets the note used with a slot note to clear that slot. | 75 |
| Count-in On Note | Sets the note that enables Count-in. | 72 |
| Count-in Off Note | Sets the note that disables Count-in. | 71 |
| Channel Switch Note | Selects the bank mapped to the MIDI channel that sends it. | 73 |
| Take Mode Note | Finalizes the preceding completed take, or the active take when there is no preceding take. | 76 |
| Count-in Beats | Sets the number of beats before transport restarts while Count-in is on. | 4 |
| Recording Tail | Continues recording after Note Off and sets the playback fade and same-slot retrigger crossfade duration. | 300 ms |
| Recording Latency | Skips this amount from the start of every sample when it is triggered, compensating for recording latency without modifying the stored sample. Changes apply to the next trigger. | 20 ms |
| Filter Slope | Sets the global LPF and HPF slope in the configuration panel. | 24 dB/oct |
| Clear Project Memory | Permanently removes all ten locally stored projects without changing device or MIDI settings. | — |
