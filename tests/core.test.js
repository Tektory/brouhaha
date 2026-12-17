import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { showPage, mainPage, transcriptionPage } from "../extension/tabs.js";
import { pageParams, roomFromUrl } from "../extension/sources/address.js";
import { Speakers } from "../extension/sources/speakers.js";
import { Splitter } from "../extension/core/splitter.js";
import { fileName, group, toMarkdown } from "../extension/core/export.js";
import { TranscriptionQueue } from "../extension/core/queue.js";
import { Murmure, MurmureUnreachable } from "../extension/core/murmure.js";
import * as storage from "../extension/core/storage.js";
import { resample, toWav } from "../extension/core/wav.js";
import { t, tn, useMessages } from "../extension/core/i18n.js";

const LANGUAGES = ["en", "fr", "de", "es", "it", "pl", "pt"];
const catalog = (l) =>
  JSON.parse(readFileSync(new URL(`../extension/_locales/${l}/messages.json`, import.meta.url)));
useMessages(catalog("fr"));

const F = 48000;
const sine = (hz, duration, f = F, a = 0.3) =>
  Float32Array.from({ length: Math.round(duration * f) }, (_, i) => a * Math.sin((2 * Math.PI * hz * i) / f));
const rms = (s) => Math.sqrt(s.reduce((t, x) => t + x * x, 0) / s.length);

// plan: list of [duration, amplitude]
function split(plan, finish = false) {
  const chunks = [];
  const s = new Splitter(F, (c) => chunks.push(c));
  let t = 0;
  for (const [duration, a] of plan) {
    for (let i = 0; i < Math.round(duration / 0.02); i++) {
      t += 20;
      s.add(sine(200, 0.02, F, a), t);
    }
  }
  if (finish) s.end();
  return chunks;
}

test("splitter: two speech turns separated by a silence", () => {
  const c = split([[1, 0], [2, 0.3], [1, 0], [0.4, 0.3], [1, 0]]);
  assert.equal(c.length, 2);
  assert.ok(Math.abs(c[0].start - 700) <= 40, `start ${c[0].start}`);
  assert.ok(c[0].samples.length / F > 2.3);
});

test("splitter: a short pause does not cut", () => {
  assert.equal(split([[1, 0.3], [0.4, 0], [1, 0.3], [1, 0]]).length, 1);
});

test("splitter: silence and brief noise ignored", () => {
  assert.equal(split([[3, 0], [0.08, 0.3], [2, 0]]).length, 0);
});

test("splitter: continuous speech cut in a dip, without loss", () => {
  const c = split([[26, 0.3], [0.1, 0.02], [14, 0.3], [1, 0]]);
  assert.equal(c.length, 2);
  for (const x of c) assert.ok(x.samples.length / F <= 28.1);
  assert.ok(Math.abs(c[0].end - 26060) <= 60, `cut ${c[0].end}`);
  assert.equal(c[1].start, c[0].end);
});

test("splitter: end() returns the speech in progress", () => {
  assert.equal(split([[1, 0.3]]).length, 0);
  assert.equal(split([[1, 0.3]], true).length, 1);
});

test("resampling: voice kept, treble above 8 kHz removed", () => {
  for (const f of [48000, 44100]) {
    const low = resample(sine(1000, 1, f), f);
    assert.equal(low.length, 16000);
    assert.ok(Math.abs(rms(low) - 0.3 / Math.SQRT2) < 0.005);
    assert.ok(rms(resample(sine(11000, 1, f), f).slice(200, -200)) < 0.003);
  }
});

test("WAV: 16 kHz mono 16-bit header", async () => {
  const v = new DataView(await toWav(sine(440, 0.5), F).arrayBuffer());
  assert.equal(v.byteLength, 44 + 8000 * 2);
  assert.deepEqual([v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true)], [1, 16000, 16]);
  assert.equal(v.getUint32(40, true), 16000);
});

