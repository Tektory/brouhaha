import { MurmureUnreachable } from "./murmure.js";

const MAX_PENDING = 30 * 60; // s of pending audio
const ATTEMPTS = 3; // per chunk, when Murmure responds with an error

/** Single queue: Murmure handles one request at a time. */
export class TranscriptionQueue {
  /**
   * transcribe(wav) -> text
   * onResult(id, text), text null if the chunk could not be transcribed
   * onStatus({ pending, murmure }): number of chunks left, Murmure reachable or not
   */
  constructor({ transcribe, onResult, onStatus = () => {}, delay = 3000 }) {
    Object.assign(this, { transcribe, onResult, onStatus, delay });
    this.pending = [];
    this.current = null;
    this.murmure = true;
    this.stopped = false;
  }

  add(chunk) {
    this.pending.push({ ...chunk, attempts: 0 });
    let total = this.pending.reduce((s, c) => s + c.duration, 0);
    while (total > MAX_PENDING) {
      const dropped = this.pending.shift();
      total -= dropped.duration;
      this.onResult(dropped.id, null);
    }
    this.#status();
    this.work ??= this.#run().finally(() => (this.work = null));
  }

  /** Resolved when nothing is left to transcribe */
  async idle() {
    while (this.work) await this.work;
  }

  stop() {
    this.stopped = true;
    this.pending = [];
  }

  async #run() {
    while (this.pending.length && !this.stopped) {
      const c = (this.current = this.pending.shift());
      try {
        const text = await this.transcribe(c.wav);
        this.murmure = true;
        this.current = null;
        if (!this.stopped) this.onResult(c.id, text);
      } catch (e) {
        this.current = null;
        this.murmure = !(e instanceof MurmureUnreachable);
        if (this.murmure && ++c.attempts >= ATTEMPTS) {
          this.onResult(c.id, null);
        } else if (!this.stopped) {
          this.pending.unshift(c);
          this.#status();
          await new Promise((r) => setTimeout(r, this.delay));
        }
      }
      this.#status();
    }
  }

  #status() {
    this.onStatus({ pending: this.pending.length + (this.current ? 1 : 0), murmure: this.murmure });
  }
}
