"""Jitsi bench: three simulated participants read a known text in a local Jitsi.

By default, Brouhaha transcribes the meeting and the bench checks the transcription (step 2, amendment 5).
--measure: the tab measuring tool only checks the tracks (step 1). Usage: see README.md.
"""

import argparse
import functools
import http.server
import json
import os
import re
import secrets
import shutil
import socket
import ssl
import subprocess
import tarfile
import sys
import threading
import time
import urllib.parse
import urllib.request
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
CACHE = Path(os.environ.get("BENCH_CACHE", Path.home() / ".cache" / "brouhaha-bench"))
JITSI = "stable-11509-2"
PORT_JITSI = 8443  # HTTPS, self-signed certificate: Jitsi's web configuration assumes HTTPS
PORT_BENCH = 8765
JITSI_URL = f"https://localhost:{PORT_JITSI}"
BENCH_URL = f"http://127.0.0.1:{PORT_BENCH}"  # local address: allowed from an HTTPS page
ROOM = "BrouhahaBench"
PAUSE = 1.5  # s of silence between two lines: Brouhaha splits on silences
# voice -> (Piper model, speaker number in the model)
VOICES = {
    "Claire": ("fr_FR-upmc-medium", 0),
    "Marc": ("fr_FR-tom-medium", None),
    "Léa": ("fr_FR-siwis-medium", None),
}
FIREFOX = "/snap/firefox/current/usr/lib/firefox/firefox"
GECKODRIVER = "/snap/bin/geckodriver"


def plan(lines, durations, pause=PAUSE):
    """Start and end time (s) of each line. "together": same start as the previous one."""
    output, cursor, previous_start = [], 0.0, 0.0
    for i, (line, duration) in enumerate(zip(lines, durations, strict=True)):
        start = previous_start if line.get("together") and output else cursor
        end = start + duration
        output.append({"i": i, "voice": line["voice"], "text": line["text"], "start": round(start, 3), "end": round(end, 3),
                       "together": bool(line.get("together"))})
        cursor = max(cursor, end + pause)
        previous_start = start
    return output


def overlap(p):
    """Total duration (s) during which at least two lines overlap."""
    total = 0.0
    for a, b in zip(p, p[1:]):
        total += max(0.0, min(a["end"], b["end"]) - max(a["start"], b["start"]))
    return total


def verdict(report, p):
    """Step 1 criteria, from the measuring tool's report: list of (criterion, passed, detail)."""
    voices = sorted({l["voice"] for l in p})
    active = [name for name, track in report["tracks"].items() if track["activeSeconds"] >= 1]
    results = [("one track per voice", len(active) == len(voices), f"{len(active)} tracks with sound for {len(voices)} voices")]

    linked = report.get("trackLinkedToParticipant", {})
    unlinked = [name for name in active if not linked.get(name)]
    results.append(("track linked to a participant", bool(active) and not unlinked, f"without participant: {unlinked or 'none'}"))

    tiles, detail = [], []
    for name in active:
        moves = report["participantMovingPerVoice"].get(name, {})
        total = sum(moves.values())
        top = max(moves, key=moves.get) if moves else None
        share = moves.get(top, 0) / total if total else 0
        tiles.append(top if share >= 0.6 else None)
        detail.append(f"{name} -> {top} ({share:.0%})")
    distinct = None not in tiles and len(set(tiles)) == len(tiles)
    results.append(("own tile for each track", bool(active) and distinct, ", ".join(detail)))

    expected = overlap(p)
    measured = sum(s for n, s in report["simultaneousActiveTracks"].items() if int(n) >= 2)
    results.append(("simultaneous voices on two tracks", measured >= expected / 2, f"{measured:.1f} s measured for {expected:.1f} s planned"))
    return results


def words(text):
    return re.findall(r"\w+", (text or "").lower().replace("’", "'"))


def errors(reference, text):
    """Wrong words: edit distance between the two word sequences."""
    a, b = words(reference), words(text)
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        previous, row = row, [i]
        for j, y in enumerate(b, 1):
            row.append(min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (x != y)))
    return row[-1]