function queue(transcribe) {
  const results = [];
  const statuses = [];
  const q = new TranscriptionQueue({
    transcribe,
    onResult: (id, text) => results.push([id, text]),
    onStatus: (e) => statuses.push(e),
    delay: 1,
  });
  return { q, results, statuses };
}

test("queue: one request at a time, in order", async () => {
  let simultaneous = 0;
  const { q, results, statuses } = queue(async (wav) => {
    assert.equal(++simultaneous, 1);
    await new Promise((r) => setTimeout(r, 2));
    simultaneous--;
    return wav.toUpperCase();
  });
  for (const id of ["a", "b", "c"]) q.add({ id, wav: id, duration: 1 });
  await q.idle();
  assert.deepEqual(results, [["a", "A"], ["b", "B"], ["c", "C"]]);
  assert.deepEqual(statuses.at(-1), { pending: 0, murmure: true });
});

test("queue: Murmure unreachable then back, nothing is lost", async () => {
  let failures = 10;
  const { q, results, statuses } = queue(async (wav) => {
    if (failures-- > 0) throw new MurmureUnreachable();
    return wav;
  });
  q.add({ id: 1, wav: "x", duration: 1 });
  q.add({ id: 2, wav: "y", duration: 1 });
  await q.idle();
  assert.deepEqual(results, [[1, "x"], [2, "y"]]);
  assert.ok(statuses.some((e) => !e.murmure && e.pending === 2));
});

test("queue: a chunk that Murmure rejects is dropped after 3 attempts", async () => {
  let calls = 0;
  const { q, results } = queue(async (wav) => {
    if (wav === "x") {
      calls++;
      throw new Error("Transcription failed");
    }
    return wav;
  });
  q.add({ id: 1, wav: "x", duration: 1 });
  q.add({ id: 2, wav: "y", duration: 1 });
  await q.idle();
  assert.equal(calls, 3);
  assert.deepEqual(results, [[1, null], [2, "y"]]);
});

test("queue: beyond 30 minutes pending, the oldest are dropped", () => {
  const { q, results } = queue(() => new Promise(() => {}));
  for (let id = 0; id < 70; id++) q.add({ id, wav: "x", duration: 28 });
  // the first one is at Murmure; 64 chunks of 28 s fit in 30 minutes
  assert.deepEqual(results.map(([id]) => id), [1, 2, 3, 4, 5]);
  assert.ok(results.every(([, text]) => text === null));
});

test("Murmure: response, refusal, outage and error", async () => {
  const rep = (status, body) => async () => ({ status, ok: status < 400, json: async () => body });
  const m = (r) => new Murmure(4800, r);
  assert.equal(await m(rep(200, { text: " Yes. " })).transcribe(new Blob()), "Yes.");
  await assert.rejects(m(rep(403, {})).transcribe(new Blob()), MurmureUnreachable);
  await assert.rejects(m(async () => { throw new TypeError("network"); }).transcribe(new Blob()), MurmureUnreachable);
  await assert.rejects(m(rep(500, { error: "failure" })).transcribe(new Blob()), /failure/);
  assert.equal(await m(rep(400, {})).available(), true);
  assert.equal(await m(rep(403, {})).available(), false);
});

const T = (h, m, s = 0) => new Date(2026, 11, 12, h, m, s).getTime();
const turn = (identity, start, text, duration = 2000) => ({ identity, name: identity, start, end: start + duration, text });

test("export: sorting by start of speech and grouping", () => {
  const g = group([
    turn("Marc", T(14, 2, 10), "Yes."),
    turn("Claire", T(14, 2, 0), "Hello."),
    turn("Claire", T(14, 2, 2) + 500, "Let's start."),
    turn("Claire", T(14, 2, 7), "After a silence."),
    turn("Marc", T(14, 2, 14), ""),
    { ...turn("Marc", T(14, 2, 16), null), pending: true },
    turn("Marc", T(14, 3, 0), "Later."),
    turn("Marc", T(14, 3, 2), null),
  ]);
  assert.deepEqual(g.map((x) => [x.name, x.text]), [
    ["Claire", "Hello. Let's start."],
    ["Claire", "After a silence."],
    ["Marc", "Yes."],
    ["Marc", "Later. [non transcrit]"],
  ]);
});

