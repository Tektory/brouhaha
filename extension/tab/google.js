// In the Google Meet tab, isolated from the page. Listens only during a transcription, that is
// as long as the Brouhaha page keeps its port open.
(() => {
  const SNAPSHOT = 200; // ms
  const MOVEMENT = 400; // ms during which a tile is said to be moving
  const END = 5000; // ms without a connection before considering the call left
  const MARKER = 42; // fixed Google Meet audio identifier, which designates nobody
  const TILE = "[data-participant-id]";

  const connections = new Set();
  document.addEventListener("brouhaha-connection", ({ detail }) => connections.add(detail));
  const open = () => {
    for (const c of connections) if (c.connectionState === "closed") connections.delete(c);
    return [...connections];
  };

  const participant = (e) => e.closest?.(TILE)?.getAttribute("data-participant-id");
  const isSelf = (v) => v.matches("[data-self-name]") || Boolean(v.querySelector("[data-self-name]"));
  function displayName(tile) {
    // Icons also carry "notranslate", with their technical name as text
    for (const e of tile.querySelectorAll(".notranslate")) {
      const text = e.textContent.trim();
      if (text && text.length <= 80 && !e.closest("i, button, [aria-hidden=true]")) return text;
    }
    // Participant list, when it is open
    return tile.matches("[role=listitem]") ? tile.getAttribute("aria-label")?.trim() : "";
  }

  function audioId(receiver) {
    const now = performance.timeOrigin + performance.now();
    const sources = [...receiver.getContributingSources()].filter(
      (s) => s.source !== MARKER && now - s.timestamp < 500,
    );
    return sources.length === 1 ? sources[0].source : null; // several: undecidable
  }

  async function listen(port) {
    const audio = new AudioContext();
    const captures = new Map(); // track id -> { source, node }
    const movements = new Map(); // participant -> instant
    const names = new Map();
    let last = 0;
    let seenInCall = Date.now();
    let timer;
    const observer = new MutationObserver((list) => {
      const instant = Date.now();
      for (const { target } of list) {
        const p = participant(target);
        if (p) movements.set(p, instant);
      }
    });

    function release(id) {
      const { source, node } = captures.get(id);
      captures.delete(id);
      node.port.onmessage = null;
      source.disconnect();
      node.disconnect();
    }
    let stopped = false;
    function stop() {
      stopped = true;
      clearInterval(timer);
      observer.disconnect();
      for (const id of [...captures.keys()]) release(id);
      if (audio.state !== "closed") audio.close();
    }
    port.onDisconnect.addListener(stop);

    function capture(track, self) {
      const source = audio.createMediaStreamSource(new MediaStream([track]));
      const node = new AudioWorkletNode(audio, "capture");
      port.postMessage({ type: "track", id: track.id, self, sampleRate: audio.sampleRate });
      node.port.onmessage = ({ data }) => {
        port.postMessage({ type: "block", id: track.id, block: data, instant: Date.now() });
        // Firefox slows down the timers of a background tab, not the sound
        snapshot();
      };
      // The output is silent: connecting it only keeps the processing active
      source.connect(node).connect(audio.destination);
      captures.set(track.id, { source, node });
    }

    function newNames() {
      const added = [];
      const self = new Set();
      for (const v of document.querySelectorAll(TILE)) {
        const p = v.getAttribute("data-participant-id");
        if (isSelf(v)) self.add(p);
        const name = displayName(v);
        if (!name || self.has(p) || names.get(p) === name) continue;
        names.set(p, name);
        added.push([p, name]);
      }
      return { added, self };
    }

    function snapshot() {
      const instant = Date.now();
      if (stopped || instant - last < SNAPSHOT) return;
      last = instant;
      const current = open();
      if (current.length) seenInCall = instant;
      else if (instant - seenInCall > END) {
        port.postMessage({ type: "end" });
        return stop();
      }
      const present = new Set();
      const sources = {};
      const see = (track, self) => {
        if (track?.kind !== "audio" || track.readyState !== "live") return false;
        present.add(track.id);
        if (!captures.has(track.id)) capture(track, self);
        return true;
      };
      for (const c of current) {
        for (const r of c.getReceivers()) if (see(r.track, false)) sources[r.track.id] = audioId(r);
        for (const s of c.getSenders()) see(s.track, true);
      }
      for (const id of [...captures.keys()]) {
        if (present.has(id)) continue;
        release(id);
        port.postMessage({ type: "trackEnd", id });
      }
      const { added, self } = newNames();
      const tiles = [...movements].filter(([p, t]) => instant - t < MOVEMENT && !self.has(p)).map(([p]) => p);
      port.postMessage({ type: "snapshot", instant, sources, tiles, names: added });
    }

    try {
      if (!open().length) throw new Error(browser.i18n.getMessage("joinCallFirst"));
      await audio.audioWorklet.addModule(browser.runtime.getURL("sources/capture.js"));
      // Firefox blocks the sound of a tab where the user has never clicked
      await Promise.race([audio.resume(), new Promise((r) => setTimeout(r, 2000))]);
      if (stopped) return;
      if (audio.state !== "running") throw new Error(browser.i18n.getMessage("clickPage"));
      observer.observe(document, { subtree: true, attributes: true, attributeFilter: ["class", "style"] });
      port.postMessage({ type: "listening" });
      timer = setInterval(snapshot, SNAPSHOT);
      snapshot();
    } catch (e) {
      if (stopped) return;
      port.postMessage({ type: "error", text: e.message });
      stop();
    }
  }

  browser.runtime.onMessage.addListener((m) => (m === "present" ? Promise.resolve(true) : undefined));
  browser.runtime.onConnect.addListener((port) => port.name === "brouhaha" && listen(port));
})();
