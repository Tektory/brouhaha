// Jitsi Meet source (amendment 5), without a browser: address, probe, source and tab script.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { pageParams, jitsiRoom } from "../extension/sources/address.js";
import { JitsiSource, probeJitsi } from "../extension/sources/jitsi.js";
import { useMessages } from "../extension/core/i18n.js";

useMessages(JSON.parse(readFileSync(new URL("../extension/_locales/fr/messages.json", import.meta.url))));
const SCRIPT = readFileSync(new URL("../extension/tab/jitsi.js", import.meta.url), "utf8");
const tick = () => new Promise((r) => setTimeout(r, 0));

test("jitsi: room recognised on any instance", () => {
  assert.deepEqual(jitsiRoom("https://meet.jit.si/Project%20Team?x=1", "Project Team"), {
    service: "jitsi",
    instance: "https://meet.jit.si",
    room: "Project Team",
    pattern: "https://meet.jit.si/*",
  });
  assert.equal(jitsiRoom("https://localhost:8443/room", "room").pattern, "https://localhost/*");
  assert.equal(jitsiRoom("https://meet.jit.si/room", null), null);
  assert.equal(jitsiRoom("about:blank", "room"), null);
  assert.equal(
    pageParams(jitsiRoom("https://meet.jit.si/Room", "Room"), 42).toString(),
    "service=jitsi&instance=https%3A%2F%2Fmeet.jit.si&room=Room&tab=42&start=1",
  );
});

test("jitsi: the probe reads the room name from the address, only on a Jitsi page", () => {
  const probe = (path, app) => {
    globalThis.window = { APP: app };
    globalThis.location = { pathname: path };
    try {
      return probeJitsi();
    } finally {
      delete globalThis.window;
      delete globalThis.location;
    }
  };
  assert.equal(probe("/Project%20Team", { conference: { roomName: "project team" } }), "Project Team");
  assert.equal(probe("/", { conference: { roomName: "room" } }), "room");
  assert.equal(probe("/abc-defg-hij", undefined), null);
});

// --- Source, on the Brouhaha page side -----------------------------------------------------------

function port() {
  const p = { sent: [], listeners: [], ends: [], disconnected: false };
  p.onMessage = {
    addListener: (f) => p.listeners.push(f),
    removeListener: (f) => (p.listeners = p.listeners.filter((x) => x !== f)),
  };
  p.onDisconnect = { addListener: (f) => p.ends.push(f) };
  p.postMessage = (m) => p.sent.push(m);
  p.disconnect = () => (p.disconnected = true);
  p.receive = (m) => [...p.listeners].forEach((f) => f(m));
  return p;
}

function source() {
  const p = port();
  const injections = [];
  globalThis.browser = {
    scripting: { executeScript: async (o) => injections.push(o) },
    tabs: { connect: (tab, o) => (p.connection = [tab, o.name]) && p },
  };
  const log = { participants: [], tracks: [], ends: [] };
  const s = new JitsiSource({
    tab: 7,
    name: "Alex",
    onParticipant: (n) => log.participants.push(n),
    onTrack: ({ name, sampleRate }) => {
      const r = { name, sampleRate, blocks: [], ended: false };
      r.add = (block, instant) => r.blocks.push([block, instant]);
      r.end = () => (r.ended = true);
      log.tracks.push(r);
      return r;
    },
    onEnd: (reason) => log.ends.push(reason),
  });
  return { s, p, injections, log };
}

test("jitsi: the source injects the script, sends the message and waits for listening", async () => {
  const { s, p, injections, log } = source();
  const joined = s.join("Hello");
  await tick();
  assert.deepEqual(injections, [{ target: { tabId: 7, frameIds: [0] }, files: ["tab/jitsi.js"] }]);
  assert.deepEqual(p.connection, [7, "brouhaha-jitsi"]);
  assert.deepEqual(p.sent, [{ type: "start", message: "Hello" }]);
  p.receive({ type: "name", participant: "a1", name: "Claire" });
  p.receive({ type: "listening" });
  await joined;
  assert.equal(s.listening, true);
  assert.deepEqual(log.participants, ["Alex", "Claire"]);
});

test("jitsi: each track keeps the name given by Jitsi, otherwise (fr) Quelqu'un", async () => {
  const { s, p, log } = source();
  const joined = s.join("m");
  await tick();
  p.receive({ type: "listening" });
  await joined;
  p.receive({ type: "track", id: "self", self: true, participant: null, sampleRate: 48000 });
  p.receive({ type: "track", id: "x", self: false, participant: "b2", sampleRate: 44100 });
  const [self, other] = log.tracks;
  assert.equal(self.name(), "Alex");
  assert.equal(other.name(), "Quelqu'un");
  assert.equal(other.sampleRate, 44100);
  p.receive({ type: "name", participant: "b2", name: "Marc" });
  assert.equal(other.name(), "Marc");
  assert.deepEqual(log.participants, ["Alex", "Marc"]);
  p.receive({ type: "block", id: "x", block: [1, 2], instant: 5 });
  p.receive({ type: "block", id: "unknown", block: [3], instant: 6 });
  assert.deepEqual(other.blocks, [[[1, 2], 5]]);
  p.receive({ type: "trackEnd", id: "x" });
  assert.equal(other.ended, true);
  p.receive({ type: "end" });
  assert.equal(self.ended, true);
  assert.deepEqual(log.ends, ["L'appel est terminé."]);
});

test("jitsi: an error from the tab prevents the start", async () => {
  const { s, p } = source();
  const joined = s.join("m");
  await tick();
  p.receive({ type: "error", text: "cannot send" });
  await assert.rejects(joined, /cannot send/);
  assert.equal(s.listening, undefined);
});

