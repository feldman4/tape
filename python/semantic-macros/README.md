# SemanticMacros

SemanticMacros synchronizes Ableton Live rack Macros with recognized plugin and device parameters, including envelopes, effects, and filters across tagged tracks. It can also control chain-selection Gates and provides a read-only browser view of mappings and discovery warnings.

## Run

From this directory, deploy the control surface (set `ABLETON_USER_LIBRARY` first if your User Library is not at `~/Music/Ableton/User Library`):

```sh
npm run deploy
```

Restart Live when safe, then select **SemanticMacros** in an unused Control Surface slot, with Input and Output set to **None**. Get the session ID and enable the desired tracks:

```sh
npm run rpc -- health
npm run rpc -- semantic.enable '{"session_id":"SESSION","tracks":["lead","arp","chord","bass"]}'
npm run rpc -- semantic.status '{"session_id":"SESSION"}'
```

Replace `SESSION` with the current session ID and adjust the track names as needed. Verify mappings and warnings before using them in a real Set: filter ranges are estimates, and synchronized Macros should not have native targets. Reloading or disconnecting stops the bindings; enable them again in the new session.

## Browser UI

To inspect mappings in a browser, run `npm run ui` and open <http://127.0.0.1:17844/>. The view is read-only; use its Refresh button after changes.
