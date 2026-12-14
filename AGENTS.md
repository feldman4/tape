# Testing pitfalls

- This environment may be shared. Do not stop or reuse another user's
  processes without permission; stop only servers you started.
- Vite may choose a different port when the requested one is occupied. Checks
  the server's reported URL and verify it serves the intended app before
  running browser tests. For OP-Z NM2, set `OPZ_NM2_URL` to that URL; its
  workflow test otherwise defaults to `http://127.0.0.1:5173/`.
- Pass Vite options through the workspace command, for example
  `npm run dev --workspace=opz-nm2 -- --host 127.0.0.1`. Passing options
  through a wrapper script can instead make Vite interpret an argument as
  its project root.
- VS Code's Simple Browser may not support the Web MIDI permission prompt.
  Use Chrome or Edge for tests requiring real Web MIDI. Mocked MIDI tests
  do not require hardware.

