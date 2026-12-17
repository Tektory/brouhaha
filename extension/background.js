import { showPage, mainPage } from "./tabs.js";
import { readSettings, purge } from "./core/storage.js";
import { pageParams } from "./sources/address.js";

const GOOGLE = "https://meet.google.com/*";

// Google Meet tab scripts: only once access to the site has been granted
async function prepareGoogle() {
  if (!(await browser.permissions.contains({ origins: [GOOGLE] }))) return;
  if ((await browser.scripting.getRegisteredContentScripts()).length) return;
  const common = { matches: [GOOGLE], runAt: "document_start", persistAcrossSessions: true };
  await browser.scripting.registerContentScripts([
    { ...common, id: "tab", js: ["tab/google.js"] },
    { ...common, id: "connections", js: ["tab/connections.js"], world: "MAIN" },
  ]);
}

browser.runtime.onInstalled.addListener(async () => {
  await browser.scripting.unregisterContentScripts(); // those of a previous version
  await prepareGoogle();
});

browser.runtime.onStartup.addListener(() => purge());

// Requested by the icon menu, once access to the room has been granted; room: recognised by the menu,
// absent for the list. A transcription starts in a background tab, unless the settings must be
// filled in first. Returns: tab shown.
async function open({ room = null, tab }) {
  if (room?.service === "google") await prepareGoogle();
  const params = pageParams(room, tab);
  const active = !room || !(await readSettings());
  await showPage(`brouhaha.html?${params}`, mainPage, { reload: Boolean(room), active });
  return active;
}

browser.runtime.onMessage.addListener((m) => (m?.open ? open(m.open) : undefined));
