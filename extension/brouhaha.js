import { $, iconButton, writeStatus, element, message, rename, download } from "./common.js";
import { showPage, transcriptionPage } from "./tabs.js";
import { Splitter } from "./core/splitter.js";
import { time, when } from "./core/export.js";
import { TranscriptionQueue } from "./core/queue.js";
import { t as tr, tn } from "./core/i18n.js";
import { Murmure, allowMurmure } from "./core/murmure.js";
import {
  closeInterrupted,
  save,
  readSettings,
  list,
  newId,
  purge,
  remove,
} from "./core/storage.js";
import { toWav } from "./core/wav.js";
import { GoogleSource, present } from "./sources/google.js";
import { JitsiSource } from "./sources/jitsi.js";
import { MeetSource } from "./sources/meet.js";
import { roomFromUrl } from "./sources/address.js";

const params = new URLSearchParams(location.search);
const instance = params.get("instance");
const room = params.get("room");
const service = params.get("service");
const google = service === "google";
const jitsi = service === "jitsi";
const tab = Number(params.get("tab"));
const autoStart = params.has("start"); // requested from the icon menu

let session = null; // { transcription, source, queue, audio, release, done }

let lastStatus = {};

function status(text, alert = false, eye = false) {
  lastStatus = { text, alert, eye };
  writeStatus($("status"), lastStatus);
  broadcast();
}

function instructions() {
  status(tr("instructions"), false, true);
}

function murmureStatus(reachable, pending = 0) {
  const queue = pending ? `, ${tn("toTranscribe", pending)}` : "";
  $("murmure").textContent = tr(reachable ? "murmureReady" : "murmureNotResponding") + queue;
  $("murmure").className = reachable ? "ok" : "alert";
}

function showLive() {
  $("startRow").hidden = Boolean(session) || !room;
  $("live").hidden = !session;
  $("current").textContent = tr(session ? "conversationInProgress" : "meetingTitle");
  $("keepOpen").hidden = !session;
  if (!session) return;
  const { transcription: t, done } = session;
  $("stop").hidden = done;
  const listening = Boolean(session.source.listening);
  $("wave").classList.toggle("active", listening && !done);
  $("follow").hidden = !listening;
  $("name").textContent = t.name;
  $("details").textContent = details(t);
  broadcast();
}

const details = (t) =>
  [tr("since", t.platform, time(t.start)), t.participants.join(", ")].filter(Boolean).join(". ");

// The icon menu reproduces the block of the transcription in progress
const live = () =>
  session && {
    name: session.transcription.name,
    details: details(session.transcription),
    listening: Boolean(session.source.listening),
    done: session.done,
    status: lastStatus,
  };

// status: for the menu waiting for a start, the error that occurred before the transcription
const broadcast = () =>
  browser.runtime.sendMessage({ live: live(), status: lastStatus }).catch(() => {});

function renameCurrent(name) {
  session.transcription.name = name;
  store(session.transcription);
  showLive();
}

function fromMenu(m) {
  if (!session) return undefined;
  if (m === "live?") return Promise.resolve(live());
  if (m === "follow") return open(session.transcription).then(() => true);
  if (m === "stop") {
    stop();
    return Promise.resolve(true);
  }
  if (typeof m?.rename === "string") {
    renameCurrent(m.rename);
    return Promise.resolve(true);
  }
  return undefined;
}

const open = (t) =>
  showPage(`transcription.html?id=${encodeURIComponent(t.id)}`, transcriptionPage(t.id));

async function showList() {
  const current = session?.transcription.id;
  const transcriptions = (await list()).filter((t) => t.id !== current);
  $("list").replaceChildren(
    ...transcriptions.map((t) => {
      return element(
        "div",
        { className: "row" },
        element(
          "div",
          {},
          element("h3", { textContent: t.name }),
          element("p", { textContent: when(t) }),
        ),
        iconButton("show", tr("showName", t.name), () => open(t)),
        iconButton("download", tr("downloadName", t.name), () => download(t)),
        iconButton("delete", tr("deleteName", t.name), () => {
          if (confirm(tr("confirmDelete", t.name))) remove(t.id);
        }),
      );
    }),
  );
  if (!transcriptions.length) {
    $("list").append(element("p", { className: "muted", textContent: tr("noTranscriptions") }));
  }
}

// Only one transcription at a time, because Murmure handles only one
function reserve() {
  return new Promise((resolve) => {
    navigator.locks.request("transcription", { ifAvailable: true }, (lock) => {
      if (!lock) return resolve(null);
      return new Promise((release) => resolve(release));
    });
  });
}

const store = (t) =>
  save(t).catch(() =>
    status(tr("saveFailed"), true),
  );

async function begin() {
  $("start").disabled = true;
  const audio = new AudioContext(); // created during the click, otherwise Firefox blocks it
  let release;
  try {
    const { name, port } = await readSettings();
    release = await reserve();
    if (!release) throw new Error(tr("alreadyInProgress"));
    await allowMurmure(port);
    const murmure = new Murmure(port);
    const ready = await murmure.available();
    murmureStatus(ready);
    if (!ready) {
      throw new Error(tr("openMurmure"));
    }
    await audio.resume();
    await start({ name, murmure, audio, release });
  } catch (e) {
    status(e.message, true);
    release?.();
    audio.close();
  } finally {
    $("start").disabled = google && !$("consent").checked;
    showLive();
  }
}