test("export: a long paragraph ends at the first pause, not in the middle of speech", () => {
  const g = group([
    turn("Claire", T(14, 0, 0), "a", 28000),
    turn("Claire", T(14, 0, 28), "b", 10000), // cut in the middle of speech
    turn("Claire", T(14, 0, 38), "c", 5000),
    turn("Claire", T(14, 0, 43) + 300, "d"),
  ]);
  assert.deepEqual(g.map((x) => x.text), ["a b c", "d"]);
});

test("export: header, text and file name", () => {
  const t = {
    name: "Budget 2027: next/end",
    platform: "La Suite Meet",
    room: "abc-defg-hij",
    start: T(14, 0),
    end: T(14, 45),
    participants: ["Claire", "Marc*"],
    chunks: [turn("Claire", T(14, 2), "Hello everyone."), turn("Marc*", T(14, 2, 5), "Yes.")],
  };
  assert.equal(
    toMarkdown(t),
    "# Budget 2027: next/end\n\n" +
      "- Date : Samedi 12 décembre 2026, 14:00 à 14:45\n" +
      "- Plateforme : La Suite Meet\n" +
      "- Réunion : abc-defg-hij\n" +
      "- Participants : Claire, Marc\\*\n\n" +
      "Transcription automatique par Murmure, non relue.\n\n" +
      "**14:02 Claire :** Hello everyone.\n\n" +
      "**14:02 Marc\\* :** Yes.\n",
  );
  assert.equal(fileName(t), "2026-12-12-1400-Budget 2027 next end.md");
  assert.equal(fileName({ ...t, name: "///" }), "2026-12-12-1400-abc-defg-hij.md");
});

test("storage: list, interruption and automatic deletion", async () => {
  const data = {};
  globalThis.browser = {
    storage: {
      local: {
        get: async (key) => structuredClone(key ? { [key]: data[key] } : data),
        set: async (o) => void Object.assign(data, o),
        remove: async (keys) => [keys].flat().forEach((k) => delete data[k]),
      },
    },
  };
  const DAY = 24 * 3600 * 1000;
  const t = (start, end) => ({ id: `t:${start}`, start, end, chunks: [{ end: start + 5, text: null, pending: true }] });
  assert.equal(await storage.readSettings(), null);
  await Promise.all([t(1 * DAY, 1 * DAY + 9), t(8 * DAY, 8 * DAY + 9), t(2 * DAY, null)].map(storage.save));
  const ids = async () => (await storage.list()).map((x) => x.start / DAY);
  assert.deepEqual(await ids(), [8, 1]);

  await storage.writeSettings({ days: 0 });
  await storage.purge(1000 * DAY);
  assert.deepEqual(await ids(), [8, 1]);
  await storage.writeSettings({ days: 3 });
  await storage.purge(9 * DAY);
  assert.deepEqual(await ids(), [8]);
  assert.ok(data[`t:${2 * DAY}`], "a transcription in progress is never deleted");

  await storage.closeInterrupted();
  const closed = await storage.read(`t:${2 * DAY}`);
  assert.equal(closed.end, 2 * DAY + 5);
  assert.equal(closed.chunks[0].pending, undefined);
  assert.equal(await storage.read("settings"), null);
});

test("storage: data in the French format of earlier versions is deleted, not read", async () => {
  const data = {
    reglages: { nom: "Alex", port: 4800, jours: 0 },
    "t:1": { id: "t:1", debut: 1, fin: null, morceaux: [{ fin: 6, texte: null, attente: true }] },
    "t:2": { id: "t:2", debut: 2, fin: 9, morceaux: [] },
    "t:3": { id: "t:3", start: 3, end: null, chunks: [{ end: 8, text: null, pending: true }] },
    settings: { name: "Alex", port: 4800, days: 0 },
  };
  globalThis.browser = {
    storage: {
      local: {
        get: async (key) => structuredClone(key ? { [key]: data[key] } : data),
        set: async (o) => void Object.assign(data, o),
        remove: async (keys) => [keys].flat().forEach((k) => delete data[k]),
      },
    },
  };
  await storage.closeInterrupted();
  assert.deepEqual(Object.keys(data).sort(), ["settings", "t:3"]);
  assert.equal(data["t:3"].end, 8);
});

