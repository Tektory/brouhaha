import { t } from "../core/i18n.js";

/** Room name if the page is Jitsi Meet (Jitsi's APP object), otherwise null. Runs in the page. */
export function probeJitsi() {
  if (!window.APP?.conference) return null;
  const path = decodeURIComponent(location.pathname.split("/").filter(Boolean).pop() ?? "");
  return path || window.APP.conference.roomName || null;
}

/** Name of the tab's Jitsi room, or null; requests access to the tab (click on the icon) */
export async function jitsiRoomInTab(tab) {
  try {
    const [r] = await browser.scripting.executeScript({ target: { tabId: tab }, world: "MAIN", func: probeJitsi });
    return r?.result ?? null;
  } catch {
    return null; // page forbidden to extensions, or access denied
  }
}

/** Jitsi Meet source: listens to the meeting tab, without appearing in it. Names and tracks given by Jitsi. */
export class JitsiSource {
  /** Same callbacks as MeetSource; name: the user's */
  constructor({ tab, name, onParticipant, onTrack, onEnd }) {
    Object.assign(this, { tab, name, onParticipant, onTrack, onEnd });
    this.tracks = new Map(); // id -> receiver
    this.names = new Map(); // participant -> display name
    this.left = false;
  }

  /** Posts the message in the chat from the tab, then starts listening */
  async join(message) {
    await browser.scripting.executeScript({ target: { tabId: this.tab, frameIds: [0] }, files: ["tab/jitsi.js"] });
    this.port = browser.tabs.connect(this.tab, { name: "brouhaha-jitsi", frameId: 0 });
    await new Promise((resolve, reject) => {
      this.port.onMessage.addListener((m) => {
        if (m.type === "listening") resolve();
        else if (m.type === "error") reject(new Error(m.text));
        else this.#receive(m);
      });
      this.port.onDisconnect.addListener(() => {
        reject(new Error(t("tabClosed")));
        this.#end();
      });
      this.port.postMessage({ type: "start", message });
    });
    if (this.left) throw new Error(t("stopped"));
    this.listening = true;
    this.onParticipant(this.name);
    for (const name of new Set(this.names.values())) this.onParticipant(name);
  }

  async leave() {
    this.left = true;
    this.port?.disconnect();
    this.#releaseAll();
  }

  #end() {
    this.#releaseAll();
    if (this.listening && !this.left) this.onEnd(t("callEnded"));
  }

  #receive(m) {
    if (m.type === "track") this.#add(m);
    else if (m.type === "block") this.tracks.get(m.id)?.add(m.block, m.instant);
    else if (m.type === "name") this.#rename(m);
    else if (m.type === "trackEnd") this.#release(m.id);
    else if (m.type === "end") this.#end();
  }

  #add({ id, self, participant, sampleRate }) {
    const name = self ? () => this.name : () => this.names.get(participant) ?? t("someone");
    this.tracks.set(id, this.onTrack({ name, sampleRate }));
  }

  #rename({ participant, name }) {
    this.names.set(participant, name);
    if (this.listening) this.onParticipant(name);
  }

  #release(id) {
    this.tracks.get(id)?.end();
    this.tracks.delete(id);
  }

  #releaseAll() {
    for (const id of [...this.tracks.keys()]) this.#release(id);
  }
}