async function start({ name, murmure, audio, release }) {
  const guest = tr("guestName", name);
  const startTime = Date.now();
  const t = {
    id: newId(startTime),
    name: tr("meeting", room),
    platform: google ? "Google Meet" : jitsi ? "Jitsi Meet" : "La Suite Meet",
    room,
    start: startTime,
    end: null,
    participants: [],
    chunks: [],
  };
  let number = 0;
  let reachable = true;

  const queue = new TranscriptionQueue({
    transcribe: (wav) => murmure.transcribe(wav),
    onStatus: (e) => {
      murmureStatus(e.murmure, e.pending);
      if (e.murmure === reachable) return;
      reachable = e.murmure;
      if (!session || session.done) return;
      if (reachable) instructions();
      else status(tr("murmureNoLongerResponding"), true);
    },
    onResult: (id, text) => {
      const c = t.chunks.find((x) => x.id === id);
      c.text = text;
      delete c.pending;
      store(t);
    },
  });

  const callbacks = {
    onWaiting: () => status(tr("waitingRoom", guest)),
    onName: (n) => (t.name = n),
    onParticipant: (p) => {
      if (t.participants.includes(p)) return;
      t.participants.push(p);
      store(t);
      showLive();
    },
    onTrack: ({ identity, name: currentName, sampleRate = audio.sampleRate }) =>
      new Splitter(sampleRate, ({ start, end, samples }) => {
        const id = ++number;
        const name = currentName({ start, end });
        // Saved right away: if the tab reloads, the gap will remain visible
        t.chunks.push({ id, identity: identity ?? name, name, start, end, text: null, pending: true });
        store(t);
        queue.add({
          id,
          duration: samples.length / sampleRate,
          wav: toWav(samples, sampleRate),
        });
      }),
    onEnd: (reason) => stop(reason),
  };
  const source = google
    ? new GoogleSource({ tab, name, ...callbacks })
    : jitsi
      ? new JitsiSource({ tab, name, ...callbacks })
      : new MeetSource({ instance, room, name: guest, owner: name, audio, ...callbacks });

  session = { transcription: t, source, queue, audio, release, done: false };
  showLive();
  status(tr(google || jitsi ? "connectingTab" : "joiningMeeting"));
  try {
    await source.join(message(name, service));
  } catch (e) {
    const stopped = source.left;
    await source.leave();
    queue.stop();
    session = null;
    await remove(t.id);
    throw new Error(stopped ? tr("stoppedBeforeStart") : e.message);
  }
  if (!google && !jitsi) session.unwatch = watchMeetingTab();
  t.start = Date.now();
  await store(t);
  if (session && !session.done) {
    if (reachable) instructions();
    showLive();
  }
}

// La Suite Meet: Brouhaha is in the room on its own; the meeting tab closed or gone to another
// address ends the transcription. Address changes are only seen within the Meet instance.
function watchMeetingTab() {
  const removed = (id) => id === tab && stop(tr("meetingTabClosed"));
  const updated = (id, change) => {
    if (id === tab && change.url && roomFromUrl(change.url)?.room !== room) stop(tr("youLeft"));
  };
  browser.tabs.onRemoved.addListener(removed);
  browser.tabs.onUpdated.addListener(updated, { tabId: tab, properties: ["url"] });
  return () => {
    browser.tabs.onRemoved.removeListener(removed);
    browser.tabs.onUpdated.removeListener(updated);
  };
}

async function stop(reason = tr("finished")) {
  if (!session || session.done) return;
  const { transcription: t, source, queue, audio, release } = session;
  if (!source.listening) {
    source.left = true; // still joining: start() does the cleanup
    return;
  }
  session.done = true;
  session.unwatch?.();
  const end = Date.now();
  await source.leave();
  audio.close();
  showLive();
  status(tr("lastSegments", reason));
  await queue.idle();
  t.end = end; // last: this is what puts it in the list
  await store(t);
  session = null;
  release();
  status(reason);
  showLive();
  await showList();
}

const settings = await readSettings();
if (!settings) {
  location.replace(`settings.html?${new URLSearchParams({ next: params })}`);
} else {
  $("meeting").textContent = tr("meeting", room);
  $("start").addEventListener("click", begin);
  $("stop").addEventListener("click", () => stop());
  $("reminder").hidden = google;
  $("notify").hidden = !google;
  if (google) {
    $("message").textContent = message(settings.name, service);
    $("start").disabled = true;
    $("consent").addEventListener("change", () => ($("start").disabled = !$("consent").checked));
    $("copy").addEventListener("click", async () => {
      await navigator.clipboard.writeText($("message").textContent);
      $("copy").lastChild.textContent = tr("copied");
    });
  }
  $("follow").addEventListener("click", () => open(session.transcription));
  $("rename").addEventListener("click", () => {
    rename($("name"), renameCurrent);
  });
  browser.runtime.onMessage.addListener(fromMenu);
  addEventListener("beforeunload", (e) => session && e.preventDefault());
  browser.storage.onChanged.addListener((changes) => {
    if (Object.keys(changes).some((key) => key.startsWith("t:"))) showList();
  });

  // No tab is transcribing: a transcription without an end was interrupted
  const free = await reserve();
  if (free) {
    await closeInterrupted();
    free();
  }
  await purge();
  await showList();
  showLive();
  if (!room) status(tr("howToTranscribe"));
  else if (google && !(await present(tab))) status(tr("reloadTab"), true);
  else if (autoStart) {
    params.delete("start"); // no new start on reload
    history.replaceState(null, "", `?${params}`);
    if (google) $("consent").checked = true; // box ticked in the menu
    begin();
  }
  document.body.hidden = false;
  await allowMurmure(settings.port);
  murmureStatus(await new Murmure(settings.port).available());
}