test("address: only Meet rooms are recognised", () => {
  assert.deepEqual(roomFromUrl("https://meet.example.org/abc-defg-hij?x=1"), {
    service: "lasuite",
    instance: "https://meet.example.org",
    room: "abc-defg-hij",
    pattern: "https://meet.example.org/*",
  });
  assert.equal(roomFromUrl("http://localhost:9122/abc-defg-hij").pattern, "http://localhost/*");
  for (const u of ["https://meet.example.org/", "https://example.org/abc", "about:blank", undefined]) {
    assert.equal(roomFromUrl(u), null);
  }
});

test("address: Google Meet is not mistaken for La Suite Meet", () => {
  const service = (u) => roomFromUrl(u)?.service;
  assert.equal(service("https://meet.google.com/abc-defg-hij?authuser=0"), "google");
  assert.equal(service("https://meet.google.com.example.org/abc-defg-hij"), "lasuite");
  assert.equal(service("https://meet.google.com/landing"), undefined);
});

test("address: parameters of the page opened from the menu", () => {
  const page = (u) => pageParams(roomFromUrl(u), 42).toString();
  assert.equal(page("https://meet.example.org/abc-defg-hij"),
    "service=lasuite&instance=https%3A%2F%2Fmeet.example.org&room=abc-defg-hij&tab=42&start=1");
  assert.equal(page("https://meet.google.com/abc-defg-hij"),
    "service=google&instance=https%3A%2F%2Fmeet.google.com&room=abc-defg-hij&tab=42&start=1");
  assert.equal(page("about:blank"), "");
});

// plan: list of [snapshots, audio identifier, moving tiles], one snapshot every 200 ms
function snapshots(s, plan, start = 0, track = "a") {
  let instant = start;
  for (const [n, source, tiles] of plan) {
    for (let i = 0; i < n; i++) s.record({ track, instant: (instant += 200), source, tiles });
  }
  return instant;
}

test("speakers: the tile that moves the most, otherwise nobody", () => {
  const s = new Speakers();
  let t = snapshots(s, [[8, null, ["P1"]], [2, null, ["P1", "P2"]]]);
  assert.equal(s.who("a", 0, t), "P1");
  const start = t;
  t = snapshots(s, [[5, null, ["P1"]], [5, null, ["P2"]]], t);
  assert.equal(s.who("a", start + 1, t), null);
  assert.equal(s.who("b", 0, t), null, "other track");
  assert.equal(s.who("a", t + 1, t + 900), null, "no snapshot");
});

test("speakers: a learned audio identifier is enough, without a tile", () => {
  const s = new Speakers();
  let t = snapshots(s, [[4, 7, ["P1"]]]);
  let start = t + 1;
  t = snapshots(s, [[5, 7, []]], t);
  assert.equal(s.who("a", start, t), null, "not learned yet");
  t = snapshots(s, [[4, 7, ["P1"]]], t);
  start = t + 1;
  t = snapshots(s, [[5, 7, []]], t, "b");
  assert.equal(s.who("b", start, t), "P1", "valid on another track");
});

// Open tabs of Brouhaha pages: [id, window, path]
function simulateTabs(open) {
  const calls = [];
  const base = "moz-extension://u/";
  globalThis.browser = {
    runtime: { getURL: (c) => base + c },
    extension: {
      getViews: () =>
        open.map(([id, windowId, path]) => ({
          location: { href: base + path },
          browser: { tabs: { getCurrent: async () => ({ id, windowId }) } },
        })),
    },
    tabs: {
      create: async (o) => void calls.push(["create", o]),
      update: async (id, o) => void calls.push(["update", id, o]),
    },
    windows: { update: async (id, o) => void calls.push(["window", id, o]) },
  };
  return calls;
}

