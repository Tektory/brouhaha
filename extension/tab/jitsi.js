// In the Jitsi Meet tab, isolated from the page, injected when a transcription starts. Reads the tracks
// and names from the APP object of the Jitsi page (internal, not guaranteed). Posts the message in the chat,
// then listens as long as the Brouhaha page keeps its port open.
(() => {
  if (window.brouhahaJitsi) return; // already injected by a previous transcription
  window.brouhahaJitsi = true;
  const SNAPSHOT = 200; // ms
  const END = 5000; // ms outside the meeting before considering it left

  // Page objects, read through Firefox's isolation
  const meeting = () => window.wrappedJSObject.APP?.conference?._room;
  const list = (a) => Array.from({ length: a?.length ?? 0 }, (_, i) => a[i]);

  async function listen(port, text) {
    const audio = new AudioContext();
    const captures = new Map(); // track id -> { source, node }
    const names = new Map(); // participant -> display name
    let last = 0;
    let seenInMeeting = Date.now();
    let timer;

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
      for (const id of [...captures.keys()]) release(id);
      if (audio.state !== "closed") audio.close();
    }
    port.onDisconnect.addListener(stop);

    function capture(track, self, participant) {
      const source = audio.createMediaStreamSource(new MediaStream([track]));
      const node = new AudioWorkletNode(audio, "capture");
      port.postMessage({ type: "track", id: track.id, self, participant, sampleRate: audio.sampleRate });
      node.port.onmessage = ({ data }) => {
        port.postMessage({ type: "block", id: track.id, block: data, instant: Date.now() });
        snapshot(); // Firefox slows down the timers of a background tab, not the sound
      };
      // The output is silent: connecting it only keeps the processing active
      source.connect(node).connect(audio.destination);
      captures.set(track.id, { source, node });
    }

    function snapshot() {
      const instant = Date.now();
      if (stopped || instant - last < SNAPSHOT) return;
      last = instant;
      const r = meeting();
      if (r?.isJoined()) seenInMeeting = instant;
      else if (instant - seenInMeeting > END) {
        port.postMessage({ type: "end" });
        return stop();
      }
      if (!r?.isJoined()) return;
      const present = new Set();
      const see = (track, self, participant) => {
        if (track?.kind !== "audio" || track.readyState !== "live") return;
        present.add(track.id);
        if (!captures.has(track.id)) capture(track, self, participant);
      };
      see(r.getLocalAudioTrack()?.getTrack(), true, null);
      for (const p of list(r.getParticipants())) {
        const id = p.getId();
        const name = p.getDisplayName()?.trim();
        if (name && names.get(id) !== name) {
          names.set(id, name);
          port.postMessage({ type: "name", participant: id, name });
        }
        for (const t of list(p.getTracks())) if (t.getType() === "audio") see(t.getTrack(), false, id);
      }
      for (const id of [...captures.keys()]) {
        if (present.has(id)) continue;
        release(id);
        port.postMessage({ type: "trackEnd", id });
      }
    }

    try {
      if (!meeting()?.isJoined()) throw new Error(browser.i18n.getMessage("joinCallFirst"));
      await audio.audioWorklet.addModule(browser.runtime.getURL("sources/capture.js"));
      // Firefox blocks the sound of a tab where the user has never clicked
      await Promise.race([audio.resume(), new Promise((r) => setTimeout(r, 2000))]);
      if (stopped) return;
      if (audio.state !== "running") throw new Error(browser.i18n.getMessage("clickPage"));
      meeting().sendTextMessage(text); // before any listening; an error prevents the start
      port.postMessage({ type: "listening" });
      timer = setInterval(snapshot, SNAPSHOT);
      snapshot();
    } catch (e) {
      console.error("Brouhaha (Jitsi):", e); // detail and origin, in the tab's console
      if (stopped) return;
      port.postMessage({ type: "error", text: e.message });
      stop();
    }
  }

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== "brouhaha-jitsi") return;
    port.onMessage.addListener(function start(m) {
      if (m?.type !== "start") return;
      port.onMessage.removeListener(start);
      listen(port, m.message);
    });
  });
})();
