import { $, icon, writeStatus, message, rename } from "./common.js";
import { t } from "./core/i18n.js";
import { roomFromUrl, jitsiRoom } from "./sources/address.js";
import { jitsiRoomInTab } from "./sources/jitsi.js";
import { readSettings } from "./core/storage.js";

const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
let room = roomFromUrl(tab?.url);
// Jitsi Meet: any address, recognised by the page itself; before La Suite Meet, whose address
// form can also be a Jitsi room name
if (tab && room?.service !== "google") {
  room = jitsiRoom(tab.url, await jitsiRoomInTab(tab.id)) ?? room;
}
const google = room?.service === "google";

// live: state of the block of the transcription in progress, sent by the Brouhaha page
function show(live) {
  $("live").hidden = !live;
  $("meeting").hidden = Boolean(live) || !room;
  $("elsewhere").hidden = Boolean(live) || Boolean(room);
  document.body.hidden = false;
  if (!live) return;
  $("wave").classList.toggle("active", live.listening && !live.done);
  $("name").textContent = live.name;
  $("details").textContent = live.details;
  // The instructions (Show live text with the eye) stay on the page: the eye button is right below
  writeStatus($("status"), live.status.eye ? {} : live.status);
  $("follow").hidden = !live.listening;
  $("stop").hidden = live.done;
}

if (room) {
  $("room").textContent = t("meeting", room.room);
  $("reminder").hidden = google;
  $("notify").hidden = !google;
  $("message").textContent = message("", room.service);
  $("start").disabled = google;
}

// Not set up yet: Start and Open lead to the settings first, then do what they say
if (!(await readSettings())) {
  for (const b of [$("start"), $("open")]) b.replaceChildren(icon("settings"), t("configure"));
}

let starting = false; // start requested, Brouhaha tab in the background

browser.runtime.onMessage.addListener((m) => {
  if (!m || !("live" in m)) return;
  show(m.live);
  if (starting && !m.live && m.status?.alert) {
    starting = false;
    writeStatus($("startStatus"), m.status);
    $("start").disabled = google && !$("consent").checked;
  }
});
show(await browser.runtime.sendMessage("live?").catch(() => null));

$("consent").onchange = () => ($("start").disabled = !$("consent").checked);
$("copy").onclick = async () => {
  await navigator.clipboard.writeText($("message").textContent);
  $("copy").lastChild.textContent = t("copied");
};

$("start").onclick = async () => {
  // Must be the first asynchronous call: Firefox requires a user click
  const granted = await browser.permissions.request({
    origins: [room.pattern, "http://127.0.0.1/*"],
  });
  if (!granted) return;
  $("start").disabled = starting = true;
  writeStatus($("startStatus"), { text: t("starting") });
  const shown = await browser.runtime.sendMessage({ open: { room, tab: tab.id } });
  if (shown) window.close();
};

$("follow").onclick = async () => {
  await browser.runtime.sendMessage("follow");
  window.close();
};
$("stop").onclick = () => browser.runtime.sendMessage("stop");
$("rename").onclick = () =>
  rename($("name"), (name) => browser.runtime.sendMessage({ rename: name }));

$("open").onclick = async () => {
  await browser.runtime.sendMessage({ open: {} });
  window.close();
};