def assign(p, chunks, zero):
    """Line of each chunk, among those it overlaps in time: the one whose text is closest
    (simultaneous lines), then the one it overlaps most. Never from the name."""
    assignment = []
    for c in chunks:
        start, end = (c["start"] - zero) / 1000, (c["end"] - zero) / 1000
        overlaps = lambda l: min(end, l["end"]) - max(start, l["start"])
        candidates = [l for l in p if overlaps(l) > 0]
        best = min(candidates, key=lambda l: (errors(l["text"], c.get("text")), -overlaps(l)), default=None)
        assignment.append(best["i"] if best else None)
    return assignment


def transcription_verdict(p, transcription, zero, direct, chat):
    """Step 2 criteria: list of (criterion, passed, detail)."""
    chunks = sorted(transcription["chunks"], key=lambda c: c["start"])
    assignment = assign(p, chunks, zero)
    results = [("message in the chat", chat, "Brouhaha's message seen by a participant" if chat else "missing")]

    texts = {l["i"]: [] for l in p}
    outside, wrong_name = 0, []
    for c, i in zip(chunks, assignment):
        if i is None:
            outside += 1
            continue
        texts[i].append(c.get("text") or "")
        if c["name"] != p[i]["voice"]:
            wrong_name.append(f"{i}: {c['name']} instead of {p[i]['voice']}")
    missing = [i for i, t in texts.items() if not any(t)]
    results.append(("every line transcribed", not missing and not outside,
                    f"without text: {missing or 'none'}, chunks outside any line: {outside}"))
    results.append(("right name on every line", not wrong_name, "; ".join(wrong_name) or "all correct"))

    together = {l["i"] for l in p if l.get("together")} | {l["i"] - 1 for l in p if l.get("together")}
    sequence = [i for i in assignment if i is not None and i not in together]
    results.append(("order kept", sequence == sorted(sequence), f"lines in text order: {sequence}"))

    worse = []
    for l in p:
        e_brouhaha = errors(l["text"], " ".join(texts[l["i"]]))
        e_direct = errors(l["text"], direct[l["i"]])
        if e_brouhaha > e_direct:
            worse.append(f"{l['i']} ({e_brouhaha} vs {e_direct})")
    results.append(("no more errors than Murmure directly, give or take two sentences", len(worse) <= 2,
                    f"worse lines: {', '.join(worse) or 'none'}"))
    return results


def transcribe_directly(p, port=4800):
    """Text of each line, WAV file sent as is to Murmure's local API."""
    texts = {}
    for l in p:
        boundary = secrets.token_hex(8)
        wav = (CACHE / "srv" / "wav" / f"{l['i']}.wav").read_bytes()
        body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"audio\"; filename=\"r.wav\"\r\n"
                f"Content-Type: audio/wav\r\n\r\n").encode() + wav + f"\r\n--{boundary}--\r\n".encode()
        request = urllib.request.Request(f"http://127.0.0.1:{port}/api/transcribe", body,
                                         {"Content-Type": f"multipart/form-data; boundary={boundary}"})
        texts[l["i"]] = json.load(urllib.request.urlopen(request, timeout=120)).get("text", "").strip()
    return texts


# --- Voices ---------------------------------------------------------------------------------------

def generate_voices(lines):
    """WAV of each line and plan.json, in CACHE/srv."""
    from piper import PiperVoice, SynthesisConfig

    models = CACHE / "voices"
    models.mkdir(parents=True, exist_ok=True)
    missing = [m for m, _ in VOICES.values() if not (models / f"{m}.onnx").exists()]
    if missing:
        subprocess.run([sys.executable, "-m", "piper.download_voices", "--data-dir", models, *set(missing)], check=True)
    loaded = {m: PiperVoice.load(models / f"{m}.onnx") for m, _ in VOICES.values()}
    wavs = CACHE / "srv" / "wav"
    shutil.rmtree(wavs, ignore_errors=True)
    wavs.mkdir(parents=True)
    durations = []
    for i, line in enumerate(lines):
        model, speaker = VOICES[line["voice"]]
        with wave.open(str(wavs / f"{i}.wav"), "wb") as w:
            loaded[model].synthesize_wav(line["text"], w, syn_config=SynthesisConfig(speaker_id=speaker))
        with wave.open(str(wavs / f"{i}.wav")) as w:
            durations.append(w.getnframes() / w.getframerate())
    p = plan(lines, durations)
    (CACHE / "srv" / "plan.json").write_text(json.dumps(p, ensure_ascii=False, indent=1))
    return p


