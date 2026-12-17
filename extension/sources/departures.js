// La Suite Meet: Brouhaha is a participant of its own and stays in the room when the others leave
export const GRACE = 30_000; // a reload or a network cut is not a departure

/**
 * Ends the transcription when nobody is left in the room, or when the user (owner: name from the
 * settings) has left it, if the situation lasts GRACE ms.
 * names(): names of the other participants still in the room
 * onEnd(reason): "everyoneLeft" or "youLeft"
 */
export class Departures {
  constructor({ owner, names, onEnd, grace = GRACE }) {
    Object.assign(this, { owner, names, onEnd, grace });
    this.ownerLeft = false;
    this.timer = null;
  }

  /** gone: name of the participant who left */
  left(gone) {
    if (gone === this.owner) this.ownerLeft = true;
    if (!this.reason(this.names()) || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const reason = this.reason(this.names());
      if (reason) this.onEnd(reason);
    }, this.grace);
  }

  reason(remaining) {
    if (!remaining.length) return "everyoneLeft";
    if (this.ownerLeft && !remaining.includes(this.owner)) return "youLeft";
    return null;
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = null;
  }
}
