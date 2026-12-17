// La Suite Meet: end when everyone, or the user, has left the room for 30 s
import test from "node:test";
import assert from "node:assert/strict";
import { Departures, GRACE } from "../extension/sources/departures.js";

function watch(present) {
  const ends = [];
  const d = new Departures({ owner: "Alex", names: () => present, onEnd: (r) => ends.push(r) });
  return { d, ends };
}

test("departures: alone for 30 s ends the transcription", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const present = [];
  const { d, ends } = watch(present);
  d.left("Alex");
  t.mock.timers.tick(GRACE - 1);
  assert.deepEqual(ends, []);
  t.mock.timers.tick(1);
  assert.deepEqual(ends, ["everyoneLeft"]);
});

test("departures: the user leaving ends it, even with others still there", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const present = ["Claire"];
  const { d, ends } = watch(present);
  d.left("Marc");
  t.mock.timers.tick(GRACE);
  assert.deepEqual(ends, [], "someone else leaving is not an end");
  d.left("Alex");
  t.mock.timers.tick(GRACE);
  assert.deepEqual(ends, ["youLeft"]);
});

test("departures: coming back within 30 s (reload, network cut) cancels the end", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const present = ["Claire"];
  const { d, ends } = watch(present);
  d.left("Alex");
  t.mock.timers.tick(GRACE / 2);
  present.push("Alex");
  t.mock.timers.tick(GRACE);
  assert.deepEqual(ends, []);
  present.length = 0;
  d.left("Claire");
  d.stop();
  t.mock.timers.tick(GRACE);
  assert.deepEqual(ends, [], "stop() cancels the pending end");
});

test("departures: end messages in each language", async () => {
  const fs = await import("node:fs");
  for (const l of ["en", "fr", "de", "es", "it", "pl", "pt"]) {
    const m = JSON.parse(fs.readFileSync(new URL(`../extension/_locales/${l}/messages.json`, import.meta.url), "utf8"));
    for (const k of ["everyoneLeft", "youLeft", "meetingTabClosed"]) assert.ok(m[k]?.message, `${l}: ${k}`);
  }
});