# --- Local Jitsi ----------------------------------------------------------------------------------

def host_address():
    """IPv4 address of the default network route (no packet sent)."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect(("192.0.2.1", 9))
        return s.getsockname()[0]


def jitsi_dir():
    return CACHE / f"docker-jitsi-meet-{JITSI}"


def compose(*args):
    subprocess.run(["docker", "compose", "-p", "brouhaha-bench-jitsi", *args], cwd=jitsi_dir(), check=True)


def start_jitsi():
    folder = jitsi_dir()
    if not folder.exists():
        archive = CACHE / f"{JITSI}.tar.gz"
        urllib.request.urlretrieve(f"https://github.com/jitsi/docker-jitsi-meet/archive/refs/tags/{JITSI}.tar.gz", archive)
        with tarfile.open(archive) as t:
            t.extractall(CACHE, filter="data")
        archive.unlink()
    config = CACHE / "jitsi-config"
    if config.exists():
        # Blank Jitsi on every run. Files created by the containers: deleted by a container.
        subprocess.run(["docker", "run", "--rm", "-v", f"{config}:/c", "--entrypoint", "sh", f"ghcr.io/jitsi/web:{JITSI}",
                        "-c", "rm -rf /c/* /c/.[!.]*"], check=True)
    env = (folder / "env.example").read_text()
    replacements = {
        "CONFIG": str(config),
        "PUBLIC_URL": JITSI_URL,
        # Firefox does not reach the JVB through 127.0.0.1: the PC's network address
        "JVB_ADVERTISE_IPS": host_address(),
        "HTTPS_PORT": str(PORT_JITSI),
    }
    for key, value in replacements.items():
        env = re.sub(rf"^#?{key}=.*$", f"{key}={value}", env, flags=re.M)
    # Internal passwords, new on every run like the configuration
    env = re.sub(r"^(\w+_PASSWORD)=[ \t]*$", lambda m: f"{m[1]}={secrets.token_hex(16)}", env, flags=re.M)
    env += "\nJVB_DISABLE_STUN=true\n"  # no external STUN server: everything stays on the PC
    # No pre-join screen. Not through the URL: Jitsi would then start without a microphone.
    env += "ENABLE_PREJOIN_PAGE=false\n"
    (folder / ".env").write_text(env)
    # Rootless Docker: the containers' user must be able to write to the configuration
    for sub in ("web", "transcripts", "prosody/config", "prosody/prosody-plugins-custom", "jicofo", "jvb", "storage/web",
                "storage/prosody", "storage/transcripts", "tmp"):
        created = config / sub
        created.mkdir(parents=True, exist_ok=True)
        for d in [created, *created.relative_to(config).parents]:
            (config / d).chmod(0o777)
    compose("up", "-d")
    # Web page, JVB, then Jicofo connected to the JVB: otherwise the conference does not open
    for health_url in (JITSI_URL, "http://127.0.0.1:8080/about/health"):
        for _ in range(90):
            try:
                urllib.request.urlopen(health_url, timeout=2, context=ssl._create_unverified_context())
                break
            except OSError:
                time.sleep(1)
        else:
            raise RuntimeError(f"Local Jitsi does not respond: {health_url}")
    for _ in range(90):
        log = subprocess.run(["docker", "logs", "brouhaha-bench-jitsi-jicofo-1"], capture_output=True, text=True)
        if "JvbDoctor.bridgeAdded" in log.stdout + log.stderr:
            return
        time.sleep(1)
    raise RuntimeError("Jicofo did not find the JVB")


# --- Browsers -------------------------------------------------------------------------------------

def firefox(extensions, system=False, preferences=None):
    """system: allows the "chrome" context (permissions granted to Brouhaha, extension page)."""
    from selenium import webdriver
    from selenium.webdriver.firefox.options import Options
    from selenium.webdriver.firefox.service import Service

    options = Options()
    options.accept_insecure_certs = True  # self-signed certificate of the local Jitsi
    options.add_argument("-headless")
    options.binary_location = FIREFOX
    for key, value in {
        "media.autoplay.default": 0,
        "media.autoplay.block-webaudio": False,
        "media.navigator.streams.fake": True,
        "media.navigator.permission.disabled": True,
        "media.volume_scale": "0.0",  # no audible sound; the measurement reads the tracks, not the sound output
        **(preferences or {}),
    }.items():
        options.set_preference(key, value)
    arguments = ["--allow-system-access"] if system else []
    service = Service(GECKODRIVER, service_args=arguments, log_output=str(CACHE / "geckodriver.log"))
    driver = webdriver.Firefox(options=options, service=service)
    driver.set_script_timeout(60)
    for e in extensions:
        driver.install_addon(str(e), temporary=True)
    return driver


def run_async(driver, script, *args):
    """Runs script (body of an async function) in the page and returns its result."""
    return driver.execute_async_script(
        "const a=[...arguments],done=a.pop();(async()=>{" + script + "})().then(done,e=>done('ERROR '+e))", *args
    )


def meeting_url(name, *, bench=False, muted=False):
    fragment = "&".join([
        "config.p2p.enabled=false",
        "config.startWithVideoMuted=true",
        f"config.startWithAudioMuted={'true' if muted else 'false'}",
        f"userInfo.displayName=%22{urllib.parse.quote(name)}%22",
    ])
    query = f"?bench={urllib.parse.quote(name)}&server={BENCH_URL}" if bench else ""
    return f"{JITSI_URL}/{ROOM}{query}#{fragment}"


def measuring_tool():
    """Copy of trial/tab, extended to the local Jitsi."""
    copy = CACHE / "measure"
    shutil.rmtree(copy, ignore_errors=True)
    shutil.copytree(REPO / "trial" / "tab", copy)
    manifest = json.loads((copy / "manifest.json").read_text())
    manifest["content_scripts"][0]["matches"].append("https://localhost/*")
    (copy / "manifest.json").write_text(json.dumps(manifest, indent=1))
    return copy


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        super().end_headers()

    def log_message(self, *args):
        pass


class MeasureObserver:
    """Step 1: tab measuring tool; result: its report."""

    def launch(self):
        self.driver = firefox([measuring_tool()])
        self.driver.get(meeting_url("Observer", muted=True))
        return self.driver

    def start(self):
        from selenium.webdriver.common.by import By

        self.button = self.driver.find_element(By.CSS_SELECTOR, "#brouhaha-measure button")
        self.button.click()

    def finish(self):
        from selenium.webdriver.common.by import By

        self.button.click()
        return json.loads(self.driver.find_element(By.CSS_SELECTOR, "#brouhaha-measure textarea").get_attribute("value"))


UUID = "11111111-2222-4333-8444-555555555555"  # fixed address of Brouhaha's pages in the bench
BROUHAHA_ID = "brouhaha@tektory"


class BrouhahaObserver:
    """Step 2: Brouhaha, started as from its menu; result: the transcription."""

    def launch(self):
        subprocess.run(["npm", "run", "-s", "build"], cwd=REPO, check=True, stdout=subprocess.DEVNULL)
        uuids = json.dumps({BROUHAHA_ID: UUID})
        self.driver = o = firefox([], system=True, preferences={"extensions.webextensions.uuids": uuids})
        o.install_addon(str(REPO / "dist" / "brouhaha.xpi"), temporary=True)
        with o.context("chrome"):  # access to the instance, usually granted on the first click on Start
            o.execute_async_script("""const done = arguments[0];
                const { ExtensionPermissions } = ChromeUtils.importESModule("resource://gre/modules/ExtensionPermissions.sys.mjs");
                const extension = WebExtensionPolicy.getByID(%s).extension;
                ExtensionPermissions.add(%s, { permissions: [], origins: ["https://localhost/*"] }, extension).then(done, done);"""
                                   % (json.dumps(BROUHAHA_ID), json.dumps(BROUHAHA_ID)))
        o.get(meeting_url("Observer", muted=True))
        self.meeting = o.current_window_handle
        return o

    def start(self):
        o = self.driver
        before = set(o.window_handles)
        with o.context("chrome"):  # a moz-extension page cannot be opened by navigation
            o.execute_script("gBrowser.selectedTab = gBrowser.addTab(arguments[0], "
                             "{triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()})",
                             f"moz-extension://{UUID}/settings.html")
        time.sleep(2)
        o.switch_to.window((set(o.window_handles) - before).pop())
        tab = run_async(o, """await browser.storage.local.set({ settings: { name: "Observer", port: 4800, days: 0 } });
            const [t] = await browser.tabs.query({ url: "https://localhost/*" });
            return t.id;""")
        params = urllib.parse.urlencode({"service": "jitsi", "instance": JITSI_URL, "room": ROOM,
                                         "tab": tab, "start": 1})
        o.execute_script("location.href = arguments[0]", f"brouhaha.html?{params}")
        for _ in range(30):
            time.sleep(1)
            if self.transcription():
                return
        raise RuntimeError("Brouhaha did not start: " + o.execute_script("return document.getElementById('status')?.textContent"))

    def transcription(self):
        return run_async(self.driver, """const all = await browser.storage.local.get(null);
            return Object.entries(all).filter(([k]) => k.startsWith("t:")).map(([, t]) => t)[0] ?? null;""")

    def finish(self):
        o = self.driver
        o.execute_script("document.getElementById('stop').click()")
        for _ in range(120):  # Murmure's queue
            t = self.transcription()
            if t and t.get("end"):
                return t
            time.sleep(1)
        raise RuntimeError("transcription not finished")


def run_meeting(p, observer):
    """Three-voice meeting followed by observer; returns (result, zero time of the plan, chat seen)."""
    server = http.server.ThreadingHTTPServer(("127.0.0.1", PORT_BENCH), functools.partial(Handler, directory=CACHE / "srv"))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    drivers = []
    try:
        speakers = firefox([HERE / "fake-mic"])
        drivers.append(speakers)
        tabs = {}
        for name in VOICES:
            if tabs:
                speakers.switch_to.new_window("tab")
            speakers.get(meeting_url(name, bench=True))
            tabs[name] = speakers.current_window_handle
        view = observer.launch()
        drivers.append(view)

        for _ in range(60):
            for tab in tabs.values():  # a background tab does not enter the room
                speakers.switch_to.window(tab)
            present = view.execute_script(
                "return window.APP?.store?.getState()['features/base/participants']?.remote?.size ?? 0"
            )
            if present >= len(VOICES):
                break
            time.sleep(1)
        else:
            raise RuntimeError(f"only {present} participants seen by the observer")
        for name, tab in tabs.items():
            speakers.switch_to.window(tab)
            print(name, "lines loaded:", run_async(speakers, "return await window.__benchReady()"))
        time.sleep(3)  # audio tracks received by the observer

        observer.start()
        zero = int(time.time() * 1000) + 3000
        for tab in tabs.values():
            speakers.switch_to.window(tab)
            run_async(speakers, "return await window.__benchStart(a[0])", zero)
        time.sleep(3 + max(l["end"] for l in p) + 2)
        chat = speakers.execute_script(
            "return (APP.store.getState()['features/chat']?.messages ?? []).some(m => m.message?.includes(arguments[0]))",
            "github.com/Kieirra/murmure",
        )
        return observer.finish(), zero, chat
    finally:
        for driver in drivers:
            driver.quit()
        server.shutdown()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--keep-jitsi", action="store_true", help="do not stop Jitsi at the end")
    parser.add_argument("--measure", action="store_true", help="step 1: measuring tool instead of Brouhaha")
    args = parser.parse_args()

    lines = json.loads((HERE / "lines.json").read_text())
    p = generate_voices(lines)
    print(f"{len(p)} lines, {p[-1]['end']:.1f} s")
    if not args.measure:
        direct = transcribe_directly(p)  # also: Murmure ready before starting Jitsi
    try:
        start_jitsi()
        result, zero, chat = run_meeting(p, MeasureObserver() if args.measure else BrouhahaObserver())
    finally:
        if not args.keep_jitsi:
            compose("down")
    file = CACHE / ("report.json" if args.measure else "transcription.json")
    file.write_text(json.dumps(result, ensure_ascii=False, indent=1))
    if args.measure:
        results = verdict(result, p)
    else:
        results = transcription_verdict(p, result, zero, direct, chat)
        for c in sorted(result["chunks"], key=lambda c: c["start"]):
            print(f"  {(c['start'] - zero) / 1000:5.1f} s {c['name']:8} {c.get('text')}")
    for criterion, passed, detail in results:
        print(f"{'OK  ' if passed else 'FAIL'} {criterion}: {detail}")
    print(f"Full result: {file}")
    raise SystemExit(0 if all(r for _, r, _ in results) else 1)


if __name__ == "__main__":
    main()
