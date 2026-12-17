import { Room, RoomEvent, Track } from "../lib/livekit-client.js";
import { t } from "../core/i18n.js";
import { Departures } from "./departures.js";

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** La Suite Meet source: joins the room as a guest and provides the audio of each participant. */
export class MeetSource {
  /**
   * onWaiting(): in the waiting room
   * onName(name): name given to the meeting
   * onParticipant(name): present or renamed
   * onTrack({ identity, name({ start, end }), sampleRate }) -> { add(block, now), end() }
   *   without identity, the name stands in for it; sampleRate: that of audio by default
   * onEnd(message): disconnection not requested, or everyone or the user (owner) left the room
   */
  constructor({ instance, room, name, owner, audio, onWaiting, onName, onParticipant, onTrack, onEnd }) {
    Object.assign(this, { instance, room, name, audio });
    Object.assign(this, { onWaiting, onName, onParticipant, onTrack, onEnd });
    this.tracks = new Map();
    this.left = false;
    this.departures = new Departures({
      owner,
      names: () => [...(this.livekit?.remoteParticipants.values() ?? [])].map((p) => p.name),
      onEnd: (reason) => !this.left && onEnd(t(reason)),
    });
  }

  /** Joins, posts the message in the chat, then starts listening */
  async join(message) {
    await this.audio.audioWorklet.addModule(browser.runtime.getURL("sources/capture.js"));
    const access = await this.#enter();
    const room = (this.livekit = new Room());
    room
      .on(RoomEvent.ParticipantConnected, (p) => this.#participant(p))
      .on(RoomEvent.ParticipantNameChanged, (_, p) => this.#participant(p))
      .on(RoomEvent.ParticipantDisconnected, (p) => this.departures.left(p.name))
      .on(RoomEvent.TrackPublished, (pub) => this.listening && this.#subscribe(pub))
      .on(RoomEvent.TrackSubscribed, (track, pub, p) => this.#listen(track, pub, p))
      .on(RoomEvent.TrackUnsubscribed, (_, pub) => this.#release(pub.trackSid))
      .on(RoomEvent.TrackMuted, (pub) => this.tracks.get(pub.trackSid)?.receiver.end())
      .on(RoomEvent.Disconnected, () => {
        this.#releaseAll();
        this.departures.stop();
        if (!this.left) this.onEnd(t("connectionEnded"));
      });
    await room.connect(access.url, access.token, { autoSubscribe: false });
    this.#check();
    // Same channel as the Meet chat
    await room.localParticipant.sendText(message, { topic: "lk.chat" });
    this.#check();
    this.listening = true;
    for (const p of room.remoteParticipants.values()) {
      this.#participant(p);
      for (const pub of p.trackPublications.values()) this.#subscribe(pub);
    }
  }

  async leave() {
    this.left = true;
    this.departures.stop();
    this.#releaseAll();
    await this.livekit?.disconnect();
  }

  // credentials "omit": always as a guest. With the signed-in account, Meet would give the same
  // identity as the meeting tab and would kick it out.
  async #api(path, body) {
    const r = await fetch(`${this.instance}/api/v1.0/rooms/${path}/`, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(t("meetError", r.status));
    return r.json();
  }

  async #enter() {
    const room = await this.#api(`${this.room}/join`, { username: this.name });
    // By default Meet gives the meeting the room code as its name
    if (room.name && room.name !== this.room) this.onName(room.name);
    if (room.livekit) return room.livekit;
    this.onWaiting();
    let id;
    while (!this.left) {
      const entry = await this.#api(`${room.id}/request-entry`, {
        username: this.name,
        ...(id && { participant_id: id }),
      });
      if (entry.livekit) return entry.livekit;
      if (entry.status === "denied") throw new Error(t("hostDenied"));
      id = entry.id;
      await pause(1000);
    }
    this.#check();
  }

  #check() {
    if (this.left) throw new Error(t("stopped"));
  }

  #participant(p) {
    this.onParticipant(p.name || t("participant"));
  }

  #subscribe(pub) {
    if (pub.source === Track.Source.Microphone) pub.setSubscribed(true);
  }

  #listen(track, pub, p) {
    const receiver = this.onTrack({ identity: p.identity, name: () => p.name || t("participant") });
    const source = this.audio.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
    const capture = new AudioWorkletNode(this.audio, "capture");
    capture.port.onmessage = ({ data }) => receiver.add(data, Date.now());
    // The output is silent: connecting it only keeps the processing active
    source.connect(capture).connect(this.audio.destination);
    this.tracks.set(pub.trackSid, { receiver, source, capture });
  }

  #release(sid) {
    const track = this.tracks.get(sid);
    if (!track) return;
    this.tracks.delete(sid);
    track.capture.port.onmessage = null;
    track.source.disconnect();
    track.capture.disconnect();
    track.receiver.end();
  }

  #releaseAll() {
    for (const sid of [...this.tracks.keys()]) this.#release(sid);
  }
}
