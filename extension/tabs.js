// Reuses the tab of an already open Brouhaha page rather than opening another one

/**
 * Shows `path` (for example "brouhaha.html?room=…") in the tab of a Brouhaha page
 * whose address satisfies `same`, otherwise in a new tab.
 * reload: loads `path` in the reused tab; otherwise, it is only shown.
 * active: brings the tab to the front.
 */
export async function showPage(path, same, { reload = false, active = true } = {}) {
  const url = browser.runtime.getURL(path);
  const view = browser.extension
    .getViews({ type: "tab" })
    .find((v) => same(new URL(v.location.href)));
  if (!view) return browser.tabs.create({ url, active });
  const { id, windowId } = await view.browser.tabs.getCurrent();
  await browser.tabs.update(id, reload ? { url, active } : { active });
  if (active) await browser.windows.update(windowId, { focused: true });
}

export const mainPage = (u) => u.pathname === "/brouhaha.html";

export const transcriptionPage = (id) => (u) =>
  u.pathname === "/transcription.html" && u.searchParams.get("id") === id;
