# Jitsi bench

Automatic validation, with no person and no external service: a local Jitsi (Docker), three simulated
participants (Claire, Marc, Léa) who read `lines.json` with Piper voices, and an observer.

**Step 2, default:** the observer is Brouhaha (built from `extension/`), started as from its menu. The
bench checks the message in the chat, a transcription for every line, the right name, the order, and no
more errors than sending the same files directly to Murmure, give or take two sentences.
**Step 1, `--measure`:** the observer carries the tab measuring tool (`trial/tab/`, not published) and only checks
that each voice arrives on its own track, linked to a participant.

## Run

```bash
cd bench/jitsi
uv run --with piper-tts --with selenium python bench.py     # --measure, --keep-jitsi
python3 -m unittest test_bench.py                           # isolated tests
```

Requirements: Docker, Firefox and geckodriver (snap), `uv`, and for step 2 Murmure open with
**Extensions > Local API** on port 4800. First run: downloads docker-jitsi-meet `stable-11509-2`
(about 1 GB of images) and three Piper voices. Everything is stored in `~/.cache/brouhaha-bench`
(variable `BENCH_CACHE`), never in the repository. Duration: about 2 minutes. No sound is played on
the PC.

Exit code 0 if all criteria pass. Full result in `~/.cache/brouhaha-bench`: `transcription.json`
(step 2) or `report.json` (step 1). Passed successfully on 15/12/2026.

## Pitfalls encountered (15/12/2026)

- **Jitsi ready:** the web page responds before Jicofo has found the JVB; the bench waits for the
  `JvbDoctor.bridgeAdded` line in Jicofo's log (its REST port does not respond in this
  configuration).
- **Silences:** when someone stops talking, Jitsi sends nothing and the track provides no sound;
  Brouhaha's capture now passes it on as silence, otherwise the splitter never cut.
- **Rootless Docker:** the configuration folders must be writable by the containers, and emptied by a
  container (files owned by their accounts). Jitsi starts blank on every run.
- **HTTPS required:** Jitsi's web configuration assumes HTTPS; bench on `https://localhost:8443`,
  self-signed certificate accepted by the bench's Firefox.
- **Network:** Firefox does not reach the JVB advertised as `127.0.0.1`; the bench advertises the PC's
  network address. External STUN disabled.
- **Pre-join screen:** disabling it through the URL makes Jitsi start without a microphone
  (`functions.any.ts`); it is disabled on the server side (`ENABLE_PREJOIN_PAGE=false`).
- **Background tabs:** they only enter the room once displayed; the bench goes through each of them.
- **Track names:** received tracks are called `remote-audio-N`, with no participant identifier. It is
  the `APP` object of the Jitsi page that links each track to a participant and to their name.
