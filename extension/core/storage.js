// One key per transcription, "t:<start>", and one "settings" key
const PREFIX = "t:";
const DAY = 24 * 3600 * 1000;
const storage = () => browser.storage.local;

/** null as long as the extension has not been set up */
export async function readSettings() {
  return (await storage().get("settings")).settings ?? null;
}

export const writeSettings = (settings) => storage().set({ settings });

let writes = Promise.resolve();
/** Writes one after the other, so that the last version wins */
export function save(transcription) {
  const copy = structuredClone(transcription);
  const write = writes.then(() => storage().set({ [copy.id]: copy }));
  writes = write.catch(() => {});
  return write;
}

/** One id or a list */
export async function remove(ids) {
  await writes;
  await storage().remove(ids);
}

export const newId = (start) => `${PREFIX}${start}`;

export async function read(id) {
  return id?.startsWith(PREFIX) ? ((await storage().get(id))[id] ?? null) : null;
}

/** Finished transcriptions, most recent first */
export async function list() {
  const all = await storage().get();
  return Object.entries(all)
    .filter(([key, t]) => key.startsWith(PREFIX) && t.end)
    .map(([, t]) => t)
    .sort((a, b) => b.start - a.start);
}

/** Data written before the code was translated to English (French keys): not converted, deleted */
const isFrench = (key, value) => key === "reglages" || (key.startsWith(PREFIX) && !("start" in value));

/** Closes interrupted transcriptions (tab closed or reloaded). None must be in progress. */
export async function closeInterrupted() {
  const all = await storage().get();
  const french = Object.keys(all).filter((key) => isFrench(key, all[key]));
  if (french.length) await remove(french);
  for (const [key, t] of Object.entries(all)) {
    if (!key.startsWith(PREFIX) || t.end || french.includes(key)) continue;
    for (const c of t.chunks) delete c.pending; // audio lost: [not transcribed]
    t.end = Math.max(t.start, ...t.chunks.map((c) => c.end));
    await save(t);
  }
}

/** Deletes transcriptions finished more than `days` days ago; 0 = never */
export async function purge(now = Date.now()) {
  const days = (await readSettings())?.days ?? 0;
  if (!days) return;
  const expired = (await list()).filter((t) => now - t.end > days * DAY);
  if (expired.length) await storage().remove(expired.map((t) => t.id));
}