// --- Tab script ------------------------------------------------------------------------------------

function track(id) {
  return { id, kind: "audio", readyState: "live" };
}

/** Simulated Jitsi tab: the user's meeting, with Claire (microphone) and Marc (microphone and camera) */
function tab({ joined = true, send = () => {} } = {}) {
  const events = [];
  const clock = { t: 1000 };
  const self = track("self");
  const claire = track("claire");
  const participants = [
    { getId: () => "c1", getDisplayName: () => " Claire ", getTracks: () => [{ getType: () => "audio", getTrack: () => claire }] },
    {
      getId: () => "m2",
      getDisplayName: () => "Marc",
      getTracks: () => [
        { getType: () => "video", getTrack: () => ({ id: "camera", kind: "video", readyState: "live" }) },
        { getType: () => "audio", getTrack: () => track("marc") },
      ],
    },
  ];
  const meeting = {
    joined,
    isJoined: () => meeting.joined,
    getLocalAudioTrack: () => ({ getTrack: () => self }),
    getParticipants: () => participants,
    sendTextMessage: (text) => {
      send(text);
      events.push({ type: "chat", text });
    },
  };
  let snapshot;
  let connect;
  const context = {
    wrappedJSObject: { APP: { conference: { _room: meeting } } },
    browser: {
      runtime: { getURL: (c) => `moz-extension://u/${c}`, onConnect: { addListener: (f) => (connect = f) } },
      i18n: { getMessage: (key) => key },
    },
    AudioContext: class {
      state = "suspended";
      sampleRate = 48000;
      audioWorklet = { addModule: async () => {} };
      destination = {};
      async resume() {
        this.state = "running";
      }
      createMediaStreamSource() {
        return { connect: (n) => n, disconnect() {} };
      }
      close() {
        this.state = "closed";
      }
    },
    AudioWorkletNode: class {
      port = {};
      connect() {
        return this;
      }
      disconnect() {}
    },
    MediaStream: class {},
    Date: { now: () => clock.t },
    setInterval: (f) => (snapshot = f),
    clearInterval: () => (snapshot = null),
    setTimeout,
    Promise,
    Error,
    Array,
    Map,
    Set,
  };
  context.window = context;
  vm.runInNewContext(SCRIPT, context);
  const p = port();
  p.name = "brouhaha-jitsi";
  p.postMessage = (m) => events.push(JSON.parse(JSON.stringify(m))); // objects from the vm context
  connect(p);
  return {
    events,
    clock,
    participants,
    meeting,
    start: async () => {
      p.receive({ type: "start", message: "Hello" });
      for (let i = 0; i < 5; i++) await tick();
    },
    snapshot: () => snapshot?.(),
    active: () => Boolean(snapshot),
  };
}

test("jitsi, tab: the message goes out before listening, then tracks and names come from Jitsi", async () => {
  const o = tab();
  await o.start();
  const types = o.events.map((e) => e.type);
  assert.deepEqual(types.slice(0, 2), ["chat", "listening"]);
  assert.equal(o.events[0].text, "Hello");
  const tracks = o.events.filter((e) => e.type === "track");
  assert.deepEqual(
    tracks.map(({ id, self, participant }) => [id, self, participant]),
    [["self", true, null], ["claire", false, "c1"], ["marc", false, "m2"]],
  );
  assert.deepEqual(
    o.events.filter((e) => e.type === "name").map((e) => [e.participant, e.name]),
    [["c1", "Claire"], ["m2", "Marc"]],
  );

  // Marc leaves: his track is released; an unchanged name is not sent again
  o.participants.pop();
  o.clock.t += 200;
  o.snapshot();
  assert.deepEqual(o.events.at(-1), { type: "trackEnd", id: "marc" });
  assert.equal(o.events.filter((e) => e.type === "name").length, 2);
});

test("jitsi, tab: meeting left, end after 5 s", async () => {
  const o = tab();
  await o.start();
  o.meeting.joined = false;
  o.clock.t += 4000;
  o.snapshot();
  assert.notEqual(o.events.at(-1).type, "end");
  o.clock.t += 1200;
  o.snapshot();
  assert.deepEqual(o.events.at(-1), { type: "end" });
  assert.equal(o.active(), false);
});

test("jitsi, tab: outside the meeting or sending refused, nothing is listened to", async () => {
  let o = tab({ joined: false });
  await o.start();
  assert.deepEqual(o.events, [{ type: "error", text: "joinCallFirst" }]);

  o = tab({ send: () => { throw new Error("chat closed"); } });
  await o.start();
  assert.deepEqual(o.events, [{ type: "error", text: "chat closed" }]);
  assert.equal(o.active(), false);
});

test("capture: a track with no sound received gives silence, so that the splitter sees the pauses", () => {
  let Processor;
  const context = {
    sampleRate: 48000,
    Float32Array,
    AudioWorkletProcessor: class {},
    registerProcessor: (_, c) => (Processor = c),
  };
  vm.runInNewContext(readFileSync(new URL("../extension/sources/capture.js", import.meta.url), "utf8"), context);
  const capture = new Processor();
  const blocks = [];
  capture.port = { postMessage: (b) => blocks.push(b) };
  const voice = Float32Array.from({ length: 128 }, () => 0.5);
  for (let i = 0; i < 8; i++) capture.process([[voice]]);
  for (let i = 0; i < 8; i++) capture.process([[]]); // no sound received
  assert.equal(blocks.length, 2);
  assert.deepEqual([blocks[0].length, blocks[1].length], [1024, 1024]);
  assert.equal(blocks[0][0], 0.5);
  assert.ok(blocks[1].every((x) => x === 0));
});
