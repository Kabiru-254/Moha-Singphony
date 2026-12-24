# Musify | Spark regression checks
22 December 2026 · Spark access + faster leader picker

Merge only the tests/ folder in this archive into the project root, alongside src/ and scripts/. Keep existing tests. No application, production rules or Firebase project changes are required.

Run from the project root:
    node tests/musify/run.mjs

Requires installed Angular project dependencies, esbuild, local firebase-tools, a compatible Java installation and port 9101 available. Tested on Linux with Node 24 and Java 21. This Firebase CLI warns that future releases will require Java 25. First use may download the database emulator.

The runner copies the project's scripts/spark-rules.mjs and scripts/display-validation.json to an isolated temporary directory. It generates demo rules there, starts a loopback database emulator for demo-musify and runs the tests. Database users and SongLib responses are simulated. A nonzero exit indicates failure. No admin ID, real invitations or production database needed.

## Results
80 automated checks passed: service logic 29, search 11, song selection 8, room and access scenarios 5, catalogue 18, projection 9. The separate browser exercise passed 11 checkpoints in Chromium with local Auth and Database emulators, a simulated Google identity, and sample SongLib responses. The runner repeats the 80 checks only. See results.txt for the successful run.

Three historical projection scripts failed on outdated expectations: a follow request missing the leader's playback ID, automatic command execution outside a setlist, and a fresh slide sent while the previous output was held. This kit checks current behaviour in projection.ts. It does not modify or certify every legacy test.

## Browser retest in a dedicated test room
1. Create a room, open the invitation on a separate browser, reload and verify access is remembered. Pair another browser using the six-digit code.
2. Start as James. Request control as Mary from the second participant. Approve, then remove Mary's control. Verify that the second device returns to the profile picker.
3. On the first device select Controls > Leave controls, select Mary and start leading. Open Musicians on the second device.
4. Open More > Catalogue & my keys. Import songbooks or refresh. Set a preferred F for a test song. Change its local title, then refresh and reload. Check the title survives.
5. Broadcast the song. Confirm F on the second device. Leave controls and rejoin as James. Confirm the current display stays in F. For a song James has never led, search again, choose D and broadcast. Change the live key to G.
6. Switch to Mary and rebroadcast the song: expect F. Switch to James and rebroadcast: expect D.

## Before release
Rehearse with real devices and a dedicated test room: Google sign-in, QR camera and revocation, real SongLib import, projection over HDMI and public display URL, cues between each team, PWA update and offline/reconnect, screen wake, and a long setlist on separate networks. Record any delay by device and action. These hardware, hosted service and network checks were not covered by the local run.
