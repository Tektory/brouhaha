import { t } from "../core/i18n.js";
import { Speakers } from "./speakers.js";

const VOICE_LEVEL = 0.01;

/** true if the Brouhaha script is loaded in the tab */
export const present = (tab) =>
  browser.tabs.sendMessage(tab, "present", { frameId: 0 }).then(Boolean, () => false);

/** Google Meet source: listens to the meeting tab, without appearing in it. */
export class GoogleSource {
  /** Same callbacks as MeetSource; name: the user's */
  constructor({ tab, name, onParticipant, onTrack, onEnd }) {
    Object.assign(this, { tab, name, onParticipant, onTrack, onEnd });
    this.tracks = new Map(); // id -> { self, receiver, level, source }
    this.names = new Map(); // participant -> display name
    this.speakers = new Speakers();
    this.left = false;
  }

  async join() {
    if (!(await present(this.tab))) throw new Error(t("reloadTab"));
    this.port = browser.tabs.connect(this.tab, { name: "brouhaha", frameId: 0 });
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
    });
    if (this.left) throw new Error(t("stopped"));
    this.listening = true;
    this.onParticipant(this.name);
    for (const name of this.names.values()) this.onParticipant(name);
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
    else if (m.type === "block") this.#block(m);
    else if (m.type === "snapshot") this.#snapshot(m);
    else if (m.type === "trackEnd") this.#release(m.id);
    else if (m.type === "end") this.#end();
  }

  #add({ id, self, sampleRate }) {
    const name = self
      ? () => this.name
      : ({ start, end }) => this.names.get(this.speakers.who(id, start, end)) ?? t("someone");
    this.tracks.set(id, { self, level: 0, receiver: this.onTrack({ name, sampleRate }) });
  }

  #block({ id, block, instant }) {
    const track = this.tracks.get(id);
    if (!track) return;
    let energy = 0;
    for (const x of block) energy += x * x;
    track.level = Math.max(track.level, Math.sqrt(energy / block.length));
    track.receiver.add(block, instant);
  }

  #snapshot({ instant, sources, tiles, names }) {
    for (const [participant, name] of names) {
      this.names.set(participant, name);
      if (this.listening) this.onParticipant(name);
    }
    const active = [...this.tracks].filter(([, p]) => p.level >= VOICE_LEVEL);
    for (const [id, track] of active) {
      if (track.self) continue;
      const source = sources[id];
      // Another person takes over the track without silence: do not mix the two voices
      if (source && track.source && source !== track.source) track.receiver.end();
      if (source) track.source = source;
      this.speakers.record({ track: id, instant, source, tiles: active.length === 1 ? tiles : [] });
    }
    for (const track of this.tracks.values()) track.level = 0;
  }

  #release(id) {
    this.tracks.get(id)?.receiver.end();
    this.tracks.delete(id);
  }

  #releaseAll() {
    for (const id of [...this.tracks.keys()]) this.#release(id);
  }
}