test("tabs: an already open page is reused", async () => {
  let calls = simulateTabs([[7, 2, "transcription.html?id=t%3A1"], [9, 3, "brouhaha.html?room=x"]]);
  await showPage("brouhaha.html?room=y", mainPage, { reload: true, active: false });
  await showPage("transcription.html?id=t%3A1", transcriptionPage("t:1"));
  assert.deepEqual(calls, [
    ["update", 9, { url: "moz-extension://u/brouhaha.html?room=y", active: false }],
    ["update", 7, { active: true }],
    ["window", 2, { focused: true }],
  ]);

  calls = simulateTabs([[7, 2, "transcription.html?id=t%3A1"]]);
  await showPage("transcription.html?id=t%3A2", transcriptionPage("t:2"));
  await showPage("brouhaha.html", mainPage);
  assert.deepEqual(calls, [
    ["create", { url: "moz-extension://u/transcription.html?id=t%3A2", active: true }],
    ["create", { url: "moz-extension://u/brouhaha.html", active: true }],
  ]);
});

test("languages: each catalog has the same texts and the same values to insert", () => {
  const fr = catalog("fr");
  const base = (key) => key.replace(/_(one|few|many|other)$/, "");
  const values = (m) => [...m.matchAll(/\$\d/g)].map((x) => x[0]).sort().join();
  const keys = (c) => [...new Set(Object.keys(c).map(base))].sort();
  for (const l of LANGUAGES) {
    const c = catalog(l);
    assert.deepEqual(keys(c), keys(fr), l);
    assert.equal(c.language.message, l);
    for (const [key, { message }] of Object.entries(c)) {
      const ref = fr[key] ?? fr[`${base(key)}_other`];
      assert.equal(values(message), values(ref.message), `${l} ${key}`);
    }
    // Each common number has its plural form (the others take _other)
    for (let n = 0; n <= 30; n++) {
      const form = new Intl.PluralRules(l).select(n);
      for (const key of ["toTranscribe", "confirmDeleteAll", "deleted"]) assert.ok(c[`${key}_${form}`], `${l} ${key}_${form}`);
    }
  }
});

test("languages: plurals and exported file in English and Polish", () => {
  try {
    useMessages(catalog("pl"));
    assert.deepEqual([1, 3, 5, 22].map((n) => tn("deleted", n)), [
      "Usunięto 1 transkrypcję.",
      "Usunięto 3 transkrypcje.",
      "Usunięto 5 transkrypcji.",
      "Usunięto 22 transkrypcje.",
    ]);
    useMessages(catalog("en"));
    assert.equal(tn("deleted", 1), "1 transcription deleted.");
    const start = new Date(2026, 11, 11, 10, 0).getTime();
    const md = toMarkdown({
      name: "Budget",
      platform: "La Suite Meet",
      room: "abc-defg-hij",
      start,
      end: start + 42 * 60000,
      participants: ["Claire"],
      chunks: [{ identity: "c", name: "Claire", start, end: start + 1000, text: null }],
    });
    assert.match(md, /^- Date: Friday, December 11, 2026, 10:00 to 10:42$/m);
    assert.match(md, /^- Participants: Claire$/m);
    assert.match(md, /^\*\*10:00 Claire:\*\* \[not transcribed\]$/m);
  } finally {
    useMessages(catalog("fr"));
  }
});

test("manifest: desktop Firefox 142 or later, the first that knows data_collection_permissions on desktop and Android", () => {
  const manifest = JSON.parse(readFileSync(new URL("../extension/manifest.json", import.meta.url), "utf8"));
  const gecko = manifest.browser_specific_settings.gecko;
  assert.ok(gecko.data_collection_permissions);
  assert.ok(parseFloat(gecko.strict_min_version) >= 142, gecko.strict_min_version);
  assert.equal(manifest.browser_specific_settings.gecko_android, undefined);
});
